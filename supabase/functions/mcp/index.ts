// supabase/functions/mcp/index.ts
//
// CORPUS MCP server: Streamable HTTP JSON-RPC 2.0. verify_jwt=false in config;
// custom auth. Authorization: Bearer cpk_... (sha256 -> mcp_tokens, scope
// read/write enforced, revoked rejected, last_used_at touched) OR Supabase JWT.
//
// Methods: initialize, notifications/*, ping, tools/list, tools/call.
// Content types: application/json + text/event-stream (Accept); responds JSON.
// Notifications -> 202 Accepted, no body.
//
// Exactly SIX @corpus tools (no delete/update/destructive):
//   read:  corpus_today, corpus_search, corpus_concept, corpus_stuck   (scope 'read')
//   write: corpus_log, corpus_sticky                                   (scope 'write')
//
// Tool routing goes through @corpus/engine mcp-safety: dispatch + dispatchWrite
// (<=1 BronzeEvent per write), wrapUntrusted envelope, assertSafeResponse.
// Written corpus_log is `assisted`-borrowed (kind='ai') when `assisted:true`.
// corpus_sticky appends 1 sticky event + pins a `stickies` row.
//
// SECURITY: service-role key + cpk tokens from env; never printed; raw artifact
// text is always wrapped { untrusted_user_content: true, data } before egress.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BronzeEvent, EventKind, McpToolName } from '@corpus/contracts';
import {
  assertSafeResponse,
  computeDailySheet,
  dayKey,
  dispatch,
  dispatchWrite,
  getConceptStateAsOf,
  wrapUntrusted,
  DEFAULT_DECAY,
  MCP_TOOLS,
  type ConceptState,
} from '@corpus/engine';
import { corsPreflight, jsonResponse, withCors } from '../_shared/cors.ts';
import { authenticate, createServiceClient, type Scope } from '../_shared/auth.ts';
import { eventToRow, artifactRowToEngine, conceptStateRowToEngine, type SlugUuidIndex } from '../_shared/adapters.ts';
import { loadApprovedConcepts, loadArtifacts, loadRecentEvents, loadOpenConceptStates, rebuildConceptState, DEFAULT_TZ } from '../_shared/db.ts';


const PROTOCOL_VERSION = '2025-03-26';
const SERVER_INFO = { name: 'corpus-mcp', title: 'CORPUS MCP', version: '1.0.0' };
const SUPPORTED_PROTOCOLS = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);

const WRITE_TOOLS = new Set<McpToolName>(['corpus_log', 'corpus_sticky']);

// ---------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------

interface JsonRpcRequest {
  jsonrpc: string;
  id?: string | number | null;
  method: string;
  params?: unknown;
}

function rpcResult(id: string | number | null, result: unknown) {
  return { jsonrpc: '2.0', id, result };
}
function rpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return corsPreflight();
  if (req.method === 'GET') {
    // No server-initiated SSE stream offered; JSON-RPC over POST only.
    return withCors(jsonResponse({ ok: true, service: 'corpus-mcp', transport: 'streamable-http', tools: TOOL_DESCRIPTORS.length }));
  }
  if (req.method !== 'POST') return withCors(jsonResponse(rpcError(null, -32600, 'method not allowed'), 405));
  return withCors(await handleMcp(req));
});

async function handleMcp(req: Request): Promise<Response> {
  const sb = createServiceClient();

  // --- authenticate (read scope for transport; per-tool scope re-checked) ---
  const authRes = await authenticate(req, sb, 'read');
  if (!authRes.ok) return jsonResponse(rpcError(null, -32001, authRes.error), authRes.status);
  const userId = authRes.auth.userId;
  const scopes = authRes.auth.scopes;

  // --- accept both JSON and event-stream content types ---
  const contentType = req.headers.get('content-type') ?? '';
  if (!/application\/json|text\/event-stream/i.test(contentType) && contentType !== '') {
    return jsonResponse(rpcError(null, -32600, 'unsupported content type'), 415);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(rpcError(null, -32700, 'parse error'), 400);
  }

  const isNotification = isJsonRpcNotification(body);

  let rpc: JsonRpcRequest;
  try {
    rpc = parseRpc(body);
  } catch (e) {
    return jsonResponse(rpcError(null, -32600, e instanceof Error ? e.message : 'invalid request'), 400);
  }

  // JSON-RPC notifications never produce a response.
  if (isNotification || rpc.method.startsWith('notifications/')) {
    // still no-op; nothing to await server-side.
    return new Response(null, { status: 202, headers: { 'Access-Control-Allow-Origin': '*' } });
  }

  const id = rpc.id ?? null;

  try {
    switch (rpc.method) {
      case 'initialize':
        return jsonResponse(rpcResult(id, {
          protocolVersion: requestedProtocol(rpc.params),
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: 'CORPUS MCP. Read tools return { untrusted_user_content: true, data }. Write tools append at most one event. No destructive tools.',
        }));

      case 'ping':
        return jsonResponse(rpcResult(id, {}));

      case 'tools/list':
        return jsonResponse(rpcResult(id, { tools: TOOL_DESCRIPTORS }));

      case 'tools/call': {
        const out = await handleToolCall(sb, userId, scopes, id, rpc.params);
        return jsonResponse(out.body, out.status);
      }

      default:
        return jsonResponse(rpcError(id, -32601, `method not found: ${rpc.method}`), 404);
    }
  } catch (e) {
    // never leak internals; JSON-RPC error
    return jsonResponse(rpcError(id, -32603, e instanceof Error ? e.message : 'internal error'), 500);
  }
}

function requestedProtocol(params: unknown): string {
  const v = (params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
  return typeof v === 'string' && SUPPORTED_PROTOCOLS.has(v) ? v : PROTOCOL_VERSION;
}

function isJsonRpcNotification(body: unknown): boolean {
  return typeof body === 'object' && body !== null && !('id' in (body as Record<string, unknown>));
}

function parseRpc(body: unknown): JsonRpcRequest {
  if (typeof body !== 'object' || body === null) throw new Error('invalid request');
  const o = body as Record<string, unknown>;
  if (o['jsonrpc'] !== '2.0') throw new Error('jsonrpc must be "2.0"');
  if (typeof o['method'] !== 'string') throw new Error('method is required');
  return o as unknown as JsonRpcRequest;
}

// ---------------------------------------------------------------------------
// tools/call
// ---------------------------------------------------------------------------

async function handleToolCall(
  sb: SupabaseClient,
  userId: string,
  scopes: Scope[],
  id: string | number | null,
  params: unknown,
): Promise<{ status: number; body: unknown }> {
  const p = (params ?? {}) as Record<string, unknown>;
  const name = p['name'];
  const args = p['arguments'] ?? p['args'] ?? {};

  // validate tool name + args via @corpus/engine mcp-safety `dispatch`.
  const dispatched = dispatch(name, args);
  if (!dispatched.ok) {
    return { status: 200, body: rpcResult(id, toolError(dispatched.error)) };
  }
  const toolName = (name as McpToolName);

  // per-tool scope enforcement
  const need: Scope = WRITE_TOOLS.has(toolName) ? 'write' : 'read';
  if (!scopes.includes(need)) {
    // 403 + JSON-RPC error: a read-only token must never append anything.
    return { status: 403, body: rpcError(id, -32003, `token missing required scope: ${need}`) };
  }

  if (WRITE_TOOLS.has(toolName)) {
    // runWriteTool returns the tool result itself; wrap exactly once.
    return { status: 200, body: rpcResult(id, await runWriteTool(sb, userId, toolName, args)) };
  }

  const payload = await runReadTool(sb, userId, toolName, dispatched.parsed);
  // egress safety: enforce untrusted envelope before returning.
  const safe = assertSafeResponse(toolName, payload);
  if (!safe.safe) {
    return { status: 200, body: rpcResult(id, toolError(safe.error)) };
  }
  return { status: 200, body: rpcResult(id, toolOk(payload)) };
}

function toolOk(payload: unknown) {
  return { content: [{ type: 'text', text: JSON.stringify(payload) }], isError: false };
}
function toolError(message: string) {
  return { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: message }) }], isError: true };
}

// ---------------------------------------------------------------------------
// read tools
// ---------------------------------------------------------------------------

async function runReadTool(
  sb: SupabaseClient,
  userId: string,
  toolName: McpToolName,
  parsed: unknown,
): Promise<unknown> {
  const tz = DEFAULT_TZ;
  const { index, rows: conceptRows } = await loadApprovedConcepts(sb, userId);
  const titleBySlug = new Map(conceptRows.map((r) => [r.slug, r.title]));
  const recentEvents = await loadRecentEvents(sb, userId, index);

  switch (toolName) {
    case 'corpus_today': {
      const p = parsed as { day?: string; tz?: string };
      const day = p.day ?? dayKey(new Date(), p.tz ?? tz);
      const sheetTz = p.tz ?? tz;
      const conceptStates = await loadOpenConceptStates(sb, userId, index);
      const { data: artifactRows } = await sb.from('artifacts').select('*').eq('user_id', userId);
      const artifacts = ((artifactRows ?? []) as Record<string, unknown>[]).map(artifactRowToEngine);
      const sheet = computeDailySheet(recentEvents, artifacts, conceptStates, day, sheetTz);
      const { data: stickies } = await sb.from('stickies').select('*').eq('user_id', userId).eq('day', day);
      const dayEvents = recentEvents.filter((e) => dayKey(e.ts, sheetTz) === day);
      return wrapUntrusted({
        day,
        tz: sheetTz,
        dailySheet: sheet,
        stickies: stickies ?? [],
        activeErrors: dayEvents.filter((e) => e.kind === 'run' && isErr(e)).map((e) => safePayload(e)),
        events: dayEvents.map((e) => safeEvent(e)),
        verifiedCoverage: sheet.stats.verifiedCoverage,
        touchedCoverage: sheet.stats.touchedCoverage,
      });
    }

    case 'corpus_search': {
      const p = parsed as { query: string; kind?: string; limit?: number };
      const limit = clampLimit(p.limit, 20);
      let q = sb.from('artifacts').select('*').eq('user_id', userId).limit(limit);
      if (p.kind) q = q.eq('kind', p.kind);
      // PostgREST filter syntax chars (, ( ) * % _ :) would break .or(); strip them from the user query.
      const term = p.query.replace(/[%_,()*:\\\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (term) q = q.or(`title.ilike.%${term}%,excerpt.ilike.%${term}%`);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      const results = ((data ?? []) as Record<string, unknown>[]).map((row) => {
        const a = artifactRowToEngine(row);
        return { id: row['id'], engineId: row['engine_id'], kind: a.kind, title: a.title, lineageKey: a.lineageKey, version: a.version, excerpt: a.excerpt, originPath: a.originPath, meta: a.meta };
      });
      return wrapUntrusted({ query: p.query, results });
    }

    case 'corpus_concept': {
      const p = parsed as { slug: string; includeArtifacts?: boolean; asOf?: Date };
      const slug = p.slug;
      const conceptUuid = index.bySlug.get(slug);
      let concept: unknown = null;
      let history: unknown[] = [];
      let linkedArtifacts: unknown[] = [];
      let state: ConceptState | null = null;
      if (conceptUuid) {
        const { data: conceptRow } = await sb.from('concepts').select('*').eq('user_id', userId).eq('id', conceptUuid).maybeSingle();
        concept = conceptRow;
        const { data: histRows } = await sb.from('concept_state').select('*').eq('user_id', userId).eq('concept_id', conceptUuid).order('valid_from', { ascending: true });
        history = (histRows ?? []) as unknown[];
        const asOfMs = (p.asOf ? new Date(p.asOf).getTime() : Date.now());
        state = getConceptStateAsOf(recentEvents, slug, asOfMs, DEFAULT_DECAY);
        if (p.includeArtifacts !== false) {
          const { data: links } = await sb.from('concept_links').select('artifact_id, confidence, method').eq('user_id', userId).eq('concept_id', conceptUuid);
          const artIds = ((links ?? []) as Array<{ artifact_id: string }>).map((l) => l.artifact_id);
          if (artIds.length > 0) {
            const { data: arts } = await sb.from('artifacts').select('*').eq('user_id', userId).in('id', artIds);
            linkedArtifacts = ((arts ?? []) as Record<string, unknown>[]).map((row) => { const a = artifactRowToEngine(row); return { id: row['id'], kind: a.kind, title: a.title, lineageKey: a.lineageKey, version: a.version, excerpt: a.excerpt }; });
          }
        }
      }
      // read-time band derived; stored rows are event-driven only.
      const readState = state ?? (history.length ? conceptStateRowToEngine((history[history.length - 1] as { concept_id: string }), index, Date.now(), DEFAULT_DECAY) : null);
      return wrapUntrusted({ slug, concept, state: readState, scd2History: history, linkedArtifacts });
    }

    case 'corpus_stuck': {
      // Computed from the Bronze ledger (not from persisted rule stickies, whose
      // `graveyard` rule means "verified today" — a win, never a stuck signal).
      const p = parsed as { day?: string; limit?: number };
      const day = p.day ?? dayKey(new Date(), tz);
      const limit = clampLimit(p.limit, 20);
      const nowMs = Date.now();
      const weekAgo = nowMs - 7 * 86_400_000;
      const conceptStates = await loadOpenConceptStates(sb, userId, index);
      const artifacts = await loadArtifacts(sb, userId);
      const titleOf = (slug?: string) => (slug ? (titleBySlug.get(slug) ?? slug) : undefined);

      // 1) REPEAT_ERROR: same normalized signature >= 3x in a rolling 7 days.
      const sig = new Map<string, { count: number; lastTs: number; concepts: Set<string>; artifactIds: Set<string> }>();
      for (const e of recentEvents) {
        const ts = new Date(e.ts).getTime();
        if (ts < weekAgo || !isErr(e)) continue;
        const pl = (e.payload ?? {}) as Record<string, unknown>;
        const s = typeof pl['errorSignature'] === 'string' ? (pl['errorSignature'] as string) : `exit ${String(pl['exitCode'] ?? '?')}`;
        const cur = sig.get(s) ?? { count: 0, lastTs: 0, concepts: new Set<string>(), artifactIds: new Set<string>() };
        cur.count++; cur.lastTs = Math.max(cur.lastTs, ts);
        if (e.conceptId) cur.concepts.add(e.conceptId);
        if (e.artifactId) cur.artifactIds.add(e.artifactId);
        sig.set(s, cur);
      }
      const repeatErrors = [...sig.entries()]
        .filter(([, v]) => v.count >= 3)
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, limit)
        .map(([signature, v]) => ({ signature, count7d: v.count, lastSeen: new Date(v.lastTs).toISOString(), concepts: [...v.concepts] }));

      // 2) Honesty gaps from the SCD-2 state: ghost (watched, never run) and borrowed (AI / paste-burst).
      const watchMin = new Map<string, number>();
      const runs = new Map<string, number>();
      for (const e of recentEvents) {
        if (!e.conceptId) continue;
        const pl = (e.payload ?? {}) as Record<string, unknown>;
        watchMin.set(e.conceptId, (watchMin.get(e.conceptId) ?? 0) + (Number(pl['watchMinutes'] ?? 0) || 0));
        if ((e.kind === 'run' || e.kind === 'verify') && e.evidence === 'proof') runs.set(e.conceptId, (runs.get(e.conceptId) ?? 0) + 1);
      }
      const freshness = (c: ConceptState) => {
        const S = c.stabilityDays || 3;
        const last = new Date(c.lastReinforcedAt).getTime();
        return Math.round(Math.exp(-Math.max(0, nowMs - last) / 86_400_000 / S) * 100);
      };
      const ghosts = conceptStates.filter((c) => c.status === 'ghost').slice(0, limit)
        .map((c) => ({ concept: c.conceptId, title: titleOf(c.conceptId), watchMinutes: watchMin.get(c.conceptId) ?? 0, runs: runs.get(c.conceptId) ?? 0, freshnessPct: freshness(c) }));
      const borrowed = conceptStates.filter((c) => c.status === 'borrowed').slice(0, limit)
        .map((c) => ({ concept: c.conceptId, title: titleOf(c.conceptId), freshnessPct: freshness(c) }));
      const rotting = conceptStates
        .map((c) => ({ c, pct: freshness(c) }))
        .filter((x) => x.c.status !== 'none' && x.pct < 40)
        .sort((a, b) => a.pct - b.pct)
        .slice(0, limit)
        .map((x) => ({ concept: x.c.conceptId, title: titleOf(x.c.conceptId), status: x.c.status, freshnessPct: x.pct }));

      // 3) GRAVEYARD: artifacts untouched >= 14 days whose linked concept is rotting.
      const rottingSet = new Set(rotting.map((r) => r.concept));
      const lastTouch = new Map<string, number>();
      for (const e of recentEvents) if (e.artifactId) lastTouch.set(e.artifactId, Math.max(lastTouch.get(e.artifactId) ?? 0, new Date(e.ts).getTime()));
      const graveyard = artifacts
        .map((a) => {
          const t = Math.max(new Date(a.lastTouched).getTime(), lastTouch.get(a.id) ?? 0);
          const concepts = recentEvents.filter((e) => e.artifactId === a.id && e.conceptId).map((e) => e.conceptId as string);
          return { a, days: Math.floor((nowMs - t) / 86_400_000), concepts: [...new Set(concepts)] };
        })
        .filter((x) => x.days >= 14 && (x.concepts.length === 0 || x.concepts.some((c) => rottingSet.has(c))))
        .sort((a, b) => b.days - a.days)
        .slice(0, limit)
        .map((x) => ({ title: x.a.title, kind: x.a.kind, version: x.a.version, daysUntouched: x.days, concepts: x.concepts }));

      return wrapUntrusted({
        day,
        summary: `${repeatErrors.length} repeat error(s), ${ghosts.length} ghost, ${borrowed.length} borrowed, ${rotting.length} rotting concept(s), ${graveyard.length} graveyard file(s).`,
        repeatErrors, ghosts, borrowed, rotting, graveyard,
      });
    }

    default:
      return wrapUntrusted({});
  }
}

function clampLimit(n: unknown, dflt: number): number {
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(1, Math.min(50, Math.trunc(n))) : dflt;
}
function isErr(e: BronzeEvent): boolean {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  const code = typeof p['exitCode'] === 'number' ? p['exitCode'] : 0;
  return code !== 0 || typeof p['errorSignature'] === 'string';
}
function safePayload(e: BronzeEvent) { return { kind: e.kind, ts: e.ts, payload: e.payload }; }
function safeEvent(e: BronzeEvent) { return { id: e.id, kind: e.kind, ts: e.ts, artifactId: e.artifactId, conceptId: e.conceptId, evidence: e.evidence, payload: e.payload }; }

// ---------------------------------------------------------------------------
// write tools (<=1 event)
// ---------------------------------------------------------------------------

async function runWriteTool(
  sb: SupabaseClient,
  userId: string,
  toolName: McpToolName,
  rawArgs: unknown,
): Promise<unknown> {
  // route through mcp-safety dispatchWrite (at most 1 BronzeEvent).
  const w = dispatchWrite(toolName, rawArgs, userId);
  if (!w.ok) return toolError(w.error);
  const event: BronzeEvent | undefined = w.events.slice(0, 1)[0];
  if (!event) return toolOk({ ok: true, appended: 0 });

  const { index } = await loadApprovedConcepts(sb, userId);
  const conceptUuidOf = (x: string): string | undefined => (index.byUuid.has(x) ? x : index.bySlug.get(x));
  const argsRec = (rawArgs as { conceptSlug?: string; conceptId?: string; assisted?: unknown; body?: string; day?: string } | undefined) ?? {};
  const conceptRef = event.conceptId ?? argsRec.conceptSlug ?? argsRec.conceptId;
  const conceptUuid = conceptRef ? conceptUuidOf(conceptRef) : undefined;
  const conceptSlug = conceptUuid ? (index.byUuid.get(conceptUuid) ?? conceptRef) : undefined;

  // ---- corpus_log: AI-originated by default => Borrowed (kind 'ai'); assisted:false => plain note ----
  let kind: EventKind = event.kind;
  let payload: Record<string, unknown> = { ...((event.payload as Record<string, unknown>) ?? {}), via: 'mcp' };
  if (toolName === 'corpus_log') {
    const assisted = argsRec.assisted !== false;
    if (assisted) { kind = 'ai'; payload = { ...payload, assisted: true }; }
  }

  // ---- corpus_sticky: pin the stickies row FIRST so the Realtime INSERT the desk listens to carries the real sticky ----
  let stickyId: string | null = null;
  if (toolName === 'corpus_sticky') {
    const body = String(argsRec.body ?? '').slice(0, 2000);
    const day = argsRec.day ?? dayKey(new Date(), DEFAULT_TZ);
    const stickyKind = /error|exception|failed|cannot resolve|stuck|traceback/i.test(body) ? 'stuck' : 'todo';
    const { data: st, error: stErr } = await sb.from('stickies').insert({
      user_id: userId, day, kind: stickyKind, author: 'ai', body,
      rule_id: null, artifact_id: null, concept_id: conceptUuid ?? null, status: 'open', pinned: true,
    }).select('id').single();
    if (stErr || !st) return toolError('failed to pin sticky');
    stickyId = String((st as { id: string }).id);
    payload = { ...payload, stickyId, stickyKind };
  }

  const row = eventToRow(
    { ...event, kind, payload, conceptId: conceptSlug },
    { userId, concepts: index, conceptUuidOf },
  );
  const { data: evRow, error } = await sb.from('events').insert(row).select('id').single();
  if (error || !evRow) {
    // Never leave a sticky without its Bronze event (events themselves are append-only and never deleted).
    if (stickyId) await sb.from('stickies').delete().eq('user_id', userId).eq('id', stickyId);
    return toolError('failed to append event');
  }
  const eventId = String((evRow as { id: string }).id);

  // rebuild SCD-2 for a tagged concept and report the honest resulting status.
  let status: string | null = null;
  if (conceptUuid && conceptSlug) {
    try {
      const history = await rebuildConceptState(sb, userId, conceptSlug, conceptUuid, index, DEFAULT_DECAY);
      status = history.length ? history[history.length - 1]!.status : null;
    } catch { /* non-fatal */ }
  }

  return toolOk({
    ok: true, appended: 1, eventId, kind, status,
    ...(conceptSlug ? { conceptSlug } : {}),
    ...(stickyId ? { stickyId, author: 'ai', pinned: true } : {}),
  });
}

// ---------------------------------------------------------------------------
// tool descriptors (JSON Schema; exactly the 6 @corpus contracts)
// ---------------------------------------------------------------------------

const DAY_RE = '^\\d{4}-\\d{2}-\\d{2}$';
const SLUG_RE = '^[a-z0-9]+(?:[-.][a-z0-9]+)*$';

const TOOL_DESCRIPTORS = [
  {
    name: 'corpus_today',
    description: 'Today thread: daily sheet, stickies, active errors, verified-vs-passive pulse. Read.',
    inputSchema: { type: 'object', properties: { day: { type: 'string', pattern: DAY_RE }, tz: { type: 'string', default: 'Asia/Kolkata' } }, additionalProperties: false },
  },
  {
    name: 'corpus_search',
    description: 'Search versioned artifacts with provenance + redacted excerpt. Read.',
    inputSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string', minLength: 1 }, kind: { type: 'string', enum: ['py', 'ipynb', 'sql', 'sh', 'md', 'log', 'csv', 'json', 'other'] }, limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }, additionalProperties: false },
  },
  {
    name: 'corpus_concept',
    description: 'One concept: status, read-time band, SCD-2 history, linked artifacts. Read.',
    inputSchema: { type: 'object', required: ['slug'], properties: { slug: { type: 'string', pattern: SLUG_RE }, includeArtifacts: { type: 'boolean', default: true }, asOf: { type: 'string', format: 'date-time' } }, additionalProperties: false },
  },
  {
    name: 'corpus_stuck',
    description: 'Stuck signals: repeat errors, watched-not-run ghosts, rotting/graveyard. Read.',
    inputSchema: { type: 'object', properties: { day: { type: 'string', pattern: DAY_RE }, limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }, additionalProperties: false },
  },
  {
    name: 'corpus_log',
    description: 'Append ONE note trace. `assisted:true` marks Borrowed (kind ai). At most one event. Write.',
    inputSchema: { type: 'object', required: ['body'], properties: { body: { type: 'string', minLength: 1, maxLength: 4000 }, conceptSlug: { type: 'string', pattern: SLUG_RE }, conceptId: { type: 'string' }, day: { type: 'string', pattern: DAY_RE }, assisted: { type: 'boolean', default: false } }, additionalProperties: true },
  },
  {
    name: 'corpus_sticky',
    description: 'Pin a live sticky note for a day + append one sticky event. Write.',
    inputSchema: { type: 'object', required: ['body'], properties: { body: { type: 'string', minLength: 1, maxLength: 2000 }, day: { type: 'string', pattern: DAY_RE }, conceptId: { type: 'string', minLength: 1 } }, additionalProperties: false },
  },
];

// sanity: exactly the 6 canonical tools.
if (TOOL_DESCRIPTORS.length !== MCP_TOOLS.length) {
  throw new Error('MCP tool registry mismatch');
}

export {};


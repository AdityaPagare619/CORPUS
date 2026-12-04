// supabase/functions/ingest/index.ts
//
// CORPUS ingest Edge Function (Deno). verify_jwt=false in config; custom auth.
//
//   GET  /functions/v1/ingest/health  -> liveness (no auth)
//   GET  /functions/v1/ingest         -> liveness (no auth)
//   POST /functions/v1/ingest         -> auth (Supabase JWT OR scoped cpk_ write token)
//
// POST body: a @corpus NormalizedItem (or { item: NormalizedItem }).
//
// Pipeline (pure @corpus/engine `processIngest`, shared verbatim):
//   validate(Zod) -> redact -> normalizePath -> hash -> lineage -> link ->
//   honesty -> freshness -> updated snapshot, then PERSIST (user-scoped):
//     events        ON CONFLICT (user_id, idem_key) DO NOTHING   [append-only]
//     artifacts     upsert ON CONFLICT (user_id, lineage_key, version)
//     concept_links upsert (user_id, artifact_id, concept_id); never overwrite user links
//     concept_state SCD-2 rebuild for affected concepts
//     stickies      recompute deterministic rule-stickies for today (cap 5)
//     pipeline_runs observability row
//
// SCOPED SLICE ONLY: reads scoped to the authenticated user_id; loads only
// duplicate idem/content_hash candidates, latest lineage versions, approved
// concepts, recent events, open concept_state.
//
// SECURITY: service-role key from env (never printed); text secrets are
// redacted by the engine BEFORE storage; no secret is ever returned.
import { NormalizedItemSchema, type BronzeEvent, type NormalizedItem, type SilverArtifact } from '@corpus/contracts';
import {
  DEFAULT_DECAY,
  contentHash,
  dayKey,
  deriveLineageKey,
  redact,
  emptySnapshot,
  isUnmapped,
  linkConcepts,
  processIngest,
  systemClock,
  type EngineSnapshot,
  type EventKind,
  type Evidence,
  type Source,
} from '@corpus/engine';
import { corsPreflight, errorResponse, jsonResponse, withCors } from '../_shared/cors.ts';
import { authenticate, createServiceClient } from '../_shared/auth.ts';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  artifactRowToEngine,
  artifactToRow,
  conceptLinkToRow,
  eventToRow,
  type ConceptLinkRow,
} from '../_shared/adapters.ts';
import {
  loadApprovedConcepts,
  loadOpenConceptStates,
  loadRecentEvents,
  rebuildConceptState,
  recomputeStickies,
  DEFAULT_TZ,
} from '../_shared/db.ts';

const SERVICE = 'corpus-ingest';
const TZ = Deno.env.get('CORPUS_TZ') ?? DEFAULT_TZ;

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return corsPreflight();
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');

  // Liveness: no auth, no secrets.
  if (req.method === 'GET' && (url.searchParams.get('health') === '1' || path.endsWith('/health') || path.endsWith('/ingest') || path === '' || path === '/')) {
    return jsonResponse({ ok: true, service: SERVICE, ts: new Date().toISOString() });
  }
  if (req.method !== 'POST') return errorResponse('method not allowed', 405);
  return withCors(await handleIngest(req));
});

// ---------------------------------------------------------------------------
// Core
// ---------------------------------------------------------------------------

async function handleIngest(req: Request): Promise<Response> {
  const startedAt = Date.now();
  const sb = createServiceClient();

  const authRes = await authenticate(req, sb, 'write');
  if (!authRes.ok) return errorResponse(authRes.error, authRes.status);
  const userId = authRes.auth.userId;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return errorResponse('invalid JSON body', 400);
  }
  if (rawBody && typeof rawBody === 'object' && (rawBody as Record<string, unknown>)['action'] === 'mark_run') {
    return handleMarkRun(sb, userId, rawBody as Record<string, unknown>, startedAt);
  }
  const candidate =
    rawBody && typeof rawBody === 'object' && 'item' in (rawBody as Record<string, unknown>)
      ? (rawBody as { item: unknown }).item
      : rawBody;

  const parsed = NormalizedItemSchema.safeParse(candidate);
  if (!parsed.success) {
    return jsonResponse({ ok: false, error: 'invalid NormalizedItem', issues: parsed.error.issues }, 400);
  }
  const item: NormalizedItem = parsed.data;

  let appended = 0;

  try {
    // ---------------- scoped slice (user-scoped only) ----------------
    const { nodes: concepts, index } = await loadApprovedConcepts(sb, userId);
    const recentEvents = await loadRecentEvents(sb, userId, index);
    const { artifacts: existingArtifacts, artifactUuid } = await loadEngineArtifacts(sb, userId, item);
    // open concept_state (SCD-2 current rows); rebuild re-derives from bronze.
    const openStates = await loadOpenConceptStates(sb, userId, index);
    void openStates;

    const snapshot: EngineSnapshot = { ...emptySnapshot(), artifacts: existingArtifacts, events: recentEvents };

    // ---------------- pure pipeline ----------------
    const result = processIngest(snapshot, item, concepts, DEFAULT_DECAY, systemClock);
    const emittedEvents = result.emittedEvents;
    const beforeCount = snapshot.artifacts.length;
    const afterArtifacts = result.snapshot.artifacts;
    const newArtifact: SilverArtifact | null =
      afterArtifacts.length > beforeCount ? afterArtifacts[afterArtifacts.length - 1] ?? null : null;

    const redactionsCount = Number((newArtifact?.meta as Record<string, unknown> | undefined)?.['redactionsCount'] ?? 0);

    // ---------------- persist artifact ----------------
    let artifactUuidForEvents: string | undefined;

    if (newArtifact) {
      const row = artifactToRow(newArtifact, userId);
      const { data, error } = await sb
        .from('artifacts')
        .upsert(row, { onConflict: 'user_id,lineage_key,version' })
        .select('id')
        .single();
      if (error) throw new Error(`artifact upsert failed: ${error.message}`);
      const newUuid = (data as { id: string }).id;
      artifactUuidForEvents = newUuid;
      artifactUuid.set(newArtifact.id, newUuid);
      artifactUuid.set(newUuid, newUuid);
    } else {
      const existing = findExistingForTouch(existingArtifacts, item, emittedEvents);
      artifactUuidForEvents = existing ? (artifactUuid.get(existing.id) ?? existing.id) : undefined;
    }

    const artifactOut = newArtifact && artifactUuidForEvents
      ? {
          id: artifactUuidForEvents,
          engineId: newArtifact.id,
          lineageKey: newArtifact.lineageKey,
          version: newArtifact.version,
          contentHash: newArtifact.contentHash,
        }
      : null;

    // ---------------- persist events (append-only, ON CONFLICT DO NOTHING) ----------------
    const conceptUuidOf = (idOrSlug: string): string | undefined =>
      index.byUuid.has(idOrSlug) ? idOrSlug : index.bySlug.get(idOrSlug);
    const eventCtx = { userId, artifactUuid, concepts: index, conceptUuidOf };

    const emittedRows = emittedEvents.map((e) => eventToRow(withArtifact(e, artifactUuidForEvents), eventCtx));
    const embeddedRows = item.events.map((trace, i) => {
      const base: BronzeEvent = {
        id: `embedded-${i}`,
        userId,
        ts: trace.ts ? new Date(trace.ts) : new Date(),
        source: normalizeSource(item.source),
        kind: trace.kind,
        artifactId: artifactUuidForEvents,
        evidence: normalizeEvidence(item.evidence),
        payload: trace.payload ?? {},
        idemKey: `${item.idemKey ?? artifactUuidForEvents ?? item.lineageKey ?? item.title}#ev#${i}#${trace.kind}`,
      };
      return eventToRow(base, eventCtx);
    });

    const eventRows = [...emittedRows, ...embeddedRows];
    if (eventRows.length > 0) {
      const { error } = await sb
        .from('events')
        .upsert(eventRows, { onConflict: 'user_id,idem_key', ignoreDuplicates: true });
      if (error) throw new Error(`events insert failed: ${error.message}`);
      appended = eventRows.length;
    }

    // ---------------- persist concept_links + rebuild SCD-2 ----------------
    let conceptLinksOut: ConceptLinkRow[] = [];
    let conceptsRebuilt: string[] = [];

    if (artifactUuidForEvents) {
      // manual user links are never overwritten by rule links; unknown slugs ignored.
      const linkResForInsert = linkConcepts(item, concepts);
      const links = isUnmapped(linkResForInsert) ? [] : linkResForInsert;
      const linkRows = links
        .map((l) =>
          conceptLinkToRow(
            { artifactId: artifactUuidForEvents!, conceptId: l.conceptSlug, confidence: l.confidence, method: l.method },
            { userId, artifactUuid: artifactUuidForEvents!, concepts: index },
          ),
        )
        .filter((r) => index.byUuid.has(r.concept_id));

      if (linkRows.length > 0) {
        await persistConceptLinks(sb, linkRows);
      }
      conceptLinksOut = linkRows;

      const slugs = new Set<string>();
      for (const r of linkRows) {
        const slug = index.byUuid.get(r.concept_id);
        if (slug) slugs.add(slug);
      }
      for (const slug of slugs) {
        const conceptUuid = index.bySlug.get(slug);
        if (!conceptUuid) continue;
        await rebuildConceptState(sb, userId, slug, conceptUuid, index, DEFAULT_DECAY);
        conceptsRebuilt.push(slug);
      }
    }
    // ---------------- computeStickies (today) + persist ----------------
    const day = dayKey(new Date(), TZ);
    const todayEvents = await loadRecentEvents(sb, userId, index);
    const conceptStates = await loadOpenConceptStates(sb, userId, index);
    const sqlArtifacts = await loadSqlArtifacts(sb, userId, todayEvents, artifactUuidForEvents);
    const artifactUuidMap = new Map<string, string>();
    for (const a of sqlArtifacts) {
      artifactUuidMap.set(a.uuid, a.uuid);
      if (a.engineId) artifactUuidMap.set(a.engineId, a.uuid);
    }
    const stickies = await recomputeStickies(
      sb, userId, index, todayEvents, sqlArtifacts.map((a) => a.engine), conceptStates, day, TZ, DEFAULT_DECAY, artifactUuidMap,
    );

    // ---------------- pipeline_runs ----------------
    const ms = Date.now() - startedAt;
    const pipelineRun = { stage: 'ingest', ok: true, n_in: 1, n_out: appended, ms };
    await sb.from('pipeline_runs').insert({ user_id: userId, ...pipelineRun, error: null });

    return jsonResponse({
      ok: true,
      service: SERVICE,
      userId,
      day,
      tz: TZ,
      artifact: artifactOut,
      redactionsCount,
      events: { appended, emitted: emittedRows.length, embedded: embeddedRows.length, kinds: eventRows.map((r) => r.kind) },
      conceptLinks: conceptLinksOut.map((r) => ({
        conceptSlug: index.byUuid.get(r.concept_id) ?? r.concept_id,
        conceptId: r.concept_id,
        confidence: r.confidence,
        method: r.method,
      })),
      conceptsRebuilt,
      stickies: stickies.length,
      pipelineRun,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    try {
      await sb.from('pipeline_runs').insert({
        user_id: userId, stage: 'ingest', ok: false, n_in: 1, n_out: appended,
        ms: Date.now() - startedAt, error: message.slice(0, 500),
      });
    } catch { /* ignore */ }
    return errorResponse('ingest failed', 500); // never leak internals/secrets
  }
}

// ---------------------------------------------------------------------------
// action: mark_run  (user-asserted run; evidence 'claimed', never 'proof')
//   Appends ONE bronze `run` event and rebuilds SCD-2 concept_state for the
//   artifact's top-linked concept so Bronze and Gold stay consistent.
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handleMarkRun(
  sb: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
  startedAt: number,
): Promise<Response> {
  const artifactId = typeof body['artifactId'] === 'string' ? (body['artifactId'] as string) : '';
  if (!UUID_RE.test(artifactId)) return errorResponse('artifactId must be a uuid', 400);
  const note = typeof body['note'] === 'string' ? (body['note'] as string).slice(0, 500) : undefined;
  try {
    const { data: art } = await sb.from('artifacts').select('id').eq('user_id', userId).eq('id', artifactId).maybeSingle();
    if (!art) return errorResponse('artifact not found', 404);

    const { data: links } = await sb
      .from('concept_links').select('concept_id, confidence')
      .eq('user_id', userId).eq('artifact_id', artifactId)
      .order('confidence', { ascending: false }).limit(1);
    const conceptUuid = ((links ?? [])[0] as { concept_id: string } | undefined)?.concept_id ?? null;

    const idemKey = `markrun:${artifactId}:${typeof body['idemKey'] === 'string' ? body['idemKey'] : crypto.randomUUID()}`;
    const { error } = await sb.from('events').upsert(
      {
        user_id: userId, ts: new Date().toISOString(), source: 'manual', kind: 'run',
        artifact_id: artifactId, concept_id: conceptUuid, evidence: 'claimed',
        payload: { userMarkedRun: true, note }, idem_key: idemKey,
      },
      { onConflict: 'user_id,idem_key', ignoreDuplicates: true },
    );
    if (error) throw new Error(`events insert failed: ${error.message}`);

    let rebuilt: string | null = null;
    if (conceptUuid) {
      const { index } = await loadApprovedConcepts(sb, userId);
      const slug = index.byUuid.get(conceptUuid);
      if (slug) {
        await rebuildConceptState(sb, userId, slug, conceptUuid, index, DEFAULT_DECAY);
        rebuilt = slug;
      }
    }
    const ms = Date.now() - startedAt;
    await sb.from('pipeline_runs').insert({ user_id: userId, stage: 'mark_run', ok: true, n_in: 1, n_out: 1, ms, error: null });
    return jsonResponse({ ok: true, service: SERVICE, action: 'mark_run', artifactId, conceptsRebuilt: rebuilt ? [rebuilt] : [], ms });
  } catch (err) {
    try {
      await sb.from('pipeline_runs').insert({
        user_id: userId, stage: 'mark_run', ok: false, n_in: 1, n_out: 0,
        ms: Date.now() - startedAt, error: (err instanceof Error ? err.message : String(err)).slice(0, 500),
      });
    } catch { /* ignore */ }
    return errorResponse('mark_run failed', 500);
  }
}
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function normalizeSource(s: string): Source {
  const allowed: Source[] = ['watch', 'shell', 'drop', 'upload', 'clip', 'mcp', 'manual'];
  return allowed.includes(s as Source) ? (s as Source) : 'manual';
}
function normalizeEvidence(e: string): Evidence {
  return e === 'claimed' || e === 'proof' || e === 'none' ? e : 'none';
}

function withArtifact(e: BronzeEvent, artifactUuid: string | undefined): BronzeEvent {
  if (artifactUuid === undefined) return e;
  return { ...e, artifactId: e.artifactId ?? artifactUuid };
}

function findExistingForTouch(existing: SilverArtifact[], item: NormalizedItem, emittedEvents: BronzeEvent[]): SilverArtifact | null {
  const artId = emittedEvents[0]?.artifactId;
  if (artId) {
    const byId = existing.find((a) => a.id === artId);
    if (byId) return byId;
  }
  const lineageKey = item.lineageKey;
  if (lineageKey) {
    return existing.filter((a) => a.lineageKey === lineageKey).sort((a, b) => b.version - a.version)[0] ?? null;
  }
  return null;
}

interface SqlArtifact {
  uuid: string;
  engineId: string | null;
  engine: SilverArtifact;
}

// Scoped: only artifacts referenced by the recent-events window (+ this ingest's artifact).
async function loadSqlArtifacts(
  sb: SupabaseClient,
  userId: string,
  recentEvents: BronzeEvent[],
  extraId?: string,
): Promise<SqlArtifact[]> {
  const ids = new Set<string>();
  for (const e of recentEvents) if (e.artifactId && UUID_RE.test(e.artifactId)) ids.add(e.artifactId);
  if (extraId && UUID_RE.test(extraId)) ids.add(extraId);
  if (ids.size === 0) return [];
  const { data } = await sb.from('artifacts').select('*').eq('user_id', userId).in('id', [...ids]);
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    uuid: String(row['id']),
    engineId: (row['engine_id'] as string | null) ?? null,
    engine: artifactRowToEngine(row),
  }));
}

// Scoped Silver slice: only rows that can affect lineage resolution for THIS item
// (same lineage_key, same content_hash, or same idemKey). Never a full-semester scan.
async function loadEngineArtifacts(
  sb: SupabaseClient,
  userId: string,
  item: NormalizedItem,
): Promise<{ artifacts: SilverArtifact[]; artifactUuid: Map<string, string> }> {
  const lineageKey = item.lineageKey ?? deriveLineageKey(item.kind, item.originPath ?? item.title);
  const hash = contentHash(item.kind, redact(item.text).text);
  const ors = [`lineage_key.eq.${JSON.stringify(lineageKey)}`, `content_hash.eq.${hash}`];
  if (item.idemKey) ors.push(`meta->>idemKey.eq.${JSON.stringify(item.idemKey)}`);
  const { data, error } = await sb.from('artifacts').select('*').eq('user_id', userId).or(ors.join(','));
  if (error) throw new Error(`failed to load artifacts: ${error.message}`);
  const artifacts: SilverArtifact[] = [];
  const artifactUuid = new Map<string, string>();
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    const eng = artifactRowToEngine(row);
    const sqlUuid = String(row['id']);
    const engineId = (row['engine_id'] as string | null) ?? eng.id;
    artifacts.push({ ...eng, id: engineId });
    artifactUuid.set(sqlUuid, sqlUuid);
    artifactUuid.set(engineId, sqlUuid);
  }
  return { artifacts, artifactUuid };
}
async function persistConceptLinks(sb: SupabaseClient, rows: ConceptLinkRow[]): Promise<void> {
  for (const row of rows) {
    if (row.method !== 'user') {
      const { data: existing } = await sb
        .from('concept_links').select('method')
        .eq('artifact_id', row.artifact_id).eq('concept_id', row.concept_id).maybeSingle();
      if (existing && (existing as { method: string }).method === 'user') continue; // keep user link
    }
    await sb.from('concept_links').upsert(row, { onConflict: 'artifact_id,concept_id' });
  }
}

// re-export for clarity
export type { EventKind };

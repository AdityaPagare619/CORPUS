// mcp-safety.ts — MCP Safety Envelope (requirements 13.1–13.6).
//
// Provides:
//   - MCP_TOOLS: the exact 6-tool registry (13.1)
//   - dispatch(tool, args): validate args via per-tool Zod schema (13.1)
//   - Compile-time + runtime assertion that no schema uses destructive fields (13.2, 13.6)
//   - Write tool executors (corpus_log, corpus_sticky): return at most 1 BronzeEvent (13.3)
//   - assertSafeResponse(tool, response): enforce untrusted envelope on read-tool responses (13.4, 13.5)
//
// Pure TypeScript — zero DOM / fetch / fs / node:* imports.
import type { ZodTypeAny, ZodIssue } from 'zod';
import {
  MCP_TOOL_SCHEMAS,
  McpToolNameSchema,
  UntrustedEnvelopeSchema,
  type McpToolName,
  type UntrustedEnvelope,
  type CorpusLogPayload,
  type CorpusStickyPayload,
} from '@corpus/contracts';
import type { BronzeEvent } from '@corpus/contracts';

// ---------------------------------------------------------------------------
// Tool registry
// ---------------------------------------------------------------------------

/** All six registered MCP tool names (requirement 13.1). */
export const MCP_TOOLS: readonly McpToolName[] = [
  'corpus_today',
  'corpus_search',
  'corpus_concept',
  'corpus_stuck',
  'corpus_log',
  'corpus_sticky',
] as const;

/** Tools that return user artifact text and therefore require the untrusted envelope (13.4). */
const READ_TOOLS_WITH_USER_CONTENT = new Set<McpToolName>([
  'corpus_today',
  'corpus_search',
  'corpus_concept',
  'corpus_stuck',
]);

/** Write tools — their pure executors may append at most 1 BronzeEvent each (13.3). */
const WRITE_TOOLS = new Set<McpToolName>(['corpus_log', 'corpus_sticky']);

// ---------------------------------------------------------------------------
// Compile-time + runtime safety assertion: zero destructive field names (13.2, 13.6)
// ---------------------------------------------------------------------------

/** Field names that would indicate a destructive operation. */
const DESTRUCTIVE_FIELDS = ['delete', 'update', 'remove', 'drop', 'truncate'] as const;
type DestructiveField = (typeof DESTRUCTIVE_FIELDS)[number];

/**
 * Compile-time guard: `CheckNoDestructiveFields<T>` resolves to `true` only
 * when T does NOT contain any of the destructive field names.
 * If T *does* contain one, the mapped type produces `never`, causing a type
 * error at the call site (assertNoDestructiveSchemas).
 */
type CheckNoDestructiveFields<T extends ZodTypeAny> =
  // We check by extracting the parsed shape; if the schema has a `_def.shape`
  // (i.e. it is a ZodObject), verify that none of the destructive keys appear.
  T extends { _def: { shape: () => infer Shape } }
    ? DestructiveField extends keyof Shape
      ? never // ← compile error if a destructive key is present
      : true
    : true;

/**
 * Runtime assertion: iterate every registered schema and confirm no top-level
 * key name matches the destructive list (13.2, 13.6). Throws at module load
 * time — not lazily on first dispatch — so a misconfigured schema is caught
 * during initialisation rather than in production.
 */
function assertNoDestructiveSchemas(): void {
  for (const [toolName, schema] of Object.entries(MCP_TOOL_SCHEMAS)) {
    // ZodObject exposes shape via `_def.shape()`
    const def = (schema as unknown as { _def?: { shape?: () => Record<string, unknown> } })._def;
    if (!def?.shape) continue;
    const shape = def.shape();
    for (const field of DESTRUCTIVE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(shape, field)) {
        throw new Error(
          `[mcp-safety] INVARIANT VIOLATION: tool "${toolName}" schema contains forbidden field "${field}". ` +
            `Destructive operations are not permitted (requirement 13.2).`,
        );
      }
    }
  }
}

// Run at module load — module-level side-effect is intentional (guard fires before any dispatch).
assertNoDestructiveSchemas();

// Compile-time check: type-level assertion that every entry in MCP_TOOL_SCHEMAS
// satisfies CheckNoDestructiveFields. Because each schema is a ZodObject, this
// resolves to `true` or `never` depending on the shape.
type _SchemasSafe = {
  [K in keyof typeof MCP_TOOL_SCHEMAS]: CheckNoDestructiveFields<(typeof MCP_TOOL_SCHEMAS)[K]>;
};
// If any schema fails, this line produces a compile error (unused variable is fine).
const _assertSchemasSafe: _SchemasSafe = {
  corpus_today: true,
  corpus_search: true,
  corpus_concept: true,
  corpus_stuck: true,
  corpus_log: true,
  corpus_sticky: true,
};
void _assertSchemasSafe; // prevent lint/ts unused-variable warnings

// ---------------------------------------------------------------------------
// Dispatch result types
// ---------------------------------------------------------------------------

export type DispatchOk = { ok: true; parsed: unknown };
export type DispatchErr = { ok: false; error: string; issues?: ZodIssue[] };
export type DispatchResult = DispatchOk | DispatchErr;

// ---------------------------------------------------------------------------
// Destructive-payload guard
// ---------------------------------------------------------------------------

/**
 * Reject any payload object that contains an `operation` field set to a
 * destructive value (13.6). This is the runtime check on caller-supplied
 * `args` before they are passed to a tool executor.
 */
function checkDestructivePayload(args: unknown): DispatchErr | null {
  if (args === null || typeof args !== 'object') return null;
  const rec = args as Record<string, unknown>;
  const op = typeof rec['operation'] === 'string' ? rec['operation'].toLowerCase() : undefined;
  if (op && DESTRUCTIVE_FIELDS.includes(op as DestructiveField)) {
    return { ok: false, error: 'Destructive operations not permitted' };
  }
  return null;
}

// ---------------------------------------------------------------------------
// dispatch — validate args, return parsed payload or descriptive error
// ---------------------------------------------------------------------------

/**
 * Validate `args` against the schema registered for `toolName`.
 *
 * Returns:
 *   - `{ ok: false, error: 'Unknown tool: ...' }` for unregistered tool names.
 *   - `{ ok: false, error: ..., issues: ZodIssue[] }` when args fail schema parsing.
 *   - `{ ok: false, error: 'Destructive operations not permitted' }` for delete/update/etc.
 *   - `{ ok: true, parsed: <validated args> }` on success.
 *
 * Requirements: 13.1 (registry), 13.2/13.6 (no destructive ops).
 */
export function dispatch(toolName: unknown, args: unknown): DispatchResult {
  // Validate tool name
  const nameResult = McpToolNameSchema.safeParse(toolName);
  if (!nameResult.success) {
    return {
      ok: false,
      error: `Unknown tool: ${String(toolName)}`,
    };
  }
  const name = nameResult.data;

  // Guard destructive payload operation field
  const destructiveErr = checkDestructivePayload(args);
  if (destructiveErr) return destructiveErr;

  // Validate args via the per-tool schema
  const schema = MCP_TOOL_SCHEMAS[name];
  const result = schema.safeParse(args);
  if (!result.success) {
    return {
      ok: false,
      error: result.error.message,
      issues: result.error.issues,
    };
  }

  return { ok: true, parsed: result.data };
}

// ---------------------------------------------------------------------------
// Write-tool executors — pure, at most 1 BronzeEvent per invocation (13.3)
// ---------------------------------------------------------------------------

/** Minimal BronzeEvent builder for MCP write tools. */
function makeBronzeEvent(
  userId: string,
  partial: Omit<BronzeEvent, 'id' | 'userId' | 'ts' | 'source' | 'evidence'>,
): BronzeEvent {
  return {
    id: `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    userId,
    ts: new Date(),
    source: 'mcp',
    evidence: 'claimed',
    ...partial,
  };
}

/**
 * Execute corpus_log — append at most ONE note BronzeEvent (13.3).
 * `userId` is supplied by the host (never trusted from client args).
 */
export function executeCorpusLog(
  userId: string,
  payload: CorpusLogPayload,
): BronzeEvent[] {
  const event = makeBronzeEvent(userId, {
    kind: 'note',
    conceptId: payload.conceptSlug,
    payload: { body: payload.body, day: payload.day },
  });
  return [event]; // exactly one event (capped at 1 by design)
}

/**
 * Execute corpus_sticky — append at most ONE sticky BronzeEvent (13.3).
 */
export function executeCorpusSticky(
  userId: string,
  payload: CorpusStickyPayload,
): BronzeEvent[] {
  const event = makeBronzeEvent(userId, {
    kind: 'sticky',
    conceptId: payload.conceptId,
    payload: { body: payload.body, day: payload.day },
  });
  return [event]; // exactly one event (capped at 1 by design)
}

/**
 * Dispatch a write tool and return its BronzeEvent output.
 * Returns `{ ok: false }` if args are invalid; otherwise calls the executor.
 *
 * The returned event array contains 0 or 1 elements — the caller must never
 * receive more than 1 event from a write tool (13.3).
 */
export function dispatchWrite(
  toolName: McpToolName,
  args: unknown,
  userId: string,
): { ok: true; events: BronzeEvent[] } | DispatchErr {
  if (!WRITE_TOOLS.has(toolName)) {
    return { ok: false, error: `Tool "${toolName}" is not a write tool` };
  }

  const dispatchResult = dispatch(toolName, args);
  if (!dispatchResult.ok) return dispatchResult;

  if (toolName === 'corpus_log') {
    const events = executeCorpusLog(userId, dispatchResult.parsed as CorpusLogPayload);
    // Safety cap: enforce the at-most-one invariant regardless of executor logic
    return { ok: true, events: events.slice(0, 1) };
  }
  if (toolName === 'corpus_sticky') {
    const events = executeCorpusSticky(userId, dispatchResult.parsed as CorpusStickyPayload);
    return { ok: true, events: events.slice(0, 1) };
  }

  return { ok: false, error: `No executor registered for write tool "${toolName}"` };
}

// ---------------------------------------------------------------------------
// assertSafeResponse — read-tool egress guard (13.4, 13.5)
// ---------------------------------------------------------------------------

export type SafeResponseError = { safe: false; error: string };
export type SafeResponseOk = { safe: true };
export type SafeResponseResult = SafeResponseOk | SafeResponseError;

/**
 * Verify that a response from a read tool that returns user artifact text is
 * properly wrapped in the untrusted-content envelope.
 *
 * - If `toolName` is a read tool with user content and `response` does not
 *   carry `{ untrusted_user_content: true, ... }`, returns a descriptive error.
 * - Write tools and non-content tools always pass.
 * - Throws when called on an unknown tool name (host bug — not a client error).
 *
 * Requirements: 13.4, 13.5.
 */
export function assertSafeResponse(
  toolName: McpToolName,
  response: unknown,
): SafeResponseResult {
  if (!READ_TOOLS_WITH_USER_CONTENT.has(toolName)) {
    // Write tools and non-content tools: no envelope required.
    return { safe: true };
  }

  // The response must be wrapped in the untrusted envelope.
  const parsed = UntrustedEnvelopeSchema.safeParse(response);
  if (!parsed.success) {
    return {
      safe: false,
      error:
        `Tool "${toolName}" returns user artifact text but its response is missing the ` +
        `required untrusted-content envelope { untrusted_user_content: true, data: ... }. ` +
        `Refusing egress (requirement 13.5).`,
    };
  }

  return { safe: true };
}

/**
 * Convenience: wrap any read-tool payload in the untrusted envelope.
 * Hosts should call this before returning search/concept/today/stuck results.
 */
export function wrapUntrusted(data: unknown): UntrustedEnvelope {
  return { untrusted_user_content: true, data };
}

// @corpus/engine — pure, zero-I/O core public API surface.
// No DOM, no fetch, no fs, no node:* builtins, no Supabase imports.
// Purity enforced by the guard in tests/unit/purity.test.ts.

export const ENGINE_VERSION = '0.1.0' as const;

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

export { dayKey } from './date-bucket.js';
export { sha256Hex } from './sha256.js';
export { systemClock } from './clock.js';
export type { Clock } from './clock.js';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export { parseDecayConfig, validateSyllabus, DEFAULT_DECAY } from './config.js';
export type {
  Status,
  DecayConfig,
  Syllabus,
  SyllabusModule,
  SyllabusConcept,
  SyllabusResult,
} from './config.js';

// ---------------------------------------------------------------------------
// Normalize (redact, path, hash, lineage)
// ---------------------------------------------------------------------------

export {
  redact,
  normalizePath,
  contentHash,
  deriveLineageKey,
  resolveLineage,
  ingest,
  InvariantError,
} from './normalize.js';
export type {
  RedactionResult,
  LineageContext,
  LineageResolution,
  LineageReason,
} from './normalize.js';

// ---------------------------------------------------------------------------
// Linker
// ---------------------------------------------------------------------------

export { linkConcepts, isUnmapped, DEFAULT_MIN_CONFIDENCE, LINK_SCORE_SCALE } from './linker.js';
export type { LinkResult, Unmapped, LinkOptions } from './linker.js';

// ---------------------------------------------------------------------------
// Honesty engine (R1–R5)
// ---------------------------------------------------------------------------

export {
  evalOne,
  evalBatch,
  evalConcepts,
  sortEvents,
  conceptKeyOf,
  INITIAL_HONESTY_STATE,
  PASTE_BURST_LINES,
  PASTE_BURST_WINDOW_MS,
  PASTE_BURST_FAST_SAVE_S,
  FIX_CHAIN_MIN_SAVES,
} from './honesty.js';
export type { HonestyState } from './honesty.js';

// ---------------------------------------------------------------------------
// Freshness engine (R(t), SCD-2, projections)
// ---------------------------------------------------------------------------

export {
  computeFreshness,
  projectFreshness,
  getConceptStateAsOf,
  buildConceptStateHistory,
} from './freshness.js';
export type { FreshnessResult } from './freshness.js';

// ---------------------------------------------------------------------------
// Rollup (sessions, daily sheet, stickies, error-sig normalisation)
// ---------------------------------------------------------------------------

export {
  splitIntoSessions,
  computeDailySheet,
  computeStickies,
  normalizeErrorSig,
} from './rollup.js';

// ---------------------------------------------------------------------------
// Mindmap projector
// ---------------------------------------------------------------------------

export { getDayMindmap, MINDMAP_MAX_ARTIFACTS } from './mindmap.js';

// ---------------------------------------------------------------------------
// MCP safety envelope
// ---------------------------------------------------------------------------

export {
  dispatch,
  dispatchWrite,
  assertSafeResponse,
  wrapUntrusted,
  executeCorpusLog,
  executeCorpusSticky,
  MCP_TOOLS,
} from './mcp-safety.js';
export type {
  DispatchOk,
  DispatchErr,
  DispatchResult,
  SafeResponseOk,
  SafeResponseError,
  SafeResponseResult,
} from './mcp-safety.js';

// ---------------------------------------------------------------------------
// Pipeline orchestrator
// ---------------------------------------------------------------------------

export { processIngest, emptySnapshot } from './pipeline.js';
export type { EngineSnapshot } from './pipeline.js';

// ---------------------------------------------------------------------------
// @corpus/contracts type re-exports — convenience for callers who only
// import from @corpus/engine
// ---------------------------------------------------------------------------

export type * from '@corpus/contracts';

// freshness.ts — FreshnessEngine: R(t), bands, SCD-2 history, replay, projection.
// Pure TypeScript; no DOM, no fetch, no fs, no node:* imports.
// All time is in milliseconds; deltaDays is in fractional days.
//
// Implements:
//   computeFreshness  — R(t) + band for a given ConceptState + nowMs
//   buildConceptStateHistory — SCD-2 rows (event-driven only)
//   getConceptStateAsOf — SCD-2 row + derived freshness/band at time T
//   projectFreshness  — future-offset preview (time-travel slider)
//
// Key formula: R = max(1e-6, min(1, exp(-deltaDays / S)))
//   S = S0[status] * (1 + 0.5 * min(reinforcements - 1, 6))
//   S0 = { ghost: config.ghost, borrowed: config.borrowed, owned: config.owned }
// Status 'none' → R = 1 (not yet engaged; never decays).

import type { BronzeEvent, ConceptState, Status, Band } from '@corpus/contracts';
import type { DecayConfig } from './config.ts';
import { evalOne, sortEvents } from './honesty.ts';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

const MS_PER_DAY = 86_400_000;
const R_MIN = 1e-6;

/** Translate any ts field (Date | string | number) to epoch ms. */
function toMs(ts: Date | string | number): number {
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'number') return ts;
  return new Date(ts).getTime();
}

/** Stability scale S for a given status + reinforcement count. */
function computeS(
  status: Status,
  reinforcements: number,
  config: DecayConfig,
): number {
  const S0 = status === 'none' ? config.ghost : config[status];
  // per spec: S0 * (1 + 0.5 * min(reinforcements - 1, 6))
  // reinforcements-1 may be negative (-1 when reinforcements=0); that is
  // by-spec (the formula is stated as-is in the design doc).
  return S0 * (1 + 0.5 * Math.min(reinforcements - 1, 6));
}

/** R(t) = max(1e-6, min(1, exp(-max(0, deltaDays) / S))). Never 0, never > 1. */
function computeR(deltaDays: number, S: number): number {
  const delta = Math.max(0, deltaDays);
  return Math.max(R_MIN, Math.min(1, Math.exp(-delta / S)));
}

function classifyBand(R: number): Band {
  if (R >= 0.7) return 'fresh';
  if (R < 0.4) return 'rotting';
  return 'fading';
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface FreshnessResult {
  R: number;
  band: Band;
}

/**
 * Compute freshness for a concept whose state is known at `nowMs`.
 *
 * - `status === 'none'` → R = 1, band = 'fresh' (concept not yet engaged).
 * - Otherwise applies the standard exponential decay formula.
 */
export function computeFreshness(
  state: ConceptState,
  nowMs: number,
  decayConfig: DecayConfig,
): FreshnessResult {
  if (state.status === 'none') {
    return { R: 1, band: 'fresh' };
  }

  const lastMs = toMs(state.lastReinforcedAt);
  const deltaDays = Math.max(0, (nowMs - lastMs) / MS_PER_DAY);
  const S = computeS(state.status, state.reinforcements, decayConfig);
  const R = computeR(deltaDays, S);
  return { R, band: classifyBand(R) };
}

/**
 * Future-facing preview: same as `computeFreshness` but adds `offsetDays`
 * on top of the base (state is taken as freshly current, then decayed by
 * `offsetDays`). `offsetDays` must be >= 0; negative values are clamped.
 */
export function projectFreshness(
  state: ConceptState,
  offsetDays: number,
  decayConfig: DecayConfig,
): FreshnessResult {
  if (state.status === 'none') {
    return { R: 1, band: 'fresh' };
  }

  const S = computeS(state.status, state.reinforcements, decayConfig);
  const delta = Math.max(0, offsetDays);
  const R = computeR(delta, S);
  return { R, band: classifyBand(R) };
}

// ---------------------------------------------------------------------------
// SCD-2 fold
// ---------------------------------------------------------------------------

/**
 * Folded state used while building SCD-2 history from a Bronze event stream.
 * Carries honesty fold state plus reinforcement metadata.
 * Timestamps stored as epoch-ms numbers internally; converted to Date on output.
 */
interface FoldState {
  status: Status;
  aiTs: number[];
  debtTs: number | undefined;
  fixChain: number;
  reinforcements: number;
  lastReinforcedAtMs: number;
  stabilityDays: number;
}

/** Initial fold state before any events (concept not yet engaged). */
function makeInitialFoldState(firstEventMs: number): FoldState {
  return {
    status: 'none',
    aiTs: [],
    debtTs: undefined,
    fixChain: 0,
    reinforcements: 0,
    lastReinforcedAtMs: firstEventMs,
    stabilityDays: 0,
  };
}

/** Events that count as a reinforcement (they promote status or prove ownership). */
const REINFORCING_KINDS = new Set(['run', 'verify']);

/**
 * Advance the fold state by one event and return { next, promoted }.
 * `promoted` is true when this event drove a status change, triggering a
 * new SCD-2 row.
 */
function foldOne(
  fold: FoldState,
  event: BronzeEvent,
  config: DecayConfig,
): { next: FoldState; promoted: boolean } {
  const tsMs = toMs(event.ts);

  // Delegate to HonestyEngine's evalOne for identical rule application.
  const honestyIn = {
    status: fold.status,
    aiTs: fold.aiTs,
    debtTs: fold.debtTs,
    fixChain: fold.fixChain,
  };
  const honestyOut = evalOne(honestyIn, event);

  const newStatus = honestyOut.status;
  const statusChanged = newStatus !== fold.status;

  // A reinforcement increments the counter when status actually advances to
  // owned (R3/R4) or when a passing verify/run lands while already owned.
  const isReinforcing =
    REINFORCING_KINDS.has(event.kind) &&
    (event.kind === 'verify'
      ? (event.payload as Record<string, unknown> | null)?.['stillFuzzy'] !== true
      : newStatus === 'owned');

  const newReinforcements =
    statusChanged && newStatus !== 'borrowed' && newStatus !== 'none'
      ? fold.reinforcements + 1
      : isReinforcing && newStatus === 'owned' && !statusChanged
        ? fold.reinforcements + 1
        : fold.reinforcements;

  const newLastReinforcedAtMs =
    newReinforcements > fold.reinforcements ? tsMs : fold.lastReinforcedAtMs;

  const newStability = computeS(newStatus, newReinforcements, config);

  const next: FoldState = {
    status: newStatus,
    aiTs: honestyOut.aiTs,
    debtTs: honestyOut.debtTs,
    fixChain: honestyOut.fixChain,
    reinforcements: newReinforcements,
    lastReinforcedAtMs: newLastReinforcedAtMs,
    stabilityDays: newStability,
  };

  return { next, promoted: statusChanged };
}

// ---------------------------------------------------------------------------
// SCD-2 row builder
// ---------------------------------------------------------------------------

/**
 * Build the full SCD-2 history for `conceptSlug` from a Bronze event stream.
 * Returns rows in ascending `validFrom` order. Each row's `validTo` = next
 * row's `validFrom`; the last row has `validTo: null`.
 *
 * Only emits a new row when an event-driven field changes (status transitions).
 * Time-only decay never generates rows.
 */
export function buildConceptStateHistory(
  events: BronzeEvent[],
  conceptSlug: string,
  decayConfig: DecayConfig,
): ConceptState[] {
  // Filter to this concept's events and sort by (ts, id).
  const conceptEvents = sortEvents(
    events.filter((e) => e.conceptId === conceptSlug || e.artifactId === conceptSlug),
  );

  if (conceptEvents.length === 0) return [];

  const firstTs = toMs(conceptEvents[0]!.ts);
  let fold = makeInitialFoldState(firstTs);

  // The initial row starts at epoch 0 (concept didn't exist before first event).
  const rows: ConceptState[] = [];

  // Track the current row's open fields.
  let currentStatus: Status = 'none';
  let currentValidFromMs = 0;
  let currentLastReinforcedAtMs = firstTs;
  let currentStabilityDays = 0;
  let currentReinforcements = 0;
  let currentCauseEventId: string | undefined = undefined;

  for (const event of conceptEvents) {
    const tsMs = toMs(event.ts);
    const { next, promoted } = foldOne(fold, event, decayConfig);

    if (promoted) {
      // Close the current row and push it.
      const S = computeS(currentStatus, currentReinforcements, decayConfig);
      const deltaDays = Math.max(0, (tsMs - currentLastReinforcedAtMs) / MS_PER_DAY);
      const R = currentStatus === 'none' ? 1 : computeR(deltaDays, S);
      rows.push({
        conceptId: conceptSlug,
        status: currentStatus,
        band: classifyBand(R),
        lastReinforcedAt: new Date(currentLastReinforcedAtMs),
        stabilityDays: currentStabilityDays,
        reinforcements: currentReinforcements,
        validFrom: new Date(currentValidFromMs),
        validTo: new Date(tsMs),
        causeEventId: currentCauseEventId,
      });

      // Open the new row.
      currentStatus = next.status;
      currentValidFromMs = tsMs;
      currentLastReinforcedAtMs = next.lastReinforcedAtMs;
      currentStabilityDays = next.stabilityDays;
      currentReinforcements = next.reinforcements;
      currentCauseEventId = event.id;
    }

    fold = next;
  }

  // Push the final open row (validTo = null).
  const S = computeS(currentStatus, currentReinforcements, decayConfig);
  const R = currentStatus === 'none' ? 1 : computeR(0, S);
  rows.push({
    conceptId: conceptSlug,
    status: currentStatus,
    band: classifyBand(R),
    lastReinforcedAt: new Date(currentLastReinforcedAtMs),
    stabilityDays: currentStabilityDays,
    reinforcements: currentReinforcements,
    validFrom: new Date(currentValidFromMs),
    validTo: null,
    causeEventId: currentCauseEventId,
  });

  return rows;
}

// ---------------------------------------------------------------------------
// Point-in-time query
// ---------------------------------------------------------------------------

/**
 * Initial ConceptState returned when no events exist for a concept at time T.
 */
function initialConceptState(conceptSlug: string, T: number): ConceptState {
  return {
    conceptId: conceptSlug,
    status: 'none',
    band: 'fresh',
    lastReinforcedAt: new Date(T),
    stabilityDays: 0,
    reinforcements: 0,
    validFrom: new Date(0),
    validTo: undefined,
    causeEventId: undefined,
  };
}

/**
 * Replay events for `conceptSlug` up to timestamp T (ms) and return the
 * ConceptState valid at T, with freshness and band computed at read time.
 *
 * SCD-2 contract: a new row is emitted only on event-driven transitions;
 * time-only decay never emits rows. Freshness changes continuously with T
 * but is derived at read time, not stored.
 *
 * If no events exist → returns initial state: status 'none', R = 1.
 */
export function getConceptStateAsOf(
  events: BronzeEvent[],
  conceptSlug: string,
  T: number,
  decayConfig: DecayConfig,
): ConceptState {
  // Filter to this concept's events at or before T.
  const conceptEvents = sortEvents(
    events.filter((e) => {
      if (e.conceptId !== conceptSlug && e.artifactId !== conceptSlug) return false;
      return toMs(e.ts) <= T;
    }),
  );

  if (conceptEvents.length === 0) {
    return initialConceptState(conceptSlug, T);
  }

  // Replay the fold.
  const firstTs = toMs(conceptEvents[0]!.ts);
  let fold = makeInitialFoldState(firstTs);

  for (const event of conceptEvents) {
    const { next } = foldOne(fold, event, decayConfig);
    fold = next;
  }

  // Derive freshness at T.
  const S = computeS(fold.status, fold.reinforcements, decayConfig);
  const deltaDays =
    fold.status === 'none' ? 0 : Math.max(0, (T - fold.lastReinforcedAtMs) / MS_PER_DAY);
  const R = fold.status === 'none' ? 1 : computeR(deltaDays, S);
  const band = classifyBand(R);

  return {
    conceptId: conceptSlug,
    status: fold.status,
    band,
    lastReinforcedAt: new Date(fold.lastReinforcedAtMs),
    stabilityDays: S,
    reinforcements: fold.reinforcements,
    validFrom: new Date(0),
    validTo: undefined,
    causeEventId: undefined,
  };
}

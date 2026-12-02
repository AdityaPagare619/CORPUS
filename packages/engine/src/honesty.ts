// HonestyEngine — rules R1–R5 over the append-only Bronze event stream.
// Pure fold: no DOM, no fetch, no fs, no node:* builtins, no Clock reads
// (all relative-time checks use explicit event timestamps).
//
// Status lattice: none -> ghost -> borrowed -> owned. Demotion happens ONLY
// via R5 (stillFuzzy verify: owned -> borrowed). Time alone never mutates
// status (requirement 7.8); only events do.
import type { BronzeEvent, Status } from '@corpus/contracts';

/** Paste-burst magnitude threshold (requirement 7.2 / 15.6). */
export const PASTE_BURST_LINES = 60;
/** AI-assist to paste window, in milliseconds (20 minutes, inclusive). */
export const PASTE_BURST_WINDOW_MS = 20 * 60 * 1000;
/** Fast-save threshold for paste-burst, seconds (exclusive bound: < 10). */
export const PASTE_BURST_FAST_SAVE_S = 10;
/** Iterative multi-save fix chain length that qualifies as unassisted proof. */
export const FIX_CHAIN_MIN_SAVES = 2;

const PASSIVE_KINDS = new Set(['watch', 'read', 'touch']);

/**
 * Fold state for one concept's timestamp-ordered event stream. Every field is
 * event-derived; carrying it through the fold is what makes evaluation
 * confluent (requirement 7.6): any batching of the same ordered stream
 * yields the same final status.
 */
export interface HonestyState {
  status: Status;
  /** Timestamps (ms) of every `ai` event seen (paste-burst window pairing). */
  aiTs: number[];
  /**
   * Timestamp of the most recent uncleared `ai`/paste-burst debt. Only a
   * LATER unassisted proof/verify clears it — never time (7.8).
   */
  debtTs: number | undefined;
  /** Non-burst saves accumulated since the last run/ai/burst (fix chain). */
  fixChain: number;
}

export const INITIAL_HONESTY_STATE: HonestyState = {
  status: 'none',
  aiTs: [],
  debtTs: undefined,
  fixChain: 0,
};

type Payload = Record<string, unknown>;

function payloadOf(e: BronzeEvent): Payload {
  return e.payload !== null && typeof e.payload === 'object'
    ? (e.payload as Payload)
    : {};
}

function num(p: Payload, key: string): number | undefined {
  const v = p[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

interface EditDeltaView {
  linesAdded: number;
  secondsSincePrev: number | undefined;
}

function editDeltaOf(p: Payload): EditDeltaView | undefined {
  const d = p['editDelta'];
  if (d === null || typeof d !== 'object') return undefined;
  const rec = d as Payload;
  const linesAdded = num(rec, 'linesAdded');
  if (linesAdded === undefined) return undefined;
  return {
    linesAdded,
    secondsSincePrev: num(rec, 'secondsSincePrev'),
  };
}

const lattice: Record<Status, number> = { none: 0, ghost: 1, borrowed: 2, owned: 3 };

/** Monotone promotion only — never demotes (R1 sticky-down, R5 is the sole demotion). */
function promote(state: HonestyState, target: Status): HonestyState {
  if (lattice[target] <= lattice[state.status]) return state;
  return { ...state, status: target };
}

function withinBurstWindow(a: number, b: number): boolean {
  return Math.abs(a - b) <= PASTE_BURST_WINDOW_MS;
}

/** Any prior `ai` event within the 20-minute window of `ts`. */
function aiNear(state: HonestyState, ts: number): boolean {
  return state.aiTs.some((a) => a <= ts && withinBurstWindow(a, ts));
}

/**
 * R1 — passive traces: `watch`, `read`, `touch`, and output-less `file`
 * events floor the status at `ghost` and never demote (7.1).
 */
function applyPassive(state: HonestyState): HonestyState {
  return promote(state, 'ghost');
}

/** Mark borrowed-debt (ai or paste-burst) at `ts` (7.2, 15.6). */
function markDebt(state: HonestyState, ts: number): HonestyState {
  return promote(
    { ...state, debtTs: Math.max(state.debtTs ?? -Infinity, ts), fixChain: 0 },
    'borrowed',
  );
}

/**
 * One transition of the fold. `event` MUST follow the previously folded
 * event in (ts, id) order — `evalBatch` / `evalConcepts` guarantee this.
 */
export function evalOne(state: HonestyState, event: BronzeEvent): HonestyState {
  const ts = event.ts instanceof Date ? event.ts.getTime() : new Date(event.ts).getTime();
  const p = payloadOf(event);

  switch (event.kind) {
    case 'watch':
    case 'read':
    case 'touch':
      return applyPassive(state);

    case 'note':
    case 'sticky':
    case 'capsule':
      return state; // neutral bookkeeping kinds

    case 'ai': {
      // R2 — an explicit `ai` event marks borrowed-debt at `ts` (7.2).
      // (Retro pairing is unnecessary: the `ai` itself marks debt, so any
      // run evaluated after it already sees the debt; and a run evaluated
      // before it cannot see future events in a ts-ordered fold.)
      return markDebt({ ...state, aiTs: [...state.aiTs, ts] }, ts);
    }

    case 'file': {
      const delta = editDeltaOf(p);
      if (delta === undefined) {
        return applyPassive(state); // output-less file trace — pure ghost
      }
      let next = applyPassive(state);
      const version = num(p, 'version');
      const fast =
        delta.secondsSincePrev !== undefined &&
        delta.secondsSincePrev < PASTE_BURST_FAST_SAVE_S;
      const big = delta.linesAdded >= PASTE_BURST_LINES;
      const burst = big && (version === 1 || fast) && aiNear(state, ts);
      if (burst) {
        return markDebt(next, ts);
      }
      // Iterative fix chain: only incremental (non-paste-sized) saves count.
      if (delta.linesAdded > 0 && !big) {
        next = { ...next, fixChain: next.fixChain + 1 };
      }
      return next;
    }

    case 'run': {
      const exitCode = num(p, 'exitCode');
      const executedCells = num(p, 'executedCells') ?? 0;
      // 15.3: non-zero exitCode runs never promote to `owned`.
      if (exitCode !== undefined && exitCode !== 0) {
        return { ...state, fixChain: 0 };
      }
      const chainProof = state.fixChain >= FIX_CHAIN_MIN_SAVES;
      const isProof =
        exitCode === 0 ||
        executedCells >= 1 ||
        event.evidence === 'proof' ||
        chainProof;
      if (!isProof) {
        return { ...state, fixChain: 0 };
      }
      // Only unassisted proofs clear borrowed-debt. An executed-cells run
      // that follows a paste-burst stays `borrowed` (15.6: paste-burst wins
      // until a LATER exitCode-0 / evidence-proof run or passing verify).
      const clearsDebt = exitCode === 0 || event.evidence === 'proof' || chainProof;
      if (clearsDebt) {
        return promote({ ...state, debtTs: undefined, fixChain: 0 }, 'owned');
      }
      if (state.debtTs === undefined) {
        return promote({ ...state, fixChain: 0 }, 'owned');
      }
      return { ...state, fixChain: 0 };
    }

    case 'verify': {
      if (p['stillFuzzy'] === true) {
        // R5 — the only demotion path: owned -> borrowed (7.5).
        if (state.status === 'owned') {
          return markDebt({ ...state, status: 'borrowed' }, ts);
        }
        return state;
      }
      // R4 — passing the 20s conceptual check (7.4). Clear debt, promote.
      return promote({ ...state, debtTs: undefined, fixChain: 0 }, 'owned');
    }

    default:
      return applyPassive(state);
  }
}

/** Stable ordering: ts, then event id (confluence requirement 7.6). */
export function sortEvents(events: readonly BronzeEvent[]): BronzeEvent[] {
  return [...events].sort((a, b) => {
    const ta = a.ts instanceof Date ? a.ts.getTime() : new Date(a.ts).getTime();
    const tb = b.ts instanceof Date ? b.ts.getTime() : new Date(b.ts).getTime();
    if (ta !== tb) return ta - tb;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** Grouping key: concept, falling back to artifact, then a root bucket. */
export function conceptKeyOf(e: BronzeEvent): string {
  return e.conceptId ?? e.artifactId ?? '_unattributed_';
}

/**
 * Left-fold over one concept's (or artifact's) full event stream.
 * `evalBatch(events) = events.reduce(evalOne, initial)` — batching the same
 * ordered stream cannot change the outcome (7.6).
 */
export function evalBatch(events: readonly BronzeEvent[]): HonestyState {
  return sortEvents(events).reduce<HonestyState>(evalOne, INITIAL_HONESTY_STATE);
}

/**
 * Evaluate honesty for every concept referenced by the event stream.
 * Events are grouped per concept, sorted by (ts, id), and folded.
 */
export function evalConcepts(events: readonly BronzeEvent[]): Record<string, Status> {
  const groups = new Map<string, BronzeEvent[]>();
  for (const e of events) {
    const key = conceptKeyOf(e);
    const bucket = groups.get(key);
    if (bucket) bucket.push(e);
    else groups.set(key, [e]);
  }
  const out: Record<string, Status> = {};
  for (const [key, bucket] of groups) {
    out[key] = evalBatch(bucket).status;
  }
  return out;
}

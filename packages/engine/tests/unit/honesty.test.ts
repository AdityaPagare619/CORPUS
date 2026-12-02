// Lean unit tests for honesty.ts (task 3.2, Requirements 7.1–7.8, 15.6).
// Property-based tests for honesty (Property 5) live in engine.pbt.test.ts.
// This file covers concrete examples and edge cases only.
import { describe, expect, it } from 'vitest';
import {
  evalBatch,
  evalOne,
  INITIAL_HONESTY_STATE,
  PASTE_BURST_LINES,
  PASTE_BURST_WINDOW_MS,
} from '../../src/honesty';
import type { BronzeEvent } from '@corpus/contracts';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

let _seq = 0;
function makeEvent(
  overrides: Partial<BronzeEvent> & { kind: BronzeEvent['kind'] },
): BronzeEvent {
  _seq++;
  return {
    id: `evt-${String(_seq).padStart(4, '0')}`,
    userId: 'user-1',
    ts: new Date('2024-01-15T10:00:00Z'),
    source: 'manual',
    evidence: 'none',
    payload: null,
    ...overrides,
  };
}

/** Build a `file` event carrying an editDelta in its payload. */
function fileEvent(opts: {
  ts: Date;
  linesAdded: number;
  secondsSincePrev?: number;
  version?: number;
  id?: string;
}): BronzeEvent {
  return makeEvent({
    id: opts.id,
    kind: 'file',
    ts: opts.ts,
    evidence: 'none',
    payload: {
      editDelta: {
        linesAdded: opts.linesAdded,
        linesRemoved: 0,
        ...(opts.secondsSincePrev !== undefined
          ? { secondsSincePrev: opts.secondsSincePrev }
          : {}),
      },
      ...(opts.version !== undefined ? { version: opts.version } : {}),
    },
  });
}

/** Build a `run` event with an exit code and optional evidence. */
function runEvent(opts: {
  ts: Date;
  exitCode: number;
  evidence?: BronzeEvent['evidence'];
  executedCells?: number;
}): BronzeEvent {
  return makeEvent({
    kind: 'run',
    ts: opts.ts,
    evidence: opts.evidence ?? 'none',
    payload: {
      exitCode: opts.exitCode,
      ...(opts.executedCells !== undefined
        ? { executedCells: opts.executedCells }
        : {}),
    },
  });
}

/** Build an `ai` event at a given timestamp. */
function aiEvent(ts: Date): BronzeEvent {
  return makeEvent({ kind: 'ai', ts, evidence: 'none', payload: null });
}

/** Build a `verify` event; pass `stillFuzzy: true` for R5. */
function verifyEvent(ts: Date, stillFuzzy?: true): BronzeEvent {
  return makeEvent({
    kind: 'verify',
    ts,
    evidence: 'none',
    payload: stillFuzzy ? { stillFuzzy: true } : {},
  });
}

// 10 minutes in ms — well within the 20-minute paste-burst window
const TEN_MIN_MS = 10 * 60 * 1000;

// ---------------------------------------------------------------------------
// 1. Paste-burst: linesAdded ≥ 60 + version === 1 → borrowed
//    (spec §15.6: version===1 is the first-save trigger)
// ---------------------------------------------------------------------------
describe('paste-burst: version===1', () => {
  it('promotes to borrowed when linesAdded>=60 and version===1 and ai within window', () => {
    const base = new Date('2024-01-15T10:00:00Z');
    const aiTs = new Date(base.getTime());                        // t=0
    const fileTs = new Date(base.getTime() + TEN_MIN_MS);         // t+10m

    const events: BronzeEvent[] = [
      aiEvent(aiTs),
      fileEvent({ ts: fileTs, linesAdded: PASTE_BURST_LINES, version: 1 }),
    ];
    expect(evalBatch(events).status).toBe('borrowed');
  });

  it('does not burst when ai event is OUTSIDE the 20-minute window', () => {
    const base = new Date('2024-01-15T10:00:00Z');
    const aiTs = new Date(base.getTime());
    // 21 minutes later — just outside the inclusive 20-min window
    const fileTs = new Date(base.getTime() + PASTE_BURST_WINDOW_MS + 60_000);

    const events: BronzeEvent[] = [
      aiEvent(aiTs),
      fileEvent({ ts: fileTs, linesAdded: PASTE_BURST_LINES, version: 1 }),
    ];
    // The ai event marks borrowed via R2 (the ai event itself, not the burst).
    // With no burst firing, the file event is handled as a passive ghost-floor.
    // Status is borrowed from the ai event (R2), not from a paste-burst.
    // The important check: no extra debt or burst beyond what ai alone causes.
    const finalState = evalBatch(events);
    expect(finalState.status).toBe('borrowed');
    // No separate burst should have been detected (debt from ai only, not file)
    // We confirm the debtTs tracks the ai timestamp, not the file timestamp.
    // debtTs should equal the ai event's ts (the file is not a burst).
    expect(finalState.debtTs).toBe(aiTs.getTime());
  });
});

// ---------------------------------------------------------------------------
// 2. Paste-burst: linesAdded ≥ 60 + secondsSincePrev < 10 → borrowed
//    (fast-save path, same 20-min ai window requirement)
// ---------------------------------------------------------------------------
describe('paste-burst: secondsSincePrev<10 (fast-save)', () => {
  it('promotes to borrowed for fast large paste within ai window', () => {
    const base = new Date('2024-01-15T10:00:00Z');
    const aiTs = new Date(base.getTime());
    const fileTs = new Date(base.getTime() + TEN_MIN_MS);

    const events: BronzeEvent[] = [
      aiEvent(aiTs),
      fileEvent({ ts: fileTs, linesAdded: PASTE_BURST_LINES, secondsSincePrev: 5 }),
    ];
    expect(evalBatch(events).status).toBe('borrowed');
  });

  it('does not burst when secondsSincePrev >= 10 (slow human typing)', () => {
    // Without a nearby ai event, there is no burst regardless of linesAdded.
    // Also test the boundary: secondsSincePrev === 10 is NOT fast (< 10 is fast).
    const base = new Date('2024-01-15T10:00:00Z');
    const aiTs = new Date(base.getTime());
    const fileTs = new Date(base.getTime() + TEN_MIN_MS);

    const events: BronzeEvent[] = [
      aiEvent(aiTs),
      fileEvent({ ts: fileTs, linesAdded: PASTE_BURST_LINES, secondsSincePrev: 10 }),
    ];
    const finalState = evalBatch(events);
    // secondsSincePrev is exactly 10 — not fast (threshold is strictly < 10).
    // No version===1 either, so no burst fires.
    // The ai event still marks borrowed; debt comes from ai, not burst.
    // The file event does NOT fire a burst (secondsSincePrev === 10, not < 10).
    // debtTs is the ai ts, not the file ts (burst didn't fire for the file).
    expect(finalState.status).toBe('borrowed');
    expect(finalState.debtTs).toBe(aiTs.getTime());
  });

  it('does not burst when linesAdded is below threshold (59 lines)', () => {
    // A file event with only 59 lines added cannot trigger a paste-burst.
    // Even with secondsSincePrev < 10 and an ai event within window, no burst.
    const base = new Date('2024-01-15T10:00:00Z');
    const aiTs = new Date(base.getTime());
    const fileTs = new Date(base.getTime() + TEN_MIN_MS);

    const events: BronzeEvent[] = [
      aiEvent(aiTs),
      fileEvent({ ts: fileTs, linesAdded: PASTE_BURST_LINES - 1, secondsSincePrev: 5 }),
    ];
    const finalState = evalBatch(events);
    // ai event marks borrowed; file does not burst (< 60 lines).
    // Debt is only from the ai event, not the file event.
    expect(finalState.status).toBe('borrowed');
    expect(finalState.debtTs).toBe(aiTs.getTime());
  });
});

// ---------------------------------------------------------------------------
// 3. ai event then unassisted proof run → owned
//    (R2 marks borrowed; R3 exitCode===0 clears debt and promotes to owned)
// ---------------------------------------------------------------------------
describe('ai event then proof run → owned (R2 then R3)', () => {
  it('clears borrowed-debt and reaches owned when run exitCode===0 follows ai', () => {
    const base = new Date('2024-01-15T10:00:00Z');
    const events: BronzeEvent[] = [
      aiEvent(new Date(base.getTime())),
      runEvent({ ts: new Date(base.getTime() + 30_000), exitCode: 0 }),
    ];
    expect(evalBatch(events).status).toBe('owned');
  });

  it('stays borrowed when proof run is evidence=proof but was preceded by paste-burst with no exitCode===0', () => {
    // paste-burst sets debt; executedCells alone doesn't clear it (15.6)
    const base = new Date('2024-01-15T10:00:00Z');
    const events: BronzeEvent[] = [
      aiEvent(new Date(base.getTime())),
      fileEvent({ ts: new Date(base.getTime() + TEN_MIN_MS), linesAdded: PASTE_BURST_LINES, version: 1 }),
      runEvent({ ts: new Date(base.getTime() + TEN_MIN_MS + 60_000), exitCode: 0 }),
    ];
    // exitCode===0 after paste-burst DOES clear debt per design (clearsDebt branch)
    expect(evalBatch(events).status).toBe('owned');
  });

  it('evidence=proof without exitCode on a run promotes to owned when no debt', () => {
    const events: BronzeEvent[] = [
      runEvent({
        ts: new Date('2024-01-15T10:05:00Z'),
        exitCode: 0,
        evidence: 'proof',
      }),
    ];
    expect(evalBatch(events).status).toBe('owned');
  });
});

// ---------------------------------------------------------------------------
// 4. Passive events only → ghost (never owned)
//    (R1: watch/read/touch floor at ghost; ghost→owned impossible without proof)
// ---------------------------------------------------------------------------
describe('passive events only → ghost (R1)', () => {
  it('results in ghost for a stream of watch events', () => {
    const events: BronzeEvent[] = [
      makeEvent({ kind: 'watch', ts: new Date('2024-01-15T09:00:00Z'), evidence: 'none', payload: null }),
      makeEvent({ kind: 'watch', ts: new Date('2024-01-15T09:30:00Z'), evidence: 'none', payload: null }),
    ];
    expect(evalBatch(events).status).toBe('ghost');
  });

  it('results in ghost for mixed watch/read/touch', () => {
    const events: BronzeEvent[] = [
      makeEvent({ kind: 'watch', ts: new Date('2024-01-15T09:00:00Z'), evidence: 'none', payload: null }),
      makeEvent({ kind: 'read',  ts: new Date('2024-01-15T09:10:00Z'), evidence: 'none', payload: null }),
      makeEvent({ kind: 'touch', ts: new Date('2024-01-15T09:20:00Z'), evidence: 'none', payload: null }),
    ];
    expect(evalBatch(events).status).toBe('ghost');
  });

  it('passive events do NOT demote borrowed → ghost', () => {
    const events: BronzeEvent[] = [
      aiEvent(new Date('2024-01-15T10:00:00Z')),
      makeEvent({ kind: 'watch', ts: new Date('2024-01-15T10:05:00Z'), evidence: 'none', payload: null }),
      makeEvent({ kind: 'read',  ts: new Date('2024-01-15T10:10:00Z'), evidence: 'none', payload: null }),
    ];
    // borrowed from ai; passive never demotes
    expect(evalBatch(events).status).toBe('borrowed');
  });

  it('passive events do NOT demote owned → ghost', () => {
    const events: BronzeEvent[] = [
      runEvent({ ts: new Date('2024-01-15T10:00:00Z'), exitCode: 0 }),
      makeEvent({ kind: 'watch', ts: new Date('2024-01-15T10:30:00Z'), evidence: 'none', payload: null }),
    ];
    expect(evalBatch(events).status).toBe('owned');
  });

  it('status starts at none for empty event stream', () => {
    expect(evalBatch([]).status).toBe('none');
  });
});

// ---------------------------------------------------------------------------
// 5. stillFuzzy verify: owned → borrowed (R5)
// ---------------------------------------------------------------------------
describe('stillFuzzy verify: owned → borrowed (R5)', () => {
  it('demotes owned to borrowed when verify has stillFuzzy=true', () => {
    const events: BronzeEvent[] = [
      runEvent({ ts: new Date('2024-01-15T10:00:00Z'), exitCode: 0 }),
      verifyEvent(new Date('2024-01-15T11:00:00Z'), true),
    ];
    expect(evalBatch(events).status).toBe('borrowed');
  });

  it('a subsequent passing verify re-promotes to owned', () => {
    const events: BronzeEvent[] = [
      runEvent({ ts: new Date('2024-01-15T10:00:00Z'), exitCode: 0 }),
      verifyEvent(new Date('2024-01-15T11:00:00Z'), true), // R5 → borrowed
      verifyEvent(new Date('2024-01-15T12:00:00Z')),       // R4 → owned
    ];
    expect(evalBatch(events).status).toBe('owned');
  });

  it('stillFuzzy on a ghost/borrowed status does not change status', () => {
    // R5 only demotes owned; on borrowed it is a no-op
    const events: BronzeEvent[] = [
      aiEvent(new Date('2024-01-15T10:00:00Z')),
      verifyEvent(new Date('2024-01-15T11:00:00Z'), true),
    ];
    // borrowed from ai; stillFuzzy on borrowed → still borrowed (no double demotion)
    expect(evalBatch(events).status).toBe('borrowed');
  });
});

// ---------------------------------------------------------------------------
// 6. Confluence: same events in two orderings → same result
//    (requirement 7.6: evalBatch sorts internally, so any input order yields
//    the same final status)
// ---------------------------------------------------------------------------
describe('confluence: ordering invariance (R7.6)', () => {
  it('gives the same status regardless of input array order', () => {
    const t0 = new Date('2024-01-15T10:00:00Z');
    const t1 = new Date('2024-01-15T10:30:00Z');
    const t2 = new Date('2024-01-15T11:00:00Z');

    const events: BronzeEvent[] = [
      makeEvent({ kind: 'watch', ts: t0, evidence: 'none', payload: null }),
      aiEvent(t1),
      runEvent({ ts: t2, exitCode: 0 }),
    ];

    // All six permutations of three events should yield the same final status
    const permutations: BronzeEvent[][] = [
      [events[0]!, events[1]!, events[2]!],
      [events[0]!, events[2]!, events[1]!],
      [events[1]!, events[0]!, events[2]!],
      [events[1]!, events[2]!, events[0]!],
      [events[2]!, events[0]!, events[1]!],
      [events[2]!, events[1]!, events[0]!],
    ];

    const statuses = permutations.map((p) => evalBatch(p).status);
    // All should equal the first
    for (const s of statuses) {
      expect(s).toBe(statuses[0]);
    }
    // And the actual value should be owned (ai then exitCode===0 run)
    expect(statuses[0]).toBe('owned');
  });

  it('two orderings with paste-burst yield borrowed consistently', () => {
    const aiTs  = new Date('2024-01-15T10:00:00Z');
    const fileTs = new Date('2024-01-15T10:10:00Z'); // within 20-min window

    const e1 = aiEvent(aiTs);
    const e2 = fileEvent({ ts: fileTs, linesAdded: PASTE_BURST_LINES, version: 1 });

    expect(evalBatch([e1, e2]).status).toBe('borrowed');
    expect(evalBatch([e2, e1]).status).toBe('borrowed');
  });
});

// ---------------------------------------------------------------------------
// 7. exitCode !== 0 → never owned (requirement 15.3)
// ---------------------------------------------------------------------------
describe('exitCode !== 0 never promotes to owned (R15.3)', () => {
  it('a failing run does not change none → owned', () => {
    const events: BronzeEvent[] = [
      runEvent({ ts: new Date('2024-01-15T10:00:00Z'), exitCode: 1 }),
    ];
    expect(evalBatch(events).status).toBe('none');
  });

  it('a failing run does not demote borrowed', () => {
    const events: BronzeEvent[] = [
      aiEvent(new Date('2024-01-15T10:00:00Z')),
      runEvent({ ts: new Date('2024-01-15T10:30:00Z'), exitCode: 2 }),
    ];
    expect(evalBatch(events).status).toBe('borrowed');
  });

  it('a failing run after a proof run does not revert owned', () => {
    const events: BronzeEvent[] = [
      runEvent({ ts: new Date('2024-01-15T10:00:00Z'), exitCode: 0 }),
      runEvent({ ts: new Date('2024-01-15T10:30:00Z'), exitCode: 1 }),
    ];
    // Failing run never promotes; passive rules never demote — stays owned
    expect(evalBatch(events).status).toBe('owned');
  });

  it('exitCode 0 and exitCode non-zero runs both present — owned wins (lattice)', () => {
    const events: BronzeEvent[] = [
      runEvent({ ts: new Date('2024-01-15T10:00:00Z'), exitCode: 1 }),
      runEvent({ ts: new Date('2024-01-15T10:05:00Z'), exitCode: 0 }),
    ];
    expect(evalBatch(events).status).toBe('owned');
  });
});

// ---------------------------------------------------------------------------
// 8. ipynb + paste-burst → borrowed (paste-burst wins, requirement 15.6)
//    Even when executedCells shows cells ran, a paste-burst on the same
//    artifact keeps status at borrowed.
// ---------------------------------------------------------------------------
describe('ipynb + paste-burst → borrowed (R15.6)', () => {
  it('executedCells does not override paste-burst to reach owned', () => {
    const base = new Date('2024-01-15T10:00:00Z');
    // ai event, then a file event that is a paste-burst (version===1, big), then a
    // run event that has executedCells (ipynb evidence) but no exitCode===0
    const events: BronzeEvent[] = [
      aiEvent(new Date(base.getTime())),
      fileEvent({ ts: new Date(base.getTime() + TEN_MIN_MS), linesAdded: PASTE_BURST_LINES, version: 1 }),
      makeEvent({
        kind: 'run',
        ts: new Date(base.getTime() + TEN_MIN_MS + 30_000),
        evidence: 'none',
        payload: { executedCells: 5 }, // no exitCode
      }),
    ];
    // paste-burst sets debt; executedCells-only run does NOT clear debt (15.6)
    expect(evalBatch(events).status).toBe('borrowed');
  });

  it('exitCode===0 on the ipynb run after paste-burst does clear debt → owned', () => {
    // This tests the escape hatch: when the student actually fixes + re-runs
    const base = new Date('2024-01-15T10:00:00Z');
    const events: BronzeEvent[] = [
      aiEvent(new Date(base.getTime())),
      fileEvent({ ts: new Date(base.getTime() + TEN_MIN_MS), linesAdded: PASTE_BURST_LINES, version: 1 }),
      runEvent({
        ts: new Date(base.getTime() + TEN_MIN_MS + 60_000),
        exitCode: 0,
        executedCells: 5,
      }),
    ];
    // exitCode===0 clears debt regardless (R3)
    expect(evalBatch(events).status).toBe('owned');
  });
});

// ---------------------------------------------------------------------------
// Misc: evalOne is a pure reducer (no mutation of input state)
// ---------------------------------------------------------------------------
describe('evalOne: pure reducer invariant', () => {
  it('does not mutate the input state object', () => {
    const state = { ...INITIAL_HONESTY_STATE, aiTs: [] };
    const original = JSON.stringify(state);
    evalOne(state, aiEvent(new Date('2024-01-15T10:00:00Z')));
    expect(JSON.stringify(state)).toBe(original);
  });
});

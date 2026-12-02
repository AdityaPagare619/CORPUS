// Lean unit tests for freshness.ts (task 3.5, Requirements 8.1–8.8).
// Fixture-only: P4 (freshness monotonicity/bounds) and P9 (replay equivalence)
// are covered by the PBT suite and are not duplicated here.
import { describe, expect, it } from 'vitest';
import {
  computeFreshness,
  projectFreshness,
  getConceptStateAsOf,
  buildConceptStateHistory,
} from '../../src/freshness';
import type { ConceptState } from '@corpus/contracts';
import type { DecayConfig } from '../../src/config';

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: DecayConfig = {
  none: 0,
  ghost: 3,
  borrowed: 5,
  owned: 10,
};

const BASE_NOW = Date.UTC(2024, 0, 15, 12, 0, 0); // 2024-01-15T12:00:00Z

interface MakeStateOptions {
  conceptId?: string;
  status?: ConceptState['status'];
  band?: ConceptState['band'];
  lastReinforcedAt?: number | Date;
  stabilityDays?: number;
  reinforcements?: number;
  validFrom?: number | Date;
  validTo?: number | Date | null;
  causeEventId?: string;
}

function makeState(opts: MakeStateOptions = {}): ConceptState {
  const lastMs = opts.lastReinforcedAt !== undefined
    ? (opts.lastReinforcedAt instanceof Date ? opts.lastReinforcedAt : new Date(opts.lastReinforcedAt))
    : new Date(BASE_NOW);
  const validFrom = opts.validFrom !== undefined
    ? (opts.validFrom instanceof Date ? opts.validFrom : new Date(opts.validFrom))
    : new Date(0);
  return {
    conceptId: opts.conceptId ?? 'test-concept',
    status: opts.status ?? 'owned',
    band: opts.band ?? 'fresh',
    lastReinforcedAt: lastMs,
    stabilityDays: opts.stabilityDays ?? 10,
    reinforcements: opts.reinforcements ?? 1,
    validFrom,
    validTo: opts.validTo !== undefined
      ? (opts.validTo === null ? null : opts.validTo instanceof Date ? opts.validTo : new Date(opts.validTo))
      : undefined,
    causeEventId: opts.causeEventId,
  };
}

function makeBronzeEvent(
  overrides: Partial<{
    id: string;
    userId: string;
    ts: Date | string | number;
    kind: string;
    conceptId: string;
    evidence: string;
    source: string;
    payload: unknown;
  }> = {},
) {
  return {
    id: `evt-${Math.random().toString(36).slice(2)}`,
    userId: 'user-1',
    ts: new Date(BASE_NOW),
    source: 'drop',
    kind: 'touch',
    conceptId: 'test-concept',
    artifactId: undefined,
    evidence: 'none',
    payload: null,
    idemKey: undefined,
    ...overrides,
  } as Parameters<typeof getConceptStateAsOf>[0][number];
}

// ---------------------------------------------------------------------------
// 1. R = 1 at t = 0 (just reinforced)
// ---------------------------------------------------------------------------

describe('computeFreshness — R at t=0', () => {
  it('returns R=1 when nowMs equals lastReinforcedAt (just reinforced)', () => {
    const state = makeState({ lastReinforcedAt: BASE_NOW });
    const { R, band } = computeFreshness(state, BASE_NOW, DEFAULT_CONFIG);
    // exp(0 / S) = exp(0) = 1; min(1, 1) = 1
    expect(R).toBe(1);
    expect(band).toBe('fresh');
  });
});

// ---------------------------------------------------------------------------
// 2. R < 1 after some days
// ---------------------------------------------------------------------------

describe('computeFreshness — decay over time', () => {
  it('returns R < 1 after 5 days for an owned concept', () => {
    const fiveDaysMs = 5 * 86_400_000;
    const state = makeState({ status: 'owned', reinforcements: 1, lastReinforcedAt: BASE_NOW });
    const { R } = computeFreshness(state, BASE_NOW + fiveDaysMs, DEFAULT_CONFIG);
    expect(R).toBeLessThan(1);
    expect(R).toBeGreaterThan(0);
  });

  it('ghost decays faster than owned (smaller S0)', () => {
    const fiveDaysMs = 5 * 86_400_000;
    const ghostState = makeState({ status: 'ghost', reinforcements: 1, lastReinforcedAt: BASE_NOW });
    const ownedState = makeState({ status: 'owned', reinforcements: 1, lastReinforcedAt: BASE_NOW });
    const { R: ghostR } = computeFreshness(ghostState, BASE_NOW + fiveDaysMs, DEFAULT_CONFIG);
    const { R: ownedR } = computeFreshness(ownedState, BASE_NOW + fiveDaysMs, DEFAULT_CONFIG);
    expect(ghostR).toBeLessThan(ownedR);
  });
});

// ---------------------------------------------------------------------------
// 3. R always > 0 (clamped to 1e-6)
// ---------------------------------------------------------------------------

describe('computeFreshness — lower bound clamp', () => {
  it('returns R >= 1e-6 even after an astronomically long elapsed time', () => {
    const farFutureMs = BASE_NOW + 1e15; // ~31 million years
    const state = makeState({ status: 'ghost', reinforcements: 1, lastReinforcedAt: BASE_NOW });
    const { R } = computeFreshness(state, farFutureMs, DEFAULT_CONFIG);
    expect(R).toBeGreaterThanOrEqual(1e-6);
  });
});

// ---------------------------------------------------------------------------
// 4. R never > 1
// ---------------------------------------------------------------------------

describe('computeFreshness — upper bound clamp', () => {
  it('returns R <= 1 when nowMs < lastReinforcedAt (clock skew / negative delta)', () => {
    const state = makeState({ lastReinforcedAt: BASE_NOW + 10_000 }); // future lastReinforced
    const { R } = computeFreshness(state, BASE_NOW, DEFAULT_CONFIG);
    // deltaDays = max(0, negative) = 0 → R = exp(0) = 1
    expect(R).toBeLessThanOrEqual(1);
    expect(R).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 5. Band boundary conditions
// ---------------------------------------------------------------------------

describe('computeFreshness — band boundaries', () => {
  it('R = 0.70 → fresh', () => {
    // For owned, reinforcements=1, S = 10. Need delta s.t. exp(-delta/10) = 0.70.
    // delta = -10 * ln(0.70) ≈ 3.567 days
    const S = 10;
    const delta = -S * Math.log(0.7);
    const nowMs = BASE_NOW + delta * 86_400_000;
    const state = makeState({ status: 'owned', reinforcements: 1, lastReinforcedAt: BASE_NOW });
    const { R, band } = computeFreshness(state, nowMs, DEFAULT_CONFIG);
    expect(R).toBeCloseTo(0.7, 5);
    expect(band).toBe('fresh');
  });

  it('R = 0.39 → rotting', () => {
    // Need exp(-delta/S) ≈ 0.39. delta = -S * ln(0.39)
    const S = 10;
    const delta = -S * Math.log(0.39);
    const nowMs = BASE_NOW + delta * 86_400_000;
    const state = makeState({ status: 'owned', reinforcements: 1, lastReinforcedAt: BASE_NOW });
    const { R, band } = computeFreshness(state, nowMs, DEFAULT_CONFIG);
    expect(R).toBeCloseTo(0.39, 5);
    expect(band).toBe('rotting');
  });

  it('R in [0.40, 0.70) → fading', () => {
    // R = 0.55 → fading. delta = -S * ln(0.55)
    const S = 10;
    const delta = -S * Math.log(0.55);
    const nowMs = BASE_NOW + delta * 86_400_000;
    const state = makeState({ status: 'owned', reinforcements: 1, lastReinforcedAt: BASE_NOW });
    const { R, band } = computeFreshness(state, nowMs, DEFAULT_CONFIG);
    expect(R).toBeCloseTo(0.55, 5);
    expect(band).toBe('fading');
  });
});

// ---------------------------------------------------------------------------
// 6. Reinforcement stability scaling (reinforcements 1 vs 7+)
// ---------------------------------------------------------------------------

describe('computeFreshness — stability scaling', () => {
  it('higher reinforcement count produces longer stability (larger S)', () => {
    const fiveDaysMs = 5 * 86_400_000;
    // reinforcements=1: S = 10*(1 + 0.5*min(0,6)) = 10
    const lowState = makeState({ status: 'owned', reinforcements: 1, lastReinforcedAt: BASE_NOW });
    // reinforcements=7: S = 10*(1 + 0.5*min(6,6)) = 10*4 = 40
    const highState = makeState({ status: 'owned', reinforcements: 7, lastReinforcedAt: BASE_NOW });

    const { R: lowR } = computeFreshness(lowState, BASE_NOW + fiveDaysMs, DEFAULT_CONFIG);
    const { R: highR } = computeFreshness(highState, BASE_NOW + fiveDaysMs, DEFAULT_CONFIG);

    expect(highR).toBeGreaterThan(lowR);

    // Also verify the exact S formula caps at 7 reinforcements (min(r-1,6)=6).
    // reinforcements=8 should produce same R as reinforcements=7.
    const maxState = makeState({ status: 'owned', reinforcements: 8, lastReinforcedAt: BASE_NOW });
    const { R: maxR } = computeFreshness(maxState, BASE_NOW + fiveDaysMs, DEFAULT_CONFIG);
    expect(maxR).toBeCloseTo(highR, 10);
  });

  it('reinforcements=0 falls back gracefully (no negative multiplier)', () => {
    // S = 10 * (1 + 0.5 * min(-1, 6)) = 10 * (1 - 0.5) = 5 when clamped to max(0,r-1)
    // But per spec: S0 * (1 + 0.5 * min(reinforcements-1, 6))
    // reinforcements=0: min(-1, 6) = -1 → S = 10 * 0.5 = 5
    // The clamp to max(0, rCount) in stabilityDays means rCount=0 → min(-1, 6) = -1 → S = 5
    const state = makeState({ status: 'owned', reinforcements: 0, lastReinforcedAt: BASE_NOW });
    const { R } = computeFreshness(state, BASE_NOW + 86_400_000, DEFAULT_CONFIG);
    expect(R).toBeGreaterThan(0);
    expect(R).toBeLessThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// 7. projectFreshness adds offset correctly
// ---------------------------------------------------------------------------

describe('projectFreshness', () => {
  it('R at offset=0 matches exp(0/S)=1 (freshly reinforced base)', () => {
    const state = makeState({ status: 'owned', reinforcements: 1, lastReinforcedAt: BASE_NOW });
    const { R } = projectFreshness(state, 0, DEFAULT_CONFIG);
    expect(R).toBe(1);
  });

  it('R at offset=5 matches the analytical value', () => {
    // S = 10*(1+0.5*min(0,6)) = 10. R = exp(-5/10) = exp(-0.5)
    const state = makeState({ status: 'owned', reinforcements: 1, lastReinforcedAt: BASE_NOW });
    const expected = Math.exp(-0.5);
    const { R } = projectFreshness(state, 5, DEFAULT_CONFIG);
    expect(R).toBeCloseTo(expected, 10);
  });

  it('offset=10 produces lower R than offset=5', () => {
    const state = makeState({ status: 'owned', reinforcements: 1, lastReinforcedAt: BASE_NOW });
    const { R: r5 } = projectFreshness(state, 5, DEFAULT_CONFIG);
    const { R: r10 } = projectFreshness(state, 10, DEFAULT_CONFIG);
    expect(r10).toBeLessThan(r5);
  });

  it('negative offset is clamped to 0 (no future concept)', () => {
    const state = makeState({ status: 'owned', reinforcements: 1, lastReinforcedAt: BASE_NOW });
    const { R: rNeg } = projectFreshness(state, -5, DEFAULT_CONFIG);
    const { R: rZero } = projectFreshness(state, 0, DEFAULT_CONFIG);
    expect(rNeg).toBe(rZero);
  });

  it('status=none always returns R=1 regardless of offset', () => {
    const state = makeState({ status: 'none' });
    const { R, band } = projectFreshness(state, 100, DEFAULT_CONFIG);
    expect(R).toBe(1);
    expect(band).toBe('fresh');
  });
});

// ---------------------------------------------------------------------------
// 8. getConceptStateAsOf with no events → initial state
// ---------------------------------------------------------------------------

describe('getConceptStateAsOf — no events', () => {
  it('returns initial state with status none and R=1 when event list is empty', () => {
    const result = getConceptStateAsOf([], 'some-concept', BASE_NOW, DEFAULT_CONFIG);
    expect(result.status).toBe('none');
    expect(result.reinforcements).toBe(0);
    expect(result.band).toBe('fresh');
    // Fresh result for none status
    const { R } = computeFreshness(result, BASE_NOW, DEFAULT_CONFIG);
    expect(R).toBe(1);
  });

  it('returns initial state when all events are for a different concept', () => {
    const events = [
      makeBronzeEvent({ conceptId: 'other-concept', kind: 'run' }),
    ];
    const result = getConceptStateAsOf(events, 'my-concept', BASE_NOW, DEFAULT_CONFIG);
    expect(result.status).toBe('none');
  });

  it('ignores events after T', () => {
    const futureTs = BASE_NOW + 10 * 86_400_000;
    const events = [
      makeBronzeEvent({
        id: 'evt-future',
        ts: new Date(futureTs),
        kind: 'run',
        evidence: 'proof',
        payload: { exitCode: 0 },
      }),
    ];
    // T = BASE_NOW (before the run event)
    const result = getConceptStateAsOf(events, 'test-concept', BASE_NOW, DEFAULT_CONFIG);
    expect(result.status).toBe('none');
  });
});

// ---------------------------------------------------------------------------
// 9. buildConceptStateHistory — basic SCD-2 shape
// ---------------------------------------------------------------------------

describe('buildConceptStateHistory', () => {
  it('returns empty array for no events matching the concept', () => {
    const events = [makeBronzeEvent({ conceptId: 'other' })];
    const rows = buildConceptStateHistory(events, 'my-concept', DEFAULT_CONFIG);
    expect(rows).toHaveLength(0);
  });

  it('last row always has validTo = null', () => {
    const events = [
      makeBronzeEvent({ id: 'e1', ts: new Date(BASE_NOW), kind: 'touch' }),
    ];
    const rows = buildConceptStateHistory(events, 'test-concept', DEFAULT_CONFIG);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[rows.length - 1]!.validTo).toBeNull();
  });

  it('rows are in ascending validFrom order', () => {
    const t0 = BASE_NOW;
    const t1 = BASE_NOW + 1 * 86_400_000;
    const t2 = BASE_NOW + 3 * 86_400_000;
    const events = [
      makeBronzeEvent({ id: 'e1', ts: new Date(t0), kind: 'touch' }),
      makeBronzeEvent({ id: 'e2', ts: new Date(t1), kind: 'run', evidence: 'proof', payload: { exitCode: 0 } }),
      makeBronzeEvent({ id: 'e3', ts: new Date(t2), kind: 'touch' }),
    ];
    const rows = buildConceptStateHistory(events, 'test-concept', DEFAULT_CONFIG);
    for (let i = 1; i < rows.length; i++) {
      const prevFrom =
        rows[i - 1]!.validFrom instanceof Date
          ? (rows[i - 1]!.validFrom as unknown as Date).getTime()
          : Number(rows[i - 1]!.validFrom);
      const currFrom =
        rows[i]!.validFrom instanceof Date
          ? (rows[i]!.validFrom as unknown as Date).getTime()
          : Number(rows[i]!.validFrom);
      expect(currFrom).toBeGreaterThanOrEqual(prevFrom);
    }
  });
});

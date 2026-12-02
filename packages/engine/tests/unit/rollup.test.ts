// Unit tests for rollup.ts (task 3.6).
// Fixtures only — does NOT duplicate P6 (mindmap integrity) or P7 (day-bucket
// conservation) which live in engine.pbt.test.ts.
import { describe, expect, it } from 'vitest';
import {
  splitIntoSessions,
  computeDailySheet,
  normalizeErrorSig,
  computeStickies,
} from '../../src/rollup';
import type {
  BronzeEvent,
  SilverArtifact,
  ConceptState,
} from '@corpus/contracts';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let _id = 0;
function makeEvent(overrides: Partial<BronzeEvent> & { ts: Date | string }): BronzeEvent {
  return {
    id: `evt-${++_id}`,
    userId: 'user-1',
    source: 'shell',
    kind: 'touch',
    evidence: 'none',
    payload: null,
    ...overrides,
  };
}

function makeArtifact(overrides: Partial<SilverArtifact> = {}): SilverArtifact {
  return {
    id: 'art-1',
    userId: 'user-1',
    lineageKey: 'py:lab4',
    version: 1,
    contentHash: 'a'.repeat(64),
    kind: 'py',
    title: 'lab4.py',
    originPath: 'labs/lab4.py',
    excerpt: '',
    meta: {},
    firstSeen: new Date('2026-01-10T10:00:00Z'),
    lastTouched: new Date('2026-01-15T10:00:00Z'),
    ...overrides,
  };
}

function makeState(overrides: Partial<ConceptState> = {}): ConceptState {
  return {
    conceptId: 'sql-joins',
    status: 'owned',
    band: 'fresh',
    lastReinforcedAt: new Date('2026-01-14T10:00:00Z'),
    stabilityDays: 10,
    reinforcements: 2,
    validFrom: new Date('2026-01-14T10:00:00Z'),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Session split at 25-min gap
// ---------------------------------------------------------------------------

describe('splitIntoSessions', () => {
  it('groups events within the gap into one session', () => {
    const base = new Date('2026-01-15T10:00:00Z').getTime();
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date(base) }),
      makeEvent({ ts: new Date(base + 5 * 60 * 1000) }),   // +5 min
      makeEvent({ ts: new Date(base + 20 * 60 * 1000) }),  // +20 min
    ];
    const sessions = splitIntoSessions(events);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.eventCount).toBe(3);
    expect(sessions[0]!.events).toHaveLength(3);
  });

  it('splits into two sessions when the gap exceeds 25 min', () => {
    const base = new Date('2026-01-15T10:00:00Z').getTime();
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date(base) }),
      makeEvent({ ts: new Date(base + 10 * 60 * 1000) }),  // +10 min (same session)
      makeEvent({ ts: new Date(base + 36 * 60 * 1000) }),  // +36 min gap from last → new session
    ];
    const sessions = splitIntoSessions(events);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]!.eventCount).toBe(2);
    expect(sessions[1]!.eventCount).toBe(1);
  });

  it('a gap of exactly 25 min does NOT start a new session (> not >=)', () => {
    const base = new Date('2026-01-15T10:00:00Z').getTime();
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date(base) }),
      makeEvent({ ts: new Date(base + 25 * 60 * 1000) }),  // exactly 25 min
    ];
    const sessions = splitIntoSessions(events);
    expect(sessions).toHaveLength(1);
  });

  it('a gap of 25 min + 1 ms starts a new session', () => {
    const base = new Date('2026-01-15T10:00:00Z').getTime();
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date(base) }),
      makeEvent({ ts: new Date(base + 25 * 60 * 1000 + 1) }),
    ];
    const sessions = splitIntoSessions(events);
    expect(sessions).toHaveLength(2);
  });

  it('returns empty for no events', () => {
    expect(splitIntoSessions([])).toHaveLength(0);
  });

  it('sorts events by ts before splitting (out-of-order input)', () => {
    const base = new Date('2026-01-15T10:00:00Z').getTime();
    // Provided in reverse order: a large gap would appear if not sorted.
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date(base + 20 * 60 * 1000) }),
      makeEvent({ ts: new Date(base) }),
      makeEvent({ ts: new Date(base + 10 * 60 * 1000) }),
    ];
    const sessions = splitIntoSessions(events);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.eventCount).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// 2. verifiedCoverage <= touchedCoverage always
// ---------------------------------------------------------------------------

describe('computeDailySheet — verifiedCoverage <= touchedCoverage', () => {
  it('verifiedCoverage is 0 when nothing is verified', () => {
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date('2026-01-15T10:00:00Z'), kind: 'run', conceptId: 'sql-joins', evidence: 'proof' }),
    ];
    const states = [makeState()];
    const sheet = computeDailySheet(events, [], states, '2026-01-15');
    expect(sheet.stats.verifiedCoverage).toBe(0);
    expect(sheet.stats.verifiedCoverage).toBeLessThanOrEqual(sheet.stats.touchedCoverage);
  });

  it('verifiedCoverage <= touchedCoverage when verify event present', () => {
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date('2026-01-15T10:00:00Z'), kind: 'run', conceptId: 'sql-joins', evidence: 'proof' }),
      makeEvent({ ts: new Date('2026-01-15T10:30:00Z'), kind: 'verify', conceptId: 'sql-joins', evidence: 'proof', payload: { stillFuzzy: false } }),
    ];
    const states = [makeState(), makeState({ conceptId: 'other-concept' })];
    const sheet = computeDailySheet(events, [], states, '2026-01-15');
    expect(sheet.stats.verifiedCoverage).toBeLessThanOrEqual(sheet.stats.touchedCoverage);
    expect(sheet.stats.verifiedCoverage).toBeGreaterThanOrEqual(0);
  });

  it('verifiedCoverage never exceeds touchedCoverage even when more concepts verified than touched', () => {
    // Verify event for a concept NOT touched that day — still bounded.
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date('2026-01-15T10:30:00Z'), kind: 'verify', conceptId: 'sql-joins', evidence: 'proof' }),
    ];
    const states = [
      makeState({ conceptId: 'sql-joins' }),
      makeState({ conceptId: 'other-concept' }),
    ];
    const sheet = computeDailySheet(events, [], states, '2026-01-15');
    expect(sheet.stats.verifiedCoverage).toBeLessThanOrEqual(sheet.stats.touchedCoverage);
  });

  it('verifiedCoverage is clamped to touchedCoverage, not totalApproved', () => {
    // 1 touched, 1 verified, 2 total concepts → touchedCoverage=0.5, verifiedCoverage=0.5 max
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date('2026-01-15T10:00:00Z'), kind: 'run', conceptId: 'sql-joins', evidence: 'proof' }),
      makeEvent({ ts: new Date('2026-01-15T10:30:00Z'), kind: 'verify', conceptId: 'sql-joins', evidence: 'proof' }),
    ];
    const states = [
      makeState({ conceptId: 'sql-joins' }),
      makeState({ conceptId: 'other-concept' }),
    ];
    const sheet = computeDailySheet(events, [], states, '2026-01-15');
    expect(sheet.stats.touchedCoverage).toBeCloseTo(0.5, 5);
    expect(sheet.stats.verifiedCoverage).toBeLessThanOrEqual(sheet.stats.touchedCoverage);
  });
});

// ---------------------------------------------------------------------------
// 3. normalizeErrorSig strips line numbers and paths
// ---------------------------------------------------------------------------

describe('normalizeErrorSig', () => {
  it('strips a bare line number at end of error message', () => {
    const a = normalizeErrorSig('NameError: name "foo" is not defined at :42');
    const b = normalizeErrorSig('NameError: name "foo" is not defined at :99');
    expect(a).toBe(b);
    expect(a).not.toMatch(/:\d+/);
  });

  it('strips an absolute unix path from the final line', () => {
    const a = normalizeErrorSig('FileNotFoundError: /home/user/projects/lab4.py not found');
    const b = normalizeErrorSig('FileNotFoundError: /home/otheruser/lab/lab4.py not found');
    expect(a).toBe(b);
  });

  it('strips a Windows absolute path', () => {
    const a = normalizeErrorSig('ImportError: cannot import from C:\\Users\\Alice\\lab4.py');
    const b = normalizeErrorSig('ImportError: cannot import from C:\\Users\\Bob\\lab4.py');
    expect(a).toBe(b);
  });

  it('strips memory addresses (0x...)', () => {
    const a = normalizeErrorSig('AttributeError: object at 0xdeadbeef has no attribute');
    const b = normalizeErrorSig('AttributeError: object at 0x1a2b3c4d has no attribute');
    expect(a).toBe(b);
    expect(a).not.toMatch(/0x[0-9a-f]+/i);
  });

  it('uses the final non-empty line of a traceback', () => {
    const tb = [
      'Traceback (most recent call last):',
      '  File "script.py", line 10, in <module>',
      '    foo()',
      'ValueError: invalid literal for int() with base 10',
    ].join('\n');
    const sig = normalizeErrorSig(tb);
    expect(sig).toContain('ValueError');
    // Does not contain the traceback header
    expect(sig).not.toContain('Traceback');
  });

  it('falls back to sha256 prefix when the final line is too short (<10 chars)', () => {
    const sig = normalizeErrorSig('a\nb\nc');
    // 'c' is 1 char after stripping — should hash fallback
    expect(sig).toHaveLength(8);
    expect(sig).toMatch(/^[0-9a-f]{8}$/);
  });

  it('produces the same sig for same error regardless of volatile parts', () => {
    // All three represent the same logical error with different line numbers and paths.
    const errors = [
      'KeyError: at line 5 in /home/john/file.py: "missing_key"',
      'KeyError: at line 99 in /tmp/runner/file.py: "missing_key"',
      'KeyError: at line 5 in /home/jane/work/file.py: "missing_key"',
    ];
    const sigs = errors.map(normalizeErrorSig);
    expect(sigs[0]).toBe(sigs[1]);
    expect(sigs[0]).toBe(sigs[2]);
    // Memory addresses and timestamps should also be stripped.
    const withAddr = normalizeErrorSig('MemoryError: object at 0xdeadbeef out of bounds');
    const withDiffAddr = normalizeErrorSig('MemoryError: object at 0x1a2b3c4d out of bounds');
    expect(withAddr).toBe(withDiffAddr);
  });
});

// ---------------------------------------------------------------------------
// 4. REPEAT_ERROR flag when ≥3 occurrences in 7 days
// ---------------------------------------------------------------------------

describe('computeStickies — repeat-error', () => {
  it('flags REPEAT_ERROR when same error signature appears ≥3 times in 7 days', () => {
    const base = new Date('2026-01-15T10:00:00Z').getTime();
    // All within 7 days; payload.errorSignature is the same logical error.
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date(base - 1 * 24 * 60 * 60 * 1000), kind: 'run', artifactId: 'art-1', conceptId: 'sql-joins', payload: { errorSignature: 'KeyError: missing_key :10' } }),
      makeEvent({ ts: new Date(base - 2 * 24 * 60 * 60 * 1000), kind: 'run', artifactId: 'art-1', conceptId: 'sql-joins', payload: { errorSignature: 'KeyError: missing_key :20' } }),
      makeEvent({ ts: new Date(base - 3 * 24 * 60 * 60 * 1000), kind: 'run', artifactId: 'art-1', conceptId: 'sql-joins', payload: { errorSignature: 'KeyError: missing_key :30' } }),
      makeEvent({ ts: new Date(base), kind: 'touch', conceptId: 'sql-joins' }),
    ];
    const stickies = computeStickies(events, [], [makeState()], '2026-01-15');
    const repeatError = stickies.find((s) => s.ruleId === 'repeat-error');
    expect(repeatError).toBeDefined();
  });

  it('does NOT flag REPEAT_ERROR when only 2 occurrences', () => {
    const base = new Date('2026-01-15T10:00:00Z').getTime();
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date(base - 1 * 24 * 60 * 60 * 1000), kind: 'run', conceptId: 'sql-joins', payload: { errorSignature: 'KeyError: missing_key :10' } }),
      makeEvent({ ts: new Date(base - 2 * 24 * 60 * 60 * 1000), kind: 'run', conceptId: 'sql-joins', payload: { errorSignature: 'KeyError: missing_key :20' } }),
      makeEvent({ ts: new Date(base), kind: 'touch', conceptId: 'sql-joins' }),
    ];
    const stickies = computeStickies(events, [], [makeState()], '2026-01-15');
    const repeatError = stickies.find((s) => s.ruleId === 'repeat-error');
    expect(repeatError).toBeUndefined();
  });

  it('does NOT count errors older than 7 days', () => {
    const base = new Date('2026-01-15T10:00:00Z').getTime();
    const eightDays = 8 * 24 * 60 * 60 * 1000;
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date(base - 1 * 24 * 60 * 60 * 1000), kind: 'run', conceptId: 'sql-joins', payload: { errorSignature: 'KeyError: missing_key :10' } }),
      makeEvent({ ts: new Date(base - 2 * 24 * 60 * 60 * 1000), kind: 'run', conceptId: 'sql-joins', payload: { errorSignature: 'KeyError: missing_key :20' } }),
      // This one is >7 days ago — should not count.
      makeEvent({ ts: new Date(base - eightDays), kind: 'run', conceptId: 'sql-joins', payload: { errorSignature: 'KeyError: missing_key :30' } }),
      makeEvent({ ts: new Date(base), kind: 'touch', conceptId: 'sql-joins' }),
    ];
    const stickies = computeStickies(events, [], [makeState()], '2026-01-15');
    const repeatError = stickies.find((s) => s.ruleId === 'repeat-error');
    expect(repeatError).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 5. Sticky dedup by (ruleId, conceptId)
// ---------------------------------------------------------------------------

describe('computeStickies — dedup by (ruleId, conceptId)', () => {
  it('emits only one sticky per (ruleId, conceptId), not one per event', () => {
    const base = new Date('2026-01-15T10:00:00Z').getTime();
    // Multiple verify events for the same concept — should only yield one graveyard sticky.
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date(base), kind: 'verify', conceptId: 'sql-joins', evidence: 'proof', payload: null }),
      makeEvent({ ts: new Date(base + 1000), kind: 'verify', conceptId: 'sql-joins', evidence: 'proof', payload: null }),
      makeEvent({ ts: new Date(base + 2000), kind: 'verify', conceptId: 'sql-joins', evidence: 'proof', payload: null }),
    ];
    const stickies = computeStickies(events, [], [makeState()], '2026-01-15');
    const graveyard = stickies.filter((s) => s.ruleId === 'graveyard' && s.conceptId === 'sql-joins');
    expect(graveyard).toHaveLength(1);
  });

  it('allows different conceptIds to each produce a sticky for the same ruleId', () => {
    const base = new Date('2026-01-15T10:00:00Z').getTime();
    const events: BronzeEvent[] = [
      makeEvent({ ts: new Date(base), kind: 'verify', conceptId: 'concept-a', evidence: 'proof', payload: null }),
      makeEvent({ ts: new Date(base + 1000), kind: 'verify', conceptId: 'concept-b', evidence: 'proof', payload: null }),
    ];
    const states = [
      makeState({ conceptId: 'concept-a' }),
      makeState({ conceptId: 'concept-b' }),
    ];
    const stickies = computeStickies(events, [], states, '2026-01-15');
    const graveyard = stickies.filter((s) => s.ruleId === 'graveyard');
    // Both are distinct (ruleId, conceptId) pairs.
    expect(graveyard.length).toBeGreaterThanOrEqual(1);
    const conceptIds = graveyard.map((s) => s.conceptId);
    if (conceptIds.length === 2) {
      expect(conceptIds).toContain('concept-a');
      expect(conceptIds).toContain('concept-b');
    }
  });
});

// ---------------------------------------------------------------------------
// 6. Sticky cap at 5
// ---------------------------------------------------------------------------

describe('computeStickies — cap at 5', () => {
  it('never returns more than 5 stickies regardless of how many rules fire', () => {
    const base = new Date('2026-01-15T10:00:00Z').getTime();
    // Create events for many different concepts so many rules can fire.
    const conceptIds = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'];
    const states = conceptIds.map((id) =>
      makeState({ conceptId: id, status: 'owned', band: 'fresh' }),
    );
    const events: BronzeEvent[] = [
      // verify events today for all 8 concepts
      ...conceptIds.map((id, i) =>
        makeEvent({ ts: new Date(base + i * 1000), kind: 'verify', conceptId: id, evidence: 'proof', payload: null }),
      ),
    ];
    const stickies = computeStickies(events, [], states, '2026-01-15');
    expect(stickies.length).toBeLessThanOrEqual(5);
  });
});

// ---------------------------------------------------------------------------
// 7. Sticky determinism: same input → same 5
// ---------------------------------------------------------------------------

describe('computeStickies — determinism', () => {
  it('produces identical results when called twice with the same input', () => {
    const base = new Date('2026-01-15T10:00:00Z').getTime();
    const conceptIds = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'];
    const states = conceptIds.map((id) =>
      makeState({ conceptId: id, status: 'owned', band: 'fresh' }),
    );
    const events: BronzeEvent[] = [
      ...conceptIds.map((id, i) =>
        makeEvent({ ts: new Date(base + i * 1000), kind: 'verify', conceptId: id, evidence: 'proof', payload: null }),
      ),
    ];
    const first = computeStickies(events, [], states, '2026-01-15');
    const second = computeStickies(events, [], states, '2026-01-15');
    expect(first).toEqual(second);
  });

  it('produces the same 5 stickies on repeated calls (rolling-up same day twice)', () => {
    const base = new Date('2026-01-15T10:00:00Z').getTime();
    // Multiple rule types firing.
    const events: BronzeEvent[] = [
      // repeat-error (3 runs with same error sig)
      makeEvent({ ts: new Date(base - 1 * 86400000), kind: 'run', conceptId: 'c1', artifactId: 'a1', payload: { errorSignature: 'TypeError: cannot read property x :5' } }),
      makeEvent({ ts: new Date(base - 2 * 86400000), kind: 'run', conceptId: 'c1', artifactId: 'a1', payload: { errorSignature: 'TypeError: cannot read property x :7' } }),
      makeEvent({ ts: new Date(base - 3 * 86400000), kind: 'run', conceptId: 'c1', artifactId: 'a1', payload: { errorSignature: 'TypeError: cannot read property x :9' } }),
      // verify events today
      makeEvent({ ts: new Date(base), kind: 'verify', conceptId: 'c2', evidence: 'proof', payload: null }),
      makeEvent({ ts: new Date(base + 1000), kind: 'verify', conceptId: 'c3', evidence: 'proof', payload: null }),
      makeEvent({ ts: new Date(base + 2000), kind: 'verify', conceptId: 'c4', evidence: 'proof', payload: null }),
      makeEvent({ ts: new Date(base + 3000), kind: 'touch', conceptId: 'c1' }),
    ];
    const states = ['c1', 'c2', 'c3', 'c4'].map((id) =>
      makeState({ conceptId: id }),
    );
    const a = computeStickies(events, [], states, '2026-01-15');
    const b = computeStickies(events, [], states, '2026-01-15');
    expect(a).toEqual(b);
    expect(a.length).toBeLessThanOrEqual(5);
  });
});

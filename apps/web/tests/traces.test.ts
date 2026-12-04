import { describe, expect, it } from 'vitest';
import type { BronzeEvent } from '@corpus/contracts';
import { collapseTraceEvents } from '../src/lib/traces';
import { formatStickyBody } from '../src/lib/formatSticky';
import { DemoPort } from '../src/ports/DemoPort';
import { todayKey } from '../src/lib/time';

const base = { userId: 'u', source: 'watch', evidence: 'none', payload: {} } as const;
function ev(id: string, kind: string, artifactId: string | undefined, ts: string): BronzeEvent {
  return { ...base, id, kind, artifactId, ts: new Date(ts) } as unknown as BronzeEvent;
}

describe('collapseTraceEvents', () => {
  it('keeps one row per capture (touch + concept event)', () => {
    const events = [
      ev('t1', 'touch', 'a1', '2026-12-03T10:00:00Z'),
      ev('c1', 'run', 'a1', '2026-12-03T10:00:00Z'),
    ];
    expect(collapseTraceEvents(events).map((e) => e.id)).toEqual(['c1']);
  });

  it('keeps a lone touch (real ambient capture with no concept event)', () => {
    const events = [ev('t1', 'touch', 'a1', '2026-12-03T10:00:00Z')];
    expect(collapseTraceEvents(events).map((e) => e.id)).toEqual(['t1']);
  });

  it('does not collapse touches from a different capture window', () => {
    const events = [
      ev('c1', 'run', 'a1', '2026-12-03T10:00:00Z'),
      ev('t2', 'touch', 'a1', '2026-12-03T10:20:00Z'),
    ];
    expect(collapseTraceEvents(events).map((e) => e.id)).toEqual(['c1', 't2']);
  });

  it('keeps events with no artifact', () => {
    const events = [ev('s1', 'sticky', undefined, '2026-12-03T10:00:00Z')];
    expect(collapseTraceEvents(events)).toHaveLength(1);
  });

  it('filters out capsule internal events from the trace rail', () => {
    const events = [
      ev('cap1', 'capsule', 'a1', '2026-12-03T10:00:00Z'),
      ev('run1', 'run', 'a1', '2026-12-03T10:01:00Z'),
    ];
    const result = collapseTraceEvents(events);
    expect(result.map((e) => e.id)).toEqual(['run1']);
    expect(result.find((e) => e.kind === 'capsule')).toBeUndefined();
  });

  it('filters out all capsule events even without other events', () => {
    const events = [ev('cap1', 'capsule', undefined, '2026-12-03T10:00:00Z')];
    expect(collapseTraceEvents(events)).toHaveLength(0);
  });

  it('the seeded demo ledger has no duplicated trace rows', async () => {
    const store = new Map<string, string>();
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    };
    const port = new DemoPort();
    await port.whenReady();
    const snap = await port.snapshot();
    const today = snap.events.filter((e) => e.ts.toDateString() === new Date().toDateString());
    const collapsed = collapseTraceEvents(today);
    expect(today.length).toBeGreaterThanOrEqual(collapsed.length);
    const keys = collapsed.map((e) => `${e.artifactId}|${e.source}|${e.ts.toISOString()}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(todayKey()).toBe(snap.dayKey);
  });
});

describe('formatStickyBody', () => {
  it('passes through hand-authored body (no ruleId)', () => {
    const result = formatStickyBody({ body: 'Review Hive join before class', ruleId: undefined });
    expect(result).toBe('Review Hive join before class');
  });

  it('replaces robotic "Concept is rotting" copy with human-readable text', () => {
    const result = formatStickyBody({
      body: 'Concept is rotting (R=0.18) — reinforcement needed',
      ruleId: 'fading-soon',
      conceptTitle: 'SQL Window Functions',
      freshnessPercent: 18,
    });
    expect(result).toContain('SQL Window Functions');
    expect(result).toContain('18%');
    expect(result).not.toContain('R=0.18');
    expect(result).not.toMatch(/reinforcement needed/i);
  });

  it('formats repeat-error with error signature', () => {
    const result = formatStickyBody({
      body: '',
      ruleId: 'repeat-error',
      conceptTitle: 'Hive Bucketing',
      errorSignature: 'AnalysisException: cannot resolve column',
    });
    expect(result).toContain('AnalysisException');
    expect(result).toContain('Hive Bucketing');
  });

  it('formats watched-not-run with watch minutes', () => {
    const result = formatStickyBody({
      body: '',
      ruleId: 'watched-not-run',
      conceptTitle: 'Spark Streaming',
      watchMinutes: 52,
    });
    expect(result).toContain('52m');
    expect(result).toContain('Spark Streaming');
  });

  it('formats paste-burst / unfinished with line count', () => {
    const result = formatStickyBody({
      body: '',
      ruleId: 'unfinished',
      conceptTitle: 'Hive Bucketing',
      linesAdded: 84,
    });
    expect(result).toContain('+84');
    expect(result).toContain('Borrowed');
  });

  it('graveyard rule urges revival', () => {
    const result = formatStickyBody({
      body: '',
      ruleId: 'graveyard',
      conceptTitle: 'MapReduce Internals',
      freshnessPercent: 8,
    });
    expect(result.toLowerCase()).toMatch(/graveyard|revive|below/);
  });
});

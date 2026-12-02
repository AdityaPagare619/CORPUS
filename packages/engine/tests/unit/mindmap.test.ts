// Lean unit tests for the Tier-2 day-mindmap projection (requirement 12).
// Full day-wise integrity PBT coverage lives in engine.pbt.test.ts (P6).
import { describe, expect, it } from 'vitest';
import type {
  BronzeEvent,
  ConceptNode,
  ConceptState,
  SilverArtifact,
} from '@corpus/contracts';
import { getDayMindmap } from '../../src/mindmap';

const HASH = 'a'.repeat(64);

function concept(slug: string, module: string, approved = true): ConceptNode {
  return {
    slug,
    title: slug,
    module,
    parentId: undefined,
    weightHours: 4,
    keywords: [slug],
    seedQuestions: [],
    approved,
    source: 'seed',
  };
}

function artifact(id: string, title: string, errorSignature?: string): SilverArtifact {
  return {
    id,
    userId: 'u1',
    lineageKey: `py:${id}`,
    version: 1,
    contentHash: HASH,
    kind: 'py',
    title,
    originPath: `/work/${id}.py`,
    excerpt: '',
    meta: errorSignature ? { errorSignature } : {},
    firstSeen: new Date('2026-03-10T10:00:00Z'),
    lastTouched: new Date('2026-03-10T10:00:00Z'),
  };
}

function event(
  id: string,
  tsIso: string,
  kind: BronzeEvent['kind'],
  opts: { conceptId?: string; artifactId?: string; payload?: unknown } = {},
): BronzeEvent {
  return {
    id,
    userId: 'u1',
    ts: new Date(tsIso),
    source: 'watch',
    kind,
    evidence: 'none',
    payload: opts.payload ?? {},
    conceptId: opts.conceptId,
    artifactId: opts.artifactId,
  };
}

function state(conceptId: string): ConceptState {
  return {
    conceptId,
    status: 'ghost',
    band: 'fresh',
    lastReinforcedAt: new Date('2026-03-10T10:00:00Z'),
    stabilityDays: 3,
    reinforcements: 1,
    validFrom: new Date('2026-03-10T10:00:00Z'),
    validTo: null,
  };
}

const CONCEPTS = [
  concept('spark-rdd', 'big-data-stack'),
  concept('sql-joins', 'sql-analytics'),
  concept('unapproved-topic', 'big-data-stack', false),
];

describe('getDayMindmap', () => {
  it('returns an empty projection for a day with zero matching events (12.4)', () => {
    const events = [event('e1', '2026-03-09T10:00:00Z', 'read', { conceptId: 'spark-rdd' })];
    const out = getDayMindmap(events, [], CONCEPTS, [], '2026-03-10');
    expect(out).toEqual({ dayKey: '2026-03-10', concepts: [] });
  });

  it('returns an empty projection on entirely empty inputs', () => {
    expect(getDayMindmap([], [], [], [], '2026-03-10')).toEqual({
      dayKey: '2026-03-10',
      concepts: [],
    });
  });

  it('excludes unapproved concepts even when touched that day (12.5)', () => {
    const events = [
      event('e1', '2026-03-10T05:00:00Z', 'read', { conceptId: 'unapproved-topic' }),
      event('e2', '2026-03-10T06:00:00Z', 'read', { conceptId: 'spark-rdd' }),
    ];
    const out = getDayMindmap(events, [], CONCEPTS, [], '2026-03-10');
    expect(out.concepts.map((c) => c.slug)).toEqual(['spark-rdd']);
  });

  it('excludes system events (sticky/capsule) from day attribution', () => {
    const events = [
      event('e1', '2026-03-10T05:00:00Z', 'sticky', { conceptId: 'spark-rdd' }),
      event('e2', '2026-03-10T05:30:00Z', 'capsule', { conceptId: 'sql-joins' }),
    ];
    expect(getDayMindmap(events, [], CONCEPTS, [], '2026-03-10').concepts).toEqual([]);
  });

  it('buckets by dayKey in the given tz (IST default)', () => {
    // 2026-03-10T20:00:00Z = 2026-03-11 01:30 IST.
    const events = [event('e1', '2026-03-10T20:00:00Z', 'read', { conceptId: 'spark-rdd' })];
    expect(getDayMindmap(events, [], CONCEPTS, [], '2026-03-10').concepts).toEqual([]);
    expect(getDayMindmap(events, [], CONCEPTS, [], '2026-03-11').concepts.map((c) => c.slug))
      .toEqual(['spark-rdd']);
    // Same instant under UTC belongs to 2026-03-10.
    expect(
      getDayMindmap(events, [], CONCEPTS, [], '2026-03-10', 'UTC')
        .concepts.map((c) => c.slug),
    ).toEqual(['spark-rdd']);
  });

  it('attaches the parent module pillar for each projected concept', () => {
    const events = [
      event('e1', '2026-03-10T05:00:00Z', 'read', { conceptId: 'sql-joins' }),
    ];
    const out = getDayMindmap(events, [], CONCEPTS, [], '2026-03-10');
    expect(out.concepts[0]?.module).toBe('sql-analytics');
  });

  it('keeps only the top-2 linked artifacts by link confidence', () => {
    const artifacts = [
      artifact('a1', 'lab1'),
      artifact('a2', 'lab2'),
      artifact('a3', 'lab3'),
    ];
    const events = [
      event('e1', '2026-03-10T05:00:00Z', 'file', {
        conceptId: 'spark-rdd',
        artifactId: 'a1',
        payload: { linkConfidence: 0.9 },
      }),
      event('e2', '2026-03-10T05:10:00Z', 'file', {
        conceptId: 'spark-rdd',
        artifactId: 'a2',
        payload: { linkConfidence: 0.5 },
      }),
      event('e3', '2026-03-10T05:20:00Z', 'file', {
        conceptId: 'spark-rdd',
        artifactId: 'a3',
        payload: { linkConfidence: 0.7 },
      }),
    ];
    const out = getDayMindmap(events, artifacts, CONCEPTS, [], '2026-03-10');
    const refs = out.concepts[0]?.artifacts ?? [];
    expect(refs.map((a) => a.artifactId)).toEqual(['a1', 'a3']);
    expect(refs.every((a) => a.title !== undefined)).toBe(true);
  });

  it('attaches the day error signatures from artifact meta and event payloads, deduped', () => {
    const artifacts = [
      artifact('a1', 'lab1', 'AnalysisException: cannot resolve column'),
    ];
    const events = [
      event('e1', '2026-03-10T05:00:00Z', 'run', {
        conceptId: 'spark-rdd',
        artifactId: 'a1',
        payload: { errorSignature: 'AnalysisException: cannot resolve column' },
      }),
      event('e2', '2026-03-10T05:10:00Z', 'run', {
        conceptId: 'spark-rdd',
        artifactId: 'a1',
        payload: { errorSignature: 'Py4JJavaError: ThreadPool' },
      }),
    ];
    const out = getDayMindmap(events, artifacts, CONCEPTS, [], '2026-03-10');
    expect(out.concepts[0]?.errorSignatures).toEqual([
      'AnalysisException: cannot resolve column',
      'Py4JJavaError: ThreadPool',
    ]);
  });

  it('is pure: repeated calls with the same inputs yield identical results', () => {
    const events = [
      event('e1', '2026-03-10T05:00:00Z', 'read', { conceptId: 'spark-rdd' }),
      event('e2', '2026-03-10T05:05:00Z', 'run', { conceptId: 'sql-joins', artifactId: 'a1' }),
    ];
    const artifacts = [artifact('a1', 'lab1')];
    const states = [state('sql-joins')];
    const first = getDayMindmap(events, artifacts, CONCEPTS, states, '2026-03-10');
    const second = getDayMindmap(events, artifacts, CONCEPTS, states, '2026-03-10');
    expect(first).toEqual(second);
    expect(first.concepts.map((c) => c.slug)).toEqual(['sql-joins', 'spark-rdd']);
  });
});

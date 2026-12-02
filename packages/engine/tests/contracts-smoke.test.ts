// Contract schema unit tests (task 1.2): lean examples covering parse
// acceptance, enum/slug rejection, bounds, and the untrusted envelope.
// Complements PBT property A1 (schema rejection & parse idempotence).
import { describe, expect, it } from 'vitest';
import {
  BronzeEventSchema,
  ConceptLinkSchema,
  ConceptNodeSchema,
  ConceptStateSchema,
  DailySheetSchema,
  DayMindmapProjectionSchema,
  MCPRequestSchema,
  SilverArtifactSchema,
  StickyNoteSchema,
  UntrustedEnvelopeSchema,
} from '@corpus/contracts';

describe('task 1.2 contract schemas (smoke)', () => {
  const ts = '2025-10-31T18:29:59.000Z';

  it('parses a valid BronzeEvent (ISO ts coerced to Date)', () => {
    const e = BronzeEventSchema.parse({
      id: 'e1',
      userId: 'u1',
      ts,
      source: 'watch',
      kind: 'touch',
      evidence: 'none',
      payload: { any: 'thing' },
    });
    expect(e.ts instanceof Date).toBe(true);
  });

  it('rejects a bad EventKind', () => {
    expect(() =>
      BronzeEventSchema.parse({
        id: 'e2',
        userId: 'u1',
        ts,
        source: 'watch',
        kind: 'explode',
        evidence: 'none',
        payload: null,
      }),
    ).toThrow(/kind/);
  });

  it('rejects a non-kebab concept slug', () => {
    expect(() =>
      ConceptNodeSchema.parse({
        slug: 'Not Kebab',
        title: 'T',
        module: 'm1',
        weightHours: 3,
        keywords: ['a'],
        seedQuestions: [],
        approved: true,
        source: 'seed',
      }),
    ).toThrow();
  });

  it('parses SilverArtifact with version >= 1 and hex hash', () => {
    expect(() =>
      SilverArtifactSchema.parse({
        id: 'a1',
        userId: 'u1',
        lineageKey: 'py:lab4',
        version: 0,
        contentHash: 'x'.repeat(64),
        kind: 'py',
        title: 'lab4',
        originPath: 'labs/lab4.py',
        excerpt: 'print(1)',
        firstSeen: ts,
        lastTouched: ts,
      }),
    ).toThrow(/version/);
    const a = SilverArtifactSchema.parse({
      id: 'a1',
      userId: 'u1',
      lineageKey: 'py:lab4',
      version: 2,
      contentHash: 'a'.repeat(64),
      kind: 'py',
      title: 'lab4',
      originPath: 'labs/lab4.py',
      excerpt: 'print(1)',
      firstSeen: ts,
      lastTouched: ts,
    });
    expect(a.version).toBe(2);
  });

  it('validates ConceptState SCD-2 fields', () => {
    const s = ConceptStateSchema.parse({
      conceptId: 'c1',
      status: 'owned',
      band: 'fresh',
      lastReinforcedAt: ts,
      stabilityDays: 10,
      reinforcements: 2,
      validFrom: ts,
      validTo: null,
    });
    expect(s.status).toBe('owned');
  });

  it('rejects verifiedCoverage > touchedCoverage in DailySheet', () => {
    expect(() =>
      DailySheetSchema.parse({
        day: '2025-10-31',
        tz: 'Asia/Kolkata',
        stats: {
          activeMin: 60,
          watchMin: 30,
          runs: 3,
          touchedCoverage: 0.5,
          verifiedCoverage: 0.7,
        },
        sessions: [{ start: ts, end: ts, eventCount: 1 }],
      }),
    ).toThrow(/verifiedCoverage/);
  });

  it('parses StickyNote and DayMindmapProjection', () => {
    expect(
      StickyNoteSchema.parse({
        day: '2025-10-31',
        ruleId: 'repeat-error',
        body: 'Hive column error again',
        priority: 2,
      }).ruleId,
    ).toBe('repeat-error');
    const p = DayMindmapProjectionSchema.parse({
      dayKey: '2025-10-31',
      concepts: [
        {
          slug: 'hive-partitions',
          module: 'big-data-modules',
          artifacts: [{ artifactId: 'a1', title: 'lab4' }],
          errorSignatures: ['AnalysisException: cannot resolve column'],
        },
      ],
    });
    expect(p.concepts[0]!.slug).toBe('hive-partitions');
  });

  it('validates ConceptLink confidence bounds and MCP schemas', () => {
    expect(() =>
      ConceptLinkSchema.parse({
        artifactId: 'a1',
        conceptId: 'c1',
        confidence: 1.5,
        method: 'rule',
      }),
    ).toThrow(/confidence/);
    const req = MCPRequestSchema.parse({ tool: 'corpus_today', args: {} });
    expect(req.tool).toBe('corpus_today');
    const env = UntrustedEnvelopeSchema.parse({
      untrusted_user_content: true,
      data: { text: 'x' },
    });
    expect(env.data).toEqual({ text: 'x' });
    expect(() =>
      UntrustedEnvelopeSchema.parse({ untrusted_user_content: false, data: 1 }),
    ).toThrow();
  });
});

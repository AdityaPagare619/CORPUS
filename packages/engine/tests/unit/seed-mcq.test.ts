import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConceptNodeSchema } from '@corpus/contracts';
import { validateSyllabus } from '../../src/config';

const seedPath = resolve(import.meta.dirname, '../../../../seed/syllabus.cdac-pgcp-bda.json');

const CANONICAL_SLUGS = [
  'bigdata.hdfs',
  'bigdata.hive.part',
  'bigdata.hive.bucket',
  'bigdata.spark.join',
  'bigdata.spark.stream',
  'bigdata.spark.win',
  'dbms.sql.window',
  'python.pandas.clean',
  'viz.dashboard.hierarchy',
] as const;

function loadSeed(): any {
  return JSON.parse(readFileSync(seedPath, 'utf8'));
}

describe('C-DAC seed — canonical slugs + offline MCQ compatibility', () => {
  it('keeps validateSyllabus() backwards compatible without seed_questions', () => {
    const r = validateSyllabus({
      slug: 'demo',
      name: 'Demo',
      totalHours: 1,
      modules: [{ slug: 'm', name: 'M', weight_hours: 1, keywords: ['k'] }],
      concepts: [
        {
          slug: 'm.c',
          title: 'C',
          module: 'm',
          weightHours: 1,
          keywords: ['k1', 'k2', 'k3', 'k4'],
          seedQuestions: ['existing string question'],
          approved: true,
          source: 'seed',
        },
      ],
    });
    expect(r.ok).toBe(true);
  });

  it('has 11 modules, 77 concepts, exactly 1200 hours, canonical slugs, >=4 keywords', () => {
    const seed = loadSeed();
    expect(seed.totalHours).toBe(1200);
    expect(seed.modules).toHaveLength(11);
    expect(seed.concepts).toHaveLength(77);
    expect(seed.modules.reduce((a: number, m: any) => a + m.weight_hours, 0)).toBe(1200);

    const slugs = new Set(seed.concepts.map((c: any) => c.slug));
    expect(slugs.size).toBe(77);
    for (const slug of CANONICAL_SLUGS) expect(slugs.has(slug)).toBe(true);

    const perModule: Record<string, number> = {};
    for (const c of seed.concepts) {
      expect(c.approved).toBe(true);
      expect(c.source).toBe('seed');
      expect(c.keywords.length).toBeGreaterThanOrEqual(4);
      expect(Array.isArray(c.seedQuestions)).toBe(true);
      expect(c.seedQuestions.length).toBeGreaterThanOrEqual(1);
      perModule[c.module] = (perModule[c.module] ?? 0) + c.weightHours;
    }
    for (const m of seed.modules) expect(Math.abs((perModule[m.slug] ?? 0) - m.weight_hours)).toBeLessThanOrEqual(1);
  });

  it('adds optional seed_questions MCQ while keeping seedQuestions strings intact', () => {
    const seed = loadSeed();
    for (const c of seed.concepts) {
      expect(Array.isArray(c.seedQuestions)).toBe(true);
      expect(c.seedQuestions.every((q: unknown) => typeof q === 'string')).toBe(true);
      expect(Array.isArray(c.seed_questions)).toBe(true);
      expect(c.seed_questions.length).toBeGreaterThanOrEqual(1);
      for (const q of c.seed_questions) {
        expect(typeof q.question).toBe('string');
        expect(Array.isArray(q.choices)).toBe(true);
        expect(q.choices.length).toBeGreaterThanOrEqual(2);
        expect(Number.isInteger(q.answerIndex)).toBe(true);
        expect(q.answerIndex).toBeGreaterThanOrEqual(0);
        expect(q.answerIndex).toBeLessThan(q.choices.length);
        expect(typeof q.explanation).toBe('string');
      }
    }
    for (const slug of CANONICAL_SLUGS) {
      const c = seed.concepts.find((x: any) => x.slug === slug);
      expect(c.seed_questions.length).toBeGreaterThanOrEqual(2);
    }
    expect(ConceptNodeSchema.safeParse(seed.concepts[0]).success).toBe(true);
  });

  it('validateSyllabus() preserves seed_questions without rejecting MCQ', () => {
    const seed = loadSeed();
    const r = validateSyllabus(seed);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const all = r.syllabus.modules.flatMap((m) => m.concepts);
    expect(all).toHaveLength(77);
    for (const c of all) {
      expect(c.seed_questions?.length ?? 0).toBeGreaterThanOrEqual(1);
      expect(c.seedQuestions.every((q) => typeof q === 'string')).toBe(true);
    }
  });
});

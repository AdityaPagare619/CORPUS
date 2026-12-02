// Lean unit tests for linker.ts (task 3.1, Requirement 6). Example/edge
// fixtures only — the user-link precedence property (A2 / Property 11)
// lives in the PBT suite and is not duplicated here.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MIN_CONFIDENCE,
  isUnmapped,
  linkConcepts,
} from '../../src/linker';
import type { ConceptNode, NormalizedItem } from '@corpus/contracts';
import type { LinkResult } from '../../src/linker';

/** Narrows a linker result to the links array, failing the test if unmapped. */
function links(result: LinkResult[] | { unmapped: true }): LinkResult[] {
  if (isUnmapped(result)) throw new Error('expected rule links, got unmapped');
  return result;
}

function makeConcept(overrides: Partial<ConceptNode> = {}): ConceptNode {
  return {
    slug: 'sql-joins',
    title: 'SQL Joins',
    module: 'dbms',
    weightHours: 8,
    keywords: ['join', 'inner join', 'sql'],
    seedQuestions: [],
    approved: true,
    source: 'seed',
    ...overrides,
  };
}

function makeItem(overrides: Partial<NormalizedItem> = {}): NormalizedItem {
  return {
    kind: 'sql',
    title: 'joins practice',
    text: 'select * from a inner join b on a.id = b.id',
    meta: {},
    evidence: 'claimed',
    events: [],
    source: 'drop',
    ...overrides,
  };
}

describe('linker — manual concept slug', () => {
  it('links the manual slug with confidence 1.0 and method user (6.2)', () => {
    const concepts = [
      makeConcept(),
      makeConcept({ slug: 'indexes', title: 'Indexes', keywords: ['btree', 'index'] }),
    ];
    const result = linkConcepts(
      makeItem({
        manualConceptSlug: 'indexes',
        text: 'join join join inner join',
      }),
      concepts,
    );
    expect(result).toEqual([
      { conceptSlug: 'indexes', confidence: 1, method: 'user' },
    ]);
  });

  it('returns unmapped when the manual slug is unknown or unapproved (6.5)', () => {
    const concepts = [
      makeConcept(),
      makeConcept({ slug: 'ai-concept', approved: false, keywords: ['join'] }),
    ];
    const unknown = linkConcepts(
      makeItem({ manualConceptSlug: 'nope-nope' }),
      concepts,
    );
    expect(isUnmapped(unknown)).toBe(true);

    const unapproved = linkConcepts(
      makeItem({ manualConceptSlug: 'ai-concept' }),
      concepts,
    );
    expect(isUnmapped(unapproved)).toBe(true);
  });
});

describe('linker — rule scoring', () => {
  it('returns the top 2 approved concepts above the threshold (6.1)', () => {
    const concepts = [
      makeConcept({ slug: 'a-joins', keywords: ['join'] }),
      makeConcept({ slug: 'b-joins', keywords: ['join'] }),
      makeConcept({ slug: 'c-joins', keywords: ['join'] }),
    ];
    const item = makeItem({ text: 'a join b join c join' });
    const result = linkConcepts(item, concepts);
    if (isUnmapped(result)) throw new Error('expected rule links');
    // All three score identically; lexicographic tie-break keeps a, b.
    expect(result).toHaveLength(2);
    expect(result.map((r) => r.conceptSlug)).toEqual(['a-joins', 'b-joins']);
    expect(result.every((r) => r.method === 'rule')).toBe(true);
    expect(result.every((r) => r.confidence >= DEFAULT_MIN_CONFIDENCE)).toBe(true);
  });

  it('weights title ×3, imports ×2, text ×1 and ranks accordingly', () => {
    const concepts = [
      makeConcept({ slug: 'a-title-hit', keywords: ['pandas'] }),
      makeConcept({ slug: 'b-text-hit', keywords: ['usage'] }),
    ];
    const item = makeItem({
      title: 'pandas notebook',
      meta: { imports: [] },
      text: 'pandas usage',
    });
    // a-title-hit: 3 (title) + 1 (text) = 4 → 4/6; b-text-hit: 1 (text) → 1/6.
    const ranked = links(linkConcepts(item, concepts));
    expect(ranked[0]!.conceptSlug).toBe('a-title-hit');
    expect(ranked[0]!.confidence).toBeCloseTo(4 / 6, 10);
    expect(ranked[1]!.conceptSlug).toBe('b-text-hit');
    expect(ranked[1]!.confidence).toBeCloseTo(1 / 6, 10);

    // The import field (weight 2) alone also clears the threshold.
    const importItem = makeItem({
      title: 'session notes',
      meta: { imports: ['import pandas as pd'] },
      text: 'nothing relevant here',
    });
    const importRanked = links(linkConcepts(importItem, concepts));
    expect(importRanked[0]!.conceptSlug).toBe('a-title-hit');
    expect(importRanked[0]!.confidence).toBeCloseTo(2 / 6, 10);
  });

  it('matches whole words case-insensitively, not substrings', () => {
    const concepts = [makeConcept({ slug: 'regex', keywords: ['cat'] })];
    const item = makeItem({
      title: 'concat helpers',
      text: 'The CAT sat. Not a category or bobcat.',
    });
    const result = links(linkConcepts(item, concepts));
    // 'cat' hits once in text; 'concat'/'category'/'bobcat' do not count.
    expect(result[0]!.confidence).toBeCloseTo(1 / 6, 10);
  });

  it('returns unmapped when nothing clears the threshold (6.4)', () => {
    const concepts = [makeConcept({ slug: 'kmeans', keywords: ['kmeans'] })];
    const result = linkConcepts(
      makeItem({ title: 'unrelated', text: 'completely unrelated prose' }),
      concepts,
    );
    expect(result).toEqual({ unmapped: true });
  });

  it('excludes unapproved concepts from scoring (6.5)', () => {
    const concepts = [
      makeConcept({ slug: 'approved-joins', keywords: ['join'] }),
      makeConcept({ slug: 'pending-joins', keywords: ['join'], approved: false }),
    ];
    const result = linkConcepts(
      makeItem({ title: 'join', text: 'join' }),
      concepts,
    );
    expect(links(result).map((r) => r.conceptSlug)).toEqual(['approved-joins']);
  });
});

describe('linker — user-link precedence', () => {
  it('never overwrites an existing user link on a subsequent rule run (6.3)', () => {
    const concepts = [
      makeConcept({ slug: 'user-pinned', keywords: ['join'] }),
      makeConcept({ slug: 'rule-candidate', keywords: ['join'] }),
    ];
    const result = links(
      linkConcepts(
        makeItem({ title: 'join', text: 'join join' }),
        concepts,
        { userLinkedConceptIds: ['user-pinned'] },
      ),
    );
    // The user-pinned concept is skipped by the rule run; only the
    // other candidate is linked (and remains a rule link).
    expect(result.map((r) => r.conceptSlug)).toEqual(['rule-candidate']);
    expect(result[0]!.method).toBe('rule');
  });
});

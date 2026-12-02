// Deterministic concept linking (Requirement 6, design §linker.ts).
// Pure: no DOM, no fetch, no fs, no node:* builtins. The engine never
// mutates inputs; hosts own persistence of whatever links this returns.
import type { ConceptNode, NormalizedItem } from '@corpus/contracts';

/** One link decision for a single concept. */
export interface LinkResult {
  conceptSlug: string;
  /** Normalized score in [0, 1]; manual links are always 1.0. */
  confidence: number;
  method: 'rule' | 'user';
}

/** `unmapped` sentinel: no concept cleared the threshold (6.4). */
export interface Unmapped {
  unmapped: true;
}

export function isUnmapped(result: LinkResult[] | Unmapped): result is Unmapped {
  return (result as Unmapped).unmapped === true;
}

/** Options for a linking run. */
export interface LinkOptions {
  /**
   * Normalized-score floor in (0, 1]. Defaults to `DEFAULT_MIN_CONFIDENCE`
   * (= one nonzero keyword hit), per design §linker.ts step 2.
   */
  minConfidence?: number;
  /**
   * Concept ids (slugs) already carrying a `method: 'user'` link on this
   * artifact. Rule scoring skips them so a later run can never overwrite a
   * user link (6.3).
   */
  userLinkedConceptIds?: readonly string[];
}

/**
 * Normalization scale: the weighted score of one hit in every field
 * (title ×3 + imports/headings ×2 + text ×1 = 6). A single text hit
 * (score 1) therefore normalizes to 1/6 — the default threshold, i.e.
 * "a nonzero keyword hit" clears it.
 */
export const LINK_SCORE_SCALE = 6;
export const DEFAULT_MIN_CONFIDENCE = 1 / LINK_SCORE_SCALE;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Case-insensitive whole-word/phrase match count. */
function countWholeWord(haystack: string, needle: string): number {
  if (needle.length === 0) return 0;
  const re = new RegExp(
    `(?<![A-Za-z0-9_])${escapeRegExp(needle)}(?![A-Za-z0-9_])`,
    'gi',
  );
  let count = 0;
  for (const _ of haystack.matchAll(re)) count++;
  return count;
}

/** Weight-2 haystack: import lines + headings, both optional in `meta`. */
function weightTwoText(item: NormalizedItem): string {
  const parts: string[] = [];
  const imports = item.meta?.imports;
  if (Array.isArray(imports)) parts.push(...imports);
  const headings = (item.meta as { headings?: unknown } | undefined)?.headings;
  if (Array.isArray(headings)) {
    for (const h of headings) if (typeof h === 'string') parts.push(h);
  }
  return parts.join('\n');
}

interface Scored {
  concept: ConceptNode;
  raw: number;
  confidence: number;
}

/**
 * Link a normalized item to syllabus concepts (Requirement 6).
 *
 * 1. `manualConceptSlug` present → that concept wins with
 *    `confidence 1.0, method 'user'` (6.2), provided it exists and is
 *    approved; otherwise the item is unmapped (6.5 blocks new links).
 * 2. Otherwise every `approved = true` concept is scored by whole-word
 *    keyword hits — title ×3, imports/headings ×2, text ×1 (6.1) — and the
 *    top 2 concepts above `minConfidence` are returned as `method: 'rule'`.
 *    Concepts already user-linked are skipped, so a user link can never be
 *    overwritten by a rule link (6.3).
 * 3. No candidate clears the threshold → `{ unmapped: true }` and the caller
 *    creates no concept records (6.4).
 *
 * Ties break lexicographically by slug, so the result is deterministic.
 */
export function linkConcepts(
  item: NormalizedItem,
  concepts: readonly ConceptNode[],
  options: LinkOptions = {},
): LinkResult[] | Unmapped {
  const minConfidence = options.minConfidence ?? DEFAULT_MIN_CONFIDENCE;
  const approved = concepts.filter((c) => c.approved === true);

  // 1. Manual assignment (6.2) — validated against the approved tree (6.5).
  if (item.manualConceptSlug !== undefined) {
    const target = approved.find((c) => c.slug === item.manualConceptSlug);
    if (target === undefined) return { unmapped: true };
    return [{ conceptSlug: target.slug, confidence: 1, method: 'user' }];
  }

  // 2. Rule scoring (6.1), skipping concepts with an existing user link (6.3).
  const userLinked = new Set(options.userLinkedConceptIds ?? []);
  const title = item.title;
  const weightTwo = weightTwoText(item);
  const text = item.text;

  const scored: Scored[] = [];
  for (const concept of approved) {
    if (userLinked.has(concept.slug)) continue;
    let raw = 0;
    for (const keyword of concept.keywords) {
      raw += 3 * countWholeWord(title, keyword);
      raw += 2 * countWholeWord(weightTwo, keyword);
      raw += 1 * countWholeWord(text, keyword);
    }
    if (raw <= 0) continue;
    scored.push({
      concept,
      raw,
      confidence: Math.min(1, raw / LINK_SCORE_SCALE),
    });
  }

  // Deterministic order: score desc, then lexicographic slug.
  scored.sort((a, b) => b.raw - a.raw || (a.concept.slug < b.concept.slug ? -1 : 1));

  const passing = scored.filter((s) => s.confidence >= minConfidence);
  if (passing.length === 0) return { unmapped: true };

  return passing.slice(0, 2).map((s) => ({
    conceptSlug: s.concept.slug,
    confidence: s.confidence,
    method: 'rule' as const,
  }));
}

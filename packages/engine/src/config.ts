// config.ts — pure host-injected configuration (design §config.ts).
// The engine never reads `config/` or `seed/` from disk; hosts parse the JSON
// and inject the raw value here. Never throws for malformed config (req 16.2);
// syllabus problems return a descriptive `{ ok: false, error }` (req 6.6).
//
// NOTE: this module is deliberately free of Zod/@corpus/contracts imports —
// the syllabus contract schemas (tasks 1.1/1.2) land separately; validation
// here is hand-rolled and structural so it cannot drift on schema shape.
// Zero DOM, zero fetch, zero fs, zero node:* imports.

// ---------------------------------------------------------------------------
// Status & decay config
// ---------------------------------------------------------------------------

/** Honesty status lattice (contracts `state.ts` mirrors this enum). */
export type Status = 'none' | 'ghost' | 'borrowed' | 'owned';

/**
 * Half-life-style stability horizons S0 (in days) per status.
 * `none` has no decay horizon (no concept state yet) — 0 is a sentinel;
 * freshness is only computed for ghost/borrowed/owned.
 */
export type DecayConfig = Record<Status, number>;

export const DEFAULT_DECAY: DecayConfig = {
  none: 0,
  ghost: 3,
  borrowed: 5,
  owned: 10,
};

const DECAY_KEYS: readonly Status[] = ['ghost', 'borrowed', 'owned'];

function describeValue(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undefined';
  if (typeof v === 'object') return Array.isArray(v) ? 'an array' : 'an object';
  if (typeof v === 'string') return `the string "${v.slice(0, 40)}"`;
  return `${typeof v} ${String(v)}`;
}

/**
 * Parse an arbitrary (host-read, raw JSON) decay config.
 * Never throws. Missing/malformed values fall back to DEFAULT_DECAY with a
 * human-readable warning; partial overrides are allowed (only valid numeric
 * fields override the default).
 */
export function parseDecayConfig(
  raw?: unknown,
): { config: DecayConfig; warnings: string[] } {
  const config: DecayConfig = { ...DEFAULT_DECAY };
  const warnings: string[] = [];

  if (raw === null || raw === undefined) {
    // Absent config is not an error: hosts without config/decay.json get defaults.
    return { config, warnings };
  }

  if (typeof raw !== 'object' || Array.isArray(raw)) {
    warnings.push(
      `decay config: expected an object mapping status -> half-life days, got ${describeValue(raw)}; falling back to DEFAULT_DECAY`,
    );
    return { config, warnings };
  }

  const obj = raw as Record<string, unknown>;

  for (const key of DECAY_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) continue; // partial override: keep default
    const v = obj[key];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
      config[key] = v;
    } else {
      warnings.push(
        `decay config: "${key}" must be a positive finite number of days, got ${describeValue(v)}; using default ${DEFAULT_DECAY[key]}`,
      );
    }
  }

  for (const k of Object.keys(obj)) {
    if (k !== 'none' && !DECAY_KEYS.includes(k as Status)) {
      warnings.push(`decay config: unknown key "${k}" ignored`);
    }
  }

  return { config, warnings };
}

// ---------------------------------------------------------------------------
// Syllabus
// ---------------------------------------------------------------------------

/** Kebab-case or dot-separated kebab-case slug shape required for module and concept slugs. */
const SLUG_RE = /^[a-z0-9]+(?:[-.][a-z0-9]+)*$/;

/** Offline MCQ mirror; no Zod dependency in this pure module. */
export interface SeedQuestionMcq {
  question: string;
  choices: string[];
  answerIndex: number;
  explanation: string;
}

/** A concept node as carried inside a syllabus (mirrors contracts ConceptNode). */
export interface SyllabusConcept {
  slug: string;
  title: string;
  module: string;
  parentId?: string;
  weightHours: number;
  keywords: string[];
  seedQuestions: string[];
  /** Optional offline MCQ mirror (`seed_questions`). */
  seed_questions?: SeedQuestionMcq[];
  approved: boolean;
  source: 'seed' | 'user' | 'ai';
}

/** A module pillar (mirrors contracts SyllabusModule). */
export interface SyllabusModule {
  slug: string;
  name: string;
  weightHours: number;
  keywords: string[];
  tools: string[];
  concepts: SyllabusConcept[];
}

/** A validated, normalized syllabus. */
export interface Syllabus {
  slug: string;
  name: string;
  totalHours: number;
  modules: SyllabusModule[];
}

export type SyllabusResult =
  | { ok: true; syllabus: Syllabus }
  | { ok: false; error: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isSeedQuestionMcq(v: unknown): v is SeedQuestionMcq {
  if (!isRecord(v)) return false;
  return (
    typeof v['question'] === 'string' &&
    v['question'].length > 0 &&
    Array.isArray(v['choices']) &&
    v['choices'].length >= 2 &&
    v['choices'].every((c) => typeof c === 'string' && c.length > 0) &&
    typeof v['answerIndex'] === 'number' &&
    Number.isInteger(v['answerIndex']) &&
    v['answerIndex'] >= 0 &&
    v['answerIndex'] < (v['choices'] as string[]).length &&
    typeof v['explanation'] === 'string' &&
    v['explanation'].length > 0
  );
}

function asArray(v: unknown): unknown[] | null {
  return Array.isArray(v) ? v : null;
}

function numField(obj: Record<string, unknown>, key: string): unknown {
  return obj[key];
}

/**
 * Validate and normalize a raw syllabus (host-read, raw JSON).
 *
 * Checks:
 *  - object shape: slug, name, positive numeric totalHours, non-empty modules
 *  - module slugs unique and kebab-case
 *  - each module: positive numeric weight_hours, non-empty keywords
 *  - sum(module.weight_hours) === totalHours (no hardcoded 1200 — any total validates)
 *  - concept slugs unique across the syllabus, kebab-case
 *  - each concept's `module` references a declared module slug
 *  - concept weights strictly positive
 *  - per module (when it has concepts): sum(concept weightHours) within ±1 of
 *    module weight_hours (rounding tolerance)
 *
 * Returns a descriptive `{ ok: false, error }` naming the offender on any
 * violation. Never throws for shape problems.
 */
export function validateSyllabus(raw: unknown): SyllabusResult {
  if (!isRecord(raw)) {
    return { ok: false, error: `syllabus: expected an object, got ${describeValue(raw)}` };
  }

  const { slug, name, totalHours } = raw as Record<string, unknown>;

  if (typeof slug !== 'string' || !SLUG_RE.test(slug)) {
    return { ok: false, error: `syllabus: "slug" must be a kebab-case string, got ${describeValue(slug)}` };
  }
  if (typeof name !== 'string' || name.length === 0) {
    return { ok: false, error: `syllabus "${slug}": "name" must be a non-empty string, got ${describeValue(name)}` };
  }
  if (typeof totalHours !== 'number' || !Number.isFinite(totalHours) || totalHours <= 0) {
    return {
      ok: false,
      error: `syllabus "${slug}": "totalHours" must be a positive number, got ${describeValue(totalHours)}`,
    };
  }

  const modulesRaw = asArray(raw['modules']);
  if (modulesRaw === null || modulesRaw.length === 0) {
    return {
      ok: false,
      error: `syllabus "${slug}": "modules" must be a non-empty array, got ${describeValue(raw['modules'])}`,
    };
  }

  const modules: SyllabusModule[] = [];
  const moduleSlugs = new Set<string>();
  let hoursSum = 0;

  for (let i = 0; i < modulesRaw.length; i++) {
    const m = modulesRaw[i];
    if (!isRecord(m)) {
      return { ok: false, error: `syllabus "${slug}": modules[${i}] is not an object` };
    }

    const mSlug = m['slug'];
    if (typeof mSlug !== 'string' || !SLUG_RE.test(mSlug)) {
      return {
        ok: false,
        error: `syllabus "${slug}": modules[${i}] "slug" must be a kebab-case string, got ${describeValue(mSlug)}`,
      };
    }
    if (moduleSlugs.has(mSlug)) {
      return { ok: false, error: `syllabus "${slug}": duplicate module slug "${mSlug}"` };
    }
    moduleSlugs.add(mSlug);

    const mName = m['name'];
    if (typeof mName !== 'string' || mName.length === 0) {
      return {
        ok: false,
        error: `module "${mSlug}": "name" must be a non-empty string, got ${describeValue(mName)}`,
      };
    }

    const mHours = numField(m, 'weight_hours');
    if (typeof mHours !== 'number' || !Number.isFinite(mHours) || mHours <= 0) {
      return {
        ok: false,
        error: `module "${mSlug}": "weight_hours" must be a positive number, got ${describeValue(mHours)}`,
      };
    }

    const keywordsRaw = asArray(m['keywords']);
    if (keywordsRaw === null || keywordsRaw.length === 0 || !keywordsRaw.every((k) => typeof k === 'string')) {
      return {
        ok: false,
        error: `module "${mSlug}": "keywords" must be a non-empty array of strings, got ${describeValue(m['keywords'])}`,
      };
    }

    const toolsRaw = asArray(m['tools']) ?? [];
    if (!toolsRaw.every((t) => typeof t === 'string')) {
      return { ok: false, error: `module "${mSlug}": "tools" must be an array of strings when present` };
    }

    modules.push({
      slug: mSlug,
      name: mName,
      weightHours: mHours,
      keywords: keywordsRaw as string[],
      tools: toolsRaw as string[],
      concepts: [],
    });
    hoursSum += mHours;
  }

  if (hoursSum !== totalHours) {
    return {
      ok: false,
      error: `syllabus "${slug}": sum of module weight_hours is ${hoursSum} but totalHours is ${totalHours} (they must match exactly)`,
    };
  }

  // Concepts (optional; the fixed ~75-node skeleton is layered onto the seed).
  const conceptsRaw = asArray(raw['concepts']) ?? [];
  const conceptSlugs = new Set<string>();
  const conceptsByModule = new Map<string, SyllabusConcept[]>();

  for (let i = 0; i < conceptsRaw.length; i++) {
    const c = conceptsRaw[i];
    if (!isRecord(c)) {
      return { ok: false, error: `syllabus "${slug}": concepts[${i}] is not an object` };
    }

    const cSlug = c['slug'];
    if (typeof cSlug !== 'string' || !SLUG_RE.test(cSlug)) {
      return {
        ok: false,
        error: `syllabus "${slug}": concepts[${i}] "slug" must be a kebab-case string, got ${describeValue(cSlug)}`,
      };
    }
    if (conceptSlugs.has(cSlug)) {
      return { ok: false, error: `syllabus "${slug}": duplicate concept slug "${cSlug}"` };
    }
    conceptSlugs.add(cSlug);

    const cTitle = c['title'];
    if (typeof cTitle !== 'string' || cTitle.length === 0) {
      return {
        ok: false,
        error: `concept "${cSlug}": "title" must be a non-empty string, got ${describeValue(cTitle)}`,
      };
    }

    const cModule = c['module'];
    if (typeof cModule !== 'string' || !moduleSlugs.has(cModule)) {
      return {
        ok: false,
        error: `concept "${cSlug}": "module" must reference a declared module slug, got ${describeValue(cModule)}`,
      };
    }

    // Accept both camelCase (contracts shape) and snake_case (seed shape) keys.
    const cWeightRaw = c['weightHours'] !== undefined ? c['weightHours'] : c['weight_hours'];
    if (typeof cWeightRaw !== 'number' || !Number.isFinite(cWeightRaw) || cWeightRaw <= 0) {
      return {
        ok: false,
        error: `concept "${cSlug}": weight must be a positive number, got ${describeValue(cWeightRaw)}`,
      };
    }

    const cKeywords = asArray(c['keywords']);
    if (cKeywords === null || cKeywords.length === 0 || !cKeywords.every((k) => typeof k === 'string')) {
      return {
        ok: false,
        error: `concept "${cSlug}": "keywords" must be a non-empty array of strings, got ${describeValue(c['keywords'])}`,
      };
    }

    const seedQuestionsRaw = asArray(c['seedQuestions']);
    const seedQuestionsFromMcq = (asArray(c['seed_questions']) ?? []).filter((q): q is string => typeof q === 'string');
    const seedQuestions = (seedQuestionsRaw ?? seedQuestionsFromMcq ?? []) as unknown[];
    if (!seedQuestions.every((q) => typeof q === 'string')) {
      return { ok: false, error: `concept "${cSlug}": "seedQuestions" must be an array of strings when present` };
    }

    const seedQuestionsMcqRaw = asArray(c['seed_questions']) ?? [];
    if (!seedQuestionsMcqRaw.every(isSeedQuestionMcq)) {
      return { ok: false, error: `concept "${cSlug}": "seed_questions" must be an array of MCQ {question, choices, answerIndex, explanation} when present` };
    }

    const approved = c['approved'] === undefined ? true : c['approved'] === true;
    const source = c['source'];
    const cSource: SyllabusConcept['source'] =
      source === 'seed' || source === 'user' || source === 'ai' ? source : 'seed';

    const concept: SyllabusConcept = {
      slug: cSlug,
      title: cTitle,
      module: cModule,
      weightHours: cWeightRaw,
      keywords: cKeywords as string[],
      seedQuestions: seedQuestions as string[],
      seed_questions: seedQuestionsMcqRaw,
      approved,
      source: cSource,
    };
    if (typeof c['parentId'] === 'string') concept.parentId = c['parentId'];

    const bucket = conceptsByModule.get(cModule);
    if (bucket) bucket.push(concept);
    else conceptsByModule.set(cModule, [concept]);
  }

  // Concept weights must sum within ±1 of the parent module's hours
  // (only enforced for modules that carry concepts; a bare skeleton is valid).
  for (const mod of modules) {
    const concepts = conceptsByModule.get(mod.slug);
    if (!concepts) continue;
    const sum = concepts.reduce((acc, c) => acc + c.weightHours, 0);
    if (Math.abs(sum - mod.weightHours) > 1) {
      return {
        ok: false,
        error: `module "${mod.slug}": concept weights sum to ${sum}, but module weight_hours is ${mod.weightHours} (must be within ±1)`,
      };
    }
    mod.concepts = concepts;
  }

  return {
    ok: true,
    syllabus: { slug, name, totalHours, modules },
  };
}

// Lean unit tests for clock + config (task 1.4). No duplication of P1–P9.
import { describe, expect, it } from 'vitest';
import { systemClock } from '../src/clock';
import type { Clock } from '../src/clock';
import {
  DEFAULT_DECAY,
  parseDecayConfig,
  validateSyllabus,
} from '../src/config';

describe('systemClock', () => {
  it('returns a Date close to now', () => {
    const before = Date.now();
    const d = systemClock.now();
    const after = Date.now();
    expect(d.getTime()).toBeGreaterThanOrEqual(before);
    expect(d.getTime()).toBeLessThanOrEqual(after);
  });

  it('is injectable: a fixed clock returns the fixed date', () => {
    const fixed: Clock = { now: () => new Date('2026-01-01T00:00:00Z') };
    expect(fixed.now().toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('parseDecayConfig', () => {
  it('absent config yields DEFAULT_DECAY with no warnings', () => {
    for (const raw of [undefined, null]) {
      const r = parseDecayConfig(raw);
      expect(r.config).toEqual(DEFAULT_DECAY);
      expect(r.warnings).toEqual([]);
    }
  });

  it('valid full override', () => {
    const r = parseDecayConfig({ ghost: 4, borrowed: 6, owned: 20 });
    expect(r.config).toEqual({ none: 0, ghost: 4, borrowed: 6, owned: 20 });
    expect(r.warnings).toEqual([]);
  });

  it('partial override keeps defaults for missing keys', () => {
    const r = parseDecayConfig({ owned: 12 });
    expect(r.config.owned).toBe(12);
    expect(r.config.ghost).toBe(DEFAULT_DECAY.ghost);
    expect(r.config.borrowed).toBe(DEFAULT_DECAY.borrowed);
  });

  it('malformed values fall back with warnings, never throws', () => {
    const r = parseDecayConfig({ ghost: 'three', borrowed: -1, owned: NaN, extra: 1 });
    expect(r.config).toEqual(DEFAULT_DECAY);
    expect(r.warnings.length).toBe(4); // 3 malformed + 1 unknown key
  });

  it('non-object raw yields DEFAULT_DECAY with a warning', () => {
    for (const raw of ['x', 42, [], true]) {
      const r = parseDecayConfig(raw);
      expect(r.config).toEqual(DEFAULT_DECAY);
      expect(r.warnings.length).toBe(1);
    }
  });
});

const VALID_SYLLABUS = {
  slug: 'demo-degree',
  name: 'Demo CS Degree',
  totalHours: 300,
  modules: [
    {
      n: 1,
      slug: 'algorithms',
      name: 'Algorithms',
      weight_hours: 100,
      keywords: ['sorting', 'graphs'],
      tools: ['Python'],
    },
    {
      n: 2,
      slug: 'systems',
      name: 'Systems',
      weight_hours: 200,
      keywords: ['os', 'networks'],
      tools: [],
    },
  ],
};

describe('validateSyllabus', () => {
  it('accepts a module-only syllabus whose hours sum exactly (non-1200 total)', () => {
    const r = validateSyllabus(VALID_SYLLABUS);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.syllabus.totalHours).toBe(300);
      expect(r.syllabus.modules).toHaveLength(2);
      expect(r.syllabus.modules[0]?.weightHours).toBe(100);
    }
  });

  it('accepts a syllabus with concepts summing within ±1 of module hours', () => {
    const r = validateSyllabus({
      ...VALID_SYLLABUS,
      concepts: [
        {
          slug: 'sorting-basics',
          title: 'Sorting Basics',
          module: 'algorithms',
          weightHours: 40,
          keywords: ['quicksort'],
          seedQuestions: [],
        },
        {
          slug: 'graph-search',
          title: 'Graph Search',
          module: 'algorithms',
          weightHours: 60.5,
          keywords: ['bfs'],
        },
      ],
    });
    expect(r.ok).toBe(true);
  });

  it('rejects duplicate module slugs', () => {
    const r = validateSyllabus({
      ...VALID_SYLLABUS,
      modules: [
        { slug: 'algorithms', name: 'A', weight_hours: 150, keywords: ['k'] },
        { slug: 'algorithms', name: 'A2', weight_hours: 150, keywords: ['k'] },
      ],
    });
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toContain('algorithms');
  });

  it('rejects hour-sum mismatch with a descriptive error (no hardcoded 1200)', () => {
    const r = validateSyllabus({
      ...VALID_SYLLABUS,
      totalHours: 301,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain('300');
      expect(r.error).toContain('301');
    }
  });

  it('rejects concept weight drift beyond ±1 of module hours', () => {
    const r = validateSyllabus({
      ...VALID_SYLLABUS,
      concepts: [
        {
          slug: 'sorting-basics',
          title: 'Sorting Basics',
          module: 'algorithms',
          weightHours: 90,
          keywords: ['quicksort'],
        },
      ],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('algorithms');
  });

  it('rejects non-positive concept weights', () => {
    const r = validateSyllabus({
      ...VALID_SYLLABUS,
      concepts: [
        {
          slug: 'sorting-basics',
          title: 'Sorting Basics',
          module: 'algorithms',
          weightHours: 0,
          keywords: ['quicksort'],
        },
      ],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('sorting-basics');
  });

  it('rejects a concept referencing an unknown module', () => {
    const r = validateSyllabus({
      ...VALID_SYLLABUS,
      concepts: [
        {
          slug: 'sorting-basics',
          title: 'Sorting Basics',
          module: 'nope',
          weightHours: 50,
          keywords: ['quicksort'],
        },
      ],
    });
    expect(r).toMatchObject({ ok: false });
  });

  it('rejects non-object raw', () => {
    for (const raw of [null, 5, 'x', []]) {
      expect(validateSyllabus(raw).ok).toBe(false);
    }
  });

  it('accepts the C-DAC 1200-hour seed (module skeleton)', async () => {
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const seedPath = path.resolve(
      import.meta.dirname,
      '../../../seed/syllabus.cdac-pgcp-bda.json',
    );
    const raw = JSON.parse(readFileSync(seedPath, 'utf8'));
    const r = validateSyllabus(raw);
    if (!r.ok) throw new Error(r.error);
    expect(r.syllabus.totalHours).toBe(1200);
    expect(r.syllabus.modules.length).toBe(11);
  });
});

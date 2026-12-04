import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { BronzeEvent, SilverArtifact } from '@corpus/contracts';
import {
  buildTrail, chapterFor, displayTitle, foldStem, highlightTargets, honestyFor, inferVisualType,
  istClock, navigationOrder, resolveSelection, type TrailInput, type TrailOptions,
} from '../src/features/desk/trailViewModel';

const OPTS: TrailOptions = { filter: 'all', mode: 'timeline', newestFirst: true, query: '' };

function art(id: string, title: string, kind: string, version = 1, extra: Partial<SilverArtifact> = {}): SilverArtifact {
  return {
    id, userId: 'u', lineageKey: `${kind}:${foldStem(title)}`, version, contentHash: id.padEnd(64, '0').slice(0, 64),
    kind, title, originPath: title, excerpt: '', meta: {}, firstSeen: new Date(), lastTouched: new Date(), ...extra,
  } as SilverArtifact;
}
function ev(id: string, artifactId: string | undefined, iso: string, extra: Partial<BronzeEvent> = {}): BronzeEvent {
  return { id, userId: 'u', ts: new Date(iso), source: 'upload', kind: 'file', artifactId, evidence: 'proof', payload: {}, ...extra } as BronzeEvent;
}
const concepts = [
  { slug: 'bigdata.spark.window', title: 'Spark Window Functions', module: 'bigdata' },
  { slug: 'dbms.sql.window', title: 'SQL Window Functions', module: 'dbms' },
];

describe('classification (preattentive type stamp)', () => {
  it.each([
    [{ kind: 'ipynb', title: 'lab4_window_functions.ipynb' }, 'notebook', 'IPYNB'],
    [{ kind: 'py', title: 'window_lab.py' }, 'python', 'PY'],
    [{ kind: 'sql', title: 'hive_partitioning.hql', originPath: 'hive_partitioning.hql' }, 'sql', 'HQL'],
    [{ kind: 'sql', title: 'window functions', originPath: 'dbms/window.sql' }, 'sql', 'SQL'],
    [{ kind: 'log', title: 'spark-submit lab4_window_functions.py', originPath: 'spark-submit.log', source: 'shell' }, 'shell', 'SHELL'],
    [{ kind: 'other', title: 'Spark Streaming', originPath: 'youtube://spark-streaming-walkthrough', meta: { displayKind: 'video' } }, 'video', 'YT'],
    [{ kind: 'other', title: 'Hive_Partitioning.pdf', meta: { displayKind: 'pdf' } }, 'pdf', 'PDF'],
    [{ kind: 'other', title: 'customer_retention_dashboard.png', meta: { displayKind: 'image' } }, 'image', 'VIZ'],
    [{ kind: 'other', title: 'Hello.java', meta: { displayKind: 'java' } }, 'java', 'JAVA'],
    [{ kind: 'md', title: 'Hive bucketing — AI patch notes.md', source: 'mcp' }, 'mcp', 'MCP'],
    [{ kind: 'md', title: 'Sprint kickoff' }, 'note', 'NOTE'],
  ] as const)('%o -> %s', (input, type, tag) => {
    expect(inferVisualType(input as never)).toEqual({ type, tag });
  });

  it('display titles drop paths/extensions but keep shell commands intact', () => {
    expect(displayTitle('C:\\Users\\me\\labs\\lab4_window_functions.ipynb', 'notebook')).toBe('lab4_window_functions');
    expect(displayTitle('lab4_window_functions.ipynb', 'notebook')).toBe('lab4_window_functions');
    expect(displayTitle('hdfs dfs -ls /user/data.csv', 'shell')).toBe('hdfs dfs -ls /user/data.csv');
    expect(foldStem('lab4_final2')).toBe(foldStem('lab4'));
  });
});

describe('IST clock + chapters (UTC+05:30, no locale parsing)', () => {
  it('formats 13:01Z as 6:31 PM evening', () => {
    expect(istClock('2026-12-03T13:01:00Z')).toBe('6:31 PM');
    expect(chapterFor('2026-12-03T13:01:00Z')).toBe('evening');
  });
  it('23:59:59 IST is late night, 00:00 IST is small hours', () => {
    expect(chapterFor('2026-12-03T18:29:59Z')).toBe('late-night');
    expect(chapterFor('2026-12-03T18:30:00Z')).toBe('small-hours');
    expect(istClock('2026-12-03T18:30:00Z')).toBe('12:00 AM');
  });
});

describe('honesty (only ledger evidence)', () => {
  it('maps evidence to plain-English states', () => {
    expect(honestyFor({ type: 'shell', evidence: 'none', exitCode: 1 })).toBe('failed');
    expect(honestyFor({ type: 'notebook', evidence: 'proof' })).toBe('verified');
    expect(honestyFor({ type: 'python', evidence: 'none', pasteBurst: true })).toBe('borrowed');
    expect(honestyFor({ type: 'video', evidence: 'none' })).toBe('passive');
    expect(honestyFor({ type: 'image', evidence: 'claimed' })).toBe('claimed');
    expect(honestyFor({ type: 'sql', evidence: 'none' })).toBe('unrun');
  });
});

describe('production bugs', () => {
  const a = art('a1', 'lab4_window_functions', 'ipynb', 1);
  const base: TrailInput = {
    events: [
      ev('e1', 'a1', '2026-12-03T13:01:00Z'),
      ev('e2', 'a1', '2026-12-03T13:01:05Z'),
      ev('e3', 'a1', '2026-12-03T13:01:09Z'),
    ],
    artifacts: [a], concepts, links: [],
  };

  it('three identical 6:31 PM uploads fold into ONE stacked card "×3 uploads"', () => {
    const view = buildTrail(base, OPTS);
    expect(view.cardCount).toBe(1);
    expect(view.eventCount).toBe(3);
    const card = view.groups[0]!.cards[0]!;
    expect(card.stack?.label).toBe('×3 uploads');
    expect(card.lead.title).toBe('lab4_window_functions');
  });

  it('a version chain shows v1→v3 and the expanded member opens its own version', () => {
    const arts = [art('v1', 'lab4.py', 'py', 1), art('v2', 'lab4.py', 'py', 2), art('v3', 'lab4_final2.py', 'py', 3)];
    const events = arts.map((x, i) => ev(`s${i}`, x.id, `2026-12-03T08:${10 + i}:00Z`, { source: 'watch', evidence: 'none' }));
    const view = buildTrail({ events, artifacts: arts, concepts, links: [] }, OPTS);
    const card = view.groups[0]!.cards[0]!;
    expect(card.stack?.label).toBe('×3 saves · v1→v3');
    const nav = navigationOrder(view, new Set([card.foldKey]));
    expect(nav.map((n) => n.artifactId)).toEqual(['v3', 'v3', 'v2', 'v1']);
  });

  it('selecting the artifact highlights exactly one element (the triple-highlight bug)', () => {
    const view = buildTrail(base, OPTS);
    const id = resolveSelection(view, null, 'a1');
    expect(highlightTargets(view, id, new Set()).size).toBe(1);
  });

  it('a concept tagged later via concept_links clears Unmapped for the whole lineage', () => {
    const arts = [art('x1', 'lab4.py', 'py', 1), art('x2', 'lab4.py', 'py', 2)];
    const events = [ev('k1', 'x1', '2026-12-03T05:00:00Z'), ev('k2', 'x2', '2026-12-03T05:05:00Z')];
    const view = buildTrail({ events, artifacts: arts, concepts, links: [{ artifactId: 'x2', conceptId: 'dbms.sql.window' }] }, OPTS);
    expect(view.counts.unmapped).toBe(0);
    expect(view.groups[0]!.cards[0]!.moduleLabel).toBe('DBMS');
  });

  it('filters and empty results never throw', () => {
    const view = buildTrail(base, { ...OPTS, filter: 'errors' });
    expect(view.groups).toEqual([]);
    expect(view.counts.errors).toBe(0);
  });
});

describe('properties', () => {
  const titles = ['lab4.py', 'lab4_final2.py', 'window.sql', 'notes.md', 'Hive.pdf', 'dash.png'];
  const kinds: Record<string, string> = { py: 'py', sql: 'sql', md: 'md', pdf: 'other', png: 'other' };
  const arb = fc.array(
    fc.record({ t: fc.constantFrom(...titles), offsetMin: fc.integer({ min: 0, max: 1439 }), v: fc.integer({ min: 1, max: 4 }), proof: fc.boolean(), src: fc.constantFrom('watch', 'upload', 'drop', 'shell') }),
    { minLength: 1, maxLength: 30 },
  );
  const toInput = (rows: Array<{ t: string; offsetMin: number; v: number; proof: boolean; src: string }>): TrailInput => {
    const artifacts: SilverArtifact[] = [];
    const events: BronzeEvent[] = rows.map((r, i) => {
      const ext = r.t.split('.').pop()!;
      const a = art(`art${i}`, r.t, kinds[ext] ?? 'other', r.v, { meta: ext === 'pdf' ? { displayKind: 'pdf' } : ext === 'png' ? { displayKind: 'image' } : {} });
      artifacts.push(a);
      return ev(`ev${i}`, a.id, new Date(Date.UTC(2026, 11, 2, 18, 30) + r.offsetMin * 60_000).toISOString(), { evidence: r.proof ? 'proof' : 'none', source: r.src as BronzeEvent['source'] });
    });
    return { events, artifacts, concepts, links: [] };
  };

  it('every event lands in exactly one card, in every organization mode', () => {
    fc.assert(fc.property(arb, fc.constantFrom('timeline', 'type', 'module'), fc.boolean(), (rows, mode, newestFirst) => {
      const view = buildTrail(toInput(rows), { ...OPTS, mode: mode as TrailOptions['mode'], newestFirst });
      const ids = view.groups.flatMap((g) => g.cards.flatMap((c) => c.members.map((m) => m.id)));
      expect(ids.length).toBe(rows.length);
      expect(new Set(ids).size).toBe(rows.length);
      expect(view.counts.all).toBe(rows.length);
    }));
  });

  it('for any selection, at most one element is highlighted', () => {
    fc.assert(fc.property(arb, fc.nat(), fc.boolean(), (rows, pick, expandAll) => {
      const input = toInput(rows);
      const view = buildTrail(input, OPTS);
      const cards = view.groups.flatMap((g) => g.cards);
      const expanded = new Set(expandAll ? cards.map((c) => c.foldKey) : []);
      const target = input.events[pick % input.events.length]!;
      for (const sel of [target.id, null]) {
        const id = resolveSelection(view, sel, target.artifactId ?? null);
        expect(highlightTargets(view, id, expanded).size).toBeLessThanOrEqual(1);
      }
    }));
  });
});

// stickyModel.ts — Field Stickies view-model (pure, no React, no ports).
//
// The persisted `stickies` row stays exactly as the DB defines it
// (kind / author / status / pinned / artifact_id / concept_id). Everything the
// richer board needs on top of that — multiple links, tags, manual order,
// snooze-until, carried-over provenance, resolve takeaways, signal overrides —
// lives in a local overlay keyed by sticky id. Deleting the overlay only loses
// presentation metadata; the ledger and the DB are never touched.
import type { DeskSticky, StickyKind } from '../ports/CorpusPort';
import { keyFor } from './time';

export type Signal = 'friction' | 'insight' | 'next' | 'win';
export type Tier = 'bronze' | 'silver' | 'gold';
export type EffStatus = 'open' | 'done' | 'snoozed';

export const SIGNALS: Signal[] = ['friction', 'insight', 'next', 'win'];
export const SIGNAL_LABEL: Record<Signal, string> = { friction: 'Friction', insight: 'Insight', next: 'Next', win: 'Win' };
export const SIGNAL_LONG: Record<Signal, string> = { friction: 'Friction · decay', insight: 'Insight · doubt', next: 'Next session', win: 'Verified win' };
export const TIER_LABEL: Record<Tier, string> = { bronze: 'Bronze · Raw notes & unlinked doubts', silver: 'Silver · Anchored to files & concepts', gold: 'Gold · Synthesized & high-signal' };

/** Signal → native DB kind, so the stickies.kind column always stays truthful. */
export const KIND_FOR_SIGNAL: Record<Signal, StickyKind> = { friction: 'stuck', insight: 'insight', next: 'todo', win: 'plan' };

const RULE_SIGNAL: Record<string, Signal> = {
  'repeat-error': 'friction',
  'fading-soon': 'friction',
  'graveyard': 'friction',
  'unfinished': 'friction',
  'watched-not-run': 'insight',
  'first-trace': 'insight',
  'behind-pace': 'next',
};
const KIND_SIGNAL: Record<string, Signal> = { stuck: 'friction', insight: 'insight', todo: 'next', plan: 'win' };
const ERROR_RE = /error|exception|failed|traceback|cannot resolve/i;

/** Truthful colour: rule id first, then error text, then the stored kind. */
export function signalOf(s: Pick<DeskSticky, 'ruleId' | 'kind' | 'body' | 'author'>): Signal {
  if (s.ruleId && RULE_SIGNAL[s.ruleId]) return RULE_SIGNAL[s.ruleId]!;
  if (s.author !== 'user' && ERROR_RE.test(s.body)) return 'friction';
  return KIND_SIGNAL[s.kind] ?? 'insight';
}

// ---------------------------------------------------------------------------
// Overlay (localStorage)
// ---------------------------------------------------------------------------
export interface StickyMeta {
  signal?: Signal;
  body?: string;
  tags?: string[];
  artifactIds?: string[];
  conceptIds?: string[];
  order?: number;
  pinned?: boolean;
  status?: EffStatus;
  snoozeUntil?: string;
  doneAt?: string;
  takeaway?: string;
  carriedFrom?: string;
  carriedTo?: string;
}
export interface Overlay { v: 1; meta: Record<string, StickyMeta> }

const KEY = (ws: string) => `corpus.fieldStickies.v1.${ws}`;
export function loadOverlay(ws: string): Overlay {
  try {
    const raw = localStorage.getItem(KEY(ws));
    if (raw) { const p = JSON.parse(raw) as Overlay; if (p && p.v === 1 && p.meta) return p; }
  } catch { /* storage blocked */ }
  return { v: 1, meta: {} };
}
export function saveOverlay(ws: string, o: Overlay): void {
  try { localStorage.setItem(KEY(ws), JSON.stringify(o)); } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Seeded history — realistic C-DAC doubts so the archive is alive on first
// open. Clearly marked `seed` in the UI (honesty: no fake progress).
// ---------------------------------------------------------------------------
interface SeedDef {
  n: number; daysAgo: number; hour: number; kind: StickyKind; author: 'user' | 'ai';
  body: string; conceptId?: string; files?: string[]; tags?: string[];
  status?: EffStatus; takeaway?: string; pinned?: boolean; signal?: Signal;
}
const SEED_DEFS: SeedDef[] = [
  { n: 1, daysAgo: 1, hour: 21, kind: 'insight', author: 'user', body: 'Why did NULLS LAST behave differently in MySQL vs Spark SQL? MySQL silently rejected it in final2.sql.', conceptId: 'dbms.sql.window', files: ['final2.sql'], tags: ['doubt', 'interview'] },
  { n: 2, daysAgo: 1, hour: 18, kind: 'stuck', author: 'ai', body: 'Kiro spotted AnalysisException: cannot resolve column 4× this week — verify the schema alias before the join.', conceptId: 'bigdata.spark.join', files: ['spark-submit lab4_window_functions.py'], tags: ['mcp'] },
  { n: 3, daysAgo: 2, hour: 16, kind: 'stuck', author: 'user', body: 'Hive INSERT failed: dynamic partition column missing from SELECT.', conceptId: 'bigdata.hive.part', files: ['hive_partitioning.hql'], status: 'done', signal: 'win', takeaway: 'Partition column must be the LAST column in SELECT, plus SET hive.exec.dynamic.partition.mode=nonstrict.' },
  { n: 4, daysAgo: 3, hour: 19, kind: 'plan', author: 'user', body: 'Broadcast join removed the lab4 shuffle — explain() now shows BroadcastHashJoin.', conceptId: 'bigdata.spark.join', files: ['lab4_window_functions.ipynb'], tags: ['exam'], status: 'done' },
  { n: 5, daysAgo: 4, hour: 22, kind: 'todo', author: 'user', body: 'Revise ROW_NUMBER vs RANK vs DENSE_RANK before Friday’s mock test.', conceptId: 'dbms.sql.window', files: ['window_lab.py'], tags: ['exam'] },
  { n: 6, daysAgo: 5, hour: 20, kind: 'insight', author: 'user', body: 'pandas: why does df.fillna(0, inplace=True) return None and break my method chain?', conceptId: 'python.pandas.clean', tags: ['doubt'] },
  { n: 7, daysAgo: 6, hour: 23, kind: 'insight', author: 'ai', body: 'Spark Structured Streaming watched 42m with 0 runs — one readStream → console sink run converts Ghost → Owned.', conceptId: 'bigdata.spark.stream', status: 'done' },
  { n: 8, daysAgo: 7, hour: 17, kind: 'insight', author: 'user', body: 'HDFS replication factor 3 = every block lives on 3 DataNodes; the NameNode only keeps metadata.', conceptId: 'bigdata.hdfs', files: ['hdfs_session.txt'], status: 'done', signal: 'win', takeaway: 'Confirmed with hdfs fsck / -files -blocks -locations.' },
  { n: 9, daysAgo: 8, hour: 21, kind: 'stuck', author: 'user', body: 'Hive bucketing: why does TABLESAMPLE(BUCKET 1 OUT OF 8) come back empty on my table?', conceptId: 'bigdata.hive.bucket', files: ['Hive bucketing — AI patch notes.md'], tags: ['doubt'], pinned: true },
  { n: 10, daysAgo: 9, hour: 20, kind: 'plan', author: 'user', body: 'pandas_clean.py finally runs end-to-end: dropna → fillna(0) → drop_duplicates.', conceptId: 'python.pandas.clean', status: 'done' },
  { n: 11, daysAgo: 10, hour: 11, kind: 'todo', author: 'user', body: 'Ask sir: is Kafka in the CCEE exam or only needed for the project?', conceptId: 'bigdata-kafka', tags: ['doubt'] },
  { n: 12, daysAgo: 11, hour: 15, kind: 'insight', author: 'ai', body: 'Hive_Partitioning.pdf was read, but hive_partitioning.hql was never executed — still Ghost until you run it.', conceptId: 'bigdata.hive.part', files: ['hive_partitioning.hql', 'Hive_Partitioning.pdf'], status: 'done' },
  { n: 13, daysAgo: 12, hour: 10, kind: 'todo', author: 'user', body: 'Normalize the retail schema to 3NF before the DBMS lab viva.', conceptId: 'dbms-normalization', tags: ['exam'], status: 'done', signal: 'win', takeaway: 'Split orders → order_items; removed transitive dependency on city.' },
  { n: 14, daysAgo: 13, hour: 12, kind: 'insight', author: 'user', body: 'Default window frame is RANGE UNBOUNDED PRECEDING — that is why running totals jumped on ties.', conceptId: 'dbms.sql.window', tags: ['interview'], status: 'done', signal: 'win', takeaway: 'Use ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW.' },
];

export interface SeedSticky extends DeskSticky { seed: true; files: string[]; tags: string[]; seedMeta: StickyMeta }

export function seedHistory(now = Date.now()): SeedSticky[] {
  return SEED_DEFS.map((d) => {
    const ts = new Date(now - d.daysAgo * 86_400_000);
    ts.setHours(d.hour, 12 + d.n, 0, 0);
    return {
      id: `seed-${d.n}`, day: keyFor(ts), kind: d.kind, author: d.author, body: d.body,
      conceptId: d.conceptId, status: d.status ?? 'open', pinned: Boolean(d.pinned), createdAt: ts.toISOString(),
      seed: true, files: d.files ?? [], tags: d.tags ?? [],
      seedMeta: { signal: d.signal, takeaway: d.takeaway, pinned: d.pinned },
    };
  });
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------
export interface StickyView {
  id: string;
  raw: DeskSticky;
  seed: boolean;
  day: string;
  createdAt: string;
  signal: Signal;
  tier: Tier;
  author: DeskSticky['author'];
  body: string;
  tags: string[];
  artifactIds: string[];
  fileHints: string[]; // seeded file names that may not resolve to an artifact
  conceptIds: string[];
  pinned: boolean;
  /** Pinned explicitly by the learner → follows them across days. */
  pinnedSticky: boolean;
  status: EffStatus;
  snoozeUntil?: string;
  doneAt?: string;
  takeaway?: string;
  carriedFrom?: string;
  carriedTo?: string;
  order?: number;
  ruleId?: string;
}

export interface ArtifactLite { id: string; title: string; lineageKey: string; version: number }

export function buildViews(stickies: DeskSticky[], overlay: Overlay, artifacts: ArtifactLite[], now = Date.now()): StickyView[] {
  const seeds = seedHistory(now);
  const byTitle = new Map<string, string>();
  for (const a of [...artifacts].sort((x, y) => x.version - y.version)) byTitle.set(a.title.toLowerCase(), a.id); // latest version wins
  const all: Array<DeskSticky & Partial<SeedSticky>> = [...stickies, ...seeds.filter((s) => !stickies.some((x) => x.id === s.id))];
  return all.map((raw) => {
    const m: StickyMeta = { ...(raw.seedMeta ?? {}), ...(overlay.meta[raw.id] ?? {}) };
    const hints = raw.files ?? [];
    const resolved = hints.map((h) => byTitle.get(h.toLowerCase())).filter((x): x is string => Boolean(x));
    const artifactIds = m.artifactIds ?? uniq([raw.artifactId, ...resolved]);
    const conceptIds = m.conceptIds ?? uniq([raw.conceptId]);
    const fileHints = m.artifactIds ? [] : hints.filter((h) => !byTitle.has(h.toLowerCase()));
    let status: EffStatus = m.status ?? raw.status;
    if (status === 'snoozed' && m.snoozeUntil && new Date(m.snoozeUntil).getTime() <= now) status = 'open';
    const signal = m.signal ?? signalOf(raw);
    const tier: Tier = raw.author === 'ai' || signal === 'win' || m.takeaway ? 'gold' : artifactIds.length || conceptIds.length || fileHints.length ? 'silver' : 'bronze';
    return {
      id: raw.id, raw, seed: Boolean(raw.seed), day: raw.day || keyFor(raw.createdAt), createdAt: raw.createdAt,
      signal, tier, author: raw.author, body: m.body ?? raw.body, tags: m.tags ?? raw.tags ?? [],
      artifactIds, fileHints, conceptIds, pinned: m.pinned ?? raw.pinned, pinnedSticky: m.pinned === true,
      status, snoozeUntil: m.snoozeUntil, doneAt: m.doneAt, takeaway: m.takeaway,
      carriedFrom: m.carriedFrom, carriedTo: m.carriedTo, order: m.order, ruleId: raw.ruleId,
    };
  });
}

/** Lower = more urgent. User doubts sit just below friction. */
export function urgencyOf(v: StickyView): number {
  if (v.signal === 'friction') return 0;
  if (v.signal === 'insight' && v.author === 'user') return 1;
  if (v.signal === 'insight') return 2;
  if (v.signal === 'next') return 3;
  return 4;
}

export type SortMode = 'manual' | 'newest' | 'urgency';
export function sortViews(list: StickyView[], mode: SortMode): StickyView[] {
  const t = (v: StickyView) => new Date(v.createdAt).getTime();
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (mode === 'manual') {
      const ao = a.order ?? Number.MAX_SAFE_INTEGER; const bo = b.order ?? Number.MAX_SAFE_INTEGER;
      if (ao !== bo) return ao - bo;
    }
    if (mode === 'newest') return t(b) - t(a);
    return urgencyOf(a) - urgencyOf(b) || t(b) - t(a);
  });
}

export function relTime(iso: string, now = Date.now()): string {
  const d = new Date(iso); const ms = now - d.getTime();
  if (ms < 60_000) return 'just now';
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`;
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  const today = keyFor(new Date(now)); const day = keyFor(d);
  if (day === today) return `Today · ${time}`;
  if (day === keyFor(new Date(now - 86_400_000))) return `Yesterday · ${time}`;
  return d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric', timeZone: 'Asia/Kolkata' });
}

export function dayLabel(day: string, now = Date.now()): string {
  const d = new Date(`${day}T12:00:00`);
  const pretty = d.toLocaleDateString('en-IN', { month: 'short', day: '2-digit' });
  if (day === keyFor(new Date(now))) return `Today · ${pretty}`;
  if (day === keyFor(new Date(now - 86_400_000))) return `Yesterday · ${pretty}`;
  return d.toLocaleDateString('en-IN', { weekday: 'short', month: 'short', day: '2-digit' });
}

export function shortDay(day: string): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

export function parseTags(text: string): string[] {
  return uniq((text.match(/#[\w-]+/g) ?? []).map((t) => t.slice(1).toLowerCase()));
}

export function snoozeTarget(option: 'tonight' | 'tomorrow' | 'weekend', now = new Date()): Date {
  const d = new Date(now);
  if (option === 'tonight') return new Date(now.getTime() + 3 * 3_600_000);
  if (option === 'tomorrow') { d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d; }
  const toSat = (6 - d.getDay() + 7) % 7 || 7; d.setDate(d.getDate() + toSat); d.setHours(10, 0, 0, 0); return d;
}

function uniq<T>(xs: Array<T | undefined | null>): T[] { return [...new Set(xs.filter((x): x is T => x != null && x !== ''))]; }

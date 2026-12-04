// trailViewModel.ts — pure view-model for the Living Desk "Today's trail" rail.
//
// Zero I/O, zero React, zero backend coupling. Input = the already day-scoped
// Bronze events + Silver artifacts + concepts/links from the CorpusSnapshot.
// Output = grouped, burst-folded, honesty-labelled cards. The ledger is never
// mutated; folding is presentation only (P1 append-only stays intact).
import type { BronzeEvent, SilverArtifact } from '@corpus/contracts';
import { PASTE_BURST_FAST_SAVE_S, PASTE_BURST_LINES } from '@corpus/engine';

export type VisualType =
  | 'notebook' | 'python' | 'sql' | 'video' | 'shell' | 'pdf'
  | 'image' | 'java' | 'note' | 'mcp' | 'data' | 'file';
export type Honesty = 'failed' | 'verified' | 'borrowed' | 'claimed' | 'unrun' | 'passive' | 'noted';
export type TrailFilter = 'all' | 'verified' | 'errors' | 'passive' | 'unmapped';
export type TrailMode = 'timeline' | 'type' | 'module';
export type Chapter = 'small-hours' | 'morning' | 'afternoon' | 'evening' | 'late-night';
export type ChapterIcon = 'sun' | 'half' | 'moon';

/** Insertion order doubles as the "By type" bucket order. */
export const TYPE_META: Record<VisualType, { tag: string; bucket: string }> = {
  notebook: { tag: 'IPYNB', bucket: 'Notebooks' },
  python: { tag: 'PY', bucket: 'Python' },
  sql: { tag: 'SQL', bucket: 'Hive & SQL' },
  video: { tag: 'VIDEO', bucket: 'Videos' },
  shell: { tag: 'SHELL', bucket: 'Terminal runs' },
  pdf: { tag: 'PDF', bucket: 'PDFs & slides' },
  image: { tag: 'IMG', bucket: 'Screenshots & viz' },
  java: { tag: 'JAVA', bucket: 'Java' },
  note: { tag: 'NOTE', bucket: 'Notes' },
  mcp: { tag: 'MCP', bucket: 'AI / MCP logs' },
  data: { tag: 'CSV', bucket: 'Data files' },
  file: { tag: 'FILE', bucket: 'Other files' },
};
export const TYPE_ORDER = Object.keys(TYPE_META) as VisualType[];

export const CHAPTER_META: Record<Chapter, { label: string; icon: ChapterIcon }> = {
  'small-hours': { label: 'Small hours', icon: 'moon' },
  morning: { label: 'Morning', icon: 'sun' },
  afternoon: { label: 'Afternoon', icon: 'half' },
  evening: { label: 'Evening', icon: 'half' },
  'late-night': { label: 'Late night', icon: 'moon' },
};
/** Chronological (oldest -> newest) order of chapters inside one IST day. */
export const CHAPTER_ASC: Chapter[] = ['small-hours', 'morning', 'afternoon', 'evening', 'late-night'];

/** Lower rank = more important to surface. */
export const HONESTY_RANK: Record<Honesty, number> = { failed: 0, verified: 1, borrowed: 2, claimed: 3, unrun: 4, passive: 5, noted: 6 };

export const FILTERS: TrailFilter[] = ['all', 'verified', 'errors', 'passive', 'unmapped'];
export const FILTER_LABEL: Record<TrailFilter, string> = { all: 'All', verified: 'Verified', errors: 'Errors', passive: 'Passive', unmapped: 'Unmapped' };

export const SOURCE_LABEL: Record<string, string> = {
  watch: 'Auto-saved (IDE)', shell: 'Terminal run', drop: 'Dropped file', upload: 'Uploaded',
  clip: 'Web clip', mcp: 'Logged by AI (MCP)', manual: 'Quick note',
};
const SOURCE_NOUN: Record<string, string> = { watch: 'saves', shell: 'runs', drop: 'drops', upload: 'uploads', clip: 'clips', mcp: 'AI logs', manual: 'notes' };
export const SOURCE_SHORT: Record<string, string> = { watch: 'Save', shell: 'Run', drop: 'Drop', upload: 'Upload', clip: 'Clip', mcp: 'MCP', manual: 'Note' };

/** Compact C-DAC module labels for the 12px concept row. */
export const MODULE_SHORT: Record<string, string> = {
  linux: 'Linux & Cloud', dbms: 'DBMS', python: 'Python & R', java: 'Java', bigdata: 'Big Data',
  stats: 'Stats', ml: 'ML / DL', viz: 'Data Viz', aptitude: 'Aptitude', comm: 'Communication', project: 'Capstone',
};
export function moduleShortLabel(slug: string | undefined, fallback?: string): string {
  if (!slug) return fallback ?? '';
  return MODULE_SHORT[slug] ?? fallback ?? slug;
}

// ---------------------------------------------------------------------------
// primitives
// ---------------------------------------------------------------------------
const IST_OFFSET_MS = 330 * 60_000; // Asia/Kolkata = UTC+05:30, no DST.

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
}
function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v : undefined;
}
export function msOf(ts: Date | string | number): number {
  const t = ts instanceof Date ? ts.getTime() : new Date(ts).getTime();
  return Number.isFinite(t) ? t : 0;
}
/** `6:31 PM` in IST, independent of the viewer's locale/timezone. */
export function istClock(ts: Date | string | number): string {
  const d = new Date(msOf(ts) + IST_OFFSET_MS);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
export function chapterFor(ts: Date | string | number): Chapter {
  const h = new Date(msOf(ts) + IST_OFFSET_MS).getUTCHours();
  if (h < 5) return 'small-hours';
  if (h < 12) return 'morning';
  if (h < 17) return 'afternoon';
  if (h < 21) return 'evening';
  return 'late-night';
}
export function extOf(s: string | undefined): string {
  if (!s) return '';
  const base = s.split(/[\\/]/).pop() ?? '';
  const m = /\.([a-z0-9]{1,8})$/i.exec(base);
  return m ? m[1]!.toLowerCase() : '';
}

// ---------------------------------------------------------------------------
// classification
// ---------------------------------------------------------------------------
export interface VisualInput {
  kind?: string;
  title?: string;
  originPath?: string;
  source?: string;
  meta?: Record<string, unknown>;
  url?: string;
}
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'heic']);
const VIZ_RE = /dashboard|power\s*bi|tableau|chart|plot|\bviz\b/i;

/** Channel 1 (what tool/format). Kind first, then displayKind, then extension, then source. */
export function inferVisualType(x: VisualInput): { type: VisualType; tag: string } {
  const kind = (x.kind ?? '').toLowerCase();
  const meta = x.meta ?? {};
  const dk = String(meta['displayKind'] ?? '').toLowerCase();
  const ext = extOf(x.originPath) || extOf(x.title);
  const hay = `${x.originPath ?? ''} ${x.url ?? ''} ${String(meta['url'] ?? '')}`;
  const youtube = /youtu\.be|youtube/i.test(hay) || meta['urlClass'] === 'youtube';
  const image = () => ({ type: 'image' as const, tag: VIZ_RE.test(x.title ?? '') ? 'VIZ' : 'IMG' });
  const sql = () => ({ type: 'sql' as const, tag: ext === 'hql' ? 'HQL' : 'SQL' });
  const shell = { type: 'shell' as const, tag: 'SHELL' };
  if (dk === 'video' || kind === 'video' || youtube) return { type: 'video', tag: youtube ? 'YT' : 'VIDEO' };
  if (x.source === 'mcp' || kind === 'ai_chat') return { type: 'mcp', tag: 'MCP' };
  switch (kind) {
    case 'ipynb': case 'notebook': return { type: 'notebook', tag: 'IPYNB' };
    case 'py': return { type: 'python', tag: 'PY' };
    case 'sql': return sql();
    case 'sh': case 'log': case 'terminal': return shell;
    case 'md': case 'note': return { type: 'note', tag: 'NOTE' };
    case 'csv': return { type: 'data', tag: 'CSV' };
    case 'json': return { type: 'data', tag: 'JSON' };
    case 'pdf': return { type: 'pdf', tag: 'PDF' };
    case 'image': return image();
    case 'java': return { type: 'java', tag: 'JAVA' };
    default: break;
  }
  switch (dk) {
    case 'pdf': return { type: 'pdf', tag: 'PDF' };
    case 'image': return image();
    case 'java': return { type: 'java', tag: 'JAVA' };
    case 'notebook': return { type: 'notebook', tag: 'IPYNB' };
    case 'terminal': return shell;
    default: break;
  }
  switch (ext) {
    case 'ipynb': return { type: 'notebook', tag: 'IPYNB' };
    case 'py': return { type: 'python', tag: 'PY' };
    case 'sql': case 'hql': return sql();
    case 'sh': case 'bash': case 'zsh': case 'log': return shell;
    case 'md': case 'markdown': return { type: 'note', tag: 'NOTE' };
    case 'txt': return x.source === 'shell' ? shell : { type: 'note', tag: 'NOTE' };
    case 'csv': return { type: 'data', tag: 'CSV' };
    case 'json': return { type: 'data', tag: 'JSON' };
    case 'pdf': return { type: 'pdf', tag: 'PDF' };
    case 'java': return { type: 'java', tag: 'JAVA' };
    default: break;
  }
  if (IMAGE_EXT.has(ext)) return image();
  if (x.source === 'shell') return shell;
  return { type: 'file', tag: ext ? ext.toUpperCase().slice(0, 5) : 'FILE' };
}

const KNOWN_EXT_RE = /\.(ipynb|py|sql|hql|sh|bash|zsh|log|md|markdown|txt|csv|json|pdf|png|jpe?g|gif|webp|svg|bmp|java|r)$/i;
const PATHISH_RE = /^(?:[a-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|[\\/])|\\/i;

/** Human headline: no path prefix, no extension (the stamp carries the format). */
export function displayTitle(raw: string, type: VisualType): string {
  const original = (raw ?? '').trim();
  if (!original) return 'Untitled';
  let t = original;
  // Shell titles are often commands (`hdfs dfs -ls /user`): only strip a bare filename.
  if (type !== 'shell' || !/\s/.test(t)) {
    if (PATHISH_RE.test(t)) t = t.split(/[\\/]/).filter(Boolean).pop() ?? t;
    t = t.replace(KNOWN_EXT_RE, '');
  }
  return t.trim() || original;
}

const VERSION_SUFFIX_RE = /(?:[_\-\s]+(?:v\d+|final\d*|copy\d*|draft\d*|new|old))+$/i;
/** Fold stem: same file across saves/uploads/renames like `lab4_final2` or `lab4 (1)`. */
export function foldStem(title: string): string {
  const s = title
    .toLowerCase()
    .replace(/\s*\(\d+\)$/, '')
    .replace(VERSION_SUFFIX_RE, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'untitled';
}

/** Channel 2 (do I own this). Only ledger evidence; time never changes status. */
export function honestyFor(x: {
  evidence?: string; kind?: string; type: VisualType; exitCode?: number; assisted?: boolean; pasteBurst?: boolean;
}): Honesty {
  if (x.exitCode !== undefined && x.exitCode !== 0) return 'failed';
  if (x.evidence === 'proof') return 'verified';
  if (x.assisted || x.kind === 'ai' || x.type === 'mcp' || x.pasteBurst) return 'borrowed';
  if (x.kind === 'verify') return 'borrowed'; // non-proof verify = "still fuzzy" (R5)
  if (x.evidence === 'claimed') return 'claimed';
  if (x.kind === 'watch' || x.kind === 'read' || x.type === 'video' || x.type === 'pdf' || x.type === 'image') return 'passive';
  if (x.type === 'note') return 'noted';
  return 'unrun';
}

// ---------------------------------------------------------------------------
// entries / cards / groups
// ---------------------------------------------------------------------------
export interface TrailConcept { slug: string; title: string; module: string }
export interface TrailInput {
  /** Day-scoped, touch-collapsed Bronze events. */
  events: BronzeEvent[];
  artifacts: SilverArtifact[];
  concepts: TrailConcept[];
  links: Array<{ artifactId: string; conceptId: string }>;
  moduleOrder?: string[];
  moduleNames?: Record<string, string>;
}
export interface TrailOptions { filter: TrailFilter; mode: TrailMode; newestFirst: boolean; query: string }

export interface TrailEntry {
  id: string;
  ts: number;
  iso: string;
  clock: string;
  chapter: Chapter;
  kind: string;
  source: string;
  evidence: string;
  artifactId?: string;
  version?: number;
  type: VisualType;
  tag: string;
  title: string;
  fullTitle: string;
  stem: string;
  honesty: Honesty;
  conceptSlug?: string;
  conceptTitle?: string;
  moduleSlug?: string;
  moduleLabel?: string;
  exitCode?: number;
  errorSignature?: string;
  watchMinutes?: number;
  executedCells?: number;
  pages?: number;
  snippet?: string;
}
export interface TrailStack { count: number; label: string; minVersion?: number; maxVersion?: number }
export interface TrailCard {
  id: string;
  foldKey: string;
  /** Sorted in the active sort direction. */
  members: TrailEntry[];
  /** Newest member (drives the headline + inspector target). */
  lead: TrailEntry;
  honesty: Honesty;
  conceptSlug?: string;
  conceptTitle?: string;
  moduleSlug?: string;
  moduleLabel?: string;
  stack: TrailStack | null;
  /** Video cards: proof-bearing runs on the same concept today. */
  codeRuns: number;
}
export interface TrailGroup {
  key: string;
  label: string;
  icon?: ChapterIcon;
  type?: VisualType;
  cards: TrailCard[];
  eventCount: number;
  summary: string;
}
export interface TrailView {
  groups: TrailGroup[];
  counts: Record<TrailFilter, number>;
  cardCount: number;
  eventCount: number;
}

const HIDDEN_KINDS = new Set(['sticky', 'capsule']);

export function buildEntries(input: TrailInput): TrailEntry[] {
  const artById = new Map(input.artifacts.map((a) => [a.id, a]));
  const conceptBySlug = new Map(input.concepts.map((c) => [c.slug, c]));
  const linkByArtifact = new Map<string, string>();
  const linkByLineage = new Map<string, string>();
  for (const l of input.links) {
    if (!linkByArtifact.has(l.artifactId)) linkByArtifact.set(l.artifactId, l.conceptId);
    const art = artById.get(l.artifactId);
    if (art && !linkByLineage.has(art.lineageKey)) linkByLineage.set(art.lineageKey, l.conceptId);
  }
  const out: TrailEntry[] = [];
  for (const e of input.events) {
    if (HIDDEN_KINDS.has(e.kind)) continue;
    const art = e.artifactId ? artById.get(e.artifactId) : undefined;
    const p = rec(e.payload);
    const meta = rec(art?.meta);
    const rawTitle = art?.title ?? str(p['title']) ?? (e.kind === 'verify' ? '20-second verify' : `${e.kind} event`);
    const visual = e.kind === 'verify' && !art
      ? { type: 'note' as const, tag: 'QUIZ' }
      : inferVisualType({ kind: art?.kind, title: rawTitle, originPath: art?.originPath, source: e.source, meta, url: str(p['url']) });
    const conceptSlug = e.conceptId
      ?? (e.artifactId ? linkByArtifact.get(e.artifactId) : undefined)
      ?? (art ? linkByLineage.get(art.lineageKey) : undefined);
    const concept = conceptSlug ? conceptBySlug.get(conceptSlug) : undefined;
    const exitCode = num(p['exitCode']) ?? num(meta['exitCode']);
    const delta = rec(meta['editDelta']);
    const secs = num(delta['secondsSincePrev']);
    const pasteBurst = (num(delta['linesAdded']) ?? 0) >= PASTE_BURST_LINES && secs !== undefined && secs < PASTE_BURST_FAST_SAVE_S;
    let title = displayTitle(rawTitle, visual.type);
    if (e.kind === 'verify' && concept) title = `Verify · ${concept.title}`;
    const ms = msOf(e.ts);
    const moduleSlug = concept?.module;
    const pagesScanned = num(meta['pagesScanned']);
    const excerpt = art?.excerpt ?? '';
    const snippet = visual.type === 'note'
      ? excerpt.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'))?.slice(0, 140)
      : undefined;
    out.push({
      id: e.id,
      ts: ms,
      iso: new Date(ms).toISOString(),
      clock: istClock(ms),
      chapter: chapterFor(ms),
      kind: e.kind,
      source: e.source,
      evidence: e.evidence,
      ...(e.artifactId ? { artifactId: e.artifactId } : {}),
      ...(art ? { version: art.version } : {}),
      type: visual.type,
      tag: visual.tag,
      title,
      fullTitle: rawTitle,
      stem: foldStem(title),
      honesty: honestyFor({ evidence: e.evidence, kind: e.kind, type: visual.type, ...(exitCode !== undefined ? { exitCode } : {}), assisted: p['assisted'] === true, pasteBurst }),
      ...(conceptSlug ? { conceptSlug, conceptTitle: concept?.title ?? conceptSlug } : {}),
      ...(moduleSlug ? { moduleSlug, moduleLabel: moduleShortLabel(moduleSlug, input.moduleNames?.[moduleSlug]) } : {}),
      ...(exitCode !== undefined ? { exitCode } : {}),
      ...(str(p['errorSignature']) ?? str(meta['errorSignature']) ? { errorSignature: str(p['errorSignature']) ?? str(meta['errorSignature']) } : {}),
      ...(num(p['watchMinutes']) ?? num(meta['watchMinutes']) ? { watchMinutes: num(p['watchMinutes']) ?? num(meta['watchMinutes']) } : {}),
      ...(num(meta['executedCells']) ? { executedCells: num(meta['executedCells']) } : {}),
      ...(num(meta['pageCount']) ?? num(meta['pages']) ?? (pagesScanned && pagesScanned > 0 ? pagesScanned : undefined)
        ? { pages: num(meta['pageCount']) ?? num(meta['pages']) ?? pagesScanned }
        : {}),
      ...(snippet ? { snippet } : {}),
    });
  }
  return out;
}

export function matchesFilter(e: TrailEntry, f: TrailFilter): boolean {
  switch (f) {
    case 'verified': return e.honesty === 'verified';
    case 'errors': return e.honesty === 'failed';
    case 'passive': return e.honesty === 'passive';
    case 'unmapped': return !e.conceptSlug;
    default: return true;
  }
}
function haystack(e: TrailEntry): string {
  return [e.title, e.fullTitle, e.tag, TYPE_META[e.type].bucket, e.conceptTitle ?? '', e.moduleLabel ?? '', e.errorSignature ?? '']
    .join(' ')
    .toLowerCase();
}

const WEAK = new Set<Honesty>(['unrun', 'passive', 'noted']);

function toCard(foldKey: string, members: TrailEntry[], all: TrailEntry[]): TrailCard {
  const lead = members.reduce((a, b) => (b.ts > a.ts || (b.ts === a.ts && b.id > a.id) ? b : a));
  const mapped = lead.conceptSlug ? lead : members.find((m) => m.conceptSlug);
  // The newest save speaks for the stack, unless it is weak and an earlier save carried evidence.
  let honesty = lead.honesty;
  if (WEAK.has(honesty)) {
    const strong = members
      .filter((m) => !WEAK.has(m.honesty) && m.honesty !== 'failed')
      .sort((a, b) => HONESTY_RANK[a.honesty] - HONESTY_RANK[b.honesty])[0];
    if (strong) honesty = strong.honesty;
  }
  let stack: TrailStack | null = null;
  if (members.length > 1) {
    const versions = members.map((m) => m.version).filter((v): v is number => v !== undefined);
    const minVersion = versions.length ? Math.min(...versions) : undefined;
    const maxVersion = versions.length ? Math.max(...versions) : undefined;
    const sources = new Set(members.map((m) => m.source));
    const noun = sources.size === 1 ? SOURCE_NOUN[lead.source] ?? 'captures' : 'captures';
    const range = minVersion !== undefined && maxVersion !== undefined && minVersion !== maxVersion ? ` · v${minVersion}→v${maxVersion}` : '';
    stack = { count: members.length, label: `×${members.length} ${noun}${range}`, ...(minVersion !== undefined ? { minVersion } : {}), ...(maxVersion !== undefined ? { maxVersion } : {}) };
  }
  const codeRuns = lead.type === 'video' && mapped?.conceptSlug
    ? all.filter((e) => e.conceptSlug === mapped.conceptSlug && e.honesty === 'verified' && e.type !== 'video').length
    : 0;
  return {
    id: members.length > 1 ? `stack:${foldKey}` : lead.id,
    foldKey,
    members,
    lead,
    honesty,
    ...(mapped?.conceptSlug ? { conceptSlug: mapped.conceptSlug, conceptTitle: mapped.conceptTitle ?? mapped.conceptSlug } : {}),
    ...(mapped?.moduleSlug ? { moduleSlug: mapped.moduleSlug, moduleLabel: mapped.moduleLabel ?? mapped.moduleSlug } : {}),
    stack,
    codeRuns,
  };
}

function summarize(cards: TrailCard[], mode: TrailMode): string {
  const n = (h: Honesty) => cards.filter((c) => c.honesty === h).length;
  const parts: string[] = [];
  const failed = n('failed'); const verified = n('verified'); const borrowed = n('borrowed');
  const untagged = cards.filter((c) => !c.conceptSlug).length;
  if (failed) parts.push(`${failed} failed`);
  if (verified) parts.push(`${verified} verified`);
  if (borrowed) parts.push(`${borrowed} borrowed`);
  if (untagged && mode !== 'module') parts.push(`${untagged} untagged`);
  return parts.slice(0, 2).join(' · ');
}

const UNTAGGED = '__untagged';

export function buildTrail(input: TrailInput, opts: TrailOptions): TrailView {
  const entries = buildEntries(input);
  const counts: Record<TrailFilter, number> = { all: 0, verified: 0, errors: 0, passive: 0, unmapped: 0 };
  for (const e of entries) for (const f of FILTERS) if (matchesFilter(e, f)) counts[f]++;

  const q = opts.query.trim().toLowerCase();
  const visible = entries.filter((e) => matchesFilter(e, opts.filter) && (!q || haystack(e).includes(q)));
  const dir = opts.newestFirst ? -1 : 1;
  const entryCmp = (a: TrailEntry, b: TrailEntry) => (a.ts - b.ts) * dir || (a.id < b.id ? -dir : a.id > b.id ? dir : 0);

  const folds = new Map<string, TrailEntry[]>();
  for (const e of visible) {
    const key = `${e.chapter}|${e.type}|${e.stem}`;
    const list = folds.get(key);
    if (list) list.push(e); else folds.set(key, [e]);
  }
  const cards = [...folds].map(([key, members]) => toCard(key, [...members].sort(entryCmp), entries));
  cards.sort((a, b) => entryCmp(a.lead, b.lead));

  const buckets = new Map<string, TrailCard[]>();
  const keyOf = (c: TrailCard) => (opts.mode === 'timeline' ? c.lead.chapter : opts.mode === 'type' ? c.lead.type : c.moduleSlug ?? UNTAGGED);
  for (const c of cards) {
    const k = keyOf(c);
    const list = buckets.get(k);
    if (list) list.push(c); else buckets.set(k, [c]);
  }
  let order: string[];
  if (opts.mode === 'timeline') order = opts.newestFirst ? [...CHAPTER_ASC].reverse() : [...CHAPTER_ASC];
  else if (opts.mode === 'type') order = [...TYPE_ORDER];
  else {
    const known = input.moduleOrder ?? [];
    const extra = [...buckets.keys()].filter((k) => k !== UNTAGGED && !known.includes(k)).sort();
    order = [...known, ...extra, UNTAGGED];
  }
  const groups: TrailGroup[] = order
    .filter((k) => buckets.has(k))
    .map((k) => {
      const list = buckets.get(k) ?? [];
      const base = { key: k, cards: list, eventCount: list.reduce((s, c) => s + c.members.length, 0), summary: summarize(list, opts.mode) };
      if (opts.mode === 'timeline') {
        const meta = CHAPTER_META[k as Chapter];
        return { ...base, label: meta.label, icon: meta.icon };
      }
      if (opts.mode === 'type') return { ...base, label: TYPE_META[k as VisualType].bucket, type: k as VisualType };
      return { ...base, label: k === UNTAGGED ? 'Needs tagging' : input.moduleNames?.[k] ?? MODULE_SHORT[k] ?? k };
    });
  return { groups, counts, cardCount: cards.length, eventCount: visible.length };
}

// ---------------------------------------------------------------------------
// selection (exactly one highlighted element)
// ---------------------------------------------------------------------------
export interface NavItem { navId: string; selectId: string; artifactId?: string }

function allCards(view: TrailView): TrailCard[] {
  return view.groups.flatMap((g) => g.cards);
}

/** Artifact a selection id points at (card id -> lead, member id -> that version). */
export function artifactForSelection(view: TrailView, id: string): string | undefined {
  for (const c of allCards(view)) {
    if (c.id === id) return c.lead.artifactId;
    const m = c.members.find((x) => x.id === id);
    if (m) return m.artifactId;
  }
  return undefined;
}

/**
 * The trail-item id that owns the highlight. A remembered selection is honoured
 * only while it still points at the inspector's artifact; otherwise the first
 * card showing that artifact wins. Never returns more than one id.
 */
export function resolveSelection(view: TrailView, selectedId: string | null, activeArtifactId: string | null): string | null {
  const cards = allCards(view);
  if (selectedId) {
    const exists = cards.some((c) => c.id === selectedId || c.members.some((m) => m.id === selectedId));
    if (exists && (!activeArtifactId || artifactForSelection(view, selectedId) === activeArtifactId)) return selectedId;
  }
  if (activeArtifactId) {
    const c = cards.find((x) => x.lead.artifactId === activeArtifactId)
      ?? cards.find((x) => x.members.some((m) => m.artifactId === activeArtifactId));
    if (c) {
      const member = c.members.find((m) => m.artifactId === activeArtifactId);
      return c.lead.artifactId === activeArtifactId || !member ? c.id : member.id;
    }
  }
  return null;
}

/** Visible element ids to highlight: `card.id` or `m:<memberId>` inside an expanded stack. Size <= 1. */
export function highlightTargets(view: TrailView, activeId: string | null, expandedKeys: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  if (!activeId) return out;
  for (const c of allCards(view)) {
    if (c.id === activeId) { out.add(c.id); break; }
    const m = c.members.find((x) => x.id === activeId);
    if (m) {
      out.add(c.members.length > 1 && expandedKeys.has(c.foldKey) ? `m:${m.id}` : c.id);
      break;
    }
  }
  return out;
}

/** Keyboard order of every focusable trail element, top to bottom. */
export function navigationOrder(view: TrailView, expandedKeys: ReadonlySet<string>): NavItem[] {
  const out: NavItem[] = [];
  for (const c of allCards(view)) {
    out.push({ navId: c.id, selectId: c.id, ...(c.lead.artifactId ? { artifactId: c.lead.artifactId } : {}) });
    if (c.members.length > 1 && expandedKeys.has(c.foldKey)) {
      for (const m of c.members) out.push({ navId: `m:${m.id}`, selectId: m.id, ...(m.artifactId ? { artifactId: m.artifactId } : {}) });
    }
  }
  return out;
}

/** Plain-English honesty label (Channel 2), tuned per artifact type. */
export function honestyLabel(h: Honesty, type: VisualType): string {
  switch (h) {
    case 'verified': return 'Verified';
    case 'borrowed': return 'Borrowed';
    case 'failed': return 'Failed';
    case 'claimed': return 'Claimed';
    case 'passive': return type === 'video' ? 'Watched' : type === 'pdf' ? 'Read' : 'Passive';
    case 'unrun': return type === 'shell' ? 'No proof' : 'Not run';
    default: return 'Noted';
  }
}

/** Inspector pill text, identical to the trail's row 2 ("Big Data · Spark Joins"). */
export function conceptPillLabel(conceptTitle: string | undefined, moduleSlug: string | undefined): string {
  if (!conceptTitle) return 'Unmapped';
  const mod = moduleShortLabel(moduleSlug);
  return mod ? `${mod} · ${conceptTitle}` : conceptTitle;
}

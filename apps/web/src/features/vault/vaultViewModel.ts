// vaultViewModel.ts — pure view-model for the Vault (Silver time-machine,
// Graveyard, 30-min triage). Zero I/O, zero React. Reads only snapshot data;
// lineage folding, badges, graveyard qualification, search, Ask Vault and the
// triage plan are all presentation — the ledger is never mutated.
import type { BronzeEvent, SilverArtifact } from '@corpus/contracts';
import { displayTitle, inferVisualType, type VisualType } from '../desk/trailViewModel';

const DAY = 86_400_000;

export type ConceptStatus = 'none' | 'ghost' | 'borrowed' | 'owned';
export type Band = 'fresh' | 'fading' | 'rotting';
export interface ConceptLite { slug: string; title: string; module: string }
export interface ConceptRead { status: ConceptStatus; band: Band; percent: number }

export type EvidencePill = 'verified' | 'exit0' | 'failed' | 'claimed' | 'watched' | 'none';
export type ConceptPill = 'owned' | 'borrowed' | 'ghost' | 'rotting' | 'unmapped' | 'untracked';

export interface Lineage {
  key: string;
  versions: SilverArtifact[]; // ascending by version
  latest: SilverArtifact;
  type: VisualType;
  tag: string;
  title: string; // display title (no path)
  fileName: string; // original title
  conceptIds: string[];
  moduleSlug: string | null;
  events: BronzeEvent[];
  firstSeen: number;
  lastTouched: number;
  daysUntouched: number;
  exitCode?: number;
  errorSig?: string;
  errorCount: number;
  evidence: EvidencePill;
  concept: ConceptPill;
  conceptRead?: ConceptRead;
  redactions: number;
  watchMinutes: number;
  source: string;
  graveyard: boolean;
  graveReason: string;
  scratch: boolean;
  needsAttention: number; // higher = more urgent
  haystack: string;
}

export interface BuildInput {
  artifacts: SilverArtifact[];
  events: BronzeEvent[];
  links: Array<{ artifactId: string; conceptId: string }>;
  concepts: ConceptLite[];
  read: (slug: string) => ConceptRead;
  now?: number;
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const ms = (d: Date | string | number) => (d instanceof Date ? d.getTime() : new Date(d).getTime());
const SCRATCH_RE = /^untitled|(^|[_\-\s])(final\d*|scratch|temp|tmp|copy\d*|test\d*)([_\-\s.]|$)|awk/i;

export function lineageKeyOf(a: SilverArtifact): string {
  return a.lineageKey?.trim() || `${a.kind}:${a.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

export function countRedactions(a: SilverArtifact): number {
  const m = Number(rec(a.meta)['redactionsCount'] ?? 0) || 0;
  const inText = (a.excerpt.match(/\[REDACTED:[^\]]*\]/g) ?? []).length;
  return Math.max(m, inText);
}

export function buildLineages(x: BuildInput): Lineage[] {
  const now = x.now ?? Date.now();
  const groups = new Map<string, SilverArtifact[]>();
  for (const a of x.artifacts) { const k = lineageKeyOf(a); const g = groups.get(k); if (g) g.push(a); else groups.set(k, [a]); }
  const evByArt = new Map<string, BronzeEvent[]>();
  for (const e of x.events) if (e.artifactId) { const l = evByArt.get(e.artifactId); if (l) l.push(e); else evByArt.set(e.artifactId, [e]); }
  const conceptBy = new Map(x.concepts.map((c) => [c.slug, c]));

  return [...groups.entries()].map(([key, list]) => {
    const versions = [...list].sort((a, b) => a.version - b.version || ms(a.firstSeen) - ms(b.firstSeen));
    const latest = versions[versions.length - 1]!;
    const ids = new Set(versions.map((v) => v.id));
    const events = versions.flatMap((v) => evByArt.get(v.id) ?? []).sort((a, b) => ms(a.ts) - ms(b.ts));
    const conceptIds = [...new Set(x.links.filter((l) => ids.has(l.artifactId)).map((l) => l.conceptId).concat(events.map((e) => e.conceptId).filter((c): c is string => Boolean(c))))].filter((c) => conceptBy.has(c));
    const moduleSlug = conceptIds[0] ? conceptBy.get(conceptIds[0])?.module ?? null : null;
    const lastSource = events[events.length - 1]?.source ?? 'manual';
    const vt = inferVisualType({ kind: latest.kind, title: latest.title, originPath: latest.originPath, source: lastSource, meta: rec(latest.meta) });
    const runs = events.filter((e) => rec(e.payload)['exitCode'] !== undefined || rec(latest.meta)['exitCode'] !== undefined);
    const lastRun = runs[runs.length - 1];
    const exitRaw = lastRun ? rec(lastRun.payload)['exitCode'] ?? rec(latest.meta)['exitCode'] : rec(latest.meta)['exitCode'];
    const exitCode = exitRaw === undefined || exitRaw === null ? undefined : Number(exitRaw);
    const errEvents = events.filter((e) => Number(rec(e.payload)['exitCode'] ?? 0) > 0);
    const errorSig = String(rec(errEvents[errEvents.length - 1]?.payload)['errorSignature'] ?? rec(latest.meta)['errorSignature'] ?? '') || undefined;
    const proof = events.some((e) => e.evidence === 'proof');
    const claimed = events.some((e) => e.evidence === 'claimed');
    const watchMinutes = Math.round(events.reduce((s, e) => s + Number(rec(e.payload)['watchMinutes'] ?? 0), 0) + Number(rec(latest.meta)['watchMinutes'] ?? 0));
    const firstSeen = Math.min(...versions.map((v) => ms(v.firstSeen)));
    const lastTouched = Math.max(...versions.map((v) => ms(v.lastTouched)), ...events.map((e) => ms(e.ts)));
    const daysUntouched = Math.max(0, Math.floor((now - lastTouched) / DAY));

    // Evidence pill — union of artifact evidence, never contradicting the concept pill.
    let evidence: EvidencePill = 'none';
    const assisted = events.some((e) => e.kind === 'ai' || rec(e.payload)['assisted'] === true);
    const codeType = vt.type === 'python' || vt.type === 'sql' || vt.type === 'notebook' || vt.type === 'java';
    if (exitCode !== undefined && exitCode !== 0) evidence = 'failed';
    else if (vt.type === 'shell' && exitCode === 0) evidence = 'exit0';
    else if (proof || (codeType && versions.length >= 3 && !assisted)) evidence = 'verified';
    else if (claimed) evidence = 'claimed';
    else if (vt.type === 'video' || watchMinutes > 0) evidence = 'watched';

    const cr = conceptIds[0] ? x.read(conceptIds[0]) : undefined;
    let concept: ConceptPill = 'unmapped';
    if (cr) concept = cr.status === 'none' ? 'untracked' : cr.band === 'rotting' ? 'rotting' : cr.status;
    const scratch = SCRATCH_RE.test(latest.title);

    // Graveyard: 14d+ untouched AND (decayed / ghost / unmapped concept OR scratch file).
    const decayed = !cr || cr.band !== 'fresh' || cr.status === 'ghost' || cr.status === 'none';
    const graveyard = daysUntouched >= 14 && (decayed || scratch);
    const cTitle = conceptIds[0] ? conceptBy.get(conceptIds[0])?.title : undefined;
    const graveReason = !graveyard ? '' : !cr || !cTitle
      ? `${scratch ? 'Unnamed scratch file' : 'Unmapped file'} untouched ${daysUntouched} days — rename, link a C-DAC concept, or lay it to rest.`
      : cr.status === 'none'
        ? `Linked to ${cTitle}, which you haven’t studied yet — a note left untouched for ${daysUntouched} days.`
        : `Attached to ${cTitle} (${cr.percent}% · ${cr.band === 'rotting' ? 'Rotting' : cr.band === 'fading' ? 'Fading' : 'Ghost'}) — ${proof ? `${daysUntouched} days without reinforcement.` : 'never executed (passive).'}`;

    const needsAttention = (evidence === 'failed' ? 40 : 0) + (concept === 'rotting' ? 30 : 0) + (concept === 'borrowed' ? 20 : 0) + (concept === 'unmapped' ? 12 : 0) + (concept === 'ghost' ? 10 : 0) + (graveyard ? 8 : 0);
    const haystack = [latest.title, latest.originPath, latest.contentHash, ...versions.map((v) => v.excerpt), errorSig ?? '', ...conceptIds.map((c) => conceptBy.get(c)?.title ?? c), JSON.stringify(rec(latest.meta)['imports'] ?? '')].join('\n').toLowerCase();

    return {
      key, versions, latest, type: vt.type, tag: vt.tag, title: displayTitle(latest.title, vt.type), fileName: latest.title,
      conceptIds, moduleSlug, events, firstSeen, lastTouched, daysUntouched, exitCode, errorSig, errorCount: errEvents.length,
      evidence, concept, conceptRead: cr, redactions: Math.max(...versions.map(countRedactions)), watchMinutes, source: lastSource,
      graveyard, graveReason, scratch, needsAttention, haystack,
    };
  });
}

// ---------------------------------------------------------------------------
// presentation helpers
// ---------------------------------------------------------------------------
export const EVIDENCE_LABEL: Record<EvidencePill, string> = { verified: '✓ Verified code', exit0: '✓ Exit 0', failed: '✕ Failed run', claimed: '◎ Claimed', watched: '👁 Watched', none: '' };
export function conceptPillLabel(l: Lineage): string {
  const p = l.conceptRead?.percent;
  switch (l.concept) {
    case 'owned': return `✓ Owned · ${p}%`;
    case 'borrowed': return `⚡ Borrowed · ${p}%`;
    case 'ghost': return `👁 Ghost · ${l.watchMinutes ? `${l.watchMinutes}m, ` : ''}0 runs`;
    case 'rotting': return `✕ Rotting · ${p}%`;
    case 'untracked': return 'Not yet studied';
    default: return '? Unmapped';
  }
}

/** Clean provenance: never raw seed ids / scheme junk. */
export function provenanceLabel(l: Lineage): string {
  const o = l.latest.originPath || '';
  const src: Record<string, string> = { watch: 'IDE auto-save', shell: 'Terminal run', drop: 'Dropped file', upload: 'Upload', clip: 'Web clip', mcp: 'Logged by Kiro (MCP)', manual: 'Manual capture' };
  if (/^telegram:/i.test(o)) return `Telegram drop${l.concept === 'unmapped' ? ' · Unmapped' : ''}`;
  if (/youtu\.?be|youtube/i.test(o)) return `YouTube${l.watchMinutes ? ` · ${l.watchMinutes}m watch` : ''}`;
  if (/^https?:/i.test(o)) { try { return `Web · ${new URL(o).hostname.replace(/^www\./, '')}`; } catch { return 'Web clip'; } }
  return src[l.source] ?? 'Capture';
}
export function cleanPath(l: Lineage): string {
  const o = l.latest.originPath || '';
  if (!o || /^(telegram|youtube|seed)[:_]/i.test(o) || /^https?:/i.test(o)) return provenanceLabel(l);
  return o.replace(/^[a-z]:\\users\\[^\\]+\\/i, '~\\');
}
export function shortDate(t: number): string { return new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' }); }
export function dayKeyIST(t: number): string { return new Date(t + 330 * 60_000).toISOString().slice(0, 10); }
export function lineCount(a: SilverArtifact): number { return a.excerpt ? a.excerpt.split(/\r?\n/).length : 0; }

const INFORMATIVE = /\b(select|over|partition|join|broadcast|group by|order by|create|insert|from|where|def |class |import |spark|readStream|df\.|hdfs|hive|explain|rank|row_number|public |awk|sed)\b/i;
/** 2–3 most informative lines, or the lines matching the query first. */
export function previewLines(text: string, query = '', max = 3): Array<{ n: number; text: string }> {
  const lines = text.split(/\r?\n/).map((t, i) => ({ n: i + 1, text: t.replace(/\s+$/, '') })).filter((l) => l.text.trim() && !/^\s*(#|--|\/\/)\s*$/.test(l.text));
  const q = query.trim().toLowerCase();
  const hits = q ? lines.filter((l) => l.text.toLowerCase().includes(q)) : [];
  const rich = lines.filter((l) => INFORMATIVE.test(l.text) && !/^\s*#/.test(l.text));
  const pool = [...hits, ...rich, ...lines];
  const seen = new Set<number>(); const out: Array<{ n: number; text: string }> = [];
  for (const l of pool) { if (seen.has(l.n)) continue; seen.add(l.n); out.push({ ...l, text: l.text.slice(0, 160) }); if (out.length >= max) break; }
  return out.sort((a, b) => a.n - b.n);
}

export function editDelta(a: SilverArtifact): string | null {
  const d = rec(rec(a.meta)['editDelta']);
  const add = Number(d['linesAdded'] ?? NaN); const del = Number(d['linesRemoved'] ?? 0); const s = Number(d['secondsSincePrev'] ?? NaN);
  if (!Number.isFinite(add)) return null;
  const burst = add >= 60 && Number.isFinite(s) && s < 10;
  return `+${add} / -${del} lines${burst ? ` in ${s}s · paste-burst` : ' · iterative save'}`;
}

// ---------------------------------------------------------------------------
// filter / sort
// ---------------------------------------------------------------------------
export type FormatFilter = 'all' | 'notebook' | 'python' | 'sql' | 'shell' | 'pdf' | 'video' | 'image' | 'unmapped';
export const FORMAT_FILTERS: Array<{ id: FormatFilter; label: string }> = [
  { id: 'all', label: 'All' }, { id: 'notebook', label: 'IPYNB' }, { id: 'python', label: 'PY' }, { id: 'sql', label: 'SQL / HQL' },
  { id: 'shell', label: 'Shell & errors' }, { id: 'pdf', label: 'PDF' }, { id: 'video', label: 'YT video' }, { id: 'image', label: 'IMG' }, { id: 'unmapped', label: 'Unmapped' },
];
export type SortMode = 'recent' | 'versions' | 'oldest' | 'attention';
export const SORT_LABEL: Record<SortMode, string> = { recent: '↓ Recent', versions: 'Most versions', oldest: 'Oldest', attention: 'Needs attention' };

export function matchesFormat(l: Lineage, f: FormatFilter): boolean {
  if (f === 'all') return true;
  if (f === 'unmapped') return l.concept === 'unmapped';
  if (f === 'shell') return l.type === 'shell' || l.evidence === 'failed';
  return l.type === f;
}
export function sortLineages(list: Lineage[], s: SortMode): Lineage[] {
  return [...list].sort((a, b) => {
    if (s === 'versions') return b.versions.length - a.versions.length || b.lastTouched - a.lastTouched;
    if (s === 'oldest') return a.lastTouched - b.lastTouched;
    if (s === 'attention') return b.needsAttention - a.needsAttention || a.lastTouched - b.lastTouched;
    return b.lastTouched - a.lastTouched;
  });
}

// ---------------------------------------------------------------------------
// Ask Vault — deterministic cited retrieval (no LLM)
// ---------------------------------------------------------------------------
const STOP = new Set('where what when which who how did do does i my me we the a an in on of to for and or is was were use used using hit get got with did have has any show find all about from this that it'.split(' '));
export interface Citation { lineage: Lineage; version: number; line: number; text: string; score: number }
export interface AskAnswer { terms: string[]; summary: string; citations: Citation[] }

export function askVault(question: string, lineages: Lineage[]): AskAnswer {
  const terms = [...new Set(question.toLowerCase().replace(/[^\w\s.'-]/g, ' ').split(/\s+/).map((t) => t.replace(/^'+|'+$/g, '')).filter((t) => t.length > 1 && !STOP.has(t)))];
  const wantsErrors = /error|exception|fail/i.test(question);
  const cites: Citation[] = [];
  for (const l of lineages) {
    for (const v of [...l.versions].reverse()) {
      const lines = v.excerpt.split(/\r?\n/);
      lines.forEach((text, i) => {
        const low = text.toLowerCase();
        const score = terms.reduce((s, t) => s + (low.includes(t) ? (t.length > 5 ? 3 : 2) : 0), 0);
        if (score > 0) cites.push({ lineage: l, version: v.version, line: i + 1, text: text.trim().slice(0, 180), score });
      });
      if (cites.some((c) => c.lineage === l)) break; // newest version containing the term wins
    }
    if (wantsErrors && l.errorSig && !cites.some((c) => c.lineage === l)) {
      const domain = terms.filter((t) => !/^(errors?|exceptions?|fail(ed|ure|ures)?)$/.test(t));
      const hit = !domain.length || domain.some((t) => l.haystack.includes(t) || l.errorSig!.toLowerCase().includes(t));
      if (hit) cites.push({ lineage: l, version: l.latest.version, line: 0, text: `${l.errorSig} · seen ${l.errorCount}×`, score: 4 + l.errorCount });
    }
  }
  const best = new Map<string, Citation>();
  for (const c of cites.sort((a, b) => b.score - a.score)) { const k = `${c.lineage.key}:${c.version}:${c.line}`; if (!best.has(k)) best.set(k, c); }
  const top = [...best.values()].slice(0, 6);
  const files = new Set(top.map((c) => c.lineage.key)).size;
  const summary = !terms.length ? 'Ask about a function, clause, error or concept — e.g. “Where did I use BroadcastHashJoin?”'
    : !top.length ? `No line in your Silver vault mentions ${terms.map((t) => `“${t}”`).join(' or ')}.`
      : `Found ${top.length} matching line${top.length === 1 ? '' : 's'} across ${files} file${files === 1 ? '' : 's'}. Most relevant: ${top[0]!.lineage.fileName} · v${top[0]!.version}${top[0]!.line ? `, line ${top[0]!.line}` : ''}.`;
  return { terms, summary, citations: top };
}

// ---------------------------------------------------------------------------
// 30-minute triage
// ---------------------------------------------------------------------------
export type RiskReason = 'repeat-error' | 'rotting' | 'borrowed' | 'ghost' | 'fading';
export interface TriageNode { concept: ConceptLite; read: ConceptRead; reason: RiskReason; errorCount: number; errorSig?: string; lineages: Lineage[]; severity: number }

export function riskNodes(concepts: ConceptLite[], lineages: Lineage[], read: (s: string) => ConceptRead): TriageNode[] {
  const out: TriageNode[] = [];
  for (const c of concepts) {
    const r = read(c.slug);
    if (r.status === 'none') continue;
    const ls = lineages.filter((l) => l.conceptIds.includes(c.slug));
    const errorCount = ls.reduce((s, l) => s + l.errorCount, 0);
    const errorSig = ls.find((l) => l.errorSig)?.errorSig;
    let reason: RiskReason | null = null;
    if (errorCount >= 3) reason = 'repeat-error';
    else if (r.band === 'rotting') reason = 'rotting';
    else if (r.status === 'borrowed') reason = 'borrowed';
    else if (r.status === 'ghost') reason = 'ghost';
    else if (r.band === 'fading') reason = 'fading';
    if (!reason) continue;
    const severity = { 'repeat-error': 100, rotting: 80, borrowed: 60, ghost: 45, fading: 30 }[reason] + (100 - r.percent) / 10;
    out.push({ concept: c, read: r, reason, errorCount, errorSig, lineages: ls, severity });
  }
  return out.sort((a, b) => b.severity - a.severity);
}

const BUDGETS: Record<number, number[]> = { 1: [30], 2: [18, 12], 3: [12, 10, 8], 4: [10, 8, 6, 6], 5: [8, 7, 6, 5, 4] };
export function budgetFor(n: number): number[] { return BUDGETS[Math.min(5, Math.max(1, n))] ?? []; }

export function reasonLabel(n: TriageNode): string {
  switch (n.reason) {
    case 'repeat-error': return `✕ Repeat error ×${n.errorCount}`;
    case 'rotting': return `✕ Rotting · ${n.read.percent}% fresh`;
    case 'borrowed': return '⚡ Borrowed · AI-assisted';
    case 'ghost': { const w = n.lineages.reduce((s, l) => s + l.watchMinutes, 0); return `👁 Ghost · ${w ? `${w}m watch, ` : ''}0 runs`; }
    default: return `◐ Fading · ${n.read.percent}% fresh`;
  }
}
export function prescription(n: TriageNode): string {
  const oldest = [...n.lineages].sort((a, b) => a.lastTouched - b.lastTouched)[0];
  const files = n.lineages.slice(0, 2).map((l) => l.fileName).join(' and ');
  switch (n.reason) {
    case 'repeat-error': return `You hit ${n.errorSig ?? 'the same error'} ${n.errorCount}× here. Re-read the failing run, fix the alias/schema, then explain the cause in one sentence.`;
    case 'rotting': return `${n.concept.title} is down to ${n.read.percent}%${oldest ? ` and ${oldest.fileName} hasn’t been touched in ${oldest.daysUntouched} days` : ''}. Skim your own code, then pass the 20s check.`;
    case 'borrowed': return `This came from an AI patch or paste-burst. Explain the core idea back${files ? ` using ${files}` : ''} — that’s what an interviewer will probe.`;
    case 'ghost': return `You watched it but never ran it. Run one tiny snippet${files ? ` from ${files}` : ''} so you can talk about real output.`;
    default: return `Still remembered, but slipping. A 5-minute skim${files ? ` of ${files}` : ''} keeps it fresh for the interview.`;
  }
}

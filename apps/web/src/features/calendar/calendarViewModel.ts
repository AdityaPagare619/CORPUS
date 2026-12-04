// calendarViewModel.ts — pure view-model for the Time-Capsule Calendar.
// Zero I/O, zero React. Past = immutable Bronze capsules, Today = live pulse,
// Future = Ebbinghaus decay cliffs R(t+Δd) + learner plans. The ledger is
// never mutated; this is presentation only.
import type { BronzeEvent, SilverArtifact } from '@corpus/contracts';
import { shiftDay, keyFor } from '../../lib/time';
import { honestyFor, inferVisualType, type Honesty, type VisualType } from '../desk/trailViewModel';

const DAY_MS = 86_400_000;
const IST_MS = 330 * 60_000;
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const ms = (d: Date | string | number) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

export type Slot = 'morning' | 'afternoon' | 'evening' | 'late';
export const SLOTS: Array<{ id: Slot; label: string; hours: string }> = [
  { id: 'morning', label: 'Morning lab', hours: '5 – 12' },
  { id: 'afternoon', label: 'Afternoon lab', hours: '12 – 5' },
  { id: 'evening', label: 'Evening review', hours: '5 – 10' },
  { id: 'late', label: 'Late night', hours: '10 +' },
];
export function slotForHour(h: number): Slot { return h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : h >= 17 && h < 22 ? 'evening' : 'late'; }
export function istHour(t: number): number { return new Date(t + IST_MS).getUTCHours(); }
export function weekdayIndex(day: string): number { const [y, m, d] = day.split('-').map(Number); return (new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay() + 6) % 7; } // Mon=0
export function mondayOf(day: string): string { return shiftDay(day, -weekdayIndex(day)); }
export function dayNum(day: string): number { return Number(day.slice(8, 10)); }
export function rangeDays(from: string, count: number): string[] { return Array.from({ length: count }, (_, i) => shiftDay(from, i)); }
export function diffDays(a: string, b: string): number { return Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / DAY_MS); }
export function endOfDayMs(day: string): number { return Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), 23, 59, 59) - IST_MS; }

// ---------------------------------------------------------------------------
// Decay forecast (client-side Ebbinghaus preview; no state mutated)
// ---------------------------------------------------------------------------
export interface ConceptLite { slug: string; title: string; module: string }
export interface StateLite { status: 'none' | 'ghost' | 'borrowed' | 'owned'; lastReinforcedAt: Date | string; stabilityDays: number }
const S0: Record<string, number> = { ghost: 3, borrowed: 5, owned: 10 };

/** R at a future IST day for a concept, from its current SCD-2 state. */
export function freshnessOn(state: StateLite, day: string, nowMs: number): number | null {
  if (state.status === 'none') return null;
  const S = state.stabilityDays || S0[state.status] || 3;
  const target = Math.max(nowMs, endOfDayMs(day) - 12 * 3_600_000); // noon of that day
  const elapsed = Math.max(0, (target - ms(state.lastReinforcedAt)) / DAY_MS);
  return Math.exp(-elapsed / S);
}

export interface Cliff { slug: string; title: string; module: string; day: string; to: 'fading' | 'rotting'; percent: number }

/** First future day (1..horizon) each concept crosses 70% (fading) or 40% (rotting). */
export function decayCliffs(concepts: ConceptLite[], stateOf: (slug: string) => StateLite, today: string, nowMs: number, horizon = 21): Cliff[] {
  const out: Cliff[] = [];
  for (const c of concepts) {
    const st = stateOf(c.slug);
    if (st.status === 'none') continue;
    let prev = freshnessOn(st, today, nowMs) ?? 1;
    for (let d = 1; d <= horizon; d++) {
      const day = shiftDay(today, d);
      const r = freshnessOn(st, day, nowMs) ?? 1;
      if (prev >= 0.4 && r < 0.4) { out.push({ slug: c.slug, title: c.title, module: c.module, day, to: 'rotting', percent: Math.floor(r * 100) }); break; }
      if (prev >= 0.7 && r < 0.7) out.push({ slug: c.slug, title: c.title, module: c.module, day, to: 'fading', percent: Math.round(r * 100) });
      prev = r;
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

/** Concepts below 70% on a given future day (for the foresight sheet). */
export function atRiskOn(concepts: ConceptLite[], stateOf: (slug: string) => StateLite, day: string, nowMs: number) {
  return concepts.map((c) => ({ c, r: freshnessOn(stateOf(c.slug), day, nowMs) }))
    .filter((x): x is { c: ConceptLite; r: number } => x.r !== null && x.r < 0.7)
    .sort((a, b) => a.r - b.r)
    .map(({ c, r }) => ({ ...c, percent: Math.round(r * 100), band: r < 0.4 ? 'rotting' as const : 'fading' as const }));
}

// ---------------------------------------------------------------------------
// Past / today capsules
// ---------------------------------------------------------------------------
export interface ThreadRow {
  key: string; artifactId?: string; title: string; type: VisualType; tag: string; honesty: Honesty;
  versions: number[]; conceptId?: string; source: string; firstTs: number; lastTs: number; count: number; errorSig?: string; attributed?: boolean;
}
export interface DayCapsule {
  day: string;
  events: BronzeEvent[];
  traces: number;
  mix: { verified: number; borrowed: number; passive: number; failed: number; other: number };
  modules: Array<{ slug: string; n: number }>;
  conceptIds: string[];
  rows: ThreadRow[];
  highlight?: string;
  errors: number;
  errorSigs: Array<{ sig: string; n: number }>;
  watchMinutes: number;
  frozen: boolean;
  backfilled: number;
}

export interface CapsuleInput {
  events: BronzeEvent[];
  artifacts: SilverArtifact[];
  conceptModule: (slug: string) => string | undefined;
}

/** Fold one IST day into a capsule. `attributed` = files dropped onto this day later (meta.attributedDay). */
export function buildCapsule(day: string, dayEvents: BronzeEvent[], x: CapsuleInput, attributed: SilverArtifact[] = []): DayCapsule {
  const artById = new Map(x.artifacts.map((a) => [a.id, a]));
  const rows = new Map<string, ThreadRow>();
  const mix = { verified: 0, borrowed: 0, passive: 0, failed: 0, other: 0 };
  const modules = new Map<string, number>();
  const errs = new Map<string, number>();
  let watchMinutes = 0; let frozen = false;
  for (const e of dayEvents) {
    const p = rec(e.payload);
    if (e.kind === 'capsule') { frozen = true; continue; }
    const a = e.artifactId ? artById.get(e.artifactId) : undefined;
    const vt = inferVisualType({ kind: a?.kind, title: a?.title ?? String(p['title'] ?? ''), originPath: a?.originPath, source: e.source, meta: rec(a?.meta) });
    const exit = p['exitCode'] === undefined ? undefined : Number(p['exitCode']);
    const h = honestyFor({ evidence: e.evidence, kind: e.kind, type: vt.type, exitCode: exit, assisted: Boolean(p['assisted']), pasteBurst: Boolean(p['pasteBurst']) });
    if (h === 'verified') mix.verified++; else if (h === 'borrowed') mix.borrowed++; else if (h === 'passive') mix.passive++; else if (h === 'failed') mix.failed++; else mix.other++;
    watchMinutes += Number(p['watchMinutes'] ?? 0) || 0;
    const sig = exit && exit > 0 ? String(p['errorSignature'] ?? 'Run failed') : undefined;
    if (sig) errs.set(sig, (errs.get(sig) ?? 0) + 1);
    if (e.conceptId) { const m = x.conceptModule(e.conceptId); if (m) modules.set(m, (modules.get(m) ?? 0) + 1); }
    const key = a?.lineageKey ?? e.artifactId ?? `ev:${e.id}`;
    const t = ms(e.ts);
    const cur = rows.get(key);
    const rank = (hh: Honesty) => ({ failed: 0, verified: 1, borrowed: 2, claimed: 3, unrun: 4, passive: 5, noted: 6 })[hh];
    if (cur) {
      cur.count++; cur.lastTs = Math.max(cur.lastTs, t); cur.firstTs = Math.min(cur.firstTs, t);
      if (a && !cur.versions.includes(a.version)) cur.versions.push(a.version);
      if (a) cur.artifactId = a.version >= Math.max(...cur.versions) ? a.id : cur.artifactId;
      if (rank(h) < rank(cur.honesty)) cur.honesty = h;
      cur.conceptId ??= e.conceptId; cur.errorSig ??= sig;
    } else {
      rows.set(key, { key, artifactId: a?.id, title: a?.title ?? String(p['title'] ?? `${e.kind} trace`), type: vt.type, tag: vt.tag, honesty: h, versions: a ? [a.version] : [], conceptId: e.conceptId, source: e.source, firstTs: t, lastTs: t, count: 1, errorSig: sig });
    }
  }
  for (const a of attributed) {
    if (rows.has(a.lineageKey)) continue;
    const vt = inferVisualType({ kind: a.kind, title: a.title, originPath: a.originPath, source: 'drop', meta: rec(a.meta) });
    rows.set(a.lineageKey, { key: a.lineageKey, artifactId: a.id, title: a.title, type: vt.type, tag: vt.tag, honesty: 'unrun', versions: [a.version], source: 'drop', firstTs: ms(a.firstSeen), lastTs: ms(a.firstSeen), count: 1, attributed: true });
  }
  const list = [...rows.values()].sort((a, b) => a.firstTs - b.firstTs);
  const errorSigs = [...errs.entries()].map(([sig, n]) => ({ sig, n })).sort((a, b) => b.n - a.n);
  const top = list.find((r) => r.honesty === 'verified') ?? list.find((r) => r.honesty === 'failed') ?? list[0];
  const highlight = errorSigs[0] ? `${errorSigs[0].sig.split(':')[0]}${errorSigs[0].n > 1 ? ` ×${errorSigs[0].n}` : ''}` : top?.title;
  const traces = dayEvents.filter((e) => e.kind !== 'capsule').length;
  return {
    day, events: dayEvents, traces, mix, modules: [...modules.entries()].map(([slug, n]) => ({ slug, n })).sort((a, b) => b.n - a.n),
    conceptIds: [...new Set(dayEvents.map((e) => e.conceptId).filter((c): c is string => Boolean(c)))],
    rows: list, highlight, errors: errorSigs.reduce((s, x) => s + x.n, 0), errorSigs, watchMinutes, frozen, backfilled: attributed.length,
  };
}

export function eventsByDay(events: BronzeEvent[]): Map<string, BronzeEvent[]> {
  const m = new Map<string, BronzeEvent[]>();
  for (const e of events) {
    if ((e as { source?: string }).source === 'system') continue;
    const k = keyFor(e.ts); const l = m.get(k); if (l) l.push(e); else m.set(k, [e]);
  }
  for (const l of m.values()) l.sort((a, b) => ms(a.ts) - ms(b.ts));
  return m;
}

/** Files dropped onto a past calendar day: real capture time stays in Bronze; attribution is metadata. */
export function attributedByDay(artifacts: SilverArtifact[]): Map<string, SilverArtifact[]> {
  const m = new Map<string, SilverArtifact[]>();
  for (const a of artifacts) {
    const d = rec(a.meta)['attributedDay'];
    if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const l = m.get(d); if (l) l.push(a); else m.set(d, [a]);
  }
  return m;
}

export function mixTotal(m: DayCapsule['mix']): number { return m.verified + m.borrowed + m.passive + m.failed + m.other; }
export function mixLabel(m: DayCapsule['mix']): string {
  const parts = [m.verified && `${m.verified} verified`, m.borrowed && `${m.borrowed} borrowed`, m.passive && `${m.passive} passive`, m.failed && `${m.failed} failed`, m.other && `${m.other} saved, not run`].filter(Boolean);
  return parts.join(' · ') || 'no traces';
}

// ---------------------------------------------------------------------------
// Range (sprint) review
// ---------------------------------------------------------------------------
export function rangeReview(days: string[], caps: Map<string, DayCapsule>) {
  const mix = { verified: 0, borrowed: 0, passive: 0, failed: 0, other: 0 };
  const proofByConcept = new Map<string, number>();
  const errs = new Map<string, number>();
  let traces = 0; let active = 0;
  for (const d of days) {
    const c = caps.get(d); if (!c || !c.traces) continue;
    active++; traces += c.traces;
    (Object.keys(mix) as Array<keyof typeof mix>).forEach((k) => { mix[k] += c.mix[k]; });
    for (const e of c.events) if (e.conceptId && e.evidence === 'proof') proofByConcept.set(e.conceptId, (proofByConcept.get(e.conceptId) ?? 0) + 1);
    for (const s of c.errorSigs) errs.set(s.sig, (errs.get(s.sig) ?? 0) + s.n);
  }
  const total = mixTotal(mix) || 1;
  return {
    days: days.length, active, traces, mix,
    verifiedPct: Math.round((mix.verified / total) * 100), passivePct: Math.round((mix.passive / total) * 100),
    mastered: [...proofByConcept.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5),
    errors: [...errs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5),
  };
}

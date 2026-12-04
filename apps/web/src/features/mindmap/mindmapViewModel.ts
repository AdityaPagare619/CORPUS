// mindmapViewModel.ts — pure view-model for the Living Lineage mindmap.
// Zero I/O, zero React. The honest time model lives here:
//   offset <= 0  -> TRUE SCD-2 history: replay the Bronze ledger as-of (now+offset).
//   offset  > 0  -> decay FORECAST: take the current folded state, decay forward.
// The engine stays the source of truth (getConceptStateAsOf / projectFreshness);
// this layer only maps its output to the honest mastery grammar, so an untouched
// concept reads "—/Untouched" instead of the engine's internal R=1.
import type { BronzeEvent, ConceptState, SilverArtifact } from '@corpus/contracts';
import {
  DEFAULT_DECAY, buildConceptStateHistory, computeFreshness, getConceptStateAsOf, projectFreshness,
} from '@corpus/engine';
import { masteryOf, type Mastery, type MasteryKind } from '../mastery';
import { inferVisualType, type VisualType } from '../desk/trailViewModel';

const DAY_MS = 86_400_000;

export type MapView = 'lineage' | 'atlas' | 'ledger';
export type Scope = 'today' | 'module' | 'full';
export type StatusFilter = 'all' | MasteryKind;

export interface MmConcept {
  slug: string; title: string; module: string; hours: number;
  keywords: string[]; source: string; seedQuestionCount: number;
}
export interface MmModule { slug: string; short: string; title: string; hours: number }
export interface MmArtifact { id: string; title: string; kind: string; originPath?: string; version: number; meta: Record<string, unknown> }

export interface MmEvidence {
  id: string; title: string; version: number; type: VisualType; tag: string; evidence: 'none' | 'claimed' | 'proof';
}
export interface MmNode {
  slug: string; title: string; module: string; moduleShort: string; hours: number;
  mastery: Mastery; evidence: MmEvidence[]; evidenceCount: number;
  stickyCount: number; stickyPreview?: string; runs: number; custom: boolean;
}
export interface MmModuleRollup {
  slug: string; short: string; title: string; hours: number; index: number;
  total: number; counts: Record<MasteryKind, number>; rotting: number;
  owned: number; nodes: MmNode[];
}
export interface MmHistoryPoint { offsetDays: number; dayLabel: string; mastery: Mastery }

export interface MmInput {
  events: BronzeEvent[];
  concepts: MmConcept[];
  artifacts: SilverArtifact[];
  links: Array<{ artifactId: string; conceptId: string }>;
  stickies: Array<{ conceptId?: string; body: string; status: string }>;
  modules: MmModule[];
  nowMs: number;
  /** evidence rendered per node (customize: show/hide, top-N). */
  maxEvidence?: number;
}

function payload(e: BronzeEvent): Record<string, unknown> {
  return (e.payload as Record<string, unknown> | null) ?? {};
}

/** Executed, unassisted proof events for a concept at/under time T (ghost "0 runs" copy). */
function runsFor(events: BronzeEvent[], slug: string, T: number): number {
  let n = 0;
  for (const e of events) {
    if (e.conceptId !== slug) continue;
    if ((e.kind === 'run' || e.kind === 'verify') && e.evidence === 'proof' && ms(e.ts) <= T) n++;
  }
  return n;
}
function ms(ts: Date | string | number): number {
  const t = ts instanceof Date ? ts.getTime() : new Date(ts).getTime();
  return Number.isFinite(t) ? t : 0;
}

/** Honest mastery for a concept at a time offset (history replay vs forecast). */
export function masteryAt(events: BronzeEvent[], slug: string, offsetDays: number, nowMs: number): Mastery {
  if (offsetDays <= 0) {
    const T = nowMs + offsetDays * DAY_MS;
    const state = getConceptStateAsOf(events, slug, T, DEFAULT_DECAY);
    const f = computeFreshness(state, T, DEFAULT_DECAY);
    return masteryOf({ status: state.status, R: f.R, band: f.band, runs: runsFor(events, slug, T) });
  }
  const state = getConceptStateAsOf(events, slug, nowMs, DEFAULT_DECAY);
  const f = projectFreshness(state, offsetDays, DEFAULT_DECAY);
  return masteryOf({ status: state.status, R: f.R, band: f.band, runs: runsFor(events, slug, nowMs) });
}

function evidenceOf(events: BronzeEvent[], artifactId: string): 'none' | 'claimed' | 'proof' {
  let best: 'none' | 'claimed' | 'proof' = 'none';
  for (const e of events) {
    if (e.artifactId !== artifactId) continue;
    if (e.evidence === 'proof') return 'proof';
    if (e.evidence === 'claimed') best = 'claimed';
  }
  return best;
}

export function buildNodes(input: MmInput, offsetDays: number): Map<string, MmNode> {
  const maxEvidence = input.maxEvidence ?? 3;
  const artById = new Map(input.artifacts.map((a) => [a.id, a]));
  const conceptByArtifact = new Map<string, string[]>();
  for (const l of input.links) {
    const list = conceptByArtifact.get(l.conceptId);
    if (list) list.push(l.artifactId); else conceptByArtifact.set(l.conceptId, [l.artifactId]);
  }
  const stickyBySlug = new Map<string, string[]>();
  for (const s of input.stickies) {
    if (!s.conceptId || s.status !== 'open') continue;
    const list = stickyBySlug.get(s.conceptId);
    if (list) list.push(s.body); else stickyBySlug.set(s.conceptId, [s.body]);
  }
  const moduleShort = new Map(input.modules.map((m) => [m.slug, m.short]));
  const out = new Map<string, MmNode>();
  for (const c of input.concepts) {
    const artifactIds = conceptByArtifact.get(c.slug) ?? [];
    const arts = artifactIds
      .map((id) => artById.get(id))
      .filter((a): a is SilverArtifact => Boolean(a))
      .sort((a, b) => ms(b.lastTouched) - ms(a.lastTouched));
    const evidence: MmEvidence[] = arts.slice(0, maxEvidence).map((a) => {
      const v = inferVisualType({ kind: a.kind, title: a.title, originPath: a.originPath, meta: a.meta as Record<string, unknown> });
      return { id: a.id, title: a.title, version: a.version, type: v.type, tag: v.tag, evidence: evidenceOf(input.events, a.id) };
    });
    const stickies = stickyBySlug.get(c.slug) ?? [];
    out.set(c.slug, {
      slug: c.slug, title: c.title, module: c.module, moduleShort: moduleShort.get(c.module) ?? c.module, hours: c.hours,
      mastery: masteryAt(input.events, c.slug, offsetDays, input.nowMs),
      evidence, evidenceCount: arts.length,
      stickyCount: stickies.length, ...(stickies[0] ? { stickyPreview: stickies[0] } : {}),
      runs: runsFor(input.events, c.slug, input.nowMs), custom: c.source === 'user',
    });
  }
  return out;
}

export function rollupModules(input: MmInput, nodes: Map<string, MmNode>): MmModuleRollup[] {
  const byModule = new Map<string, MmNode[]>();
  for (const n of nodes.values()) {
    const list = byModule.get(n.module);
    if (list) list.push(n); else byModule.set(n.module, [n]);
  }
  return input.modules.map((m, index) => {
    const list = byModule.get(m.slug) ?? [];
    const counts: Record<MasteryKind, number> = { owned: 0, borrowed: 0, ghost: 0, rotting: 0, untouched: 0 };
    for (const n of list) counts[n.mastery.kind]++;
    return {
      slug: m.slug, short: m.short, title: m.title, hours: m.hours, index,
      total: list.length, counts, rotting: counts.rotting, owned: counts.owned,
      nodes: list,
    };
  });
}

export interface MmFilter { scope: Scope; moduleSlug: string | null; status: StatusFilter; query: string; todaySlugs: ReadonlySet<string>; hideUntouched: boolean }

export function filterNodes(rollups: MmModuleRollup[], f: MmFilter): MmModuleRollup[] {
  const q = f.query.trim().toLowerCase();
  const keep = (n: MmNode): boolean => {
    if (f.scope === 'today' && !f.todaySlugs.has(n.slug)) return false;
    if (f.status !== 'all' && n.mastery.kind !== f.status) return false;
    if (f.hideUntouched && f.status === 'all' && n.mastery.kind === 'untouched') return false;
    if (q && !`${n.title} ${n.slug} ${n.moduleShort}`.toLowerCase().includes(q)) return false;
    return true;
  };
  return rollups
    .filter((r) => f.moduleSlug === null || r.slug === f.moduleSlug)
    .map((r) => ({ ...r, nodes: r.nodes.filter(keep) }))
    .filter((r) => r.nodes.length > 0);
}

/** Live status tallies for the filter chips, within the current scope+module (ignoring the status filter itself). */
export function statusCounts(rollups: MmModuleRollup[], f: Omit<MmFilter, 'status'>): Record<StatusFilter, number> {
  const base: Record<StatusFilter, number> = { all: 0, owned: 0, borrowed: 0, ghost: 0, rotting: 0, untouched: 0 };
  const q = f.query.trim().toLowerCase();
  for (const r of rollups) {
    if (f.moduleSlug !== null && r.slug !== f.moduleSlug) continue;
    for (const n of r.nodes) {
      if (f.scope === 'today' && !f.todaySlugs.has(n.slug)) continue;
      if (f.hideUntouched && n.mastery.kind === 'untouched') continue;
      if (q && !`${n.title} ${n.slug} ${n.moduleShort}`.toLowerCase().includes(q)) continue;
      base.all++; base[n.mastery.kind]++;
    }
  }
  return base;
}

/** The "+7d: 3 concepts drop to Rotting" delta vs today, across all engaged concepts. */
export function forecastDelta(input: MmInput, offsetDays: number): { newlyRotting: string[]; newlyFading: string[] } {
  const newlyRotting: string[] = [];
  const newlyFading: string[] = [];
  if (offsetDays <= 0) return { newlyRotting, newlyFading };
  for (const c of input.concepts) {
    const now = masteryAt(input.events, c.slug, 0, input.nowMs);
    if (now.kind === 'untouched') continue;
    const then = masteryAt(input.events, c.slug, offsetDays, input.nowMs);
    if (then.kind === 'rotting' && now.kind !== 'rotting') newlyRotting.push(c.title);
    else if (then.band === 'fading' && now.band === 'fresh') newlyFading.push(c.title);
  }
  return { newlyRotting, newlyFading };
}

/** SCD-2 transition history for the drawer mini-timeline (clickable date pills). */
export function conceptHistory(events: BronzeEvent[], slug: string, nowMs: number): MmHistoryPoint[] {
  const history: ConceptState[] = buildConceptStateHistory(events, slug, DEFAULT_DECAY);
  const points: MmHistoryPoint[] = [];
  for (const state of history) {
    const t = ms(state.validFrom);
    if (!Number.isFinite(t) || t <= 0) continue;
    const offsetDays = Math.round((t - nowMs) / DAY_MS);
    const f = computeFreshness(state, t, DEFAULT_DECAY);
    points.push({
      offsetDays,
      dayLabel: new Date(t).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' }),
      mastery: masteryOf({ status: state.status, R: f.R, band: f.band }),
    });
  }
  return points;
}

export const STATUS_FILTERS: StatusFilter[] = ['all', 'owned', 'borrowed', 'ghost', 'rotting', 'untouched'];

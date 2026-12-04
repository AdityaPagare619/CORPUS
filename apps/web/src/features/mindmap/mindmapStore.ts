// mindmapStore.ts — client-only prefs + custom concepts for the mindmap.
// Decoupled from the backend: the 77 syllabus concepts stay server-owned; a
// student's personal nodes and view preferences live in localStorage only.
import type { MmConcept } from './mindmapViewModel';

export type Density = 'comfortable' | 'compact';
export type Connector = 'stitch' | 'curve';

export interface MindmapPrefs {
  hideUntouched: boolean;
  showStickies: boolean;
  showEvidence: boolean;
  showHours: boolean;
  density: Density;
  connector: Connector;
}
export const DEFAULT_PREFS: MindmapPrefs = {
  hideUntouched: false, showStickies: true, showEvidence: true, showHours: true, density: 'comfortable', connector: 'stitch',
};

export interface CustomConcept { slug: string; title: string; module: string; hours: number; keywords: string[]; createdAt: string }

const PREFS_KEY = 'corpus.mindmap.prefs.v1';
const CUSTOM_KEY = 'corpus.mindmap.custom.v1';

function hasLS(): boolean {
  try { return typeof localStorage !== 'undefined'; } catch { return false; }
}
function read<T>(key: string, fallback: T): T {
  if (!hasLS()) return fallback;
  try { const raw = localStorage.getItem(key); return raw ? { ...fallback, ...(JSON.parse(raw) as object) } as T : fallback; } catch { return fallback; }
}
function write(key: string, value: unknown): void {
  if (!hasLS()) return;
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota / privacy mode: ignore */ }
}

export function loadPrefs(): MindmapPrefs { return read(PREFS_KEY, DEFAULT_PREFS); }
export function savePrefs(p: MindmapPrefs): void { write(PREFS_KEY, p); }

export function loadCustomConcepts(): CustomConcept[] {
  if (!hasLS()) return [];
  try { const raw = localStorage.getItem(CUSTOM_KEY); const v = raw ? (JSON.parse(raw) as unknown) : []; return Array.isArray(v) ? (v as CustomConcept[]) : []; } catch { return []; }
}
export function saveCustomConcepts(list: CustomConcept[]): void { write(CUSTOM_KEY, list); }

export function slugifyConcept(title: string, module: string): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'concept';
  return `${module}.user.${base}`.slice(0, 80);
}

/** Merge personal nodes into the server concept list (source 'user', approved). */
export function withCustom(serverConcepts: MmConcept[], custom: CustomConcept[]): MmConcept[] {
  if (!custom.length) return serverConcepts;
  const seen = new Set(serverConcepts.map((c) => c.slug));
  const extra: MmConcept[] = custom
    .filter((c) => !seen.has(c.slug))
    .map((c) => ({ slug: c.slug, title: c.title, module: c.module, hours: c.hours, keywords: c.keywords, source: 'user', seedQuestionCount: 0 }));
  return [...serverConcepts, ...extra];
}

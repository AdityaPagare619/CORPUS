// seed.ts - load ground-truth seed data (no invented enums / concepts).
// syllabus.json + demo-events.json are copied verbatim from /seed.
// ConceptNodeSchema validates every concept at runtime.
import { ConceptNodeSchema, type ConceptNode } from '@corpus/contracts';
import syllabusJson from './syllabus.json';
import demoEventsJson from './demo-events.json';

export const SEED_TZ = 'Asia/Kolkata' as const;
export const SEED_USER_ID = 'seed_user' as const;
/** Deterministic demo seed: 77 concepts across 11 modules. */
export const SEED_CONCEPT_COUNT = 77 as const;

interface RawSyllabus {
  slug: string;
  name: string;
  totalHours: number;
  modules: Array<{ slug: string; name?: string; title?: string; weight_hours?: number; weightHours?: number }>;
  concepts: unknown[];
}

const raw = syllabusJson as unknown as RawSyllabus;

export const SYLLABUS_TITLE = raw.name;
export const SYLLABUS_TOTAL_HOURS = raw.totalHours;
export const SYLLABUS_SLUG = raw.slug;

export interface SyllabusModuleInfo {
  slug: string;
  title: string;
  short: string;
  hours: number;
  tools: string[];
  keywords: string[];
}

export const SYLLABUS_MODULES: SyllabusModuleInfo[] = raw.modules.map((m) => ({
  slug: m.slug,
  title: m.title ?? m.name ?? m.slug,
  short: m.name ?? m.title ?? m.slug,
  hours: m.weight_hours ?? m.weightHours ?? 0,
  tools: (m as { tools?: string[] }).tools ?? [],
  keywords: (m as { keywords?: string[] }).keywords ?? [],
}));

export function loadSeedConcepts(): ConceptNode[] {
  const concepts: ConceptNode[] = [];
  for (const c of raw.concepts) {
    const parsed = ConceptNodeSchema.safeParse(c);
    if (parsed.success) concepts.push(parsed.data);
  }
  return concepts;
}

// ---- Demo events (seed/demo-events.json) -----------------------------------
export interface DemoEvent {
  daysAgo: number;
  hourIST: string; // "HH:MM"
  eventKind: string; // EventKindSchema value
  kind: string; // ArtifactKindSchema value
  title: string;
  lineageKey?: string;
  originPath?: string;
  source: string; // SourceSchema value
  evidence: string; // EvidenceSchema value
  conceptSlug?: string;
  text?: string;
  meta?: Record<string, unknown>;
  events?: unknown[];
  idemKey?: string;
}

interface RawDemoEvents {
  name: string;
  tz: string;
  anchor: string;
  daysAgoRange: [number, number];
  events: DemoEvent[];
}

const rawDemo = demoEventsJson as unknown as RawDemoEvents;
export const DEMO_NAME = rawDemo.name;
export const DEMO_TZ = rawDemo.tz || SEED_TZ;
export function loadDemoEvents(): DemoEvent[] {
  return rawDemo.events;
}

// ---- Judge samples (copied to /public/samples) -----------------------------
export const JUDGE_SAMPLES = [
  { key: 'notebook', ext: 'IPYNB', file: 'lab4_window_functions.ipynb', label: 'lab4_window_functions.ipynb', note: 'Executed cells + planted fake API key', expect: 'redacted · Owned' },
  { key: 'hive', ext: 'HQL', file: 'hive_partitioning.hql', label: 'hive_partitioning.hql', note: 'Raw query, no execution proof', expect: 'Ghost · mark as run / map' },
  { key: 'terminal', ext: 'LOG', file: 'hdfs_session.txt', label: 'hdfs_session.txt', note: 'Terminal output with exit code 0', expect: 'Proof · Owned' },
] as const;

export const MODULE_BY_SLUG = new Map(SYLLABUS_MODULES.map((m) => [m.slug, m]));

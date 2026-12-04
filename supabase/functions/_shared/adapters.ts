// _shared/adapters.ts — pure mapping between @corpus engine/contract types and
// SQL (Postgres) rows of the CORPUS lakehouse.
//
// PURITY: zero I/O, zero fetch, zero node:* builtins, zero Supabase imports.
// Everything here is a total, deterministic function of its inputs. The only
// runtime helpers reused are pure engine functions (`sha256Hex`,
// `computeFreshness`, `DEFAULT_DECAY`).
//
// Highlights:
//   - slug <-> UUID concept mapping (registry-based, pure round-trip) +
//     deterministic `uuidFromSlug` fallback (UUIDv5-shaped, SHA-256 based).
//   - StickyNote -> `stickies` kind mapping (exact rule->kind table, author 'rule').
//   - ConceptState -> `concept_state` SCD-2 row (conceptId slug -> concept UUID;
//     `band` re-derived at read time, never trusted from storage).
//   - BronzeEvent <-> `events` row mapping (SQL may use source 'system';
//     engine sources are passed through unchanged).
//   - SilverArtifact -> `artifacts` row; ConceptLink -> `concept_links` row.
import { computeFreshness, DEFAULT_DECAY, sha256Hex } from '@corpus/engine';
import type {
  ArtifactKind,
  Band,
  BronzeEvent,
  ConceptLink,
  ConceptNode,
  ConceptState,
  EventKind,
  Evidence,
  LinkMethod,
  SilverArtifact,
  Source,
  Status,
  StickyNote,
  StickyRuleId,
} from '@corpus/contracts';

export { sha256Hex };

// ---------------------------------------------------------------------------
// slug <-> UUID
// ---------------------------------------------------------------------------

/** A pure registry pairing a concept slug with its database UUID. */
export interface ConceptRef {
  slug: string;
  /** Database UUID (concepts.id). */
  id: string;
}

/** Bidirectional slug<->UUID index. Pure; built from a concept list. */
export interface SlugUuidIndex {
  bySlug: ReadonlyMap<string, string>;
  byUuid: ReadonlyMap<string, string>;
}

export type SlugUuidMap = ReadonlyMap<string, string>;

/** Normalize a slug: lowercase kebab, strip accents/punctuation, collapse. */
export function normalizeSlug(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .replace(/-{2,}/g, '-');
}

/** Lowercase kebab slug (`kind:stem` lineage helpers reuse this). */
export const slugify = normalizeSlug;

/** Build a pure slug<->UUID index from concept rows. */
export function buildSlugUuidIndex(refs: readonly ConceptRef[]): SlugUuidIndex {
  const bySlug = new Map<string, string>();
  const byUuid = new Map<string, string>();
  for (const r of refs) {
    if (!r.slug || !r.id) continue;
    bySlug.set(r.slug, r.id);
    byUuid.set(r.id, r.slug);
  }
  return { bySlug, byUuid };
}

function isSlugUuidIndex(m: SlugUuidMap | SlugUuidIndex): m is SlugUuidIndex {
  return typeof (m as SlugUuidIndex).bySlug !== 'undefined';
}

/** slug -> UUID (undefined when unknown). */
export function slugToUuid(slug: string, map: SlugUuidMap | SlugUuidIndex): string | undefined {
  const m = isSlugUuidIndex(map) ? map.bySlug : map;
  return m.get(slug);
}

/** UUID -> slug (undefined when unknown). Accepts a forward or inverse map. */
export function uuidToSlug(uuid: string, map: SlugUuidMap | SlugUuidIndex): string | undefined {
  if (isSlugUuidIndex(map)) return map.byUuid.get(uuid);
  for (const [slug, id] of map) if (id === uuid) return slug;
  return undefined;
}

/** Concept id (slug OR uuid) -> concept UUID. Pure fallback to `uuidFromSlug`. */
export function conceptIdToUuid(conceptId: string, map?: SlugUuidMap | SlugUuidIndex): string {
  if (map && uuidToSlug(conceptId, map) !== undefined) return conceptId; // already a known UUID
  const found = map ? slugToUuid(conceptId, map) : undefined;
  if (found) return found;
  return uuidFromSlug(conceptId);
}

/** Concept id (uuid OR slug) -> slug. Falls back to the input. */
export function conceptIdToSlug(conceptId: string, map?: SlugUuidMap | SlugUuidIndex): string {
  const slug = map ? uuidToSlug(conceptId, map) : undefined;
  return slug ?? conceptId;
}

// ---------------------------------------------------------------------------
// Deterministic UUIDv5-shaped ids (UUID v5 RFC 4122 layout, SHA-256 truncated)
// ---------------------------------------------------------------------------

const CORPUS_UUID_NAMESPACE = 'corpus';

/**
 * Deterministic UUID for a slug. RFC-4122 v5 *shape* (version 5 nibble,
 * variant bits) using the engine's pure SHA-256 (truncated to 16 bytes rather
 * than classic UUIDv5's SHA-1; pure + reproducible, NOT a reversible encoding).
 * Used as a stable fallback id, not as a substitute for a DB key.
 */
export function uuidFromSlug(slug: string, namespace: string = CORPUS_UUID_NAMESPACE): string {
  const hex = sha256Hex(`${namespace}\n${normalizeSlug(slug)}`).slice(0, 32);
  const chars = hex.split('');
  chars[12] = '5'; // version 5
  const v = parseInt(chars[16] ?? '0', 16);
  chars[16] = ((v & 0x3) | 0x8).toString(16); // variant 10xx
  const h = chars.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** True for canonical RFC-4122 UUID strings. */
export function isUuid(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
}

// ---------------------------------------------------------------------------
// StickyNote -> stickies
// ---------------------------------------------------------------------------

/** SQL `stickies.kind`. */
export type SqlStickyKind = 'insight' | 'todo' | 'stuck' | 'plan';
/** SQL `stickies.author`. */
export type SqlStickyAuthor = 'ai' | 'rule' | 'user';

/** SCREAMING_SNAKE aliases accepted for sticky rule ids. */
export type StickyRuleAlias =
  | StickyRuleId
  | 'REPEAT_ERROR'
  | 'WATCHED_NOT_RUN'
  | 'FIRST_TRACE'
  | 'FADING_SOON'
  | 'GRAVEYARD'
  | 'UNFINISHED'
  | 'BEHIND_PACE';

function canonicalRule(ruleId: string): string {
  return ruleId.trim().toUpperCase().replace(/-/g, '_');
}

/**
 * Exact StickyRule -> SQL `stickies.kind` mapping.
 *   REPEAT_ERROR                     -> stuck
 *   WATCHED_NOT_RUN | FIRST_TRACE    -> insight
 *   FADING_SOON     | GRAVEYARD      -> todo
 *   UNFINISHED      | BEHIND_PACE    -> plan
 * (Accepts both `repeat-error` and `REPEAT_ERROR` spellings.)
 */
export function stickyKindForRule(ruleId: string): SqlStickyKind {
  switch (canonicalRule(ruleId)) {
    case 'REPEAT_ERROR':
      return 'stuck';
    case 'WATCHED_NOT_RUN':
    case 'FIRST_TRACE':
      return 'insight';
    case 'FADING_SOON':
    case 'GRAVEYARD':
      return 'todo';
    case 'UNFINISHED':
    case 'BEHIND_PACE':
      return 'plan';
    default:
      return 'insight';
  }
}

/** A row ready to insert into `public.stickies`. */
export interface StickyRow {
  user_id: string;
  day: string;
  kind: SqlStickyKind;
  author: SqlStickyAuthor;
  body: string;
  rule_id: string | null;
  artifact_id: string | null;
  concept_id: string | null;
  status: 'open';
  pinned: boolean;
}

export interface StickyMapContext {
  userId: string;
  concepts?: SlugUuidMap | SlugUuidIndex;
  artifactUuid?: SlugUuidMap;
  author?: SqlStickyAuthor;
  pinned?: boolean;
}

/** Convert a @corpus `StickyNote` into a `stickies` insert row. */
export function stickyNoteToRow(note: StickyNote, ctx: StickyMapContext): StickyRow {
  const conceptUuid =
    note.conceptId !== undefined
      ? (ctx.concepts ? conceptIdToUuid(note.conceptId, ctx.concepts) : uuidFromSlug(note.conceptId))
      : null;
  const artifactUuid =
    note.artifactId !== undefined
      ? (ctx.artifactUuid?.get(note.artifactId) ?? (isUuid(note.artifactId) ? note.artifactId : null))
      : null;
  return {
    user_id: ctx.userId,
    day: note.day,
    kind: stickyKindForRule(note.ruleId),
    author: ctx.author ?? 'rule',
    body: note.body,
    rule_id: note.ruleId,
    artifact_id: artifactUuid,
    concept_id: conceptUuid,
    status: 'open',
    pinned: ctx.pinned ?? false,
  };
}

// ---------------------------------------------------------------------------
// ConceptState -> concept_state (SCD-2)
// ---------------------------------------------------------------------------

/** A row ready to insert into `public.concept_state`. */
export interface ConceptStateRow {
  user_id: string;
  concept_id: string;
  status: Status;
  band: Band;
  last_reinforced_at: string;
  stability_days: number;
  reinforcements: number;
  valid_from: string;
  valid_to: string | null;
  cause_event_id: string | null;
}

function toIso(ts: Date | string): string {
  return ts instanceof Date ? ts.toISOString() : new Date(ts).toISOString();
}

/**
 * Derive freshness `band` at read time from event-driven state.
 * Status 'none' -> 'fresh'. Uses engine `computeFreshness`.
 */
export function deriveBand(
  state: Pick<ConceptState, 'status' | 'lastReinforcedAt' | 'stabilityDays' | 'reinforcements'>,
  nowMs: number,
  decayConfig = DEFAULT_DECAY,
): Band {
  if (state.status === 'none') return 'fresh';
  const cs: ConceptState = {
    conceptId: '_',
    status: state.status,
    band: 'fresh',
    lastReinforcedAt: state.lastReinforcedAt,
    stabilityDays: state.stabilityDays,
    reinforcements: state.reinforcements,
    validFrom: state.lastReinforcedAt,
    validTo: null,
  };
  return computeFreshness(cs, nowMs, decayConfig).band;
}

export interface ConceptStateMapContext {
  userId: string;
  concepts?: SlugUuidMap | SlugUuidIndex;
  eventUuid?: SlugUuidMap;
  nowMs?: number;
  decayConfig?: typeof DEFAULT_DECAY;
}

/**
 * Convert an engine `ConceptState` (conceptId = concept slug) into a
 * `concept_state` SCD-2 insert row. conceptId slug -> concept UUID.
 * `band` stored is computed; `deriveBand` re-derives at read time.
 */
export function conceptStateToRow(state: ConceptState, ctx: ConceptStateMapContext): ConceptStateRow {
  const conceptId = ctx.concepts ? conceptIdToUuid(state.conceptId, ctx.concepts) : uuidFromSlug(state.conceptId);
  const band =
    ctx.nowMs !== undefined
      ? deriveBand(state, ctx.nowMs, ctx.decayConfig ?? DEFAULT_DECAY)
      : normalizeBand(state.band);
  return {
    user_id: ctx.userId,
    concept_id: conceptId,
    status: normalizeStatus(state.status),
    band,
    last_reinforced_at: toIso(state.lastReinforcedAt),
    stability_days: Number.isFinite(state.stabilityDays) ? state.stabilityDays : 0,
    reinforcements: Number.isFinite(state.reinforcements) ? Math.max(0, Math.trunc(state.reinforcements)) : 0,
    valid_from: toIso(state.validFrom),
    valid_to: state.validTo ? toIso(state.validTo) : null,
    cause_event_id: state.causeEventId
      ? (ctx.eventUuid?.get(state.causeEventId) ?? (isUuid(state.causeEventId) ? state.causeEventId : null))
      : null,
  };
}

/** Read a `concept_state` SQL row back into an engine `ConceptState`. */
export function conceptStateRowToEngine(
  row: Partial<ConceptStateRow> & { concept_id: string },
  concepts?: SlugUuidMap | SlugUuidIndex,
  nowMs?: number,
  decayConfig = DEFAULT_DECAY,
): ConceptState {
  const base = {
    conceptId: conceptIdToSlug(row.concept_id, concepts),
    status: normalizeStatus(row.status),
    lastReinforcedAt: new Date(row.last_reinforced_at ?? row.valid_from ?? 0),
    stabilityDays: Number(row.stability_days ?? 0),
    reinforcements: Number(row.reinforcements ?? 0),
    validFrom: new Date(row.valid_from ?? 0),
    validTo: row.valid_to ? new Date(row.valid_to) : null,
    causeEventId: row.cause_event_id ?? undefined,
  };
  return {
    ...base,
    band: nowMs !== undefined ? deriveBand(base, nowMs, decayConfig) : normalizeBand(row.band),
  };
}

function normalizeStatus(s: string | undefined): Status {
  return s === 'ghost' || s === 'borrowed' || s === 'owned' || s === 'none' ? s : 'none';
}
function normalizeBand(b: string | undefined): Band {
  return b === 'fresh' || b === 'fading' || b === 'rotting' ? b : 'fresh';
}

// ---------------------------------------------------------------------------
// BronzeEvent <-> events
// ---------------------------------------------------------------------------

/** SQL `events.source` values (engine sources + 'system'). */
export type SqlEventSource = Source | 'system';
/** A row ready to insert into `public.events`. `id` is left to the DB. */
export interface EventRow {
  user_id: string;
  ts: string;
  source: SqlEventSource;
  kind: EventKind;
  artifact_id: string | null;
  concept_id: string | null;
  evidence: Evidence;
  payload: unknown;
  idem_key: string | null;
}

export interface EventMapContext {
  userId: string;
  artifactUuid?: SlugUuidMap;
  concepts?: SlugUuidMap | SlugUuidIndex;
  conceptUuidOf?: (conceptIdOrSlug: string) => string | undefined;
}

const ENGINE_SOURCES = new Set<Source>(['watch', 'shell', 'drop', 'upload', 'clip', 'mcp', 'manual']);
const ENGINE_EVENT_KINDS = new Set<EventKind>([
  'touch', 'watch', 'read', 'run', 'note', 'file', 'ai', 'verify', 'sticky', 'capsule',
]);

/** Map a BronzeEvent to an `events` insert row. */
export function eventToRow(event: BronzeEvent, ctx: EventMapContext): EventRow {
  return {
    user_id: ctx.userId,
    ts: toIso(event.ts),
    source: normalizeSource(event.source),
    kind: event.kind,
    artifact_id: event.artifactId ? (ctx.artifactUuid?.get(event.artifactId) ?? (isUuid(event.artifactId) ? event.artifactId : null)) : null,
    concept_id: event.conceptId ? conceptUuidForEvent(event.conceptId, ctx) ?? null : null,
    evidence: normalizeEvidence(event.evidence),
    payload: event.payload ?? {},
    idem_key: event.idemKey ?? null,
  };
}

function conceptUuidForEvent(conceptIdOrSlug: string, ctx: EventMapContext): string | undefined {
  if (ctx.conceptUuidOf) return ctx.conceptUuidOf(conceptIdOrSlug);
  if (ctx.concepts) {
    // never invent a concept UUID for an unknown slug (would violate FK / reverse-invention).
    if (isUuid(conceptIdOrSlug) && uuidToSlug(conceptIdOrSlug, ctx.concepts) !== undefined) return conceptIdOrSlug;
    return slugToUuid(conceptIdOrSlug, ctx.concepts);
  }
  return isUuid(conceptIdOrSlug) ? conceptIdOrSlug : undefined;
}

function normalizeSource(s: string): SqlEventSource {
  if (ENGINE_SOURCES.has(s as Source)) return s as Source;
  return s === 'system' ? 'system' : 'manual';
}
function normalizeEvidence(e: string | undefined): Evidence {
  return e === 'claimed' || e === 'proof' || e === 'none' ? e : 'none';
}

/** A persisted `events` row. */
export interface EventTableRow {
  id: string;
  user_id: string;
  ts: string;
  source: string;
  kind: string;
  artifact_id: string | null;
  concept_id: string | null;
  evidence: string;
  payload: unknown;
  idem_key: string | null;
}

/** Map a persisted `events` row back to an engine `BronzeEvent`. */
export function eventRowToBronze(
  row: EventTableRow,
  maps?: { concepts?: SlugUuidMap | SlugUuidIndex; artifactEngineId?: SlugUuidMap },
): BronzeEvent {
  const kind = (ENGINE_EVENT_KINDS.has(row.kind as EventKind) ? row.kind : 'touch') as EventKind;
  const conceptId = row.concept_id ? conceptIdToSlug(row.concept_id, maps?.concepts) : undefined;
  const artifactId = row.artifact_id ? (maps?.artifactEngineId?.get(row.artifact_id) ?? row.artifact_id) : undefined;
  const source = ENGINE_SOURCES.has(row.source as Source) ? (row.source as Source) : 'manual';
  return {
    id: row.id,
    userId: row.user_id,
    ts: new Date(row.ts),
    source,
    kind,
    artifactId,
    conceptId,
    evidence: normalizeEvidence(row.evidence),
    payload: row.payload ?? {},
    idemKey: row.idem_key ?? undefined,
  };
}

// ---------------------------------------------------------------------------
// SilverArtifact <-> artifacts
// ---------------------------------------------------------------------------

/** A row ready to insert into `public.artifacts`. */
export interface ArtifactRow {
  user_id: string;
  engine_id: string | null;
  lineage_key: string;
  version: number;
  content_hash: string;
  kind: ArtifactKind;
  title: string;
  origin_path: string | null;
  excerpt: string | null;
  meta: unknown;
  first_seen: string;
  last_touched: string;
}

const ARTIFACT_KINDS = new Set<ArtifactKind>(['py', 'ipynb', 'sql', 'sh', 'md', 'log', 'csv', 'json', 'other']);

export function artifactKindOf(kind: string): ArtifactKind {
  return ARTIFACT_KINDS.has(kind as ArtifactKind) ? (kind as ArtifactKind) : 'other';
}

/** Map an engine `SilverArtifact` to an `artifacts` insert row. */
export function artifactToRow(artifact: SilverArtifact, userId: string): ArtifactRow {
  return {
    user_id: userId,
    engine_id: artifact.id ?? null,
    lineage_key: artifact.lineageKey,
    version: Math.max(1, Math.trunc(artifact.version)),
    content_hash: artifact.contentHash,
    kind: artifactKindOf(artifact.kind),
    title: artifact.title,
    origin_path: artifact.originPath ?? null,
    excerpt: artifact.excerpt ?? null,
    meta: artifact.meta ?? {},
    first_seen: toIso(artifact.firstSeen),
    last_touched: toIso(artifact.lastTouched),
  };
}

/** Map a persisted `artifacts` row to an engine `SilverArtifact`. */
export function artifactRowToEngine(row: Record<string, unknown>): SilverArtifact {
  return {
    id: String(row['id'] ?? row['engine_id'] ?? ''),
    userId: String(row['user_id'] ?? ''),
    lineageKey: String(row['lineage_key'] ?? ''),
    version: Number(row['version'] ?? 1),
    contentHash: String(row['content_hash'] ?? ''),
    kind: artifactKindOf(String(row['kind'] ?? 'other')),
    title: String(row['title'] ?? 'Untitled'),
    originPath: row['origin_path'] != null ? String(row['origin_path']) : '',
    excerpt: row['excerpt'] != null ? String(row['excerpt']) : '',
    meta: (row['meta'] as SilverArtifact['meta']) ?? {},
    firstSeen: new Date(String(row['first_seen'] ?? new Date(0).toISOString())),
    lastTouched: new Date(String(row['last_touched'] ?? new Date(0).toISOString())),
  };
}

// ---------------------------------------------------------------------------
// ConceptNode <-> concepts
// ---------------------------------------------------------------------------

/** A persisted `concepts` row. */
export interface ConceptTableRow {
  id: string;
  slug: string;
  title: string;
  module: string;
  parent_id: string | null;
  weight_hours: number;
  keywords: string[];
  seed_questions: unknown;
  approved: boolean;
  source: string;
}

const CONCEPT_SOURCES = new Set(['seed', 'user', 'ai']);

/** Map a persisted `concepts` row to an engine `ConceptNode`. */
export function conceptRowToNode(row: ConceptTableRow): ConceptNode {
  return {
    slug: row.slug,
    title: row.title,
    module: row.module,
    weightHours: Number(row.weight_hours ?? 0),
    keywords: Array.isArray(row.keywords) ? row.keywords : [],
    seedQuestions: [],
    seed_questions: normalizeSeedQuestions(row.seed_questions),
    approved: row.approved === true,
    source: (CONCEPT_SOURCES.has(row.source) ? row.source : 'seed') as ConceptNode['source'],
  };
}

function normalizeSeedQuestions(raw: unknown): NonNullable<ConceptNode['seed_questions']> {
  if (!Array.isArray(raw)) return [];
  const out: NonNullable<ConceptNode['seed_questions']> = [];
  for (const q of raw) {
    if (q === null || typeof q !== 'object') continue;
    const o = q as Record<string, unknown>;
    const question = typeof o['question'] === 'string' ? o['question'] : null;
    const choices = Array.isArray(o['choices']) ? o['choices'].filter((c): c is string => typeof c === 'string') : null;
    const answerIndex = typeof o['answerIndex'] === 'number' ? o['answerIndex'] : null;
    const explanation = typeof o['explanation'] === 'string' ? o['explanation'] : '';
    if (!question || !choices || choices.length < 2 || answerIndex === null) continue;
    if (answerIndex < 0 || answerIndex >= choices.length) continue;
    out.push({ question, choices, answerIndex, explanation: explanation || 'See your notes.' });
  }
  return out;
}

/** Build a slug<->uuid index directly from persisted concept rows. */
export function conceptsToSlugUuidIndex(rows: readonly ConceptTableRow[]): SlugUuidIndex {
  return buildSlugUuidIndex(rows.map((r) => ({ slug: r.slug, id: r.id })));
}

// ---------------------------------------------------------------------------
// ConceptLink -> concept_links
// ---------------------------------------------------------------------------

/** A row ready to insert into `public.concept_links`. */
export interface ConceptLinkRow {
  user_id: string;
  artifact_id: string;
  concept_id: string;
  confidence: number;
  method: LinkMethod;
}

export interface LinkMapContext {
  userId: string;
  artifactUuid: string;
  concepts?: SlugUuidMap | SlugUuidIndex;
}

/** Map an engine `ConceptLink` to a `concept_links` insert row. */
export function conceptLinkToRow(link: ConceptLink, ctx: LinkMapContext): ConceptLinkRow {
  return {
    user_id: ctx.userId,
    artifact_id: ctx.artifactUuid,
    concept_id: ctx.concepts ? conceptIdToUuid(link.conceptId, ctx.concepts) : uuidFromSlug(link.conceptId),
    confidence: Math.max(0, Math.min(1, link.confidence)),
    method: link.method,
  };
}

/** IST day bucket timezone default. */
export const DAY_TZ = 'Asia/Kolkata';

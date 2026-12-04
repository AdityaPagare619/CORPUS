// _shared/db.ts — Supabase data access shared by Edge Functions.
// All queries are user-scoped (`user_id = ...`); service-role client + explicit
// scoping (these tables have RLS; service role bypasses it, so we scope manually).
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildConceptStateHistory,
  computeStickies,
  dayKey,
  DEFAULT_DECAY,
  type BronzeEvent,
  type ConceptNode,
  type ConceptState,
  type DecayConfig,
  type SilverArtifact,
  type StickyNote,
} from '@corpus/engine';
import {
  artifactRowToEngine,
  buildSlugUuidIndex,
  conceptRowToNode,
  conceptStateRowToEngine,
  conceptStateToRow,
  eventRowToBronze,
  stickyNoteToRow,
  type ConceptStateRow,
  type ConceptTableRow,
  type EventTableRow,
  type SlugUuidIndex,
} from './adapters.ts';

/** Default recent-events window for scoped slices. */
export const RECENT_EVENTS_LIMIT = 1000;

// ---------------------------------------------------------------------------
// Concepts
// ---------------------------------------------------------------------------

export async function loadConceptRows(sb: SupabaseClient, userId: string, approvedOnly = false): Promise<ConceptTableRow[]> {
  let q = sb.from('concepts').select('*').eq('user_id', userId);
  if (approvedOnly) q = q.eq('approved', true);
  const { data, error } = await q;
  if (error) throw new Error(`failed to load concepts: ${error.message}`);
  return (data ?? []) as ConceptTableRow[];
}

export async function loadApprovedConcepts(sb: SupabaseClient, userId: string): Promise<{ nodes: ConceptNode[]; rows: ConceptTableRow[]; index: SlugUuidIndex }> {
  const rows = await loadConceptRows(sb, userId, true);
  return { nodes: rows.map(conceptRowToNode), rows, index: buildSlugUuidIndex(rows.map((r) => ({ slug: r.slug, id: r.id }))) };
}

export async function loadConceptIndex(sb: SupabaseClient, userId: string): Promise<SlugUuidIndex> {
  const rows = await loadConceptRows(sb, userId, false);
  return buildSlugUuidIndex(rows.map((r) => ({ slug: r.slug, id: r.id })));
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export async function loadRecentEvents(
  sb: SupabaseClient,
  userId: string,
  index: SlugUuidIndex,
  limit = RECENT_EVENTS_LIMIT,
): Promise<BronzeEvent[]> {
  const { data, error } = await sb
    .from('events')
    .select('*')
    .eq('user_id', userId)
    .order('ts', { ascending: false })
    .limit(limit);
  if (error) throw new Error(`failed to load events: ${error.message}`);
  const rows = (data ?? []) as EventTableRow[];
  const events = rows.map((r) => eventRowToBronze(r, { concepts: index }));
  // ascending ts for replay
  return events.sort((a, b) => tsMs(a) - tsMs(b));
}

export async function loadEventsForConcept(
  sb: SupabaseClient,
  userId: string,
  conceptUuid: string,
  index: SlugUuidIndex,
): Promise<BronzeEvent[]> {
  const conceptSlug = index.byUuid.get(conceptUuid) ?? conceptUuid;
  // events tagged with this concept OR on artifacts linked to this concept.
  const { data: links } = await sb
    .from('concept_links')
    .select('artifact_id')
    .eq('user_id', userId)
    .eq('concept_id', conceptUuid);
  const artifactIds = [conceptUuid, ...((links ?? []) as Array<{ artifact_id: string }>).map((l) => l.artifact_id)];

  const orFilter = `concept_id.eq.${conceptUuid},artifact_id.in.(${artifactIds.join(',')})`;
  const { data, error } = await sb
    .from('events')
    .select('*')
    .eq('user_id', userId)
    .or(orFilter)
    .order('ts', { ascending: true });
  if (error) throw new Error(`failed to load concept events: ${error.message}`);
  // tag every event onto this concept so engine replay matches by conceptId.
  return ((data ?? []) as EventTableRow[]).map((r) => ({
    ...eventRowToBronze(r, { concepts: index }),
    conceptId: conceptSlug,
  }));
}

function tsMs(e: BronzeEvent): number {
  return e.ts instanceof Date ? e.ts.getTime() : new Date(e.ts).getTime();
}

// ---------------------------------------------------------------------------
// Artifacts
// ---------------------------------------------------------------------------

/** Load silver artifacts with SQL UUID ids (for computeStickies / rollup). */
export async function loadArtifacts(sb: SupabaseClient, userId: string, limit = 2000): Promise<SilverArtifact[]> {
  const { data, error } = await sb
    .from('artifacts')
    .select('*')
    .eq('user_id', userId)
    .limit(limit);
  if (error) throw new Error(`failed to load artifacts: ${error.message}`);
  return ((data ?? []) as Record<string, unknown>[]).map(artifactRowToEngine);
}

// ---------------------------------------------------------------------------
// Concept state (SCD-2)
// ---------------------------------------------------------------------------

/** Currently-open (valid_to IS NULL) concept_state rows. */
export async function loadOpenConceptStates(
  sb: SupabaseClient,
  userId: string,
  index: SlugUuidIndex,
  nowMs = Date.now(),
  decay: DecayConfig = DEFAULT_DECAY,
): Promise<ConceptState[]> {
  const { data, error } = await sb
    .from('concept_state')
    .select('*')
    .eq('user_id', userId)
    .is('valid_to', null);
  if (error) throw new Error(`failed to load concept_state: ${error.message}`);
  return ((data ?? []) as Array<Partial<ConceptStateRow> & { concept_id: string }>).map((r) =>
    conceptStateRowToEngine(r, index, nowMs, decay),
  );
}

/**
 * SCD-2 reconcile for ONE concept: rebuild full history from ALL of its bronze
 * events and replace its `concept_state` rows (concept_state is not append-only;
 * the events ledger is). Event-driven rows only; band read-time derived.
 */
export async function rebuildConceptState(
  sb: SupabaseClient,
  userId: string,
  conceptSlug: string,
  conceptUuid: string,
  index: SlugUuidIndex,
  decay: DecayConfig = DEFAULT_DECAY,
): Promise<ConceptState[]> {
  const events = await loadEventsForConcept(sb, userId, conceptUuid, index);
  const history = buildConceptStateHistory(events, conceptSlug, decay);
  // Replace this concept's rows (not the append-only events table).
  await sb.from('concept_state').delete().eq('user_id', userId).eq('concept_id', conceptUuid);
  if (history.length > 0) {
    const rows = history.map((s) => conceptStateToRow(s, { userId, concepts: index }));
    if (rows.length > 0) {
      const { error } = await sb.from('concept_state').insert(rows);
      if (error) throw new Error(`failed to insert concept_state: ${error.message}`);
    }
  }
  return history;
}

// ---------------------------------------------------------------------------
// Stickies (deterministic, cap 5/day, dedup (rule_id, concept_id))
// ---------------------------------------------------------------------------

export const DEFAULT_TZ = 'Asia/Kolkata';

/**
 * Recompute deterministic rule-stickies for `day` (today) and persist them.
 * Only replaces author='rule' rows for that day; user/ai stickies untouched.
 */
export async function recomputeStickies(
  sb: SupabaseClient,
  userId: string,
  index: SlugUuidIndex,
  recentEvents: BronzeEvent[],
  artifacts: SilverArtifact[],
  conceptStates: ConceptState[],
  day: string,
  tz: string = DEFAULT_TZ,
  decay: DecayConfig = DEFAULT_DECAY,
  artifactUuid?: ReadonlyMap<string, string>,
): Promise<StickyNote[]> {
  const notes = computeStickies(recentEvents, artifacts, conceptStates, day, tz, decay);
  // Replace only today's rule-generated stickies.
  await sb.from('stickies').delete().eq('user_id', userId).eq('day', day).eq('author', 'rule');
  if (notes.length > 0) {
    const rows = notes.map((n) => stickyNoteToRow(n, { userId, concepts: index, artifactUuid }));
    const { error } = await sb.from('stickies').insert(rows);
    if (error) throw new Error(`failed to insert stickies: ${error.message}`);
  }
  return notes;
}

/** Today's day key in tz. */
export function todayKey(tz: string = DEFAULT_TZ, now: Date = new Date()): string {
  return dayKey(now, tz);
}

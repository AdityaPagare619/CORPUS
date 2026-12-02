// MindmapProjector — the pure read-time Tier-2 "Today's Thread" projection
// (requirement 12). Zero side effects, zero persistence: the day-wise
// micro-map is computed from the Bronze log, approved concept tree, and
// precomputed ConceptState rows on every call.
//
// Purity: no DOM, no fetch, no fs, no node:* builtins, no Clock reads.
import type {
  BronzeEvent,
  ConceptNode,
  ConceptState,
  DayMindmapConcept,
  DayMindmapProjection,
  SilverArtifact,
} from '@corpus/contracts';
import { dayKey as toDayKey } from './date-bucket.js';

/** Max artifacts surfaced per concept (top-2 linked, spec 12.1). */
export const MINDMAP_MAX_ARTIFACTS = 2;

/**
 * System-generated bookkeeping kinds that never count as "touched the
 * concept today" (sticky placements and time-capsule writes are UI/system
 * actions, not learning traces).
 */
const SYSTEM_EVENT_KINDS = new Set(['sticky', 'capsule']);

type Payload = Record<string, unknown>;

function payloadOf(e: BronzeEvent): Payload {
  return e.payload !== null && typeof e.payload === 'object'
    ? (e.payload as Payload)
    : {};
}

function isSystemEvent(e: BronzeEvent): boolean {
  return SYSTEM_EVENT_KINDS.has(e.kind);
}

function eventTs(e: BronzeEvent): Date {
  return e.ts instanceof Date ? e.ts : new Date(e.ts);
}

/** Extract a link confidence carried on an event payload, if any. */
function linkConfidenceOf(e: BronzeEvent): number | undefined {
  const v = payloadOf(e)['linkConfidence'];
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : undefined;
}

/** Extract a pre-normalized error signature from an event payload, if any. */
function errorSignatureOfPayload(e: BronzeEvent): string | undefined {
  const v = payloadOf(e)['errorSignature'];
  return typeof v === 'string' && v.trim().length > 0 ? v : undefined;
}

/**
 * The two-tier day-wise mindmap projection (requirements 12.1–12.5).
 *
 * - Events are filtered to the requested `dayKey` (via `dayKey` from
 *   date-bucket.ts, honoring the `tz` override) and to non-system kinds.
 * - Only concepts present in the approved (`approved = true`) tree with
 *   ≥ 1 qualifying event are projected; unapproved concepts are excluded.
 * - Each projected concept carries its parent module pillar, the top
 *   linked artifacts (by link confidence, capped at 2), and the day's
 *   error signatures (from artifact `meta.errorSignature` or event payloads).
 * - `conceptStates` is the caller's precomputed SCD-2 state; the
 *   DayMindmapProjection schema carries no status field, so it is accepted
 *   for interface parity (refinement 1) and used only to keep the projected
 *   concept ordering stable: concepts with known state come first.
 * - A day with zero matching events yields an empty projection, never an
 *   error (12.4).
 */
export function getDayMindmap(
  events: readonly BronzeEvent[],
  artifacts: readonly SilverArtifact[],
  concepts: readonly ConceptNode[],
  conceptStates: readonly ConceptState[],
  dayKey: string,
  tz = 'Asia/Kolkata',
): DayMindmapProjection {
  // Approved concept tree, in syllabus order (deterministic pillar layout).
  const approvedBySlug = new Map<string, ConceptNode>();
  for (const c of concepts) {
    if (c.approved && !approvedBySlug.has(c.slug)) approvedBySlug.set(c.slug, c);
  }
  if (approvedBySlug.size === 0) {
    return { dayKey, concepts: [] };
  }

  // State ordering hint: slugs with a known SCD-2 row surface first.
  const stateSlugs = new Set(conceptStates.map((s) => s.conceptId));

  const artifactById = new Map<string, SilverArtifact>();
  for (const a of artifacts) artifactById.set(a.id, a);

  // Per-concept day accumulators.
  const dayEvents = new Map<string, BronzeEvent[]>();
  for (const e of events) {
    if (isSystemEvent(e)) continue;
    if (e.conceptId === undefined) continue;
    if (toDayKey(eventTs(e), tz) !== dayKey) continue;
    if (!approvedBySlug.has(e.conceptId)) continue;
    const bucket = dayEvents.get(e.conceptId);
    if (bucket) bucket.push(e);
    else dayEvents.set(e.conceptId, [e]);
  }

  const projected: DayMindmapConcept[] = [];
  for (const [slug, bucket] of dayEvents) {
    if (bucket.length === 0) continue; // unreachable, guard anyway
    const node = approvedBySlug.get(slug);
    if (node === undefined) continue;

    // --- top linked artifacts (by confidence, capped at 2) ---
    // Score = max linkConfidence seen on the day's events for the
    // (artifact, concept) pair; falls back to the event count so plain
    // usage still ranks. Ties break lexicographically on artifactId.
    const scores = new Map<string, { score: number; count: number }>();
    for (const e of bucket) {
      if (e.artifactId === undefined) continue;
      const conf = linkConfidenceOf(e) ?? 0;
      const prev = scores.get(e.artifactId);
      if (prev) {
        prev.score = Math.max(prev.score, conf);
        prev.count += 1;
      } else {
        scores.set(e.artifactId, { score: conf, count: 1 });
      }
    }
    const topArtifacts = [...scores.entries()]
      .map(([artifactId, { score, count }]) => ({ artifactId, rank: score + count }))
      .sort((a, b) =>
        b.rank !== a.rank
          ? b.rank - a.rank
          : a.artifactId < b.artifactId
            ? -1
            : a.artifactId > b.artifactId
              ? 1
              : 0,
      )
      .slice(0, MINDMAP_MAX_ARTIFACTS)
      .map(({ artifactId }) => {
        const artifact = artifactById.get(artifactId);
        return artifact
          ? { artifactId, title: artifact.title }
          : { artifactId };
      });

    // --- the day's error signatures (artifact meta + event payloads) ---
    const signatures: string[] = [];
    const seen = new Set<string>();
    const pushSig = (sig: string | undefined): void => {
      if (sig === undefined || seen.has(sig)) return;
      seen.add(sig);
      signatures.push(sig);
    };
    for (const e of bucket) {
      pushSig(errorSignatureOfPayload(e));
      if (e.artifactId !== undefined) {
        pushSig(artifactById.get(e.artifactId)?.meta.errorSignature);
      }
    }

    projected.push({
      slug,
      module: node.module,
      artifacts: topArtifacts,
      errorSignatures: signatures,
    });
  }

  // Deterministic ordering: concepts with known state first, then syllabus
  // (input) order, then slug — a stable projection across repeated calls.
  const syllabusOrder = new Map(
    concepts.map((c, i) => [c.slug, i] as const),
  );
  projected.sort((a, b) => {
    const sa = stateSlugs.has(a.slug) ? 0 : 1;
    const sb = stateSlugs.has(b.slug) ? 0 : 1;
    if (sa !== sb) return sa - sb;
    const ia = syllabusOrder.get(a.slug) ?? Infinity;
    const ib = syllabusOrder.get(b.slug) ?? Infinity;
    if (ia !== ib) return ia - ib;
    return a.slug < b.slug ? -1 : 1;
  });

  return { dayKey, concepts: projected };
}

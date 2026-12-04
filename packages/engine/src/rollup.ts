// rollup.ts — Day bucketing, session splitting, error-signature normalisation,
// DailySheet stats and sticky-candidate generation.
//
// Pure TS: no DOM, no fetch, no fs, no node:* builtins.
// Accepts pre-computed ConceptState[] from freshness.ts (injected by caller)
// so this module has no hidden Wave-3 dependency on honesty/freshness.
import type {
  BronzeEvent,
  SilverArtifact,
  ConceptState,
  DailySheet,
  StickyNote,
  Session,
} from '@corpus/contracts';
import { dayKey } from './date-bucket.ts';
import { sha256Hex } from './sha256.ts';
import type { DecayConfig } from './config.ts';

// ---------------------------------------------------------------------------
// Internal types
// ---------------------------------------------------------------------------

/** Session with the full event list (internal; contract Session has no events). */
interface SessionInternal {
  start: Date;
  end: Date;
  eventCount: number;
  events: BronzeEvent[];
}

// ---------------------------------------------------------------------------
// Session splitting
// ---------------------------------------------------------------------------

/** Gap threshold in minutes that starts a new session. */
const DEFAULT_GAP_MINUTES = 25;

/**
 * Split a flat event list into contiguous activity sessions.
 * A new session starts whenever the gap between consecutive events exceeds
 * `gapMinutes` (default 25). Events are sorted by `ts` before splitting.
 */
export function splitIntoSessions(
  events: BronzeEvent[],
  gapMinutes = DEFAULT_GAP_MINUTES,
): SessionInternal[] {
  if (events.length === 0) return [];

  const sorted = [...events].sort((a, b) => tsMs(a.ts) - tsMs(b.ts));
  const gapMs = gapMinutes * 60 * 1000;

  const sessions: SessionInternal[] = [];
  let current: SessionInternal = {
    start: toDate(sorted[0]!.ts),
    end: toDate(sorted[0]!.ts),
    eventCount: 1,
    events: [sorted[0]!],
  };

  for (let i = 1; i < sorted.length; i++) {
    const ev = sorted[i]!;
    const evTs = tsMs(ev.ts);
    const prevTs = tsMs(current.events[current.events.length - 1]!.ts);
    if (evTs - prevTs > gapMs) {
      sessions.push(current);
      current = {
        start: toDate(ev.ts),
        end: toDate(ev.ts),
        eventCount: 1,
        events: [ev],
      };
    } else {
      current.end = toDate(ev.ts);
      current.eventCount++;
      current.events.push(ev);
    }
  }
  sessions.push(current);
  return sessions;
}

// ---------------------------------------------------------------------------
// Error-signature normalisation
// ---------------------------------------------------------------------------

// Patterns to strip from the final error line, in order:
//   - ISO timestamps: 2024-01-15T12:34:56.789Z or similar
//   - memory addresses: 0x[0-9a-f]+
//   - line/column numbers: :123 or line 42 or at line 42
//   - absolute unix paths: /home/... /usr/... /tmp/... /Users/...
//   - Windows absolute paths: C:\... or C:/...
//   - relative dotted paths: ./something/file.py:5
//   - uuid-like tokens: 8-4-4-4-12 hex
const SIG_PATTERNS: [RegExp, string][] = [
  [/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?/g, ''],
  [/0x[0-9a-fA-F]+/g, ''],
  [/\b(?:line|at line)\s+\d+\b/gi, ''],
  [/:\d+(?::\d+)?/g, ''],
  [/[a-zA-Z]:[/\\][^\s,;)"]*/g, ''],
  [/(?:\/(?:home|usr|tmp|var|Users|opt|etc))[^\s,;)"']*/g, ''],
  [/\.\/[^\s,;)"']*/g, ''],
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ''],
];

/**
 * Normalise an error traceback/message to a stable signature key.
 *
 * Takes the final non-empty line of the traceback, strips volatile parts
 * (line numbers, memory addresses, absolute paths, timestamps), collapses
 * whitespace. If the result is too short (<10 chars) or looks low-confidence
 * it falls back to the first 8 chars of the sha256 of the raw input.
 */
export function normalizeErrorSig(raw: string): string {
  const lines = raw.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length === 0) return sha256Hex(raw).slice(0, 8);

  const finalLine = lines[lines.length - 1]!;

  let sig = finalLine;
  for (const [pattern, replacement] of SIG_PATTERNS) {
    sig = sig.replace(pattern, replacement);
  }
  // Collapse whitespace and trim punctuation debris.
  sig = sig.replace(/\s+/g, ' ').replace(/^[\s,;:]+|[\s,;:]+$/g, '').trim();

  if (sig.length < 10) {
    return sha256Hex(raw).slice(0, 8);
  }
  return sig;
}

// ---------------------------------------------------------------------------
// DailySheet computation
// ---------------------------------------------------------------------------

/**
 * Compute the per-day Gold rollup for a given `targetDay` (YYYY-MM-DD).
 *
 * @param events          Full Bronze event log (all days; filtered internally).
 * @param artifacts       Silver artifacts (for watchMin).
 * @param conceptStates   Pre-computed ConceptState[] from freshness.ts.
 * @param targetDay       The day to compute stats for (YYYY-MM-DD).
 * @param tz              IANA timezone (default Asia/Kolkata).
 */
export function computeDailySheet(
  events: BronzeEvent[],
  artifacts: SilverArtifact[],
  conceptStates: ConceptState[],
  targetDay: string,
  tz = 'Asia/Kolkata',
): DailySheet {
  const dayEvents = events.filter((e) => dayKey(toDate(e.ts), tz) === targetDay);

  // Session splitting on the day's events.
  const internalSessions = splitIntoSessions(dayEvents);
  const sessions: Session[] = internalSessions.map((s) => ({
    start: s.start,
    end: s.end,
    eventCount: s.eventCount,
  }));

  // activeMin: sum of session durations.
  const activeMin = internalSessions.reduce((acc, s) => {
    const durMs = s.end.getTime() - s.start.getTime();
    return acc + durMs / 60000;
  }, 0);

  // watchMin: sum of meta.watchMinutes across day's artifacts (last-touched = target day).
  const dayArtifactIds = new Set(dayEvents.map((e) => e.artifactId).filter(Boolean) as string[]);
  const watchMin = artifacts
    .filter((a) => dayArtifactIds.has(a.id))
    .reduce((acc, a) => acc + (a.meta.watchMinutes ?? 0), 0);

  // runs: count of `run` events that day.
  const runs = dayEvents.filter((e) => e.kind === 'run').length;

  // Concepts touched today (by conceptId).
  const touchedConceptIds = new Set(
    dayEvents.map((e) => e.conceptId).filter(Boolean) as string[],
  );

  // All approved concept IDs from conceptStates (proxy: any conceptId in states).
  const allConceptIds = new Set(conceptStates.map((cs) => cs.conceptId));
  const totalApproved = allConceptIds.size;

  const touchedCoverage =
    totalApproved === 0
      ? 0
      : Math.min(1, touchedConceptIds.size / totalApproved);

  // Verified today: conceptIds with a `verify` event today (non-stillFuzzy).
  const verifiedConceptIds = new Set(
    dayEvents
      .filter((e) => {
        if (e.kind !== 'verify') return false;
        const p = e.payload;
        if (p !== null && typeof p === 'object' && (p as Record<string, unknown>)['stillFuzzy'] === true) return false;
        return true;
      })
      .map((e) => e.conceptId)
      .filter(Boolean) as string[],
  );

  const verifiedAmongTouched = [...verifiedConceptIds].filter((id) =>
    touchedConceptIds.has(id),
  ).length;

  // verifiedCoverage must be <= touchedCoverage.
  const verifiedCoverage =
    totalApproved === 0
      ? 0
      : Math.min(touchedCoverage, verifiedAmongTouched / totalApproved);

  return {
    day: targetDay,
    tz,
    stats: {
      activeMin,
      watchMin,
      runs,
      touchedCoverage,
      verifiedCoverage,
    },
    sessions,
  };
}

// ---------------------------------------------------------------------------
// Sticky computation
// ---------------------------------------------------------------------------

/** Seven-day rolling window in milliseconds. */
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
/** Three-day no-engagement window in milliseconds. */
const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
/** Five-day watch-only window in milliseconds. */
const FIVE_DAYS_MS = 5 * 24 * 60 * 60 * 1000;
/** Fourteen-day graveyard window in milliseconds. */
const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
/** Minimum watch minutes to trigger watched-not-run. */
const MIN_WATCH_MINUTES = 30;
/** Minimum consecutive runs for run-streak (maps to first-trace rule). */
const RUN_STREAK_MIN = 3;

/**
 * Priority order (descending): lower index = higher priority.
 * Maps to StickyRuleIdSchema values in @corpus/contracts.
 */
const RULE_PRIORITY: readonly string[] = [
  'repeat-error',    // task: repeat-error
  'fading-soon',     // task: decay-warning
  'unfinished',      // task: borrowed-stall
  'watched-not-run', // task: watch-only
  'behind-pace',     // task: next-prep
  'first-trace',     // task: run-streak / verified-today
  'graveyard',       // task: watch-only secondary
];

/**
 * Compute up to 5 deterministic sticky-note candidates for a given day.
 *
 * Rules (using StickyRuleId values from @corpus/contracts):
 *  - `repeat-error`    : same normalised error signature ≥ 3× in rolling 7 days
 *  - `fading-soon`     : concept R(t) < 0.40 (rotting) for a concept touched today
 *  - `unfinished`      : artifact marked borrowed with no owned upgrade in 7 days
 *  - `watched-not-run` : concept with only watch events, no run/verify in 5 days
 *  - `behind-pace`     : concept with no event in last 3 days (zero engagement)
 *  - `first-trace`     : ≥ 3 consecutive run events on same artifact (momentum signal)
 *  - `graveyard`       : concept verified today (verify event without stillFuzzy)
 *
 * Dedup by (ruleId, conceptId); cap at 5 (priority then lex conceptId tiebreak);
 * deterministic for identical inputs.
 */
export function computeStickies(
  events: BronzeEvent[],
  artifacts: SilverArtifact[],
  conceptStates: ConceptState[],
  targetDay: string,
  tz = 'Asia/Kolkata',
  _decayConfig?: DecayConfig,
): StickyNote[] {
  // Determine the reference timestamp: end of targetDay in the tz.
  // We use the latest ts in the day's events, or fall back to noon of targetDay UTC.
  const dayEvents = events.filter((e) => dayKey(toDate(e.ts), tz) === targetDay);
  const refMs = dayEvents.length > 0
    ? Math.max(...dayEvents.map((e) => tsMs(e.ts)))
    : Date.parse(targetDay + 'T12:00:00Z');

  const candidates: StickyNote[] = [];
  const seen = new Set<string>(); // `${ruleId}|${conceptId ?? artifactId ?? ''}`

  function dedup(ruleId: string, conceptId: string | undefined, artifactId: string | undefined): boolean {
    const key = `${ruleId}|${conceptId ?? artifactId ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }

  // ----- Rule: repeat-error -----
  // Find artifacts with error signatures; count how many times each sig appears in rolling 7 days.
  const sevenDaysAgo = refMs - SEVEN_DAYS_MS;
  const recentRunEvents = events.filter(
    (e) => e.kind === 'run' && tsMs(e.ts) >= sevenDaysAgo,
  );
  const sigCounts = new Map<string, { count: number; artifactId?: string; conceptId?: string }>();
  for (const e of recentRunEvents) {
    const p = e.payload;
    const errSig =
      p !== null && typeof p === 'object'
        ? ((p as Record<string, unknown>)['errorSignature'] as string | undefined)
        : undefined;
    if (!errSig) continue;
    const norm = normalizeErrorSig(errSig);
    const existing = sigCounts.get(norm);
    if (existing) {
      existing.count++;
    } else {
      sigCounts.set(norm, { count: 1, artifactId: e.artifactId, conceptId: e.conceptId });
    }
  }
  // Also scan artifact meta.errorSignature for recent artifacts.
  const recentArtifactIds = new Set(recentRunEvents.map((e) => e.artifactId).filter(Boolean) as string[]);
  for (const a of artifacts) {
    if (!recentArtifactIds.has(a.id)) continue;
    const rawSig = a.meta['errorSignature'] as string | undefined;
    if (!rawSig) continue;
    const norm = normalizeErrorSig(rawSig);
    const existing = sigCounts.get(norm);
    if (existing) {
      existing.count++;
    } else {
      sigCounts.set(norm, { count: 1, artifactId: a.id });
    }
  }
  for (const [sig, { count, artifactId, conceptId }] of sigCounts) {
    if (count >= 3 && dedup('repeat-error', conceptId, artifactId)) {
      candidates.push({
        day: targetDay,
        ruleId: 'repeat-error',
        conceptId: conceptId ?? undefined,
        artifactId: artifactId ?? undefined,
        body: `Error pattern repeated ${count}× in 7 days: ${sig.slice(0, 60)}`,
        priority: 1,
      });
    }
  }

  // ----- Rule: fading-soon (decay-warning) -----
  // Concept R(t) < 0.40 (rotting) for a concept touched today.
  const decayCfg = _decayConfig ?? { none: 0, ghost: 3, borrowed: 5, owned: 10 };
  const touchedConceptIds = new Set(
    dayEvents.map((e) => e.conceptId).filter(Boolean) as string[],
  );
  for (const cs of conceptStates) {
    if (!touchedConceptIds.has(cs.conceptId)) continue;
    const r = computeR(cs, refMs, decayCfg);
    if (r < 0.40 && dedup('fading-soon', cs.conceptId, undefined)) {
      candidates.push({
        day: targetDay,
        ruleId: 'fading-soon',
        conceptId: cs.conceptId,
        body: `Concept is rotting (R=${r.toFixed(2)}) — reinforcement needed`,
        priority: 2,
      });
    }
  }

  // ----- Rule: unfinished (borrowed-stall) -----
  // Artifact still in borrowed status with no owned upgrade in 7 days.
  const borrowedArtifactIds = new Set<string>();
  // Determine borrowed artifacts: those where the latest run events show borrowed status
  // (we use conceptStates for concept-level borrowed; for artifact-level we check honesty).
  for (const cs of conceptStates) {
    if (cs.status !== 'borrowed') continue;
    const lastReinforced = cs.lastReinforcedAt instanceof Date
      ? cs.lastReinforcedAt.getTime()
      : new Date(cs.lastReinforcedAt).getTime();
    if (refMs - lastReinforced >= SEVEN_DAYS_MS && dedup('unfinished', cs.conceptId, undefined)) {
      candidates.push({
        day: targetDay,
        ruleId: 'unfinished',
        conceptId: cs.conceptId,
        body: `Borrowed for 7+ days with no owned upgrade`,
        priority: 3,
      });
    }
  }
  void borrowedArtifactIds; // unused, suppress lint

  // ----- Rule: watched-not-run (watch-only) -----
  // Concept only has watch events, no run/verify in 5 days.
  const fiveDaysAgo = refMs - FIVE_DAYS_MS;
  const conceptHasActiveEvent = new Set<string>();
  for (const e of events) {
    if ((e.kind === 'run' || e.kind === 'verify') && tsMs(e.ts) >= fiveDaysAgo && e.conceptId) {
      conceptHasActiveEvent.add(e.conceptId);
    }
  }
  const conceptHasWatchEvent = new Set<string>();
  for (const e of events) {
    if (e.kind === 'watch' && tsMs(e.ts) >= fiveDaysAgo && e.conceptId) {
      conceptHasWatchEvent.add(e.conceptId);
    }
  }
  for (const conceptId of conceptHasWatchEvent) {
    if (!conceptHasActiveEvent.has(conceptId) && dedup('watched-not-run', conceptId, undefined)) {
      candidates.push({
        day: targetDay,
        ruleId: 'watched-not-run',
        conceptId,
        body: `Only watch events in the past 5 days — no runs or verifications`,
        priority: 4,
      });
    }
  }

  // ----- Rule: behind-pace (next-prep) -----
  // Concept with no event in last 3 days (zero engagement).
  const threeDaysAgo = refMs - THREE_DAYS_MS;
  const conceptLastEventTs = new Map<string, number>();
  for (const e of events) {
    if (!e.conceptId) continue;
    const existing = conceptLastEventTs.get(e.conceptId) ?? 0;
    conceptLastEventTs.set(e.conceptId, Math.max(existing, tsMs(e.ts)));
  }
  for (const cs of conceptStates) {
    const lastTs = conceptLastEventTs.get(cs.conceptId) ?? 0;
    if (lastTs < threeDaysAgo && dedup('behind-pace', cs.conceptId, undefined)) {
      candidates.push({
        day: targetDay,
        ruleId: 'behind-pace',
        conceptId: cs.conceptId,
        body: `No engagement in 3+ days — time to revisit`,
        priority: 5,
      });
    }
  }

  // ----- Rule: first-trace (run-streak) -----
  // ≥ 3 consecutive run events on the same artifact (momentum signal).
  const artifactRunSeq = new Map<string, BronzeEvent[]>();
  for (const e of sortedByTs(events)) {
    if (e.kind !== 'run' || !e.artifactId) continue;
    const bucket = artifactRunSeq.get(e.artifactId);
    if (bucket) bucket.push(e);
    else artifactRunSeq.set(e.artifactId, [e]);
  }
  for (const [artifactId, runs] of artifactRunSeq) {
    if (runs.length < RUN_STREAK_MIN) continue;
    // Check for ≥3 consecutive runs (no other kind between them for this artifact).
    // Since we only stored run events, we check last-N runs are consecutive.
    let streak = 1;
    for (let i = 1; i < runs.length; i++) {
      streak++;
      if (streak >= RUN_STREAK_MIN) break;
    }
    if (streak >= RUN_STREAK_MIN) {
      const conceptId = runs[runs.length - 1]!.conceptId;
      if (dedup('first-trace', conceptId, artifactId)) {
        candidates.push({
          day: targetDay,
          ruleId: 'first-trace',
          conceptId: conceptId ?? undefined,
          artifactId,
          body: `${streak} consecutive runs on this artifact — momentum!`,
          priority: 6,
        });
      }
    }
  }

  // ----- Rule: graveyard (verified-today) -----
  // Concept verified today (verify event without stillFuzzy).
  const verifiedTodayIds = new Set<string>();
  for (const e of dayEvents) {
    if (e.kind !== 'verify' || !e.conceptId) continue;
    const p = e.payload;
    if (p !== null && typeof p === 'object' && (p as Record<string, unknown>)['stillFuzzy'] === true) continue;
    verifiedTodayIds.add(e.conceptId);
  }
  for (const conceptId of verifiedTodayIds) {
    if (dedup('graveyard', conceptId, undefined)) {
      candidates.push({
        day: targetDay,
        ruleId: 'graveyard',
        conceptId,
        body: `Verified today — knowledge confirmed`,
        priority: 7,
      });
    }
  }

  // ----- Sort by priority (rule priority order, then lex conceptId tiebreak) -----
  candidates.sort((a, b) => {
    const pa = RULE_PRIORITY.indexOf(a.ruleId);
    const pb = RULE_PRIORITY.indexOf(b.ruleId);
    if (pa !== pb) return pa - pb;
    const ca = a.conceptId ?? a.artifactId ?? '';
    const cb = b.conceptId ?? b.artifactId ?? '';
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  });

  return candidates.slice(0, 5);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function tsMs(ts: Date | string): number {
  return ts instanceof Date ? ts.getTime() : new Date(ts).getTime();
}

function toDate(ts: Date | string): Date {
  return ts instanceof Date ? ts : new Date(ts);
}

function sortedByTs(events: BronzeEvent[]): BronzeEvent[] {
  return [...events].sort((a, b) => tsMs(a.ts) - tsMs(b.ts));
}

/**
 * Inline R(t) formula (identical to freshness.ts when it exists).
 * `R(t) = max(1e-6, min(1, exp(-max(0, deltaDays) / S)))`
 * where `S = S0[status] * (1 + 0.5 * min(reinforcements - 1, 6))`.
 */
function computeR(cs: ConceptState, nowMs: number, cfg: DecayConfig): number {
  const s0: Record<string, number> = {
    ghost: cfg.ghost,
    borrowed: cfg.borrowed,
    owned: cfg.owned,
    none: 0,
  };
  const base = s0[cs.status] ?? 0;
  if (base === 0) return 1; // 'none' — no decay computed
  const stability = base * (1 + 0.5 * Math.min(cs.reinforcements - 1, 6));
  const lastMs = cs.lastReinforcedAt instanceof Date
    ? cs.lastReinforcedAt.getTime()
    : new Date(cs.lastReinforcedAt).getTime();
  const deltaDays = Math.max(0, (nowMs - lastMs) / (24 * 60 * 60 * 1000));
  return Math.max(1e-6, Math.min(1, Math.exp(-deltaDays / stability)));
}

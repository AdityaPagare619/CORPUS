// normalize.ts — Redactor, ContentHasher, path normalization, LineageResolver
// (Wave 2, tasks 2.1–2.3). Pure: no DOM, no fetch, no fs, no node:* builtins.
//
// Data contract §2: content addressing + lineage versioning; §3: secrets are
// redacted before any egress or hashing; §4: honesty evidence rules; §15:
// path/trace normalization, metadata-only traces, idempotent ingest.

import { sha256Hex } from './sha256.js';
import type {
  ArtifactKind,
  BronzeEvent,
  EventKind,
  NormalizedItem,
  SilverArtifact,
  Source,
} from '@corpus/contracts';

// ---------------------------------------------------------------------------
// InvariantError — internal invariant violation (host bug), never an
// input-shape problem (those are Zod's job at the boundary).
// ---------------------------------------------------------------------------

/** Thrown when a lineage's stored versions are non-contiguous (host bug). */
export class InvariantError extends Error {
  constructor(
    message: string,
    public readonly lineageKey?: string,
  ) {
    super(message);
    this.name = 'InvariantError';
  }
}

// ---------------------------------------------------------------------------
// Task 2.1 — Redactor
// ---------------------------------------------------------------------------

/** Redaction result: sanitized text plus how many secrets were removed. */
export interface RedactionResult {
  text: string;
  redactionsCount: number;
}

/**
 * Ordered redaction passes (design: Redactor table). Each scalar-key pass
 * replaces the whole match with `[REDACTED:kind]`; the env pass preserves the
 * key/assignment prefix and replaces only the value. All patterns use the
 * `g` + `s` flags so newlines inside string literals never break a match.
 *
 * Idempotence is by construction (requirement 3.5): placeholders match no
 * pattern, and the env value alternatives carry `(?!\[REDACTED:)` so an
 * already-redacted value is never re-matched — `redact(redact(x)) === redact(x)`
 * with a stable `redactionsCount` (Property 2).
 */
const REDACTION_PASSES: Array<{ kind: string; re: RegExp }> = [
  { kind: 'aws_key', re: /AKIA[0-9A-Za-z]{16}/gs },
  {
    kind: 'github',
    re: /gh[pousr]_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}/gs,
  },
  { kind: 'openai', re: /sk-[A-Za-z0-9_-]{20,}/gs },
  { kind: 'gemini', re: /AIza[0-9A-Za-z_-]{30,}/gs },
  { kind: 'bearer', re: /Bearer\s+[0-9A-Za-z._-]+/gs },
  {
    // `(export )?` `$NAME=` / `NAME=` variants; quoted (possibly multi-line)
    // or unquoted values; the value group is never re-matched once it is a
    // `[REDACTED:...]` placeholder (negative lookahead).
    kind: 'env_secret',
    re: /((?:export\s+)?\$?[A-Z0-9_]*(?:PASSWORD|TOKEN|KEY|SECRET)[A-Z0-9_]*\s*=\s*)(?:"[^"]*"|'[^']*'|(?!\[REDACTED:)[^\s"'\n]+)/gs,
  },
];

/** Existing placeholders (already-redacted secrets) — re-counted so the count is stable under re-redaction. */
const PLACEHOLDER_RE = /\[REDACTED:[a-z_]+\]/g;

/** Remove secrets from trace text before any egress, hashing, or storage. */
export function redact(text: string): RedactionResult {
  // Idempotence (3.5): placeholders match no pattern and the env value
  // alternatives carry `(?!\[REDACTED:)`, so a second call re-matches nothing.
  // Pre-existing placeholders are re-counted so `redactionsCount` is stable
  // under a second call (P2): redact(redact(x)) reports the same count.
  let redactionsCount = (text.match(PLACEHOLDER_RE) ?? []).length;
  let result = text;
  for (const pass of REDACTION_PASSES) {
    if (pass.kind === 'env_secret') {
      let count = 0;
      result = result.replace(pass.re, (_m, prefix: string) => {
        count++;
        return `${prefix}[REDACTED:env_secret]`;
      });
      redactionsCount += count;
    } else {
      let count = 0;
      result = result.replace(pass.re, () => {
        count++;
        return `[REDACTED:${pass.kind}]`;
      });
      redactionsCount += count;
    }
  }
  return { text: result, redactionsCount };
}

// ---------------------------------------------------------------------------
// Task 2.2 — normalizePath
// ---------------------------------------------------------------------------

/**
 * Canonicalize an origin path so Windows and POSIX references to the same
 * file yield identical `origin_path` (and therefore `lineage_key`).
 *
 * Backslash → slash, strip the leading drive letter, remove user-home
 * prefix segments (`/Users/<name>/`, `/home/<name>/`, `/C/Users/<name>/`),
 * collapse duplicate slashes, trim. (Requirement 15.1.)
 */
export function normalizePath(path: string): string {
  let p = path.replace(/\\/g, '/');
  p = p.replace(/^[A-Za-z]:/, '');
  p = p.replace(/\/{2,}/g, '/');
  // /Users/<name>/, /home/<name>/, /C/Users/<name>/ (the /C/ variant survives
  // when no drive letter was present).
  p = p.replace(/^\/(?:C\/)?(?:Users|home)\/[^/]+\//, '');
  p = p.trim();
  p = p.replace(/\/+$/, '');
  return p;
}

// ---------------------------------------------------------------------------
// Task 2.3 — ContentHasher + LineageResolver
// ---------------------------------------------------------------------------

/**
 * Content-addressed artifact hash (data contract §2):
 * `sha256(kind + "\n" + redacted_normalized_text)`. Items differing only in
 * secret values redact to the same placeholder and hash identically (4.2).
 */
export function contentHash(kind: ArtifactKind, redactedText: string): string {
  return sha256Hex(`${kind}\n${redactedText}`);
}

/** Trailing version suffixes stripped from a stem before lineage-keying. */
const VERSION_SUFFIX_RE = /(?:[_\-\s]+(?:v\d+|final\d*|copy\d*|draft\d*|new|old))+$/i;

/** Slugify a stem: lowercase, non-alphanumerics → hyphens, trimmed. */
function slugify(stem: string): string {
  return stem
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Derive the human-readable lineage key `${kind}:${normalizedStem}`.
 *
 * The stable identifier may be a normalized title or a (relative) path; a
 * path contributes its basename. Trailing version suffixes (`_final2`,
 * ` final`, `-copy1`, ` v3`, `new`, `old`, …) are stripped so `lab4.py`,
 * `lab4_final2.py`, `lab4 final`, and `lab4-copy1` all resolve to
 * `py:lab4` (requirements 5.4, 15.1).
 */
export function deriveLineageKey(kind: ArtifactKind, stableIdentifier: string): string {
  const normalized = normalizePath(stableIdentifier);
  const basename = normalized.includes('/') ? normalized.slice(normalized.lastIndexOf('/') + 1) : normalized;
  let stem = basename.replace(/\.[A-Za-z0-9]{1,5}$/, '');
  stem = stem.replace(VERSION_SUFFIX_RE, '');
  let slug = slugify(stem);
  if (!slug) slug = slugify(basename) || 'untitled';
  return `${kind}:${slug}`;
}

// -- Lineage resolution ------------------------------------------------------

/** Context every lineage call needs (no wall-clock reads; injected). */
export interface LineageContext {
  userId: string;
  now: Date;
}

export type LineageReason = 'new-version' | 'touch' | 'metadata-only' | 'duplicate-idem';

/** Outcome of resolving one incoming item against a lineage. */
export interface LineageResolution {
  /** New artifact to persist, or `null` for touch/metadata-only/duplicate. */
  artifact: SilverArtifact | null;
  /** Touch events to append to Bronze (0..1). */
  events: BronzeEvent[];
  /** Resolved version; 0 when no version exists for the lineage. */
  version: number;
  /** Content hash of the redacted text ('' for metadata-only traces). */
  contentHash: string;
  reason: LineageReason;
}

function versionsOf(artifacts: SilverArtifact[], lineageKey: string): SilverArtifact[] {
  const versions = artifacts.filter((a) => a.lineageKey === lineageKey);
  versions.sort((a, b) => a.version - b.version);
  for (let i = 0; i < versions.length; i++) {
    const expected = i + 1;
    const actual = versions[i]!.version;
    if (actual !== expected) {
      throw new InvariantError(
        `lineage '${lineageKey}' has non-contiguous versions: expected ${expected}, found ${actual}`,
        lineageKey,
      );
    }
  }
  return versions;
}

function touchEvent(
  ctx: LineageContext,
  opts: {
    artifactId?: string;
    lineageKey: string;
    version: number;
    reason: LineageReason;
    evidence: 'none' | 'claimed' | 'proof';
    source: Source;
    idemKey?: string;
  },
): BronzeEvent {
  const id =
    'evt_' +
    sha256Hex(
      [ctx.userId, opts.artifactId ?? '-', opts.lineageKey, String(opts.version), opts.reason, ctx.now.toISOString()].join(
        '\n',
      ),
    ).slice(0, 32);
  const kind: EventKind = 'touch';
  return {
    id,
    userId: ctx.userId,
    ts: ctx.now,
    source: opts.source,
    kind,
    artifactId: opts.artifactId,
    evidence: opts.evidence,
    payload: {
      lineageKey: opts.lineageKey,
      version: opts.version,
      reason: opts.reason,
    },
    idemKey: opts.idemKey,
  };
}

function buildArtifact(
  ctx: LineageContext,
  item: NormalizedItem,
  opts: {
    lineageKey: string;
    version: number;
    contentHash: string;
    text: string;
    redactionsCount: number;
    originPath: string;
    idemKey?: string;
  },
): SilverArtifact {
  const id = 'art_' + sha256Hex(`${ctx.userId}\n${opts.lineageKey}\n${opts.version}`);
  const meta: Record<string, unknown> = { ...item.meta, redactionsCount: opts.redactionsCount };
  if (opts.idemKey) meta['idemKey'] = opts.idemKey;
  return {
    id,
    userId: ctx.userId,
    lineageKey: opts.lineageKey,
    version: opts.version,
    contentHash: opts.contentHash,
    kind: item.kind,
    title: item.title,
    originPath: opts.originPath,
    excerpt: opts.text.slice(0, 16000),
    meta: meta as SilverArtifact['meta'],
    firstSeen: ctx.now,
    lastTouched: ctx.now,
  };
}

/**
 * Resolve one incoming item against an existing lineage (tasks 2.3, 4.3).
 *
 * `existing` holds every stored artifact of the lineage (any order); versions
 * must be contiguous `1..n` or an `InvariantError` naming the lineage is
 * thrown. Equal latest hash → version kept, one touch event. New hash →
 * `version = latest + 1`, prior versions preserved. Metadata-only traces
 * (empty text) create no version and emit an `evidence: 'none'` touch
 * (requirement 15.2).
 */
export function resolveLineage(
  existing: SilverArtifact[],
  incoming: NormalizedItem,
  ctx: LineageContext,
): LineageResolution {
  const lineageKey = incoming.lineageKey ?? deriveLineageKey(incoming.kind, incoming.originPath ?? incoming.title);
  const versions = versionsOf(existing, lineageKey);
  const latest = versions.length > 0 ? versions[versions.length - 1]! : undefined;
  const { text, redactionsCount } = redact(incoming.text);

  // Metadata-only trace: no version, no artifact, evidence 'none' touch (15.2).
  if (!text.trim()) {
    return {
      artifact: null,
      events: [
        touchEvent(ctx, {
          artifactId: latest?.id,
          lineageKey,
          version: latest?.version ?? 0,
          reason: 'metadata-only',
          evidence: 'none',
          source: incoming.source,
          idemKey: incoming.idemKey,
        }),
      ],
      version: latest?.version ?? 0,
      contentHash: '',
      reason: 'metadata-only',
    };
  }

  const hash = contentHash(incoming.kind, text);
  const originPath = incoming.originPath ? normalizePath(incoming.originPath) : '';

  // Equal latest hash → same content, one touch, version kept (4.3).
  if (latest && latest.contentHash === hash) {
    return {
      artifact: null,
      events: [
        touchEvent(ctx, {
          artifactId: latest.id,
          lineageKey,
          version: latest.version,
          reason: 'touch',
          evidence: incoming.evidence,
          source: incoming.source,
          idemKey: incoming.idemKey,
        }),
      ],
      version: latest.version,
      contentHash: hash,
      reason: 'touch',
    };
  }

  // New hash → version = latest + 1, prior versions preserved (5.1–5.3).
  const version = (latest?.version ?? 0) + 1;
  const artifact = buildArtifact(ctx, incoming, {
    lineageKey,
    version,
    contentHash: hash,
    text,
    redactionsCount,
    originPath,
    idemKey: incoming.idemKey,
  });
  return {
    artifact,
    events: [
      touchEvent(ctx, {
        artifactId: artifact.id,
        lineageKey,
        version,
        reason: 'new-version',
        evidence: incoming.evidence,
        source: incoming.source,
        idemKey: incoming.idemKey,
      }),
    ],
    version,
    contentHash: hash,
    reason: 'new-version',
  };
}

/**
 * Idempotent ingest over the full artifact set (requirement 15.4, P1/P2).
 *
 * A duplicate `idem_key` (an artifact already stored with the same idem key)
 * is admitted once; later items with the same key become no-op touches with
 * no new version. Otherwise resolution is delegated to `resolveLineage` on
 * the item's lineage.
 */
export function ingest(
  existing: SilverArtifact[],
  item: NormalizedItem,
  ctx: LineageContext,
): { artifacts: SilverArtifact[]; events: BronzeEvent[]; resolution: LineageResolution } {
  const lineageKey = item.lineageKey ?? deriveLineageKey(item.kind, item.originPath ?? item.title);

  // Duplicate idem_key: the first ingest admitted the artifact; this one is a
  // no-op touch (15.4).
  if (item.idemKey) {
    const admitted = existing.find((a) => (a.meta as Record<string, unknown>)['idemKey'] === item.idemKey);
    if (admitted) {
      return {
        artifacts: existing,
        events: [
          touchEvent(ctx, {
            artifactId: admitted.id,
            lineageKey: admitted.lineageKey,
            version: admitted.version,
            reason: 'duplicate-idem',
            evidence: 'none',
            source: item.source,
            idemKey: item.idemKey,
          }),
        ],
        resolution: {
          artifact: null,
          events: [],
          version: admitted.version,
          contentHash: admitted.contentHash,
          reason: 'duplicate-idem',
        },
      };
    }
  }

  const resolution = resolveLineage(existing, item, ctx);
  const artifacts = resolution.artifact ? [...existing, resolution.artifact] : existing;
  return { artifacts, events: resolution.events, resolution };
}

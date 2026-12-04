// @corpus/contracts — NormalizedItem schema + ArtifactKind / EventKind / Source / Evidence enums.
// Every TypeScript type below is inferred from its Zod schema (requirement 2.2):
// runtime validation and compile-time types cannot drift.
import { z } from 'zod';

/** Artifact kinds observable from a host trace (SYSTEM-DESIGN §5.1). */
export const ArtifactKindSchema = z.enum([
  'py',
  'ipynb',
  'sql',
  'sh',
  'md',
  'log',
  'csv',
  'json',
  'other',
]);
export type ArtifactKind = z.infer<typeof ArtifactKindSchema>;

/** Bronze event kinds (append-only ledger; SYSTEM-DESIGN §4 `events.kind` check constraint). */
export const EventKindSchema = z.enum([
  'touch',
  'watch',
  'read',
  'run',
  'note',
  'file',
  'ai',
  'verify',
  'sticky',
  'capsule',
]);
export type EventKind = z.infer<typeof EventKindSchema>;

/** Capture surface that produced the trace. */
export const SourceSchema = z.enum([
  'watch',
  'shell',
  'drop',
  'upload',
  'clip',
  'mcp',
  'manual',
]);
export type Source = z.infer<typeof SourceSchema>;

/** Evidence strength carried by a trace. */
export const EvidenceSchema = z.enum(['none', 'claimed', 'proof']);
export type Evidence = z.infer<typeof EvidenceSchema>;

/**
 * Edit delta for paste-burst detection (requirement 7.2 / 15.6).
 * `linesAdded` / `linesRemoved` are non-negative integers (requirement 2.5).
 */
export const EditDeltaSchema = z
  .object({
    linesAdded: z.number().int().nonnegative(),
    linesRemoved: z.number().int().nonnegative(),
    secondsSincePrev: z.number().nonnegative().optional(),
  })
  .strict();
export type EditDelta = z.infer<typeof EditDeltaSchema>;

/**
 * Open `meta` object: the documented keys below are validated when present,
 * and unknown additional keys pass through untouched (requirement 2.5).
 */
export const NormalizedItemMetaSchema = z
  .object({
    /** Import statements extracted by the parsers (linker weight 2). */
    imports: z.array(z.string()).optional(),
    /** Pre-normalized error signature (terminal traces). */
    errorSignature: z.string().optional(),
    /** Shell exit code; `0` is unassisted-run proof (requirement 7.3). */
    exitCode: z.number().int().optional(),
    /** Save telemetry; feeds paste-burst detection. */
    editDelta: EditDeltaSchema.optional(),
    /** Count of executed `.ipynb` cells. */
    executedCells: z.number().int().nonnegative().optional(),
    /** Watch minutes for video/lecture passive traces. */
    watchMinutes: z.number().nonnegative().optional(),
    /** Secrets removed by the Redactor before egress (requirement 3.1). */
    redactionsCount: z.number().int().nonnegative().optional(),
  })
  .passthrough();
export type NormalizedItemMeta = z.infer<typeof NormalizedItemMetaSchema>;

/** Per-item embedded event traces (SYSTEM-DESIGN §5.1 `events`). */
export const EventTraceSchema = z
  .object({
    kind: EventKindSchema,
    ts: z.string().optional(),
    payload: z.unknown().optional(),
  })
  .strict();
export type EventTrace = z.infer<typeof EventTraceSchema>;

/**
 * The single unified capture contract every trace is normalized into
 * before entering the pipeline (SYSTEM-DESIGN §5.1).
 */
export const NormalizedItemSchema = z
  .object({
    kind: ArtifactKindSchema,
    title: z.string().min(1),
    /** Pre-resolved lineage key (`${kind}:${stem}`); hosts may omit it for the resolver to derive. */
    lineageKey: z.string().optional(),
    originPath: z.string().optional(),
    /** Redacted normalized text; empty for metadata-only traces (requirement 15.2). */
    text: z.string(),
    /** User concept override from the Upload Modal (linker `method: 'user'`). */
    manualConceptSlug: z.string().optional(),
    meta: NormalizedItemMetaSchema.default({}),
    evidence: EvidenceSchema,
    events: z.array(EventTraceSchema).default([]),
    source: SourceSchema,
    idemKey: z.string().optional(),
  })
  .strict();
export type NormalizedItem = z.infer<typeof NormalizedItemSchema>;

// ---- Shared primitive schemas consumed by the Wave-1 entity contracts (task 1.2) ----

/** Kebab-case or dot-separated kebab-case slug (concepts, modules, manual assignments). */
export const SlugSchema = z
  .string()
  .min(1)
  .regex(/^[a-z0-9]+(?:[-.][a-z0-9]+)*$/, 'must be kebab-case or dot-separated kebab-case');
export type Slug = z.infer<typeof SlugSchema>;

/** Calendar day key, YYYY-MM-DD (IST day bucketing output). */
export const DayKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');
export type DayKey = z.infer<typeof DayKeySchema>;

/** Timestamp accepted as a Date or an ISO-8601 string, coerced to Date. */
export const TsSchema = z.coerce.date();

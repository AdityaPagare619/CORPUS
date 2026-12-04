// MCPToolPayload schemas for the 6 read/write-lean tools + the
// untrusted-content envelope (requirement 13). Zero delete/update tools
// exist by construction: no schema in this module can express one.
import { z } from 'zod';
import { ArtifactKindSchema, DayKeySchema, SlugSchema, TsSchema } from './normalized-item.ts';

export const McpToolNameSchema = z.enum([
  'corpus_today',
  'corpus_search',
  'corpus_concept',
  'corpus_stuck',
  'corpus_log',
  'corpus_sticky',
]);
export type McpToolName = z.infer<typeof McpToolNameSchema>;

const LimitSchema = z.number().int().min(1).max(50).default(20);

/** corpus_today — today's thread, sessions, and coverage (read). */
export const CorpusTodayPayloadSchema = z.object({
  day: DayKeySchema.optional(),
  tz: z.string().default('Asia/Kolkata'),
});
export type CorpusTodayPayload = z.infer<typeof CorpusTodayPayloadSchema>;

/** corpus_search — artifact search over the vault (read). */
export const CorpusSearchPayloadSchema = z.object({
  query: z.string().min(1),
  kind: ArtifactKindSchema.optional(),
  limit: LimitSchema,
});
export type CorpusSearchPayload = z.infer<typeof CorpusSearchPayloadSchema>;

/** corpus_concept — one concept's state + lineage history (read). */
export const CorpusConceptPayloadSchema = z.object({
  slug: SlugSchema,
  includeArtifacts: z.boolean().default(true),
  asOf: TsSchema.optional(),
});
export type CorpusConceptPayload = z.infer<typeof CorpusConceptPayloadSchema>;

/** corpus_stuck — stuck signals / repeat errors (read). */
export const CorpusStuckPayloadSchema = z.object({
  day: DayKeySchema.optional(),
  limit: LimitSchema,
});
export type CorpusStuckPayload = z.infer<typeof CorpusStuckPayloadSchema>;

/**
 * corpus_log — append ONE note trace (write; at most one BronzeEvent per
 * invocation is enforced by the engine's executor, requirement 13.3).
 */
export const CorpusLogPayloadSchema = z.object({
  body: z.string().min(1).max(4000),
  conceptSlug: SlugSchema.optional(),
  day: DayKeySchema.optional(),
});
export type CorpusLogPayload = z.infer<typeof CorpusLogPayloadSchema>;

/** corpus_sticky — post a sticky signal for a day (write). */
export const CorpusStickyPayloadSchema = z.object({
  body: z.string().min(1).max(2000),
  day: DayKeySchema.optional(),
  conceptId: z.string().min(1).optional(),
});
export type CorpusStickyPayload = z.infer<typeof CorpusStickyPayloadSchema>;

/** Per-tool argument schema registry (exhaustive over the 6 tools). */
export const MCP_TOOL_SCHEMAS = {
  corpus_today: CorpusTodayPayloadSchema,
  corpus_search: CorpusSearchPayloadSchema,
  corpus_concept: CorpusConceptPayloadSchema,
  corpus_stuck: CorpusStuckPayloadSchema,
  corpus_log: CorpusLogPayloadSchema,
  corpus_sticky: CorpusStickyPayloadSchema,
} as const;

/** Inbound tool invocation. `args` is validated against the tool's schema. */
export const MCPRequestSchema = z.object({
  tool: McpToolNameSchema,
  args: z.unknown(),
});
export type MCPRequest = z.infer<typeof MCPRequestSchema>;

/**
 * Untrusted-content envelope: every read response carrying artifact text is
 * wrapped `{ untrusted_user_content: true, data: ... }` (requirement 13.4);
 * a response that omits the wrapper on user content is rejected before
 * egress by the engine's `assertSafeResponse` (13.5).
 */
export const UntrustedEnvelopeSchema = z.object({
  untrusted_user_content: z.literal(true),
  data: z.unknown(),
});
export type UntrustedEnvelope = z.infer<typeof UntrustedEnvelopeSchema>;

/** Outbound tool response: ok responses carrying user content must nest an
 * UntrustedEnvelope inside `result`; failures carry a descriptive error. */
export const MCPResponseSchema = z.object({
  tool: McpToolNameSchema,
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z.string().optional(),
});
export type MCPResponse = z.infer<typeof MCPResponseSchema>;

// SilverArtifact — content-addressed, versioned artifact entity keyed by
// content_hash + lineage_key (silver layer of the medallion contract).
import { z } from 'zod';
import { ArtifactKindSchema, NormalizedItemMetaSchema, TsSchema } from './normalized-item.ts';

export const ContentHashSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, 'must be a 64-char lowercase hex sha256 digest');

export const SilverArtifactSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  lineageKey: z.string().min(1),
  version: z.number().int().min(1),
  contentHash: ContentHashSchema,
  kind: ArtifactKindSchema,
  title: z.string().min(1),
  originPath: z.string(),
  excerpt: z.string().max(16000),
  meta: NormalizedItemMetaSchema.default({}),
  firstSeen: TsSchema,
  lastTouched: TsSchema,
});
export type SilverArtifact = z.infer<typeof SilverArtifactSchema>;

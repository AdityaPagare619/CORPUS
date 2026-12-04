// DayMindmapProjection — the pure read-time Tier-2 "Today's Thread"
// projection: 2–8 concepts + exact artifacts/errors touched on a day. No
// extra tables; computed from the bronze log at read time.
import { z } from 'zod';
import { DayKeySchema, SlugSchema } from './normalized-item.ts';

/** Artifact reference attached to a projected concept (top linked, max 2). */
export const MindmapArtifactRefSchema = z.object({
  artifactId: z.string().min(1),
  title: z.string().optional(),
});
export type MindmapArtifactRef = z.infer<typeof MindmapArtifactRefSchema>;

export const DayMindmapConceptSchema = z.object({
  slug: SlugSchema,
  module: SlugSchema,
  artifacts: z.array(MindmapArtifactRefSchema).max(2),
  errorSignatures: z.array(z.string()),
});
export type DayMindmapConcept = z.infer<typeof DayMindmapConceptSchema>;

export const DayMindmapProjectionSchema = z.object({
  dayKey: DayKeySchema,
  concepts: z.array(DayMindmapConceptSchema),
});
export type DayMindmapProjection = z.infer<typeof DayMindmapProjectionSchema>;

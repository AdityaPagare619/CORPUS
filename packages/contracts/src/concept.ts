// ConceptNode / ConceptLink / SyllabusModule — the fixed syllabus skeleton
// (gold layer of the two-tier mindmap; AI concepts require approved=false
// until the user accepts them).
import { z } from 'zod';
import { SlugSchema } from './normalized-item';

export const ConceptSourceSchema = z.enum(['seed', 'user', 'ai']);
export type ConceptSource = z.infer<typeof ConceptSourceSchema>;

export const ConceptNodeSchema = z.object({
  slug: SlugSchema,
  title: z.string().min(1),
  module: SlugSchema,
  parentId: SlugSchema.optional(),
  weightHours: z.number().min(0),
  keywords: z.array(z.string().min(1)),
  seedQuestions: z.array(z.string()),
  approved: z.boolean().default(true),
  source: ConceptSourceSchema,
});
export type ConceptNode = z.infer<typeof ConceptNodeSchema>;

export const LinkMethodSchema = z.enum(['rule', 'llm', 'user']);
export type LinkMethod = z.infer<typeof LinkMethodSchema>;

export const ConceptLinkSchema = z.object({
  artifactId: z.string().min(1),
  conceptId: z.string().min(1),
  confidence: z.number().min(0).max(1),
  method: LinkMethodSchema,
});
export type ConceptLink = z.infer<typeof ConceptLinkSchema>;

export const SyllabusModuleSchema = z.object({
  slug: SlugSchema,
  title: z.string().min(1),
  weightHours: z.number().min(0),
  concepts: z.array(ConceptNodeSchema),
});
export type SyllabusModule = z.infer<typeof SyllabusModuleSchema>;

/** Whole-syllabus envelope (consumed by engine `validateSyllabus`, task 1.4). */
export const SyllabusSchema = z.object({
  title: z.string().min(1),
  totalHours: z.number().min(0),
  modules: z.array(SyllabusModuleSchema),
});
export type Syllabus = z.infer<typeof SyllabusSchema>;

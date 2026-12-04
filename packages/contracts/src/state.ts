// ConceptState — one SCD Type 2 row of per-concept mastery. Rows are written
// only on event-driven transitions (status / band); freshness & band are
// derived at read time, so time-only decay never emits rows.
import { z } from 'zod';
import { TsSchema } from './normalized-item.ts';

export const StatusSchema = z.enum(['none', 'ghost', 'borrowed', 'owned']);
export type Status = z.infer<typeof StatusSchema>;

export const BandSchema = z.enum(['fresh', 'fading', 'rotting']);
export type Band = z.infer<typeof BandSchema>;

export const ConceptStateSchema = z.object({
  conceptId: z.string().min(1),
  status: StatusSchema,
  band: BandSchema,
  lastReinforcedAt: TsSchema,
  stabilityDays: z.number().min(0),
  reinforcements: z.number().int().min(0),
  validFrom: TsSchema,
  validTo: TsSchema.nullable().optional(),
  causeEventId: z.string().min(1).optional(),
});
export type ConceptState = z.infer<typeof ConceptStateSchema>;

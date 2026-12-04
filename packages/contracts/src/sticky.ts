// StickyNote / DailySheet — capped deterministic daily signal cards and the
// per-day Gold rollup of activity statistics.
import { z } from 'zod';
import { DayKeySchema, TsSchema } from './normalized-item.ts';

export const StickyRuleIdSchema = z.enum([
  'watched-not-run',
  'fading-soon',
  'repeat-error',
  'unfinished',
  'behind-pace',
  'first-trace',
  'graveyard',
]);
export type StickyRuleId = z.infer<typeof StickyRuleIdSchema>;

export const StickyNoteSchema = z.object({
  day: DayKeySchema,
  ruleId: StickyRuleIdSchema,
  conceptId: z.string().min(1).optional(),
  artifactId: z.string().min(1).optional(),
  body: z.string().min(1),
  priority: z.number().int().min(1).max(5),
});
export type StickyNote = z.infer<typeof StickyNoteSchema>;

/** One contiguous activity session (split at > 25 min inactivity). */
export const SessionSchema = z.object({
  start: TsSchema,
  end: TsSchema,
  eventCount: z.number().int().min(1),
});
export type Session = z.infer<typeof SessionSchema>;

export const DailySheetStatsSchema = z
  .object({
    activeMin: z.number().min(0),
    watchMin: z.number().min(0),
    runs: z.number().int().min(0),
    touchedCoverage: z.number().min(0).max(1),
    verifiedCoverage: z.number().min(0).max(1),
  })
  .refine((s) => s.verifiedCoverage <= s.touchedCoverage, {
    message: 'verifiedCoverage must be <= touchedCoverage',
    path: ['verifiedCoverage'],
  });
export type DailySheetStats = z.infer<typeof DailySheetStatsSchema>;

export const DailySheetSchema = z.object({
  day: DayKeySchema,
  tz: z.string().default('Asia/Kolkata'),
  stats: DailySheetStatsSchema,
  sessions: z.array(SessionSchema),
});
export type DailySheet = z.infer<typeof DailySheetSchema>;

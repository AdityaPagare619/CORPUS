// BronzeEvent — one immutable row of the append-only `events` ledger.
// Append-only by contract: hosts never UPDATE/DELETE; duplicates dedupe on
// unique(user_id, idem_key).
import { z } from 'zod';
import { EventKindSchema, EvidenceSchema, SourceSchema, TsSchema } from './normalized-item.ts';

export const BronzeEventSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  ts: TsSchema,
  source: SourceSchema,
  kind: EventKindSchema,
  artifactId: z.string().min(1).optional(),
  conceptId: z.string().min(1).optional(),
  evidence: EvidenceSchema,
  payload: z.unknown(),
  idemKey: z.string().min(1).optional(),
});
export type BronzeEvent = z.infer<typeof BronzeEventSchema>;

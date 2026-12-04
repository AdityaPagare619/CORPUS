// Adapter selection. Default hybrid DemoPort; SupabasePort when configured.
import type { CorpusPort } from './CorpusPort';
import { DemoPort } from './DemoPort';
import { SupabasePort } from './SupabasePort';

export type PortKind = 'demo' | 'supabase';

export function createPort(kind?: PortKind): CorpusPort {
  if (kind === 'supabase') return new SupabasePort();
  return new DemoPort();
}

export { DemoPort, SupabasePort };
export type { CorpusPort };

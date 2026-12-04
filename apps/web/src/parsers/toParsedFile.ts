// Convert @corpus/parsers NormalizedItem into the app's ParsedFile transport.
// Keeps actual @corpus/contracts enums; no invented kinds/sources.
import type { NormalizedItem, Source } from '@corpus/contracts';
import type { ParsedFile } from './parse';

export function toParsedFile(item: NormalizedItem, source: Source = 'upload'): ParsedFile {
  const meta = (item.meta ?? {}) as Record<string, unknown>;
  const redactionsCount = typeof meta['redactionsCount'] === 'number' ? (meta['redactionsCount'] as number) : 0;
  return {
    kind: item.kind,
    title: item.title,
    text: item.text,
    evidence: item.evidence,
    meta,
    originPath: item.originPath ?? item.title,
    source: item.source ?? source,
    redactionsCount,
  };
}

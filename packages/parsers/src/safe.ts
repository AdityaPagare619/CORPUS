// Finalization: redact secrets, cap to 16k, set meta.redactionsCount, validate.
// Every parser funnels through here so NO parser can emit an unsafe NormalizedItem.
import { NormalizedItemSchema } from '@corpus/contracts';
import type { EditDelta, NormalizedItem, NormalizedItemMeta, Source } from '@corpus/contracts';
import { deriveLineageKey, redact } from '@corpus/engine';
import { MAX_TEXT_CHARS, type ParseCommon, type RawParse } from './types.js';

function normalizeEditDelta(d: EditDelta | undefined): EditDelta | undefined {
  if (!d) return undefined;
  const linesAdded = Number.isFinite(d.linesAdded) ? Math.max(0, Math.trunc(d.linesAdded)) : 0;
  const linesRemoved = Number.isFinite(d.linesRemoved) ? Math.max(0, Math.trunc(d.linesRemoved)) : 0;
  const out: EditDelta = { linesAdded, linesRemoved };
  if (d.secondsSincePrev !== undefined && Number.isFinite(d.secondsSincePrev) && d.secondsSincePrev >= 0) {
    out.secondsSincePrev = d.secondsSincePrev;
  }
  return out;
}

function safeTitle(t: string | undefined, fallback: string): string {
  const v = (t ?? '').trim();
  if (v.length > 0) return v.length > 512 ? v.slice(0, 512) : v;
  const f = (fallback ?? '').trim();
  return f.length > 0 ? f : 'Untitled';
}

/**
 * Turn a {@link RawParse} into a schema-valid, secret-free, 16k-capped
 * {@link NormalizedItem}. `meta.redactionsCount` reflects every secret removed
 * across the full (pre-truncation) text. Throws only if a caller passes an
 * invalid `source` (schema-enforced); content itself never throws.
 */
export function finalize(raw: RawParse, common: ParseCommon): NormalizedItem {
  const source: Source = common.source;
  const { text: redactedFull, redactionsCount } = redact(raw.text ?? '');
  const text = redactedFull.length > MAX_TEXT_CHARS ? redactedFull.slice(0, MAX_TEXT_CHARS) : redactedFull;

  const meta: NormalizedItemMeta = { ...(raw.meta ?? {}) };
  // redactionsCount is authoritative; ignore any caller-supplied value.
  meta.redactionsCount = redactionsCount;
  if (raw.displayKind !== undefined) (meta as Record<string, unknown>)['displayKind'] = raw.displayKind;
  if (raw.imports !== undefined) meta.imports = raw.imports;

  const editDelta = normalizeEditDelta(common.editDelta);
  if (editDelta) meta.editDelta = editDelta;

  const title = safeTitle(raw.title ?? common.title, 'Untitled');
  const kind = raw.kind;
  const stable = common.originPath ?? raw.title ?? common.title ?? title;
  const lineageKey = common.lineageKey ?? deriveLineageKey(kind, stable);

  const item: NormalizedItem = {
    kind,
    title,
    lineageKey,
    ...(common.originPath ? { originPath: common.originPath } : {}),
    text,
    ...(common.manualConceptSlug ? { manualConceptSlug: common.manualConceptSlug } : {}),
    meta,
    evidence: raw.evidence,
    events: raw.events ?? [],
    source,
  };

  return NormalizedItemSchema.parse(item);
}

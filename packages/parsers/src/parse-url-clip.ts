// parseUrlClip: URL clip -> kind 'other' + meta.displayKind video|url. Pure, malformed-safe.
// Clips are passive traces (watching/reading), so evidence is always 'none' -> Ghost (R1).
import type { NormalizedItem, Source } from '@corpus/contracts';
import { SourceSchema } from '@corpus/contracts';
import { redact } from '@corpus/engine';
import { finalize } from './safe.js';
import { classifyUrl, formatOffset } from './url.js';
import type { ParseUrlClipInput } from './types.js';

/** Query params that commonly carry credentials in shared/signed URLs. */
const SENSITIVE_PARAM_RE = /^(?:token|access_token|id_token|refresh_token|auth|authorization|key|api_key|apikey|secret|password|passwd|pwd|sig|signature|x-amz-signature|x-amz-credential|x-goog-signature|code|session|sessionid)$/i;

/** Redact secret-bearing query params + any secret patterns from a URL before it is stored. */
export function safeUrl(href: string): string {
  let out = href;
  try {
    const u = new URL(href);
    let changed = false;
    for (const k of [...u.searchParams.keys()]) {
      if (SENSITIVE_PARAM_RE.test(k)) {
        u.searchParams.set(k, 'REDACTED');
        changed = true;
      }
    }
    if (changed) out = u.toString();
  } catch {
    /* malformed: fall through to pattern redaction */
  }
  return redact(out).text;
}

export function parseUrlClip(input: ParseUrlClipInput): NormalizedItem {
  const source: Source = SourceSchema.parse(input.source ?? 'clip');
  const info = classifyUrl(input.url ?? '');

  const clipped = (input.text ?? '').trim();
  const title = (input.title ?? '').trim() || info.titleSeed || info.domain || 'clip';
  const watchMinutes =
    input.watchMinutes !== undefined && Number.isFinite(input.watchMinutes) && input.watchMinutes >= 0
      ? input.watchMinutes
      : undefined;
  const timestamp = info.startSeconds !== undefined ? formatOffset(info.startSeconds) : undefined;

  // The raw URL lives in `originPath`/`meta.url`, never in `text`. A short
  // header keeps an empty clip from becoming a metadata-only trace (which
  // would create no artifact and therefore no Ghost concept link).
  const header: string[] = [];
  if (info.displayKind === 'video') {
    header.push(`Video: ${title}`);
    if (info.videoId) header.push(`YouTube ${info.videoId}${timestamp ? ` at ${timestamp}` : ''}`);
    if (watchMinutes !== undefined) header.push(`Watched ~${watchMinutes} min`);
  } else if (!clipped) {
    header.push(`Page: ${title}`);
  }
  const text = [header.join('\n'), clipped].filter(Boolean).join('\n\n');

  const href = info.href ? safeUrl(info.href) : '';
  const meta = {
    urlClass: info.urlClass,
    ...(info.domain ? { domain: info.domain } : {}),
    ...(href ? { url: href } : {}),
    ...(info.videoId ? { videoId: info.videoId } : {}),
    ...(info.startSeconds !== undefined ? { startSeconds: info.startSeconds, timestamp } : {}),
    ...(input.capturedAt ? { capturedAt: input.capturedAt } : {}),
    ...(watchMinutes !== undefined ? { watchMinutes } : {}),
  };

  return finalize(
    {
      kind: 'other',
      displayKind: info.displayKind,
      title,
      text,
      evidence: 'none',
      meta,
    },
    {
      source,
      originPath: input.originPath ? safeUrl(input.originPath) : href || safeUrl(info.rawUrl),
      ...(input.editDelta ? { editDelta: input.editDelta } : {}),
      ...(input.manualConceptSlug ? { manualConceptSlug: input.manualConceptSlug } : {}),
      title,
      // YouTube ids are case-sensitive: keep them verbatim so two videos never share a lineage.
      lineageKey: info.videoId
        ? `other:youtube-${info.videoId}`
        : `other:${slug(`${info.domain || ''} ${info.titleSeed || 'clip'}`.trim())}`,
    },
  );
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'clip';
}

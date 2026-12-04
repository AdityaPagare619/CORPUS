// Human per-file lines for `corpus watch` (bugfix 2.18). Pure string
// formatting from the ingest response; never includes the token.
import { redact } from '@corpus/engine';
import type { NormalizedItem } from '@corpus/contracts';

export type ReportLevel = 'success' | 'info' | 'error';

export interface IngestReport {
  level: ReportLevel;
  line: string;
}

const HONESTY_STATUSES = new Set(['ghost', 'borrowed', 'owned']);

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function nonEmpty(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

/** Local 24h `HH:MM`. */
export function clockHHMM(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Highest-confidence linked concept (title, else slug), or `unmapped`. */
export function conceptLabel(body: unknown): string {
  const links = asRecord(body)?.['conceptLinks'];
  if (!Array.isArray(links)) return 'unmapped';
  let best: { label: string; confidence: number } | undefined;
  for (const link of links) {
    const r = asRecord(link);
    if (!r) continue;
    const label = nonEmpty(r['title']) ?? nonEmpty(r['conceptSlug']);
    if (!label) continue;
    const confidence = typeof r['confidence'] === 'number' ? r['confidence'] : 0;
    if (!best || confidence > best.confidence) best = { label, confidence };
  }
  return best?.label ?? 'unmapped';
}

/** Server honesty status when present, else the item's evidence grade. */
export function statusLabel(body: unknown, evidence: NormalizedItem['evidence']): string {
  const b = asRecord(body);
  const artifact = asRecord(b?.['artifact']);
  for (const v of [b?.['honestyStatus'], b?.['status'], artifact?.['honestyStatus'], artifact?.['status']]) {
    const s = nonEmpty(v)?.toLowerCase();
    if (s && HONESTY_STATUSES.has(s)) return s;
  }
  if (evidence === 'proof') return 'verified';
  if (evidence === 'claimed') return 'claimed';
  return 'saved';
}

/** `v<n>` from `artifact.version`; `v?` when the server only recorded a touch. */
export function versionLabel(body: unknown): string {
  const v = asRecord(asRecord(body)?.['artifact'])?.['version'];
  return typeof v === 'number' && Number.isFinite(v) ? `v${v}` : 'v?';
}

/**
 * Secrets redacted for this file. The server count is used when it created an
 * artifact; on a touch-only reply (`artifact: null`) it reports 0, so the
 * parser's local `meta.redactionsCount` is the real number.
 */
export function redactionCount(body: unknown, item: NormalizedItem): number {
  const local = item.meta.redactionsCount ?? 0;
  const b = asRecord(body);
  const server = b?.['redactionsCount'];
  if (asRecord(b?.['artifact']) && typeof server === 'number' && Number.isInteger(server) && server >= 0) return server;
  return local;
}

/** Defense in depth: no token and no secret pattern ever reaches the terminal. */
function scrub(line: string, token?: string): string {
  let out = token ? line.split(token).join('[REDACTED:token]') : line;
  out = redact(out).text;
  return out;
}

export function formatIngestSuccess(input: { file: string; item: NormalizedItem; body: unknown; now: number }): string {
  const { file, item, body, now } = input;
  const k = redactionCount(body, item);
  return scrub(
    `[${clockHHMM(now)}] ✓ ${file} -> ${conceptLabel(body)} (${versionLabel(body)} · ${statusLabel(body, item.evidence)} · ${k} secrets redacted)`,
  );
}

export function formatIngestFailure(input: {
  file: string;
  status: number;
  error?: string;
  body?: unknown;
  queued: boolean;
  now: number;
  token?: string;
}): string {
  const { file, status, error, body, queued, now, token } = input;
  let reason: string;
  if (status === 401) {
    reason = 'ingest rejected (401): token invalid or expired, re-run `corpus init --url <url> --token <new token>`';
  } else if (status === 403) {
    reason = 'ingest rejected (403): token lacks write scope, issue a token with write scope and re-run `corpus init`';
  } else if (status === 0) {
    reason = `offline (${(error ?? 'network error').slice(0, 80)})`;
  } else {
    const serverError = nonEmpty(asRecord(body)?.['error'])?.slice(0, 80);
    reason = `ingest failed (HTTP ${status}${serverError ? `: ${serverError}` : ''})`;
  }
  const tail = queued ? 'queued for retry' : 'not queued';
  return scrub(`[${clockHHMM(now)}] ✗ ${file} -> ${reason} · ${tail}`, token);
}

/** No remote configured: the item only went to the offline queue (or nowhere). */
export function formatQueuedOffline(input: { file: string; now: number; queued: boolean }): string {
  const what = input.queued ? 'queued' : 'not sent';
  return scrub(
    `[${clockHHMM(input.now)}] … ${input.file} -> ${what} (no ingest url configured; run \`corpus init --url <url> --token <token>\`)`,
  );
}

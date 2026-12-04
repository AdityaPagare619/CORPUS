// Remote transport for `corpus watch`: POST a NormalizedItem to the ingest
// Edge Function (verify_jwt=false; custom Bearer auth). Never throws, never
// prints the token, always bounded by a timeout. Offline -> caller queues.
import { drainQueue, deterministicIdemKey, type QueueEntry } from './queue.js';
import { queuePath } from './paths.js';

export const DEFAULT_TIMEOUT_MS = 8000;
export const HEALTH_TIMEOUT_MS = 5000;

export interface PostResult {
  ok: boolean;
  status: number;
  error?: string;
  /** Parsed JSON response body, when the server returned valid JSON. */
  body?: unknown;
}

function parseJsonBody(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface RemoteOptions {
  url: string;
  token?: string;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

/**
 * Accepts any of: project URL (https://x.supabase.co), .../functions/v1,
 * .../functions/v1/ingest, .../rest/v1 (common copy/paste mistake), or a full
 * custom ingest URL. Always returns the ingest function endpoint.
 */
export function normalizeIngestEndpoint(input: string): string {
  let url = input.trim();
  if (!url) return '';
  // strip query/hash, keep path
  url = url.replace(/[?#].*$/, '').replace(/\/+$/, '');
  if (url.endsWith('/functions/v1/ingest')) return url;
  if (url.endsWith('/functions/v1')) return `${url}/ingest`;
  if (url.endsWith('/rest/v1')) return `${url.slice(0, -'/rest/v1'.length)}/functions/v1/ingest`;
  // custom endpoint already ending in /ingest
  if (/\/ingest$/i.test(url)) return url;
  return `${url}/functions/v1/ingest`;
}

function shortError(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === 'AbortError' || /abort/i.test(e.message)) return 'timeout';
    return e.message.slice(0, 160);
  }
  return String(e).slice(0, 160);
}

async function withTimeout<T>(
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fn(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/** POST one NormalizedItem (or { item }) to the ingest endpoint. */
export async function postItem(
  url: string,
  token: string | undefined,
  item: unknown,
  opts?: { timeoutMs?: number; fetchImpl?: FetchLike },
): Promise<PostResult> {
  const endpoint = normalizeIngestEndpoint(url);
  if (!endpoint) return { ok: false, status: 0, error: 'no ingest url configured' };
  const fetchImpl = (opts?.fetchImpl ?? (globalThis.fetch as FetchLike | undefined));
  if (!fetchImpl) return { ok: false, status: 0, error: 'global fetch unavailable (Node >= 20 required)' };

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-client-info': 'corpus-cli',
  };
  if (token) headers['authorization'] = `Bearer ${token}`;

  try {
    return await withTimeout(opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS, async (signal) => {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(item),
        signal,
      });
      let text = '';
      try { text = await res.text(); } catch { /* ignore */ }
      const body = parseJsonBody(text);
      if (res.ok) return { ok: true, status: res.status, ...(body !== undefined ? { body } : {}) };
      const detail = text.slice(0, 200);
      return { ok: false, status: res.status, error: detail || `HTTP ${res.status}`, ...(body !== undefined ? { body } : {}) };
    });
  } catch (e) {
    return { ok: false, status: 0, error: shortError(e) };
  }
}

/** GET <ingest>?health=1 — used by `corpus init` / `corpus status`. */
export async function healthCheck(
  url: string,
  token?: string,
  opts?: { timeoutMs?: number; fetchImpl?: FetchLike },
): Promise<PostResult> {
  const endpoint = normalizeIngestEndpoint(url);
  if (!endpoint) return { ok: false, status: 0, error: 'no ingest url configured' };
  const fetchImpl = (opts?.fetchImpl ?? (globalThis.fetch as FetchLike | undefined));
  if (!fetchImpl) return { ok: false, status: 0, error: 'global fetch unavailable' };
  const headers: Record<string, string> = { accept: 'application/json', 'x-client-info': 'corpus-cli' };
  if (token) headers['authorization'] = `Bearer ${token}`;
  try {
    return await withTimeout(opts?.timeoutMs ?? HEALTH_TIMEOUT_MS, async (signal) => {
      const res = await fetchImpl(`${endpoint}?health=1`, { method: 'GET', headers, signal });
      return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status, error: `HTTP ${res.status}` };
    });
  } catch (e) {
    return { ok: false, status: 0, error: shortError(e) };
  }
}

/**
 * Shell hooks and older queue writers may carry fields that
 * NormalizedItemSchema (strict) rejects, e.g. a top-level `ts`. Normalize the
 * queued payload and attach a deterministic idemKey so replayed drains are
 * idempotent on the server (`ON CONFLICT (user_id, idem_key) DO NOTHING`).
 */
export function normalizeQueuedPayload(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const obj: Record<string, unknown> = { ...(payload as Record<string, unknown>) };
  delete obj['ts'];
  if (typeof obj['idemKey'] !== 'string' || obj['idemKey'].length === 0) {
    obj['idemKey'] = `q_${deterministicIdemKey([JSON.stringify(obj)])}`;
  }
  return obj;
}

/**
 * Drain ~/.corpus/queue.jsonl FIFO to the ingest endpoint. A failed POST stops
 * the drain and leaves the entry (plus everything after it) for the next flush.
 */
export async function flushQueue(
  remote: RemoteOptions,
  file = queuePath(),
): Promise<{ processed: number; remaining: number }> {
  return drainQueue(async (entry: QueueEntry) => {
    const res = await postItem(remote.url, remote.token, normalizeQueuedPayload(entry.payload), {
      ...(remote.timeoutMs !== undefined ? { timeoutMs: remote.timeoutMs } : {}),
      ...(remote.fetchImpl ? { fetchImpl: remote.fetchImpl } : {}),
    });
    if (!res.ok) throw new Error(`ingest ${res.status}${res.error ? ` ${res.error}` : ''}`);
  }, file);
}

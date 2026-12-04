// File -> NormalizedItem (via @corpus/parsers) -> offline queue. sha256 skip + editDelta. Windows EBUSY safe.
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { redact, normalizePath } from '@corpus/engine';
import { NormalizedItemSchema, type NormalizedItem, type Source } from '@corpus/contracts';
import { parseFileBuffer, finalize, decodeText } from '@corpus/parsers';
import { readFileWithRetry, type RetryOptions } from './ebusy.js';
import { sha256Bytes } from './hash.js';
import { computeEditDelta } from './delta.js';
import { deterministicIdemKey, enqueue } from './queue.js';
import { loadState, saveState, type StateMap } from './state.js';
import { statePath } from './paths.js';
import { appendLog } from './log.js';
import { postItem, type FetchLike } from './transport.js';
import {
  formatIngestFailure,
  formatIngestSuccess,
  formatQueuedOffline,
  redactionCount,
  type IngestReport,
} from './report.js';

/** Where to POST. Configured by `corpus init --url ... --token ...`. */
export interface RemoteTarget {
  url: string;
  token?: string;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

export interface IngestOptions {
  source?: Source;
  now?: number;
  /** injected state (tests); when omitted, loaded from + saved to disk. */
  state?: StateMap;
  stateFile?: string;
  queueFile?: string;
  noQueue?: boolean;
  /** POST directly to the ingest function; failed POSTs fall back to the queue. */
  remote?: RemoteTarget;
  readImpl?: () => Promise<Uint8Array>;
  statImpl?: () => Promise<{ size: number }>;
  /** EBUSY/EPERM retry tuning (tests inject a no-op sleep). */
  retry?: RetryOptions;
}

export interface IngestResult {
  item: NormalizedItem;
  skipped: boolean;
  metadataOnly: boolean;
  idemKey?: string;
  /** true when the payload was written to the offline queue instead of POSTed. */
  queued?: boolean;
  /** true when the payload was accepted by the ingest function. */
  sent?: boolean;
  /** One human line for the terminal (`corpus watch` prints it). Never contains the token. */
  report?: IngestReport;
}

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'tif', 'tiff']);

export async function ingestFile(path: string, opts: IngestOptions = {}): Promise<IngestResult> {
  const source: Source = opts.source ?? 'watch';
  const now = opts.now ?? Date.now();
  const persistent = opts.state === undefined;
  const stateFile = opts.stateFile ?? statePath();
  const state = opts.state ?? loadState(stateFile);
  const prev = state[path];

  const readImpl = opts.readImpl ?? (() => readFile(path).then((b) => new Uint8Array(b)));
  const statImpl = opts.statImpl ?? (() => stat(path).then((s) => ({ size: s.size })));
  const read = await readFileWithRetry(readImpl, statImpl, opts.retry);

  // --- Windows EBUSY/EPERM persistent lock -> metadata-only fallback (never crash) ---
  if (!read.ok || read.metadataOnly || !read.bytes) {
    const ext = (path.split('.').pop() ?? '').toLowerCase();
    const kind = ext === 'ipynb' ? 'ipynb' : ext === 'sql' || ext === 'hql' ? 'sql' : 'other';
    const displayKind = IMAGE_EXT.has(ext) ? 'image' : undefined;
    const item = finalize(
      {
        kind,
        title: basename(path),
        text: '',
        evidence: 'none',
        meta: { metadataOnly: true, ...(displayKind ? { displayKind } : {}), byteLength: read.byteLength, ...(read.error ? { readError: read.error } : {}) },
      },
      // Same sanitization as the normal path: never send C:\Users\<name>\.
      { source, originPath: sanitizeOrigin(path), title: basename(path) },
    );
    // push() returns the item it actually sent/queued (with idemKey attached)
    return { ...(await push(item, { path, opts, source, now })), skipped: false, metadataOnly: true };
  }

  const bytes = read.bytes;
  const hash = sha256Bytes(bytes);

  // --- sha256 skip: unchanged content -> no re-emit ---
  if (prev && prev.hash === hash) {
    return { item: placeholderItem(path, source), skipped: true, metadataOnly: false };
  }

  const rawText = decodeText(bytes);
  const { text: redactedCurrent } = redact(rawText);
  const item = await parseFileBuffer({ filename: basename(path), originPath: sanitizeOrigin(path), bytes, source });

  const editDelta = computeEditDelta({
    prevText: prev?.prevText ?? '',
    nextText: redactedCurrent,
    prevMs: prev?.mtimeMs,
    nowMs: now,
  });
  const withDelta = NormalizedItemSchema.parse({ ...item, meta: { ...item.meta, editDelta } });

  state[path] = { hash, mtimeMs: now, prevText: redactedCurrent };
  if (persistent) saveState(state, stateFile);

  return { ...(await push(withDelta, { path, opts, source, now })), skipped: false, metadataOnly: false };
}

interface PushCtx { path: string; opts: IngestOptions; source: Source; now: number; }

interface PushResult {
  item: NormalizedItem;
  idemKey: string;
  queued: boolean;
  sent: boolean;
  report: IngestReport;
}

async function push(base: NormalizedItem, ctx: PushCtx): Promise<PushResult> {
  const idemKey = base.idemKey ?? deterministicIdemKey([base.kind, base.originPath ?? ctx.path, base.lineageKey ?? '', base.text]);
  // The same key rides on the direct POST and on the queued payload, so a
  // direct send followed by a queue replay is idempotent server-side.
  const item: NormalizedItem = { ...base, idemKey };
  const file = basename(ctx.path);
  let redactions = item.meta.redactionsCount ?? 0;
  let failure: { status: number; error?: string; body?: unknown } | undefined;

  // Remote first: a live backend is the real product; the queue is the fallback.
  if (ctx.opts.remote) {
    const res = await postItem(ctx.opts.remote.url, ctx.opts.remote.token, item, {
      ...(ctx.opts.remote.timeoutMs !== undefined ? { timeoutMs: ctx.opts.remote.timeoutMs } : {}),
      ...(ctx.opts.remote.fetchImpl ? { fetchImpl: ctx.opts.remote.fetchImpl } : {}),
    });
    if (res.ok) {
      redactions = redactionCount(res.body, item);
      appendLog(`sent ${item.kind} ${ctx.path} status=${res.status} redactions=${redactions}`);
      const line = formatIngestSuccess({ file, item, body: res.body, now: ctx.now });
      return { item, idemKey, queued: false, sent: true, report: { level: 'success', line } };
    }
    failure = { status: res.status, ...(res.error ? { error: res.error } : {}), ...(res.body !== undefined ? { body: res.body } : {}) };
    appendLog(`send-failed ${item.kind} ${ctx.path} status=${res.status} -> ${ctx.opts.noQueue ? 'not queued' : 'queued'}`);
  }

  const queued = !ctx.opts.noQueue;
  if (queued) {
    enqueue(item, { idemKey, ...(ctx.opts.queueFile ? { file: ctx.opts.queueFile } : {}) });
    appendLog(`queued ${item.kind} ${ctx.path} redactions=${redactions}`);
  }

  const report: IngestReport = failure
    ? {
        level: 'error',
        line: formatIngestFailure({ file, ...failure, queued, now: ctx.now, ...(ctx.opts.remote?.token ? { token: ctx.opts.remote.token } : {}) }),
      }
    : { level: 'info', line: formatQueuedOffline({ file, now: ctx.now, queued }) };
  return { item, idemKey, queued, sent: false, report };
}

function placeholderItem(path: string, source: Source): NormalizedItem {
  return NormalizedItemSchema.parse({ kind: 'other', title: basename(path), originPath: sanitizeOrigin(path), text: '', evidence: 'none', meta: {}, events: [], source });
}

/**
 * SYSTEM-DESIGN §4.2 / bugfix 2.16: origin_path is relative or a safe id,
 * never a raw `C:\Users\<name>` path. Used by every item `corpus watch` builds
 * (normal parse AND metadata-only fallback), so both yield the same value.
 *
 * 1. strip the OS home prefix (case-insensitive; Windows paths are),
 * 2. engine `normalizePath()` (slashes, drive letter, `/Users|home/<name>/`),
 * 3. drop a lower-cased `c:\users\<name>\` prefix that step 2 matches
 *    case-sensitively.
 * Spaces are preserved; the basename (used for lineage) is unchanged.
 */
export function sanitizeOrigin(p: string): string {
  let s = p.replace(/\\/g, '/');
  const home = (process.env.USERPROFILE ?? process.env.HOME ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (home && s.toLowerCase().startsWith(home.toLowerCase() + '/')) s = s.slice(home.length + 1);
  s = normalizePath(s);
  s = s.replace(/^\/(?:users|home)\/[^/]+\//i, '');
  return s;
}

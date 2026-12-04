// Windows EBUSY / EPERM retry: 300 / 900 / 2000 ms, then metadata-only fallback. No crash.
export const RETRY_DELAYS_MS = [300, 900, 2000] as const;
export const RETRYABLE_CODES = new Set(['EBUSY', 'EPERM', 'EAGAIN', 'EMFILE', 'ENFILE']);

export interface RetryOptions {
  delays?: readonly number[];
  /** injectable sleep (tests). */
  sleep?: (ms: number) => Promise<void>;
  /** retry only on these error codes. */
  codes?: Set<string>;
}

function errCode(e: unknown): string {
  if (e && typeof e === 'object' && 'code' in e && typeof (e as { code: unknown }).code === 'string') {
    return (e as { code: string }).code;
  }
  return '';
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Run `fn`, retrying on Windows file-lock errors with 300/900/2000 ms backoff. */
export async function withEbusyRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const delays = opts.delays ?? RETRY_DELAYS_MS;
  const sleep = opts.sleep ?? defaultSleep;
  const codes = opts.codes ?? RETRYABLE_CODES;

  let lastErr: unknown;
  // initial attempt + one retry per delay
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (!codes.has(errCode(e))) throw e; // non-lock error: don't retry
      if (attempt === delays.length) break; // exhausted
      await sleep(delays[attempt] ?? 0);
    }
  }
  throw lastErr;
}

export interface ReadResult {
  ok: boolean;
  bytes?: Uint8Array;
  /** metadata-only fallback when the file stays locked. */
  metadataOnly: boolean;
  byteLength: number;
  error?: string;
}

/**
 * Read a file with EBUSY/EPERM retry; on persistent lock, return metadata-only
 * fallback (size from stat) instead of throwing. `readImpl`/`statImpl` injectable.
 */
export async function readFileWithRetry(
  readImpl: () => Promise<Uint8Array>,
  statImpl: () => Promise<{ size: number }>,
  opts: RetryOptions = {},
): Promise<ReadResult> {
  try {
    const bytes = await withEbusyRetry(readImpl, opts);
    return { ok: true, bytes, metadataOnly: false, byteLength: bytes.length };
  } catch (e) {
    let byteLength = 0;
    try {
      byteLength = (await statImpl()).size;
    } catch {
      /* stat may also fail on a locked file */
    }
    return { ok: false, metadataOnly: true, byteLength, error: errCode(e) || String(e) };
  }
}

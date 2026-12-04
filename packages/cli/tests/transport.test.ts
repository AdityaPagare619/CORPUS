// Remote transport: endpoint normalization, Bearer auth, timeout, FIFO drain,
// and real ingest POST with offline-queue fallback. No network is touched.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NormalizedItemSchema } from '@corpus/contracts';
import {
  enqueue,
  readQueue,
  flushQueue,
  postItem,
  healthCheck,
  normalizeIngestEndpoint,
  normalizeQueuedPayload,
  ingestFile,
  type FetchLike,
} from '../src/index.js';

let home: string;
let queueFile: string;
let stateFile: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'corpus-transport-'));
  queueFile = join(home, 'queue.jsonl');
  stateFile = join(home, 'state.json');
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

interface Call { url: string; init: RequestInit }
function recorder(response: () => Response): { calls: Call[]; fetchImpl: FetchLike } {
  const calls: Call[] = [];
  return {
    calls,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return response();
    },
  };
}

describe('endpoint normalization', () => {
  it('accepts project URL, /functions/v1, full endpoint and /rest/v1', () => {
    expect(normalizeIngestEndpoint('https://x.supabase.co')).toBe('https://x.supabase.co/functions/v1/ingest');
    expect(normalizeIngestEndpoint('https://x.supabase.co/')).toBe('https://x.supabase.co/functions/v1/ingest');
    expect(normalizeIngestEndpoint('https://x.supabase.co/functions/v1')).toBe('https://x.supabase.co/functions/v1/ingest');
    expect(normalizeIngestEndpoint('https://x.supabase.co/functions/v1/ingest')).toBe('https://x.supabase.co/functions/v1/ingest');
    expect(normalizeIngestEndpoint('https://x.supabase.co/rest/v1')).toBe('https://x.supabase.co/functions/v1/ingest');
    expect(normalizeIngestEndpoint('https://custom.dev/ingest')).toBe('https://custom.dev/ingest');
    expect(normalizeIngestEndpoint('  ')).toBe('');
  });
});

describe('postItem', () => {
  it('POSTs JSON to the ingest endpoint with Bearer auth', async () => {
    const rec = recorder(() => new Response('{"ok":true}', { status: 200 }));
    const item = { kind: 'py', title: 'a.py', text: 'x=1' };
    const res = await postItem('https://x.supabase.co', 'cpk_test_token', item, { fetchImpl: rec.fetchImpl });
    // existing fields unchanged; parsed JSON body is now returned alongside them
    expect(res).toEqual({ ok: true, status: 200, body: { ok: true } });
    expect(rec.calls).toHaveLength(1);
    expect(rec.calls[0]!.url).toBe('https://x.supabase.co/functions/v1/ingest');
    expect(rec.calls[0]!.init.method).toBe('POST');
    expect((rec.calls[0]!.init.headers as Record<string, string>)['authorization']).toBe('Bearer cpk_test_token');
    expect((rec.calls[0]!.init.headers as Record<string, string>)['x-client-info']).toBe('corpus-cli');
    expect(rec.calls[0]!.init.body).toBe(JSON.stringify(item));
  });

  it('reports non-2xx without throwing and never leaks the token', async () => {
    const rec = recorder(() => new Response('nope', { status: 401 }));
    const res = await postItem('https://x.supabase.co', 'cpk_secret_value', { a: 1 }, { fetchImpl: rec.fetchImpl });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
    expect(String(res.error)).not.toContain('cpk_secret_value');
  });

  it('network failure -> ok:false status 0', async () => {
    const res = await postItem('https://x.supabase.co', undefined, { a: 1 }, {
      fetchImpl: async () => { throw new TypeError('fetch failed'); },
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(0);
    expect(res.error).toContain('fetch failed');
  });

  it('honours the AbortController timeout', async () => {
    const res = await postItem('https://x.supabase.co', undefined, { a: 1 }, {
      timeoutMs: 5,
      fetchImpl: (_url, init) => new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      }),
    });
    expect(res.ok).toBe(false);
    expect(res.error).toBe('timeout');
  });
});

describe('healthCheck', () => {
  it('GETs <ingest>?health=1', async () => {
    const rec = recorder(() => new Response('{"ok":true}', { status: 200 }));
    const res = await healthCheck('https://x.supabase.co/functions/v1', 'cpk_x', { fetchImpl: rec.fetchImpl });
    expect(res.ok).toBe(true);
    expect(rec.calls[0]!.url).toBe('https://x.supabase.co/functions/v1/ingest?health=1');
    expect(rec.calls[0]!.init.method).toBe('GET');
  });
});

describe('flushQueue', () => {
  it('drains FIFO and empties the file on success', async () => {
    enqueue({ n: 1 }, { file: queueFile, ts: 1 });
    enqueue({ n: 2 }, { file: queueFile, ts: 2 });
    const rec = recorder(() => new Response('{"ok":true}', { status: 200 }));
    const res = await flushQueue({ url: 'https://x.supabase.co', token: 'cpk_t', fetchImpl: rec.fetchImpl }, queueFile);
    expect(res).toEqual({ processed: 2, remaining: 0 });
    expect(readQueue(queueFile)).toEqual([]);
    expect(rec.calls.map((c) => (JSON.parse(String(c.init.body)) as { n: number }).n)).toEqual([1, 2]);
  });

  it('stops on failure and keeps the failed entry plus the tail', async () => {
    enqueue({ n: 1 }, { file: queueFile, ts: 1 });
    enqueue({ n: 2 }, { file: queueFile, ts: 2 });
    let call = 0;
    const fetchImpl: FetchLike = async () => (++call === 1 ? new Response('ok', { status: 200 }) : new Response('down', { status: 503 }));
    const res = await flushQueue({ url: 'https://x.supabase.co', fetchImpl }, queueFile);
    expect(res.processed).toBe(1);
    expect(res.remaining).toBe(1);
    expect((readQueue(queueFile)[0]!.payload as { n: number }).n).toBe(2);
  });

  it('normalizes shell-hook payloads into a strict, idempotent NormalizedItem', async () => {
    // Exactly what corpus-sh.sh / corpus-sh.ps1 append (bare line, extra ts).
    const hookLine = {
      kind: 'log', title: 'shell', text: 'hive -e "select 1"\nFAILED',
      source: 'shell', evidence: 'none',
      meta: { exitCode: 1, redactionsCount: 0, capturedAtUnix: 1700000000 },
      ts: 1700000000,
    };
    const normalized = normalizeQueuedPayload(hookLine) as Record<string, unknown>;
    expect(normalized['ts']).toBeUndefined();
    expect(typeof normalized['idemKey']).toBe('string');
    expect(() => NormalizedItemSchema.parse(normalized)).not.toThrow();
    // Replaying the same payload derives the same key (idempotent drain).
    expect(normalizeQueuedPayload(hookLine)).toEqual(normalized);

    enqueue(hookLine, { file: queueFile });
    const rec = recorder(() => new Response('{"ok":true}', { status: 200 }));
    const res = await flushQueue({ url: 'https://x.supabase.co', fetchImpl: rec.fetchImpl }, queueFile);
    expect(res.processed).toBe(1);
    const posted = JSON.parse(String(rec.calls[0]!.init.body)) as Record<string, unknown>;
    expect(posted['ts']).toBeUndefined();
    expect(() => NormalizedItemSchema.parse(posted)).not.toThrow();
  });
});

describe('ingestFile remote-first', () => {
  it('remote success -> sent, queue stays empty', async () => {
    const p = join(home, 'a.py');
    writeFileSync(p, 'x = 1\n', 'utf8');
    const rec = recorder(() => new Response('{"ok":true}', { status: 200 }));
    const r = await ingestFile(p, {
      source: 'watch',
      state: {},
      stateFile,
      queueFile,
      remote: { url: 'https://x.supabase.co', token: 'cpk_t', fetchImpl: rec.fetchImpl },
    });
    expect(r.sent).toBe(true);
    expect(r.queued).toBe(false);
    expect(readQueue(queueFile)).toEqual([]);
    expect(rec.calls).toHaveLength(1);
    const body = JSON.parse(String(rec.calls[0]!.init.body)) as { kind: string; source: string };
    expect(body.kind).toBe('py');
    expect(body.source).toBe('watch');
  });

  it('remote failure -> queued as offline spool', async () => {
    const p = join(home, 'b.sql');
    writeFileSync(p, 'SELECT 1;\n', 'utf8');
    const r = await ingestFile(p, {
      source: 'watch',
      state: {},
      stateFile,
      queueFile,
      remote: { url: 'https://x.supabase.co', fetchImpl: async () => new Response('down', { status: 503 }) },
    });
    expect(r.sent).toBe(false);
    expect(r.queued).toBe(true);
    expect(readQueue(queueFile)).toHaveLength(1);
  });
});

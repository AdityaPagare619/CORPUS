import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NormalizedItemSchema } from '@corpus/contracts';
import {
  computeEditDelta,
  deterministicIdemKey,
  enqueue,
  readQueue,
  drainQueue,
  queueDepth,
  clearQueue,
  withEbusyRetry,
  readFileWithRetry,
  RETRY_DELAYS_MS,
  ingestFile,
  buildChokidarOptions,
  AWAIT_WRITE_FINISH_STABILITY_MS,
  AWAIT_WRITE_FINISH_POLL_MS,
  isIgnoredPath,
  isAllowlisted,
  isTooLarge,
  shouldWatch,
  MAX_FILE_BYTES,
  sha256Bytes,
} from '../src/index.js';

let home: string;
let queueFile: string;
let stateFile: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'corpus-test-'));
  queueFile = join(home, 'queue.jsonl');
  stateFile = join(home, 'state.json');
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

// --------------------------------------------------------------------------
describe('offline queue ~/.corpus/queue.jsonl FIFO + deterministic idem', () => {
  it('appends FIFO + reads back in insertion order', () => {
    enqueue({ n: 1 }, { file: queueFile, ts: 1 });
    enqueue({ n: 2 }, { file: queueFile, ts: 2 });
    enqueue({ n: 3 }, { file: queueFile, ts: 3 });
    const q = readQueue(queueFile);
    expect(q.map((e) => (e.payload as { n: number }).n)).toEqual([1, 2, 3]);
    expect(queueDepth(queueFile)).toBe(3);
  });

  it('deterministic idemKey: same content -> same key', () => {
    expect(deterministicIdemKey(['a', 'b'])).toBe(deterministicIdemKey(['a', 'b']));
    expect(deterministicIdemKey(['a', 'b'])).not.toBe(deterministicIdemKey(['a', 'c']));
    const e1 = enqueue({ x: 1 }, { file: queueFile });
    clearQueue(queueFile);
    const e2 = enqueue({ x: 1 }, { file: queueFile });
    expect(e1.idemKey).toBe(e2.idemKey);
  });

  it('drainQueue processes FIFO + empties', async () => {
    enqueue({ n: 1 }, { file: queueFile });
    enqueue({ n: 2 }, { file: queueFile });
    enqueue({ n: 3 }, { file: queueFile });
    const seen: number[] = [];
    const res = await drainQueue((e) => { seen.push((e.payload as { n: number }).n); }, queueFile);
    expect(seen).toEqual([1, 2, 3]);
    expect(res.processed).toBe(3);
    expect(queueDepth(queueFile)).toBe(0);
  });

  it('tolerates shell-hook bare lines (no payload) + wraps deterministically', () => {
    writeFileSync(queueFile, JSON.stringify({ kind: 'log', title: 'shell', text: 'x', source: 'shell', evidence: 'proof' }) + '\n', 'utf8');
    const q = readQueue(queueFile);
    expect(q).toHaveLength(1);
    expect(q[0]!.idemKey).toBeTruthy();
    expect((q[0]!.payload as { kind: string }).kind).toBe('log');
  });

  it('30s flush constant', async () => {
    const { QUEUE_FLUSH_MS } = await import('../src/index.js');
    expect(QUEUE_FLUSH_MS).toBe(30000);
  });
});

// --------------------------------------------------------------------------
describe('editDelta linesAdded/linesRemoved/secondsSincePrev', () => {
  it('first sight: all lines added, no secondsSincePrev', () => {
    const d = computeEditDelta({ nextText: 'a\nb\nc', nowMs: 1000 });
    expect(d).toEqual({ linesAdded: 3, linesRemoved: 0 });
  });

  it('computes added/removed vs previous', () => {
    const d = computeEditDelta({ prevText: 'a\nb\nc', nextText: 'a\nX\nc\nd', nowMs: 5000, prevMs: 2000 });
    expect(d.linesRemoved).toBe(1); // 'b' removed
    expect(d.linesAdded).toBe(2); // 'X','d' added
    expect(d.secondsSincePrev).toBe(3); // (5000-2000)/1000
  });

  it('no change -> 0/0', () => {
    const d = computeEditDelta({ prevText: 'a\nb', nextText: 'a\nb', nowMs: 9, prevMs: 1 });
    expect(d.linesAdded).toBe(0);
    expect(d.linesRemoved).toBe(0);
  });
});

// --------------------------------------------------------------------------
describe('Windows EBUSY/EPERM 300/900/2000 + metadata fallback', () => {
  it('RETRY_DELAYS_MS = [300,900,2000]', () => {
    expect([...RETRY_DELAYS_MS]).toEqual([300, 900, 2000]);
  });

  it('retries EBUSY with 300/900/2000 then succeeds', async () => {
    let attempts = 0;
    const sleeps: number[] = [];
    const result = await withEbusyRetry(
      async () => {
        attempts++;
        if (attempts < 4) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        return 'ok';
      },
      { sleep: async (ms) => { sleeps.push(ms); } },
    );
    expect(result).toBe('ok');
    expect(attempts).toBe(4);
    expect(sleeps).toEqual([300, 900, 2000]);
  });

  it('EPERM retried too', async () => {
    let attempts = 0;
    const result = await withEbusyRetry(async () => { attempts++; if (attempts < 2) throw Object.assign(new Error('perm'), { code: 'EPERM' }); return 1; }, { sleep: async () => {} });
    expect(result).toBe(1);
    expect(attempts).toBe(2);
  });

  it('non-lock error not retried', async () => {
    let attempts = 0;
    await expect(withEbusyRetry(async () => { attempts++; throw Object.assign(new Error('nope'), { code: 'ENOENT' }); }, { sleep: async () => {} })).rejects.toThrow('nope');
    expect(attempts).toBe(1);
  });

  it('exhausted retries -> reject', async () => {
    let attempts = 0;
    await expect(withEbusyRetry(async () => { attempts++; throw Object.assign(new Error('busy'), { code: 'EBUSY' }); }, { sleep: async () => {} })).rejects.toThrow('busy');
    expect(attempts).toBe(4); // 1 + 3 retries
  });

  it('readFileWithRetry -> metadata-only fallback on persistent lock', async () => {
    const res = await readFileWithRetry(
      async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); },
      async () => ({ size: 123 }),
      { sleep: async () => {} },
    );
    expect(res.ok).toBe(false);
    expect(res.metadataOnly).toBe(true);
    expect(res.byteLength).toBe(123);
  });
});

// --------------------------------------------------------------------------
describe('ingestFile: sha256 skip + editDelta + EBUSY + queue', () => {
  const file = () => join(home, 'a.py');

  it('emits schema-valid item + editDelta + queues', async () => {
    const p = file();
    writeFileSync(p, 'x=1\ny=2', 'utf8');
    const r = await ingestFile(p, { source: 'watch', now: 1000, queueFile, stateFile, state: {} });
    expect(() => NormalizedItemSchema.parse(r.item)).not.toThrow();
    expect(r.item.kind).toBe('py');
    expect(r.item.meta.editDelta).toMatchObject({ linesAdded: 2, linesRemoved: 0 });
    expect(queueDepth(queueFile)).toBe(1);
  });

  it('sha256 skip: unchanged content -> skipped, no re-queue', async () => {
    const p = file();
    writeFileSync(p, 'x=1', 'utf8');
    const state = {};
    const r1 = await ingestFile(p, { source: 'watch', now: 1000, queueFile, stateFile, state, noQueue: true });
    expect(r1.skipped).toBe(false);
    // re-ingest same bytes with persisted state (hash matches)
    const r2 = await ingestFile(p, { source: 'watch', now: 2000, queueFile, stateFile, state });
    expect(r2.skipped).toBe(true);
  });

  it('editDelta secondsSincePrev from prior mtime', async () => {
    const p = file();
    writeFileSync(p, 'a', 'utf8');
    const state = {};
    await ingestFile(p, { source: 'watch', now: 1000, queueFile, stateFile, state, noQueue: true });
    writeFileSync(p, 'a\nb', 'utf8');
    const r = await ingestFile(p, { source: 'watch', now: 4000, queueFile, stateFile, state, noQueue: true });
    const d = r.item.meta.editDelta!;
    expect(d.linesAdded).toBe(1);
    expect(d.secondsSincePrev).toBe(3);
  });

  it('EBUSY persistent -> metadata-only schema-valid, no crash', async () => {
    const p = file();
    const r = await ingestFile(p, {
      source: 'watch',
      queueFile,
      stateFile,
      state: {},
      readImpl: async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); },
      statImpl: async () => ({ size: 10 }),
      noQueue: true,
    });
    expect(r.metadataOnly).toBe(true);
    expect(() => NormalizedItemSchema.parse(r.item)).not.toThrow();
    expect((r.item.meta as Record<string, unknown>)['metadataOnly']).toBe(true);
  });
});

// --------------------------------------------------------------------------
describe('watcher: awaitWriteFinish 1200/200 + allowlist ignore + 10MB', () => {
  it('awaitWriteFinish stabilityThreshold 1200 / pollInterval 200', () => {
    const opts = buildChokidarOptions('/x');
    expect(opts.awaitWriteFinish).toEqual({ stabilityThreshold: AWAIT_WRITE_FINISH_STABILITY_MS, pollInterval: AWAIT_WRITE_FINISH_POLL_MS });
    expect(opts.awaitWriteFinish.stabilityThreshold).toBe(1200);
    expect(opts.awaitWriteFinish.pollInterval).toBe(200);
  });

  it('ignore dirs .git node_modules __pycache__ .venv dist', () => {
    expect(isIgnoredPath('/repo/.git/config')).toBe(true);
    expect(isIgnoredPath('/repo/node_modules/x/index.js')).toBe(true);
    expect(isIgnoredPath('/repo/__pycache__/a.pyc')).toBe(true);
    expect(isIgnoredPath('/repo/.venv/lib/x')).toBe(true);
    expect(isIgnoredPath('/repo/dist/out.js')).toBe(true);
    expect(isIgnoredPath('/repo/src/a.py')).toBe(false);
  });

  it('ignore .env* tmp swp ~ crdownload', () => {
    expect(isIgnoredPath('/repo/.env')).toBe(true);
    expect(isIgnoredPath('/repo/.env.local')).toBe(true);
    expect(isIgnoredPath('/repo/a.tmp')).toBe(true);
    expect(isIgnoredPath('/repo/a.swp')).toBe(true);
    expect(isIgnoredPath('/repo/a.txt~')).toBe(true);
    expect(isIgnoredPath('/repo/a.crdownload')).toBe(true);
  });

  it('allowlist known extensions', () => {
    expect(isAllowlisted('a.py')).toBe(true);
    expect(isAllowlisted('a.ipynb')).toBe(true);
    expect(isAllowlisted('a.sql')).toBe(true);
    expect(isAllowlisted('a.bin')).toBe(false);
    expect(isAllowlisted('noext')).toBe(false);
  });

  it('>10MB skipped', () => {
    expect(MAX_FILE_BYTES).toBe(10 * 1024 * 1024);
    expect(isTooLarge(MAX_FILE_BYTES + 1)).toBe(true);
    expect(isTooLarge(MAX_FILE_BYTES)).toBe(false);
    expect(shouldWatch('/x/a.py', MAX_FILE_BYTES + 1)).toBe(false);
  });
});

// --------------------------------------------------------------------------
describe('sha256', () => {
  it('sha256Bytes stable', () => {
    expect(sha256Bytes(new TextEncoder().encode('hello'))).toBe(sha256Bytes(new TextEncoder().encode('hello')));
    expect(sha256Bytes(new TextEncoder().encode('hello'))).not.toBe(sha256Bytes(new TextEncoder().encode('world')));
  });
});

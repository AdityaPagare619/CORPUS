// Bugfix 1.16-1.19 (macro-block-a): idemKey on direct POST + queue replay,
// per-file terminal line, 401/403/offline diagnostics, sanitized metadata-only
// originPath, `~`-prefixed temp files ignored. No network is touched.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NormalizedItemSchema } from '@corpus/contracts';
import {
  ingestFile,
  readQueue,
  flushQueue,
  sanitizeOrigin,
  formatIngestSuccess,
  isIgnoredPath,
  shouldWatch,
  type FetchLike,
} from '../src/index.js';

let home: string;
let queueFile: string;
let stateFile: string;
let prevCorpusHome: string | undefined;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'corpus-report-'));
  queueFile = join(home, 'queue.jsonl');
  stateFile = join(home, 'state.json');
  // keep appendLog writes inside the temp dir
  prevCorpusHome = process.env['CORPUS_HOME'];
  process.env['CORPUS_HOME'] = home;
});
afterEach(() => {
  if (prevCorpusHome === undefined) delete process.env['CORPUS_HOME'];
  else process.env['CORPUS_HOME'] = prevCorpusHome;
  rmSync(home, { recursive: true, force: true });
});

// Built at runtime so no secret-shaped literal lives in the tree.
const FAKE_OPENAI_KEY = ['sk', 'a'.repeat(24)].join('-');
const FAKE_TOKEN = ['cpk', 'unit', 'not', 'real', '0123456789'].join('_');
const URL = 'https://x.supabase.co';
const NINE_OH_FIVE = new Date(2026, 9, 31, 9, 5, 0).getTime(); // local 09:05

/** Shape returned by supabase/functions/ingest on success (index.ts ~L251-268). */
function ingestBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ok: true,
    service: 'corpus-ingest',
    userId: '00000000-0000-4000-8000-000000000001',
    day: '2026-10-31',
    tz: 'Asia/Kolkata',
    artifact: {
      id: '00000000-0000-4000-8000-0000000000a2',
      engineId: 'art_py_lab4_v2',
      lineageKey: 'py:lab4',
      version: 2,
      contentHash: 'abc123',
    },
    redactionsCount: 1,
    events: { appended: 2, emitted: 2, embedded: 0, kinds: ['touch', 'file'] },
    conceptLinks: [
      { conceptSlug: 'window-functions', conceptId: '00000000-0000-4000-8000-0000000000c1', confidence: 0.82, method: 'rule' },
      { conceptSlug: 'hive-partitioning', conceptId: '00000000-0000-4000-8000-0000000000c2', confidence: 0.41, method: 'rule' },
    ],
    conceptsRebuilt: ['window-functions'],
    stickies: 0,
    pipelineRun: { stage: 'ingest', ok: true, n_in: 1, n_out: 2, ms: 41 },
    ...overrides,
  };
}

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
const json = (body: unknown, status = 200) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const respond = (body: unknown, status: number): FetchLike => async () => json(body, status)();
const postedBody = (c: Call) => JSON.parse(String(c.init.body)) as Record<string, unknown>;

// --------------------------------------------------------------------------
describe('1.17 idemKey rides on the direct POST and the queued payload', () => {
  it('posted idemKey === queued idemKey === replayed idemKey', async () => {
    const p = join(home, 'lab4.py');
    writeFileSync(p, 'import pandas as pd\nx = 1\n', 'utf8');

    // direct send
    const ok = recorder(json(ingestBody()));
    const sent = await ingestFile(p, { source: 'watch', state: {}, stateFile, queueFile, now: NINE_OH_FIVE, remote: { url: URL, token: FAKE_TOKEN, fetchImpl: ok.fetchImpl } });
    expect(sent.sent).toBe(true);
    const direct = postedBody(ok.calls[0]!);
    expect(typeof direct['idemKey']).toBe('string');
    expect((direct['idemKey'] as string).length).toBeGreaterThan(0);
    expect(direct['idemKey']).toBe(sent.idemKey);
    expect(sent.item.idemKey).toBe(sent.idemKey);
    expect(() => NormalizedItemSchema.parse(direct)).not.toThrow();

    // same file content, backend down -> queued with the SAME key
    const down = recorder(() => new Response('down', { status: 503 }));
    const queued = await ingestFile(p, { source: 'watch', state: {}, stateFile, queueFile, now: NINE_OH_FIVE, remote: { url: URL, token: FAKE_TOKEN, fetchImpl: down.fetchImpl } });
    expect(queued.queued).toBe(true);
    expect(postedBody(down.calls[0]!)['idemKey']).toBe(direct['idemKey']);
    const q = readQueue(queueFile);
    expect(q).toHaveLength(1);
    expect(q[0]!.idemKey).toBe(direct['idemKey']);
    expect((q[0]!.payload as Record<string, unknown>)['idemKey']).toBe(direct['idemKey']);

    // replay drains with the same key (server ON CONFLICT (user_id, idem_key) DO NOTHING)
    const replay = recorder(json(ingestBody()));
    const res = await flushQueue({ url: URL, token: FAKE_TOKEN, fetchImpl: replay.fetchImpl }, queueFile);
    expect(res).toEqual({ processed: 1, remaining: 0 });
    expect(postedBody(replay.calls[0]!)['idemKey']).toBe(direct['idemKey']);
  });

  it('offline-only (no remote) queue entry also carries idemKey in its payload', async () => {
    const p = join(home, 'q.sql');
    writeFileSync(p, 'SELECT 1;\n', 'utf8');
    const r = await ingestFile(p, { source: 'watch', state: {}, stateFile, queueFile, now: NINE_OH_FIVE });
    const q = readQueue(queueFile);
    expect(q[0]!.idemKey).toBe(r.idemKey);
    expect((q[0]!.payload as Record<string, unknown>)['idemKey']).toBe(r.idemKey);
    expect(r.report?.level).toBe('info');
    expect(r.report?.line).toBe('[09:05] … q.sql -> queued (no ingest url configured; run `corpus init --url <url> --token <token>`)');
  });
});

// --------------------------------------------------------------------------
describe('1.18 success line from the ingest response', () => {
  it('prints [HH:MM] ✓ <file> -> <concept> (v<n> · <status> · <k> secrets redacted)', async () => {
    const p = join(home, 'lab4_final2.py');
    writeFileSync(p, `import pandas as pd\nkey = "${FAKE_OPENAI_KEY}"\n`, 'utf8');
    const rec = recorder(json(ingestBody()));
    const r = await ingestFile(p, { source: 'watch', state: {}, stateFile, queueFile, now: NINE_OH_FIVE, remote: { url: URL, token: FAKE_TOKEN, fetchImpl: rec.fetchImpl } });

    // 3. the real redaction count survives the watcher's own pass
    expect(r.item.meta.redactionsCount).toBe(1);
    expect(r.item.text).not.toContain(FAKE_OPENAI_KEY);
    // server sends no honesty status -> item evidence ('claimed' from the py parser)
    expect(r.item.evidence).toBe('claimed');
    expect(r.report).toEqual({
      level: 'success',
      line: '[09:05] ✓ lab4_final2.py -> window-functions (v2 · claimed · 1 secrets redacted)',
    });
    expect(r.report!.line).not.toContain(FAKE_TOKEN);
    expect(readQueue(queueFile)).toEqual([]);
  });

  it('prefers concept title and server honesty status when present', async () => {
    const p = join(home, 'lab5.py');
    writeFileSync(p, 'print(1)\n', 'utf8');
    const body = ingestBody({
      status: 'owned',
      redactionsCount: 0,
      artifact: { id: 'a', engineId: 'e', lineageKey: 'py:lab5', version: 7, contentHash: 'h' },
      conceptLinks: [
        { conceptSlug: 'hive-partitioning', title: 'Hive Partitioning', confidence: 0.4, method: 'rule' },
        { conceptSlug: 'window-functions', title: 'Window Functions', confidence: 0.9, method: 'rule' },
      ],
    });
    const r = await ingestFile(p, { source: 'watch', state: {}, stateFile, queueFile, now: NINE_OH_FIVE, remote: { url: URL, fetchImpl: recorder(json(body)).fetchImpl } });
    expect(r.report!.line).toBe('[09:05] ✓ lab5.py -> Window Functions (v7 · owned · 0 secrets redacted)');
  });

  it('evidence fallback: proof -> verified, claimed -> claimed, none -> saved', () => {
    const item = (evidence: 'none' | 'claimed' | 'proof') =>
      NormalizedItemSchema.parse({ kind: 'log', title: 'hive', text: '', evidence, source: 'watch', meta: { redactionsCount: 2 } });
    const body = ingestBody({ redactionsCount: 2 });
    expect(formatIngestSuccess({ file: 'run.log', item: item('proof'), body, now: NINE_OH_FIVE }))
      .toBe('[09:05] ✓ run.log -> window-functions (v2 · verified · 2 secrets redacted)');
    expect(formatIngestSuccess({ file: 'run.log', item: item('claimed'), body, now: NINE_OH_FIVE })).toContain('· claimed ·');
    expect(formatIngestSuccess({ file: 'run.log', item: item('none'), body, now: NINE_OH_FIVE })).toContain('· saved ·');
  });

  it('unmapped + touch-only reply (artifact null) falls back to the local redaction count', async () => {
    const p = join(home, 'notes.md');
    writeFileSync(p, `# notes\n${FAKE_OPENAI_KEY}\n`, 'utf8');
    const body = ingestBody({ artifact: null, redactionsCount: 0, conceptLinks: [] });
    const r = await ingestFile(p, { source: 'watch', state: {}, stateFile, queueFile, now: NINE_OH_FIVE, remote: { url: URL, fetchImpl: recorder(json(body)).fetchImpl } });
    expect(r.item.meta.redactionsCount).toBe(1);
    expect(r.item.evidence).toBe('claimed');
    expect(r.report!.line).toBe('[09:05] ✓ notes.md -> unmapped (v? · claimed · 1 secrets redacted)');
  });
});

// --------------------------------------------------------------------------
describe('1.18 failure diagnostics: 401 / 403 / offline, always queued, never the token', () => {
  async function failWith(fetchImpl: FetchLike, name = 'lab4.py') {
    const p = join(home, name);
    writeFileSync(p, 'x = 1\n', 'utf8');
    return ingestFile(p, { source: 'watch', state: {}, stateFile, queueFile, now: NINE_OH_FIVE, remote: { url: URL, token: FAKE_TOKEN, fetchImpl } });
  }

  it('401 -> token invalid/expired, re-run corpus init, queued', async () => {
    // even if the server echoed the token, it must not reach the terminal
    const r = await failWith(respond({ ok: false, error: `invalid token ${FAKE_TOKEN}` }, 401));
    expect(r.queued).toBe(true);
    expect(r.report).toEqual({
      level: 'error',
      line: '[09:05] ✗ lab4.py -> ingest rejected (401): token invalid or expired, re-run `corpus init --url <url> --token <new token>` · queued for retry',
    });
    expect(readQueue(queueFile)).toHaveLength(1);
  });

  it('403 -> token lacks write scope, queued', async () => {
    const r = await failWith(respond({ ok: false, error: 'forbidden' }, 403));
    expect(r.queued).toBe(true);
    expect(r.report!.level).toBe('error');
    expect(r.report!.line).toBe(
      '[09:05] ✗ lab4.py -> ingest rejected (403): token lacks write scope, issue a token with write scope and re-run `corpus init` · queued for retry',
    );
  });

  it('network failure (status 0) -> offline, queued for retry', async () => {
    const r = await failWith(async () => { throw new TypeError('fetch failed'); });
    expect(r.queued).toBe(true);
    expect(r.report!.line).toBe('[09:05] ✗ lab4.py -> offline (fetch failed) · queued for retry');
  });

  it('other HTTP errors show the server error, scrubbed of the token', async () => {
    const r = await failWith(respond({ ok: false, error: `boom ${FAKE_TOKEN}` }, 500));
    expect(r.report!.line).toBe('[09:05] ✗ lab4.py -> ingest failed (HTTP 500: boom [REDACTED:token]) · queued for retry');
  });

  it('no diagnostic line ever contains the token', async () => {
    for (const status of [400, 401, 403, 500, 503]) {
      const r = await failWith(respond({ ok: false, error: `echo ${FAKE_TOKEN}` }, status), `f${status}.py`);
      expect(r.report!.line).not.toContain(FAKE_TOKEN);
      expect(r.report!.line).toContain('queued for retry');
    }
  });
});

// --------------------------------------------------------------------------
describe('1.16 metadata-only originPath is sanitized like the normal path', () => {
  const locked = {
    readImpl: async (): Promise<Uint8Array> => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); },
    statImpl: async () => ({ size: 42 }),
    retry: { sleep: async () => {} },
  };

  it('Windows drive path with spaces under C:\\Users\\<name> -> no Users/<name> segment', async () => {
    const r = await ingestFile('C:\\Users\\Jane Doe\\Downloads\\CDAC labs\\lab 4.py', { source: 'watch', state: {}, stateFile, queueFile, noQueue: true, ...locked });
    expect(r.metadataOnly).toBe(true);
    expect(r.item.originPath).toBe('Downloads/CDAC labs/lab 4.py');
    expect(r.item.originPath).not.toMatch(/(^|\/)users\/[^/]+\//i);
    expect(r.item.originPath).not.toContain('\\');
    expect(() => NormalizedItemSchema.parse(r.item)).not.toThrow();
  });

  it('lower-cased c:\\users\\<name>\\ is stripped too', async () => {
    const r = await ingestFile('c:\\users\\jane\\work\\a.sql', { source: 'watch', state: {}, stateFile, queueFile, noQueue: true, ...locked });
    expect(r.item.originPath).toBe('work/a.sql');
  });

  it('normal and metadata-only paths produce the same originPath for the same file', async () => {
    const p = join(home, 'same file.py');
    writeFileSync(p, 'x = 1\n', 'utf8');
    const normal = await ingestFile(p, { source: 'watch', state: {}, stateFile, queueFile, noQueue: true });
    const meta = await ingestFile(p, { source: 'watch', state: {}, stateFile, queueFile, noQueue: true, ...locked });
    expect(normal.metadataOnly).toBe(false);
    expect(meta.metadataOnly).toBe(true);
    expect(meta.item.originPath).toBe(normal.item.originPath);
    expect(meta.item.originPath).toBe(sanitizeOrigin(p));
    expect(meta.item.originPath).not.toMatch(/(^|\/)users\/[^/]+\//i);
    expect(meta.item.originPath!.endsWith('same file.py')).toBe(true);
  });

  it('sanitizeOrigin: other drives keep the path minus the drive; POSIX home stripped', () => {
    // engine normalizePath strips the drive letter, keeps spaces
    expect(sanitizeOrigin('D:\\labs\\week 2\\a.py')).toBe('/labs/week 2/a.py');
    expect(sanitizeOrigin('/home/runner/work/x.ipynb')).toBe('work/x.ipynb');
    expect(sanitizeOrigin('/Users/jane/Desktop/x.md')).toBe('Desktop/x.md');
  });
});

// --------------------------------------------------------------------------
describe('1.19 `~`-prefixed temp files are ignored', () => {
  it('ignores ~$notes.md and ~lab4.py, keeps other rules', () => {
    expect(isIgnoredPath('C:\\labs\\~$notes.md')).toBe(true);
    expect(isIgnoredPath('/repo/src/~lab4.py')).toBe(true);
    expect(shouldWatch('/repo/src/~lab4.py', 10)).toBe(false);
    expect(shouldWatch('/repo/~$notes.md', 10)).toBe(false);
    // `~` elsewhere in the name is fine; existing rules unchanged
    expect(isIgnoredPath('/repo/src/lab~4.py')).toBe(false);
    expect(shouldWatch('/repo/src/lab4.py', 10)).toBe(true);
    expect(isIgnoredPath('/repo/a.txt~')).toBe(true);
    expect(isIgnoredPath('/repo/.env.local')).toBe(true);
  });
});

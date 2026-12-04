import { describe, expect, it } from 'vitest';
import { NormalizedItemSchema } from '@corpus/contracts';
import { parseFileBuffer, parseUrlClip, MAX_TEXT_CHARS } from '../src/index.js';

const enc = new TextEncoder();
const bytes = (s: string) => enc.encode(s);

const FAKE_OPENAI_KEY = 'sk-test1234567890abcdefghijklmnopqrstuv'; // not a real key
const FAKE_AWS_KEY = 'AKIA' + 'IOSFODNN7EXAMPLE'; // canonical AWS doc example, not real

describe('parseFileBuffer — schema safety', () => {
  it('every output validates against NormalizedItemSchema', async () => {
    const item = await parseFileBuffer({ filename: 'x.py', bytes: bytes('print(1)'), source: 'watch' });
    expect(() => NormalizedItemSchema.parse(item)).not.toThrow();
    expect(item.kind).toBe('py');
    expect(item.meta.redactionsCount).toBe(0);
  });

  it('no `system` source is ever emitted', async () => {
    const item = await parseFileBuffer({ filename: 'a.md', bytes: bytes('# hi'), source: 'manual' });
    expect(['watch', 'shell', 'drop', 'upload', 'clip', 'mcp', 'manual']).toContain(item.source);
    expect(item.source).not.toBe('system');
  });

  it('no invented kinds; extras use other + meta.displayKind', async () => {
    const pdf = await parseFileBuffer({ filename: 'doc.pdf', bytes: bytes('%PDF-1.4 ...'), source: 'upload' });
    expect(pdf.kind).toBe('other');
    expect((pdf.meta as Record<string, unknown>)['displayKind']).toBe('pdf');
    const java = await parseFileBuffer({ filename: 'Main.java', bytes: bytes('class Main {}'), source: 'watch' });
    expect(java.kind).toBe('other');
    expect((java.meta as Record<string, unknown>)['displayKind']).toBe('java');
  });
});

describe('redaction + 16k', () => {
  it('redacts a fake API key and counts redactionsCount', async () => {
    const src = `const key = "${FAKE_OPENAI_KEY}";\nprint(key)`;
    const item = await parseFileBuffer({ filename: 'a.py', bytes: bytes(src), source: 'watch' });
    expect(item.text).not.toContain(FAKE_OPENAI_KEY);
    expect(item.text).toContain('[REDACTED:');
    expect(item.meta.redactionsCount).toBeGreaterThan(0);
  });

  it('redacts fake AWS keys too', async () => {
    const item = await parseFileBuffer({ filename: 'a.txt', bytes: bytes(`aws_key=${FAKE_AWS_KEY}`), source: 'watch' });
    expect(item.text).not.toContain(FAKE_AWS_KEY);
    expect(item.meta.redactionsCount).toBeGreaterThan(0);
  });

  it('caps text at 16k chars', async () => {
    const big = 'a'.repeat(MAX_TEXT_CHARS + 5000);
    const item = await parseFileBuffer({ filename: 'big.txt', bytes: bytes(big), source: 'watch' });
    expect(item.text.length).toBeLessThanOrEqual(MAX_TEXT_CHARS);
  });

  it('secrets beyond the 16k boundary are still redacted (redact-then-cap)', async () => {
    const pad = 'a'.repeat(MAX_TEXT_CHARS + 10);
    const item = await parseFileBuffer({ filename: 'a.py', bytes: bytes(pad + FAKE_OPENAI_KEY), source: 'watch' });
    expect(item.text).not.toContain(FAKE_OPENAI_KEY);
    expect(item.meta.redactionsCount).toBeGreaterThan(0);
  });
});

describe('ipynb', () => {
  const nb = (cells: unknown[]) => JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells });

  it('kind ipynb; safe headings/code/imports; executedCells; proof if executed', async () => {
    const item = await parseFileBuffer({
      filename: 'lab.ipynb',
      bytes: bytes(
        nb([
          { cell_type: 'markdown', metadata: {}, source: ['# Title\n', '## Sub'] },
          { cell_type: 'code', metadata: {}, execution_count: 1, source: ['import numpy as np\n', 'np.arange(3)'], outputs: [{ output_type: 'stream', name: 'stdout', text: ['ok'] }] },
        ]),
      ),
      source: 'watch',
    });
    expect(item.kind).toBe('ipynb');
    expect(item.evidence).toBe('proof');
    expect(item.meta.executedCells).toBe(1);
    expect(item.meta.imports).toContain('numpy');
    expect(item.text).toContain('Title');
    expect(() => NormalizedItemSchema.parse(item)).not.toThrow();
  });

  it('unexecuted notebook -> claimed', async () => {
    const item = await parseFileBuffer({
      filename: 'lab.ipynb',
      bytes: bytes(nb([{ cell_type: 'code', metadata: {}, execution_count: null, source: ['x=1'], outputs: [] }])),
      source: 'watch',
    });
    expect(item.evidence).toBe('claimed');
    expect(item.meta.executedCells).toBe(0);
  });

  it('captures final error ename/evalue', async () => {
    const item = await parseFileBuffer({
      filename: 'lab.ipynb',
      bytes: bytes(
        nb([
          { cell_type: 'code', metadata: {}, execution_count: 1, source: ['1/0'], outputs: [{ output_type: 'error', ename: 'ZeroDivisionError', evalue: 'division by zero', traceback: [] }] },
        ]),
      ),
      source: 'watch',
    });
    const fe = (item.meta as Record<string, unknown>)['finalError'] as { ename: string; evalue: string };
    expect(fe.ename).toBe('ZeroDivisionError');
    expect(fe.evalue).toBe('division by zero');
  });

  it('malformed notebook -> safe ipynb item, no throw', async () => {
    const item = await parseFileBuffer({ filename: 'broken.ipynb', bytes: bytes('{not json'), source: 'watch' });
    expect(item.kind).toBe('ipynb');
    expect(() => NormalizedItemSchema.parse(item)).not.toThrow();
    expect(item.meta.executedCells).toBe(0);
  });
});

describe('sql', () => {
  it('kind sql evidence none; statements/clauses/tables', async () => {
    const sql = `SELECT a, b FROM users u JOIN orders o ON u.id = o.uid WHERE u.age > 18 GROUP BY a, b;\nINSERT INTO log VALUES (1);`;
    const item = await parseFileBuffer({ filename: 'q.sql', bytes: bytes(sql), source: 'watch' });
    expect(item.kind).toBe('sql');
    expect(item.evidence).toBe('none');
    const m = item.meta as Record<string, unknown>;
    expect(m['statementCount']).toBe(2);
    expect(m['tables']).toEqual(expect.arrayContaining(['users', 'orders', 'log']));
    expect(m['clauses']).toEqual(expect.arrayContaining(['SELECT', 'FROM', 'JOIN', 'WHERE', 'GROUP BY', 'INSERT INTO']));
  });

  it('.hql -> kind sql', async () => {
    const item = await parseFileBuffer({ filename: 'q.hql', bytes: bytes('SELECT * FROM t'), source: 'watch' });
    expect(item.kind).toBe('sql');
  });
});

describe('code kinds', () => {
  it('py imports/functions/classes', async () => {
    const item = await parseFileBuffer({ filename: 'm.py', bytes: bytes('import os\nfrom a.b import c\n\ndef f(): pass\nclass K: pass'), source: 'watch' });
    expect(item.kind).toBe('py');
    expect(item.meta.imports).toEqual(expect.arrayContaining(['os', 'a.b']));
    expect((item.meta as Record<string, unknown>)['functions']).toContain('f');
    expect((item.meta as Record<string, unknown>)['classes']).toContain('K');
  });

  it('sh -> kind sh', async () => {
    const item = await parseFileBuffer({ filename: 'run.sh', bytes: bytes('#!/bin/sh\necho hi'), source: 'watch' });
    expect(item.kind).toBe('sh');
  });

  it('java -> other + displayKind java, imports/classes', async () => {
    const item = await parseFileBuffer({ filename: 'Main.java', bytes: bytes('import java.util.List;\npublic class Main { void go() {} }'), source: 'watch' });
    expect(item.kind).toBe('other');
    expect((item.meta as Record<string, unknown>)['displayKind']).toBe('java');
    expect(item.meta.imports).toContain('java.util.List');
    expect((item.meta as Record<string, unknown>)['classes']).toContain('Main');
  });

  it('R -> other', async () => {
    const item = await parseFileBuffer({ filename: 'a.R', bytes: bytes('library(ggplot2)\nf <- function(x) x'), source: 'watch' });
    expect(item.kind).toBe('other');
    expect(item.meta.imports).toContain('ggplot2');
    expect((item.meta as Record<string, unknown>)['functions']).toContain('f');
  });

  it('md -> kind md', async () => {
    const item = await parseFileBuffer({ filename: 'README.md', bytes: bytes('# Title\ntext'), source: 'watch' });
    expect(item.kind).toBe('md');
  });

  it('json -> kind json', async () => {
    const item = await parseFileBuffer({ filename: 'data.json', bytes: bytes('{"a":1}'), source: 'watch' });
    expect(item.kind).toBe('json');
    expect((item.meta as Record<string, unknown>)['jsonValid']).toBe(true);
  });

  it('malformed json -> kind json, jsonValid false, no throw', async () => {
    const item = await parseFileBuffer({ filename: 'data.json', bytes: bytes('{bad'), source: 'watch' });
    expect(item.kind).toBe('json');
    expect((item.meta as Record<string, unknown>)['jsonValid']).toBe(false);
    expect(() => NormalizedItemSchema.parse(item)).not.toThrow();
  });
});

describe('terminal / log', () => {
  it('kind log; exit 0 -> proof', async () => {
    const item = await parseFileBuffer({ filename: 'run.log', bytes: bytes('$ python train.py\nok\nexit code: 0'), source: 'shell' });
    expect(item.kind).toBe('log');
    expect(item.evidence).toBe('proof');
    expect((item.meta as Record<string, unknown>)['commands']).toContain('python');
  });

  it('nonzero + no fatal -> none', async () => {
    const item = await parseFileBuffer({ filename: 'run.log', bytes: bytes('$ make\nexit code: 2'), source: 'shell' });
    expect(item.kind).toBe('log');
    expect(item.evidence).toBe('none');
  });

  it('fatal -> none + errorSignature', async () => {
    const item = await parseFileBuffer({ filename: 'run.log', bytes: bytes('$ java App\nfatal: something broke'), source: 'shell' });
    expect(item.evidence).toBe('none');
    expect((item.meta as Record<string, unknown>)['errorSignature']).toBeTruthy();
  });

  it('surfaces known commands hdfs/hive/spark-submit/mysql/psql/kafka/javac/git/docker/awk', async () => {
    const cmds = 'hdfs dfs\nhive -e\nspark-submit x\npython y\nmysql\npsql\nkafka-topics\njavac A.java\njava A\ngit status\ndocker ps\nawk {}';
    const item = await parseFileBuffer({ filename: 't.log', bytes: bytes(cmds), source: 'shell' });
    const commands = (item.meta as Record<string, unknown>)['commands'] as string[];
    for (const c of ['hdfs', 'hive', 'spark-submit', 'python', 'mysql', 'psql', 'kafka-topics', 'javac', 'java', 'git', 'docker', 'awk']) {
      expect(commands).toContain(c);
    }
  });
});

describe('csv', () => {
  const csv = `name,age,score,active\nalice,30,9.5,true\nbob,25,8.1,false\n"carol, jr",,7,true\n`;

  it('kind csv; header/rowcount/dtypes/first20; no raw rows; proof', async () => {
    const item = await parseFileBuffer({ filename: 'data.csv', bytes: bytes(csv), source: 'watch' });
    expect(item.kind).toBe('csv');
    expect(item.evidence).toBe('proof');
    const m = item.meta as Record<string, unknown>;
    expect(m['header']).toEqual(['name', 'age', 'score', 'active']);
    expect(m['rowCount']).toBe(3);
    const dtypes = m['dtypes'] as Array<{ name: string; dtype: string }>;
    expect(dtypes.find((d) => d.name === 'age')?.dtype).toBe('integer');
    expect(dtypes.find((d) => d.name === 'score')?.dtype).toBe('float');
    expect(dtypes.find((d) => d.name === 'active')?.dtype).toBe('boolean');
    expect(dtypes.find((d) => d.name === 'name')?.dtype).toBe('string');
    // no raw rows leaked
    expect(item.text).not.toContain('alice');
    expect(item.text).not.toContain('bob');
    expect(item.text).not.toContain('carol');
    expect(m['noRawRows']).toBe(true);
  });

  it('handles quoted commas + embedded newlines', async () => {
    const tricky = `a,b\n"x,y","line1\nline2"\n`;
    const item = await parseFileBuffer({ filename: 't.csv', bytes: bytes(tricky), source: 'watch' });
    expect((item.meta as Record<string, unknown>)['rowCount']).toBe(1);
    expect(item.text).not.toContain('line1');
  });
});

describe('pdf / image / binary', () => {
  it('pdf -> other+pdf, metadata fallback, no OCR, no throw', async () => {
    const item = await parseFileBuffer({ filename: 'doc.pdf', bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 1, 2]), source: 'upload' });
    expect(item.kind).toBe('other');
    expect((item.meta as Record<string, unknown>)['displayKind']).toBe('pdf');
    expect(() => NormalizedItemSchema.parse(item)).not.toThrow();
  });

  it('pdf optional injected extractor', async () => {
    const item = await parseFileBuffer({
      filename: 'doc.pdf',
      bytes: new Uint8Array([1, 2, 3]),
      source: 'upload',
      pdfTextExtractor: () => 'Page one text\fPage two text',
    });
    expect(item.text).toContain('Page one text');
    expect((item.meta as Record<string, unknown>)['extractedText']).toBe(true);
  });

  it('image -> other+image claimed', async () => {
    const item = await parseFileBuffer({ filename: 'pic.png', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]), source: 'watch' });
    expect(item.kind).toBe('other');
    expect((item.meta as Record<string, unknown>)['displayKind']).toBe('image');
    expect(item.evidence).toBe('claimed');
  });

  it('unknown binary -> other+binary claimed', async () => {
    const bin = new Uint8Array(64);
    for (let i = 0; i < 64; i++) bin[i] = i % 2 === 0 ? 0 : 255;
    const item = await parseFileBuffer({ filename: 'blob.bin', bytes: bin, source: 'watch', isBinary: () => true });
    expect(item.kind).toBe('other');
    expect((item.meta as Record<string, unknown>)['displayKind']).toBe('binary');
    expect(item.evidence).toBe('claimed');
  });
});

describe('editDelta + manualConceptSlug', () => {
  it('attaches meta.editDelta {linesAdded,linesRemoved,secondsSincePrev}', async () => {
    const item = await parseFileBuffer({
      filename: 'a.py',
      bytes: bytes('x=1'),
      source: 'watch',
      editDelta: { linesAdded: 3, linesRemoved: 1, secondsSincePrev: 2 },
      manualConceptSlug: 'my-concept',
    });
    expect(item.meta.editDelta).toEqual({ linesAdded: 3, linesRemoved: 1, secondsSincePrev: 2 });
    expect(item.manualConceptSlug).toBe('my-concept');
  });
});

describe('parseUrlClip', () => {
  it('malformed URL -> safe schema-valid item, no throw, no raw URL in text', () => {
    const item = parseUrlClip({ url: 'ht!tp://not a url::::', text: 'clipped body' });
    expect(() => NormalizedItemSchema.parse(item)).not.toThrow();
    expect(item.kind).toBe('other');
    expect(item.text).not.toContain('ht!tp://not a url::::');
    expect(item.text).toBe('clipped body');
  });

  it('youtube -> other+video', () => {
    const item = parseUrlClip({ url: 'https://www.youtube.com/watch?v=abc', watchMinutes: 12 });
    expect(item.kind).toBe('other');
    expect((item.meta as Record<string, unknown>)['displayKind']).toBe('video');
    expect((item.meta as Record<string, unknown>)['urlClass']).toBe('youtube');
    expect(item.meta.watchMinutes).toBe(12);
  });

  it('classifies colab/kaggle/github/docs/other', () => {
    expect((parseUrlClip({ url: 'https://colab.research.google.com/drive/1' }).meta as Record<string, unknown>)['urlClass']).toBe('colab');
    expect((parseUrlClip({ url: 'https://www.kaggle.com/x/y' }).meta as Record<string, unknown>)['urlClass']).toBe('kaggle');
    expect((parseUrlClip({ url: 'https://github.com/a/b' }).meta as Record<string, unknown>)['urlClass']).toBe('github');
    expect((parseUrlClip({ url: 'https://docs.python.org/3/' }).meta as Record<string, unknown>)['urlClass']).toBe('docs');
    expect((parseUrlClip({ url: 'https://example.com/x' }).meta as Record<string, unknown>)['urlClass']).toBe('other');
  });

  it('capturedAt -> meta.capturedAt; source default clip; other+url', () => {
    const item = parseUrlClip({ url: 'https://example.com', capturedAt: '2026-12-02T00:00:00Z' });
    expect(item.source).toBe('clip');
    expect((item.meta as Record<string, unknown>)['capturedAt']).toBe('2026-12-02T00:00:00Z');
    expect((item.meta as Record<string, unknown>)['displayKind']).toBe('url');
  });

  it('redacts secrets in clipped text + 16k', () => {
    const item = parseUrlClip({ url: 'https://example.com', text: `token ${FAKE_OPENAI_KEY}` });
    expect(item.text).not.toContain(FAKE_OPENAI_KEY);
    expect(item.meta.redactionsCount).toBeGreaterThan(0);
  });
});

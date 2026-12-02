// Lean unit tests for normalize.ts (Wave 2, tasks 2.1–2.3). Example/edge
// fixtures only — the PBT suite (P1–P3, P2 normalization properties) lives in
// engine.pbt.test.ts and is not duplicated here.
import { describe, expect, it } from 'vitest';
import {
  InvariantError,
  contentHash,
  deriveLineageKey,
  ingest,
  normalizePath,
  redact,
  resolveLineage,
} from '../../src/normalize';
import { sha256Hex } from '../../src/sha256';
import type { NormalizedItem, SilverArtifact } from '@corpus/contracts';

const NOW = new Date('2026-03-10T09:00:00Z');
const CTX = { userId: 'user-1', now: NOW };

function makeItem(overrides: Partial<NormalizedItem> = {}): NormalizedItem {
  return {
    kind: 'py',
    title: 'lab4',
    text: 'print("hi")',
    meta: {},
    evidence: 'none',
    events: [],
    source: 'drop',
    ...overrides,
  };
}

function makeArtifact(overrides: Partial<SilverArtifact> = {}): SilverArtifact {
  return {
    id: 'art_x',
    userId: CTX.userId,
    lineageKey: 'py:lab4',
    version: 1,
    contentHash: 'a'.repeat(64),
    kind: 'py',
    title: 'lab4',
    originPath: 'labs/lab4.py',
    excerpt: 'print("hi")',
    meta: {},
    firstSeen: NOW,
    lastTouched: NOW,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Task 2.1 — Redactor
// ---------------------------------------------------------------------------

describe('redact', () => {
  it('redacts planted secrets of every family', () => {
    const gho = 'gho_' + 'A'.repeat(36);
    const pat = 'github_pat_' + 'B'.repeat(30);
    const sk = 'sk-' + 'C'.repeat(28);
    const gemini = 'AIza' + 'D'.repeat(32);
    const text = [
      `token=${gho}`,
      `pat=${pat}`,
      `key=${sk}`,
      `gem=${gemini}`,
      'AKIAIOSFODNN7EXAMPLE',
      'Authorization: Bearer abc.def-ghi',
    ].join('\n');
    const { text: out, redactionsCount } = redact(text);
    expect(out).not.toContain(gho);
    expect(out).not.toContain(pat);
    expect(out).not.toContain(sk);
    expect(out).not.toContain(gemini);
    expect(out).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(out).toContain('[REDACTED:github]');
    expect(out).toContain('[REDACTED:openai]');
    expect(out).toContain('[REDACTED:gemini]');
    expect(out).toContain('[REDACTED:aws_key]');
    expect(out).toContain('[REDACTED:bearer]');
    expect(redactionsCount).toBeGreaterThanOrEqual(6);
  });

  it('redacts env assignments: export, plain, $NAME=, quoted/unquoted', () => {
    const text = [
      'export MY_PASSWORD=hunter2',
      'DB_TOKEN=abc123',
      '$OPENAI_SECRET=s3cr3t',
      'API_KEY="quoted secret value"',
      "SESSION_KEY='single quoted'",
    ].join('\n');
    const { text: out, redactionsCount } = redact(text);
    expect(out).toContain('export MY_PASSWORD=[REDACTED:env_secret]');
    expect(out).toContain('DB_TOKEN=[REDACTED:env_secret]');
    expect(out).toContain('$OPENAI_SECRET=[REDACTED:env_secret]');
    expect(out).toContain('API_KEY=[REDACTED:env_secret]');
    expect(out).toContain('SESSION_KEY=[REDACTED:env_secret]');
    expect(out).not.toContain('hunter2');
    expect(out).not.toContain('s3cr3t');
    expect(redactionsCount).toBe(5);
  });

  it('is idempotent with a stable count', () => {
    const text = 'export TOKEN=supersecret\ngithub gho_' + 'E'.repeat(36);
    const first = redact(text);
    const second = redact(first.text);
    expect(second.text).toBe(first.text);
    expect(second.redactionsCount).toBe(first.redactionsCount);
  });

  it('returns no-secret text unchanged with redactionsCount 0', () => {
    const text = 'def lab4():\n    return 42\n';
    const res = redact(text);
    expect(res.text).toBe(text);
    expect(res.redactionsCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task 2.2 — normalizePath
// ---------------------------------------------------------------------------

describe('normalizePath', () => {
  it('maps a Windows path and its POSIX twin to the same origin path', () => {
    const win = normalizePath('C:\\Users\\lenovo\\labs\\lab4.py');
    const posix = normalizePath('/home/lenovo/labs/lab4.py');
    expect(win).toBe('labs/lab4.py');
    expect(posix).toBe('labs/lab4.py');
  });

  it('strips drive letters, /C/Users variants, and duplicate slashes', () => {
    expect(normalizePath('C:/work//notes.md')).toBe('/work/notes.md');
    expect(normalizePath('/C/Users/me/lab4.py')).toBe('lab4.py');
    expect(normalizePath('C:\\Users\\me\\\\lab4.py')).toBe('lab4.py');
  });
});

// ---------------------------------------------------------------------------
// Task 2.3 — contentHash, deriveLineageKey, resolveLineage, ingest
// ---------------------------------------------------------------------------

describe('contentHash', () => {
  it('hashes kind + newline + redacted text', () => {
    expect(contentHash('py', 'print(1)')).toBe(sha256Hex('py\nprint(1)'));
  });

  it('items differing only in secret values hash identically', () => {
    const a = redact('token=gho_' + 'F'.repeat(36)).text;
    const b = redact('token=gho_' + 'G'.repeat(36)).text;
    expect(a).toBe(b);
    expect(contentHash('md', a)).toBe(contentHash('md', b));
  });
});

describe('deriveLineageKey', () => {
  it('collapses lab4.py, lab4_final2.py, "lab4 final", lab4-copy1 to py:lab4', () => {
    expect(deriveLineageKey('py', 'labs/lab4.py')).toBe('py:lab4');
    expect(deriveLineageKey('py', 'C:\\Users\\me\\labs\\lab4_final2.py')).toBe('py:lab4');
    expect(deriveLineageKey('py', 'lab4 final')).toBe('py:lab4');
    expect(deriveLineageKey('py', 'lab4-copy1')).toBe('py:lab4');
    expect(deriveLineageKey('py', 'labs/lab4_v3.py')).toBe('py:lab4');
  });
});

describe('resolveLineage', () => {
  it('equal latest hash → keeps version and emits exactly one touch event', () => {
    const text = 'print("v1")';
    const hash = contentHash('py', text);
    const existing = [makeArtifact({ contentHash: hash })];
    const res = resolveLineage(existing, makeItem({ text }), CTX);
    expect(res.reason).toBe('touch');
    expect(res.artifact).toBeNull();
    expect(res.version).toBe(1);
    expect(res.events).toHaveLength(1);
    expect(res.events[0]!.kind).toBe('touch');
    expect(res.events[0]!.artifactId).toBe('art_x');
  });

  it('new hash → version + 1 with prior versions preserved', () => {
    const v1 = makeArtifact({ version: 1, contentHash: contentHash('py', 'a') });
    const v2 = makeArtifact({ id: 'art_y', version: 2, contentHash: contentHash('py', 'b') });
    const res = resolveLineage([v1, v2], makeItem({ text: 'c' }), CTX);
    expect(res.reason).toBe('new-version');
    expect(res.version).toBe(3);
    expect(res.artifact).not.toBeNull();
    // Prior versions untouched.
    expect(res.artifact!.lineageKey).toBe('py:lab4');
  });

  it('metadata-only trace creates no version and emits evidence none touch', () => {
    const res = resolveLineage([makeArtifact()], makeItem({ text: '   ' }), CTX);
    expect(res.reason).toBe('metadata-only');
    expect(res.artifact).toBeNull();
    expect(res.events).toHaveLength(1);
    expect(res.events[0]!.evidence).toBe('none');
    expect(res.events[0]!.artifactId).toBe('art_x');
  });

  it('throws InvariantError naming the lineage on non-contiguous versions', () => {
    const v1 = makeArtifact({ version: 1 });
    const v3 = makeArtifact({ id: 'art_z', version: 3 });
    expect(() => resolveLineage([v1, v3], makeItem(), CTX)).toThrow(InvariantError);
    expect(() => resolveLineage([v1, v3], makeItem(), CTX)).toThrow(/py:lab4/);
  });
});

describe('ingest', () => {
  it('admits one artifact per idem_key and converts duplicates to no-op touches', () => {
    const first = ingest([], makeItem({ text: 'x', idemKey: 'idem-1' }), CTX);
    expect(first.resolution.reason).toBe('new-version');
    expect(first.artifacts).toHaveLength(1);
    const admitted = first.artifacts[0]!;

    const dup = ingest(first.artifacts, makeItem({ text: 'x-EDITED', idemKey: 'idem-1' }), CTX);
    expect(dup.resolution.reason).toBe('duplicate-idem');
    expect(dup.artifacts).toHaveLength(1);
    expect(dup.events).toHaveLength(1);
    expect(dup.events[0]!.artifactId).toBe(admitted.id);
    expect(dup.events[0]!.evidence).toBe('none');
  });

  it('ingesting identical content twice yields one artifact + one touch', () => {
    const a = ingest([], makeItem({ text: 'same', originPath: 'labs/lab4.py' }), CTX);
    const b = ingest(a.artifacts, makeItem({ text: 'same', originPath: 'labs/lab4.py' }), CTX);
    expect(b.resolution.reason).toBe('touch');
    expect(b.artifacts).toHaveLength(1);
    expect(b.events).toHaveLength(1);
  });

  it('chains lab4.py and lab4_final2.py into one lineage at versions 1..2', () => {
    const a = ingest([], makeItem({ title: 'lab4', originPath: 'C:\\labs\\lab4.py', text: 'v1' }), CTX);
    const b = ingest(
      a.artifacts,
      makeItem({ title: 'lab4 final2', originPath: '/home/me/labs/lab4_final2.py', text: 'v2' }),
      CTX,
    );
    expect(b.artifacts).toHaveLength(2);
    expect(b.artifacts.map((x) => x.version).sort()).toEqual([1, 2]);
    expect(new Set(b.artifacts.map((x) => x.lineageKey))).toEqual(new Set(['py:lab4']));
    expect(b.resolution.reason).toBe('new-version');
  });
});

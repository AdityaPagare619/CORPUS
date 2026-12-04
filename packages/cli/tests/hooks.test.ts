import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { installShellHook } from '../src/index.js';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('shell hooks corpus-sh.sh / corpus-sh.ps1', () => {
  const shippedSh = join(pkgRoot, 'hooks', 'corpus-sh.sh');
  const shippedPs1 = join(pkgRoot, 'hooks', 'corpus-sh.ps1');

  it('shipped hook files exist', () => {
    expect(existsSync(shippedSh)).toBe(true);
    expect(existsSync(shippedPs1)).toBe(true);
  });

  it('no Node, no network/curl', () => {
    for (const f of [shippedSh, shippedPs1]) {
      const body = readFileSync(f, 'utf8').toLowerCase();
      expect(body).not.toContain('node ');
      expect(body).not.toMatch(/\bnode\b/);
      expect(body).not.toContain('curl');
      expect(body).not.toMatch(/\bwget\b/); // hook itself doesn't fetch; 'wget' appears only in allowlist
      // allowlisted commands don't imply hook uses network; assert hook performs no http
      expect(body).not.toMatch(/https?:\/\//);
    }
  });

  it('runs in background', () => {
    const sh = readFileSync(shippedSh, 'utf8');
    const ps1 = readFileSync(shippedPs1, 'utf8');
    expect(sh).toMatch(/&\s*$/m); // background `&`
    expect(ps1).toContain('Start-Job');
  });

  it('has allowlist', () => {
    const sh = readFileSync(shippedSh, 'utf8');
    const ps1 = readFileSync(shippedPs1, 'utf8');
    expect(sh).toContain('corpus_allowlist');
    expect(sh).toContain('spark-submit');
    expect(ps1).toContain('CorpusAllowlist');
    expect(ps1).toContain('spark-submit');
  });

  it('strips secrets', () => {
    const sh = readFileSync(shippedSh, 'utf8');
    const ps1 = readFileSync(shippedPs1, 'utf8');
    for (const body of [sh, ps1]) {
      expect(body).toMatch(/REDACTED/);
      expect(body).toMatch(/PASSWORD\|TOKEN\|KEY\|SECRET|PASSWORD.*TOKEN.*KEY.*SECRET/);
      expect(body).toMatch(/sk-\[A-Za-z0-9_-\]\{20,\}/);
      expect(body).toMatch(/AKIA/);
    }
  });

  it('appends to ~/.corpus/queue.jsonl', () => {
    const sh = readFileSync(shippedSh, 'utf8');
    const ps1 = readFileSync(shippedPs1, 'utf8');
    expect(sh).toContain('queue.jsonl');
    expect(ps1).toContain('queue.jsonl');
  });

  describe('installShellHook', () => {
    let dest: string;
    afterEach(() => { if (dest) rmSync(dest, { recursive: true, force: true }); });
    it('installs both hooks', () => {
      dest = mkdtempSync(join(tmpdir(), 'corpus-hooks-'));
      const res = installShellHook(dest);
      expect(existsSync(join(dest, 'corpus-sh.sh'))).toBe(true);
      expect(existsSync(join(dest, 'corpus-sh.ps1'))).toBe(true);
      expect(res.installed.length).toBe(2);
    });
  });
});

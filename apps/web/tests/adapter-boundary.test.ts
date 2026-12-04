// adapter-boundary.test.ts - structural guarantees for the CorpusPort boundary.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(__dirname, '..', 'src');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

const files = walk(SRC);
const read = (f: string) => readFileSync(f, 'utf8');

// The full CorpusPort surface that every adapter must implement.
const REQUIRED_PORT_METHODS = [
  'ingestItem', 'closeDay', 'addSticky', 'updateStickyStatus', 'generateVerifyQuestion', 'submitVerify',
  'overrideConceptLink', 'markArtifactAsRun', 'callMcpTool', 'listMcpTokens', 'createMcpToken', 'revokeMcpToken',
  'exportContextPack', 'resetSandbox', 'subscribeRealtime',
] as const;

describe('adapter boundary', () => {
  it('only SupabasePort.ts imports @supabase/supabase-js', () => {
    const offenders = files.filter((f) => /@supabase\/supabase-js/.test(read(f)) && !f.endsWith('SupabasePort.ts'));
    expect(offenders).toEqual([]);
  });

  it('SupabasePort uses VITE anon/publishable key, never service role', () => {
    const supa = read(join(SRC, 'ports', 'SupabasePort.ts'));
    expect(supa).toMatch(/VITE_SUPABASE_URL/);
    expect(supa).toMatch(/VITE_SUPABASE_ANON_KEY|VITE_SUPABASE_PUBLISHABLE_KEY/);
    expect(supa).not.toMatch(/SERVICE_ROLE/i);
    expect(supa).not.toMatch(/service_role/);
  });

  it('no direct Supabase client usage outside SupabasePort', () => {
    const offenders = files.filter((f) => !f.endsWith('SupabasePort.ts') && /\bcreateClient\b|\.from\(['"]\w+['"]\)\.(insert|update|delete|upsert)/.test(read(f)));
    // app code must go through CorpusPort; engine is pure
    const appOffenders = offenders.filter((f) => !/SupabasePort\.ts$/.test(f));
    expect(appOffenders).toEqual([]);
  });

  it('no WASM execution', () => {
    const offenders = files.filter((f) => /WebAssembly|\.wasm|instantiateStreaming/.test(read(f)));
    expect(offenders).toEqual([]);
  });

  it('canonical six MCP tools; no old names', () => {
    const all = files.map(read).join('\n');
    for (const name of ['corpus_today', 'corpus_search', 'corpus_concept', 'corpus_stuck', 'corpus_log', 'corpus_sticky']) {
      expect(all).toContain(name);
    }
    // old / removed names must not appear
    for (const old of ['corpus_get_context', 'corpus_get_timeline', 'corpus_get_stuck', 'corpus_get_', 'corpus_getContext', 'corpus_getTimeline']) {
      expect(all).not.toContain(old);
    }
  });

  it('CorpusPort declares the full method surface', () => {
    const port = read(join(SRC, 'ports', 'CorpusPort.ts'));
    for (const m of REQUIRED_PORT_METHODS) expect(port).toContain(m);
  });

  it('DemoPort and SupabasePort implement CorpusPort', () => {
    const demo = read(join(SRC, 'ports', 'DemoPort.ts'));
    const supa = read(join(SRC, 'ports', 'SupabasePort.ts'));
    expect(demo).toMatch(/implements CorpusPort/);
    expect(supa).toMatch(/implements CorpusPort/);
    for (const m of REQUIRED_PORT_METHODS) {
      expect(demo, `DemoPort.${m}`).toContain(m);
      expect(supa, `SupabasePort.${m}`).toContain(m);
    }
  });

  it('engine remains pure: app never mutates a snapshot in place', () => {
    // DemoPort always rebuilds arrays; no direct field push on persisted contracts
    const demo = read(join(SRC, 'ports', 'DemoPort.ts'));
    expect(demo).not.toMatch(/artifact\.versions\.push/);
  });
});

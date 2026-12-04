import { describe, it, expect, beforeEach } from 'vitest';
import { DemoPort } from '../src/ports/DemoPort';
import { SEED_CONCEPT_COUNT } from '../src/data/seed';
import { todayKey } from '../src/lib/time';

// minimal localStorage shim for node
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  };
});

describe('DemoPort (real engine + seed 77 + demo events IST)', () => {
  it('seeds 77 concepts and a non-empty append-only Bronze ledger', async () => {
    const port = new DemoPort();
    await port.whenReady();
    const snap = await port.snapshot();
    expect(snap.concepts.length).toBe(SEED_CONCEPT_COUNT);
    expect(snap.concepts.length).toBe(77);
    expect(snap.events.length).toBeGreaterThan(0);
    expect(snap.health.mode).toBe('demo');
    expect(snap.tz).toBe('Asia/Kolkata');
    expect(snap.dayKey).toBe(todayKey());
  });

  it('produces a dynamic day mindmap (not hardcoded Today)', async () => {
    const port = new DemoPort();
    await port.whenReady();
    const mm = await port.getDayMindmap();
    expect(mm.dayKey).toBe(todayKey());
    expect(Array.isArray(mm.concepts)).toBe(true);
  });

  it('exposes SCD-2 getConceptStateAsOf + projectFreshness', async () => {
    const port = new DemoPort();
    await port.whenReady();
    const s = await port.getConceptStateAsOf('bigdata.hive.bucket', Date.now());
    expect(s.conceptId).toBe('bigdata.hive.bucket');
    expect(['none', 'ghost', 'borrowed', 'owned']).toContain(s.status);
    const f = await port.projectFreshness('bigdata.hive.bucket', 5);
    expect(f.R).toBeGreaterThanOrEqual(0);
    expect(f.R).toBeLessThanOrEqual(1);
  });

  it('canonical six MCP tools only; rejects old names', async () => {
    const port = new DemoPort();
    await port.whenReady();
    const ok = await port.callMcpTool({ tool: 'corpus_today', args: {} });
    expect(ok.ok).toBe(true);
    const bad = await port.callMcpTool({ tool: 'corpus_get_context' as never, args: {} });
    expect(bad.ok).toBe(false);
  });

  it('verify -> owned reinforcement is honest', async () => {
    const port = new DemoPort();
    await port.whenReady();
    const q = await port.generateVerifyQuestion('bigdata.hive.bucket');
    expect(q).not.toBeNull();
    const res = await port.submitVerify({ conceptId: 'bigdata.hive.bucket', answerIndex: q!.answerIndex });
    expect(res.correct).toBe(true);
  });

  it('resetSandbox restores a clean seeded sandbox', async () => {
    const port = new DemoPort();
    await port.whenReady();
    await port.addSticky({ body: 'temp', kind: 'todo' });
    await port.resetSandbox();
    const snap = await port.snapshot();
    expect(snap.concepts.length).toBe(77);
  });
});

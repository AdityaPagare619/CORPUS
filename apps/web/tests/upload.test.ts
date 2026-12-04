import { describe, it, expect, beforeEach } from 'vitest';
import { DemoPort } from '../src/ports/DemoPort';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
    removeItem: (k) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  };
});

const NORMALIZED = {
  kind: 'sql' as const,
  title: 'hive_partitioning.hql',
  text: 'SELECT * FROM t PARTITIONED BY (dt);',
  evidence: 'none' as const,
  source: 'upload' as const,
  originPath: 'hive_partitioning.hql',
  meta: {},
  events: [],
};

describe('upload ingest contract (root-cause regression)', () => {
  it('returns a resolved artifact for a brand-new upload', async () => {
    const port = new DemoPort();
    const res = await port.ingestItem({ item: NORMALIZED });
    expect(res.artifact).not.toBeNull();
    expect(res.artifact!.kind).toBe('sql');
    expect(res.artifact!.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('repeat upload of identical content is an idempotent touch, NOT a rejected null', async () => {
    const port = new DemoPort();
    const first = await port.ingestItem({ item: NORMALIZED });
    const before = (await port.snapshot()).artifacts.length;
    const second = await port.ingestItem({ item: NORMALIZED });
    const after = (await port.snapshot()).artifacts.length;
    expect(second.artifact).not.toBeNull();
    expect(second.artifact!.id).toBe(first.artifact!.id);
    expect(second.artifact!.contentHash).toBe(first.artifact!.contentHash);
    expect(after).toBe(before); // no new version for identical bytes
    expect(second.emitted.length).toBeGreaterThan(0); // but a touch is recorded honestly
  });

  it('manual concept override links the uploaded artifact to a real syllabus concept', async () => {
    const port = new DemoPort();
    const concept = (await port.snapshot()).concepts.find((c) => c.slug.includes('hive')) ?? (await port.snapshot()).concepts[0]!;
    const res = await port.ingestItem({ item: NORMALIZED, manualConceptSlug: concept.slug });
    const snap = await port.snapshot();
    expect(snap.conceptLinks.some((l) => l.artifactId === res.artifact!.id && l.conceptId === concept.slug)).toBe(true);
  });

  it('seeds 77 syllabus concepts (not a truncated subset)', async () => {
    const port = new DemoPort();
    const snap = await port.snapshot();
    expect(snap.concepts.length).toBe(77);
    expect(new Set(snap.concepts.map((c) => c.module)).size).toBe(11);
  });
});

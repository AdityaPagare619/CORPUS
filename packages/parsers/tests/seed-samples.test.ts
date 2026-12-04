// 3 seed samples shipped in seed/samples must parse to schema-valid NormalizedItems.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NormalizedItemSchema } from '@corpus/contracts';
import { parseFileBuffer } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const seed = (name: string) => readFileSync(join(here, '..', '..', '..', 'seed', 'samples', name));

describe('seed samples (3)', () => {
  it('hdfs_session.txt (terminal) -> kind log, schema-valid', async () => {
    const item = await parseFileBuffer({ filename: 'hdfs_session.txt', bytes: seed('hdfs_session.txt'), source: 'shell' });
    expect(item.kind).toBe('log');
    expect(() => NormalizedItemSchema.parse(item)).not.toThrow();
    expect((item.meta as Record<string, unknown>)['commands']).toContain('hdfs');
  });

  it('hive_partitioning.hql -> kind sql, schema-valid', async () => {
    const item = await parseFileBuffer({ filename: 'hive_partitioning.hql', bytes: seed('hive_partitioning.hql'), source: 'watch' });
    expect(item.kind).toBe('sql');
    expect(item.evidence).toBe('none');
    expect(() => NormalizedItemSchema.parse(item)).not.toThrow();
  });

  it('lab4_window_functions.ipynb -> kind ipynb, schema-valid', async () => {
    const item = await parseFileBuffer({ filename: 'lab4_window_functions.ipynb', bytes: seed('lab4_window_functions.ipynb'), source: 'watch' });
    expect(item.kind).toBe('ipynb');
    expect(() => NormalizedItemSchema.parse(item)).not.toThrow();
  });
});

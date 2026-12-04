// esbuild bundle -> dist/corpus.mjs (ESM, node20+, chokidar external, zod + @corpus bundled).
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(here, '..');
const outfile = join(pkgRoot, 'dist', 'corpus.mjs');

mkdirSync(dirname(outfile), { recursive: true });

const { build } = await import('esbuild');
await build({
  entryPoints: [join(pkgRoot, 'src', 'cli-entry.ts')],
  outfile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: ['chokidar'],
  logLevel: 'info',
});
console.log(`built ${outfile}`);

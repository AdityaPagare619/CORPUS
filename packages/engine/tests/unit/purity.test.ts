/**
 * Purity guard — enforces that every file under packages/engine/src/
 * is a zero-IO pure-TS module.
 *
 * Checks for banned patterns that would import Node built-ins, the DOM,
 * fetch, or Supabase — none of which are allowed inside the pure engine core.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

// ---------------------------------------------------------------------------
// Locate packages/engine/src relative to this test file
// ---------------------------------------------------------------------------

const __filename = fileURLToPath(import.meta.url);
// tests/unit/purity.test.ts → ../../.. → packages/engine
const ENGINE_ROOT = resolve(__filename, '../../..');
const SRC_DIR = join(ENGINE_ROOT, 'src');

// ---------------------------------------------------------------------------
// Banned import patterns (compiled into regexes once)
// ---------------------------------------------------------------------------

interface BannedPattern {
  label: string;
  re: RegExp;
}

const BANNED: BannedPattern[] = [
  // node: protocol imports — `from 'node:anything'`
  { label: "node: protocol import", re: /from\s+['"]node:/g },
  // bare 'fs' module
  { label: "import from 'fs'", re: /from\s+['"]fs['"]/g },
  // bare 'path' module (not a path inside @corpus/*)
  { label: "import from 'path'", re: /from\s+['"]path['"]/g },
  // fetch usage (global or imported)
  { label: "import fetch / globalThis.fetch", re: /(?:\bimport\s+fetch\b|globalThis\.fetch)/g },
  // Supabase client imports
  { label: "import from 'supabase' or '@supabase/'", re: /from\s+['"](?:supabase|@supabase\/)/g },
  // DOM globals
  { label: "document. (DOM global)", re: /\bdocument\./g },
  { label: "window. (DOM global)", re: /\bwindow\./g },
];

// ---------------------------------------------------------------------------
// Collect all .ts files under src/
// ---------------------------------------------------------------------------

function walkTs(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...walkTs(full));
    } else if (entry.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

const srcFiles = walkTs(SRC_DIR);

// ---------------------------------------------------------------------------
// Guard: each file × each banned pattern
// ---------------------------------------------------------------------------

describe('packages/engine/src — purity guard', () => {
  it('src/ contains at least one TypeScript file', () => {
    expect(srcFiles.length).toBeGreaterThan(0);
  });

  for (const filePath of srcFiles) {
    const relativePath = filePath.replace(ENGINE_ROOT + '\\', '').replace(ENGINE_ROOT + '/', '');

    describe(relativePath, () => {
      const source = readFileSync(filePath, 'utf8');
      const lines = source.split('\n');

      for (const { label, re } of BANNED) {
        it(`must not contain: ${label}`, () => {
          // Reset lastIndex (global regexes are stateful).
          re.lastIndex = 0;
          const offendingLines: string[] = [];

          lines.forEach((line, idx) => {
            re.lastIndex = 0;
            if (re.test(line)) {
              offendingLines.push(`  line ${idx + 1}: ${line.trim()}`);
            }
          });

          if (offendingLines.length > 0) {
            throw new Error(
              `[purity] ${relativePath} violates "${label}":\n${offendingLines.join('\n')}`,
            );
          }
        });
      }
    });
  }
});

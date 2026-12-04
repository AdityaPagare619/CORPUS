// install-shell-hook: ship corpus-sh.sh / corpus-sh.ps1, install to ~/.corpus/hooks.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hooksDir } from './paths.js';

const HERE = dirname(fileURLToPath(import.meta.url));
// package root candidates (src/ in dev, dist/ in built, pkg root)
const CANDIDATE_HOOK_DIRS = [
  join(HERE, '..', 'hooks'),
  join(HERE, 'hooks'),
  join(HERE, '..', '..', 'hooks'),
];

function shippedHooksDir(): string | undefined {
  return CANDIDATE_HOOK_DIRS.find((d) => existsSync(join(d, 'corpus-sh.sh')));
}

export function shippedHookPath(name: 'corpus-sh.sh' | 'corpus-sh.ps1'): string | undefined {
  const d = shippedHooksDir();
  return d ? join(d, name) : undefined;
}

export interface InstallHookResult {
  installed: string[];
  shellSh: string;
  shellPs1: string;
  instructions: string;
}

export function installShellHook(destDir = hooksDir()): InstallHookResult {
  mkdirSync(destDir, { recursive: true });
  const installed: string[] = [];

  for (const name of ['corpus-sh.sh', 'corpus-sh.ps1'] as const) {
    const src = shippedHookPath(name);
    const dest = join(destDir, name);
    if (src && existsSync(src)) {
      copyFileSync(src, dest);
    } else {
      writeFileSync(dest, fallbackHook(name), 'utf8');
    }
    installed.push(dest);
  }

  const shellSh = join(destDir, 'corpus-sh.sh');
  const shellPs1 = join(destDir, 'corpus-sh.ps1');
  return {
    installed,
    shellSh,
    shellPs1,
    instructions: `# POSIX shells:  . "${shellSh}"\n# PowerShell:    . "${shellPs1}"\n# hook appends to ~/.corpus/queue.jsonl; no Node, no network, strips secrets.`,
  };
}

function fallbackHook(name: 'corpus-sh.sh' | 'corpus-sh.ps1'): string {
  // read shipped source if present; else a minimal no-op (still no node/network)
  const src = shippedHookPath(name);
  if (src) return readFileSync(src, 'utf8');
  return name.endsWith('.sh') ? '#!/bin/sh\n# corpus-sh.sh placeholder\n' : '# corpus-sh.ps1 placeholder\n';
}

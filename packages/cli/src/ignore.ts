// Allowlist + ignore rules for watch. No raw secrets; .env* always ignored.
import { extensionOf } from '@corpus/parsers';

/** Always-ignored directory names (any depth). */
export const DEFAULT_IGNORE_DIRS = ['.git', 'node_modules', '__pycache__', '.venv', 'venv', 'dist', 'build', '.mypy_cache', '.pytest_cache'];
/** Always-ignored file patterns. */
export const DEFAULT_IGNORE_GLOBS = ['.env', '.env.*', '*.env', '*.tmp', '*.swp', '*.swx', '*~', '~*', '*.crdownload', '*.part', '*.partial', '*.download', '.DS_Store', 'Thumbs.db'];
/** Allowlisted source extensions (lowercase, no dot). */
export const DEFAULT_ALLOWLIST_EXTS = [
  'py', 'ipynb', 'sql', 'hql', 'sh', 'bash', 'zsh', 'md', 'markdown', 'log', 'txt',
  'csv', 'json', 'pdf', 'java', 'r', 'html', 'htm', 'js', 'ts', 'jsx', 'tsx', 'xml', 'yml', 'yaml',
];
/** Skip files larger than 10 MB. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

function norm(p: string): string { return p.replace(/\\/g, '/'); }

function matchGlob(name: string, glob: string): boolean {
  // minimal glob: `*` -> any, leading `.env*` etc.
  const re = new RegExp('^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
  return re.test(name);
}

/** Path contains an ignored directory or matches an ignored file pattern. */
export function isIgnoredPath(p: string, ignoreDirs = DEFAULT_IGNORE_DIRS, ignoreGlobs = DEFAULT_IGNORE_GLOBS): boolean {
  const n = norm(p);
  const segments = n.split('/');
  const base = segments[segments.length - 1] ?? n;

  for (const seg of segments) {
    if (ignoreDirs.includes(seg)) return true;
  }
  // `.env`, `.env.*`, `*.env`, ...
  if (base === '.env' || base.startsWith('.env.') || base.endsWith('.env')) return true;
  for (const g of ignoreGlobs) {
    if (matchGlob(base, g)) return true;
  }
  // temp editor files ending in `~`
  if (base.endsWith('~')) return true;
  // Office/editor lock + temp files starting with `~` (`~$notes.md`, `~lab4.py`)
  if (base.startsWith('~')) return true;
  return false;
}

/** Extension on allowlist. */
export function isAllowlisted(p: string, allowlistExts = DEFAULT_ALLOWLIST_EXTS): boolean {
  const ext = extensionOf(p);
  return ext !== '' && allowlistExts.includes(ext);
}

export function isTooLarge(byteLength: number, max = MAX_FILE_BYTES): boolean {
  return byteLength > max;
}

/** Full watch gate. */
export function shouldWatch(p: string, byteLength: number | undefined, opts?: { allowlistExts?: string[] }): boolean {
  if (isIgnoredPath(p)) return false;
  if (byteLength !== undefined && isTooLarge(byteLength)) return false;
  if (!isAllowlisted(p, opts?.allowlistExts)) return false;
  return true;
}

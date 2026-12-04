// chokidar watcher + pure-Node polling fallback. chokidar is a declared dep;
// when unavailable offline we degrade gracefully. No remote.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isIgnoredPath, isAllowlisted, isTooLarge, DEFAULT_ALLOWLIST_EXTS } from './ignore.js';

export const AWAIT_WRITE_FINISH_STABILITY_MS = 1200;
export const AWAIT_WRITE_FINISH_POLL_MS = 200;

export interface ChokidarAwaitWriteFinish {
  stabilityThreshold: number;
  pollInterval: number;
}

export interface ChokidarOptionsShape {
  persistent: boolean;
  ignoreInitial: boolean;
  awaitWriteFinish: ChokidarAwaitWriteFinish;
  ignored: (path: string, stats?: { isDirectory?: () => boolean }) => boolean;
  depth?: number;
  usePolling?: boolean;
}

/** Build chokidar options. awaitWriteFinish 1200 / 200. */
export function buildChokidarOptions(root: string, allowlistExts: string[] = DEFAULT_ALLOWLIST_EXTS): ChokidarOptionsShape {
  void root;
  return {
    persistent: true,
    ignoreInitial: false,
    awaitWriteFinish: {
      stabilityThreshold: AWAIT_WRITE_FINISH_STABILITY_MS,
      pollInterval: AWAIT_WRITE_FINISH_POLL_MS,
    },
    ignored: (p: string, stats?: { isDirectory?: () => boolean }) => {
      // never ignore directories themselves by allowlist; only filter files
      if (stats?.isDirectory?.()) return isIgnoredPath(p);
      if (isIgnoredPath(p)) return true;
      // allowlist applies to files; unknown-stats -> don't ignore (chokidar re-checks)
      if (stats && !stats.isDirectory?.() && !isAllowlisted(p, allowlistExts)) return true;
      return false;
    },
  };
}

export interface WatchDriver {
  close(): Promise<void> | void;
}

export type OnFileEvent = (kind: 'add' | 'change' | 'unlink', path: string) => void | Promise<void>;

interface ChokidarWatcher { on(event: string, cb: (...args: unknown[]) => void): ChokidarWatcher; close(): Promise<void>; }
interface ChokidarModule { watch(paths: string | string[], options: unknown): ChokidarWatcher; default?: { watch: ChokidarModule['watch'] }; }

/** Try real chokidar; resolve null if not installed. */
export async function createChokidarDriver(root: string | string[], onEvent: OnFileEvent, allowlistExts?: string[]): Promise<WatchDriver | null> {
  const specifier = 'chokidar';
  let mod: ChokidarModule | undefined;
  try {
    const imported = (await import(specifier)) as ChokidarModule | { default?: ChokidarModule };
    mod = ('watch' in imported ? imported : (imported as { default?: ChokidarModule }).default) as ChokidarModule | undefined;
  } catch {
    return null;
  }
  if (!mod || typeof mod.watch !== 'function') return null;

  const watcher = mod.watch(root, buildChokidarOptions(Array.isArray(root) ? root[0] ?? '.' : root, allowlistExts));
  watcher.on('add', (...args: unknown[]) => void onEvent('add', String(args[0])));
  watcher.on('change', (...args: unknown[]) => void onEvent('change', String(args[0])));
  watcher.on('unlink', (...args: unknown[]) => void onEvent('unlink', String(args[0])));
  return { close: () => watcher.close() };
}

/** Pure-Node recursive polling driver (no chokidar). Emits add/change/unlink. */
export function createPollingDriver(
  root: string | string[],
  onEvent: OnFileEvent,
  opts?: { intervalMs?: number; setIntervalFn?: typeof setInterval; clearIntervalFn?: typeof clearInterval; allowlistExts?: string[] },
): WatchDriver {
  const intervalMs = opts?.intervalMs ?? 1000;
  const setIntervalFn = opts?.setIntervalFn ?? setInterval;
  const clearIntervalFn = opts?.clearIntervalFn ?? clearInterval;
  const allowlistExts = opts?.allowlistExts ?? DEFAULT_ALLOWLIST_EXTS;
  const roots = Array.isArray(root) ? root : [root];

  let prev = scanAll(roots, allowlistExts);
  const timer = setIntervalFn(() => {
    const next = scanAll(roots, allowlistExts);
    for (const [p, sig] of next) {
      const before = prev.get(p);
      if (before === undefined) void onEvent('add', p);
      else if (before !== sig) void onEvent('change', p);
    }
    for (const p of prev.keys()) {
      if (!next.has(p)) void onEvent('unlink', p);
    }
    prev = next;
  }, intervalMs);

  // initial emit for existing files (ignoreInitial=false parity)
  for (const p of prev.keys()) void onEvent('add', p);

  return { close: () => clearIntervalFn(timer) };
}

function scanAll(roots: string[], allowlistExts: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const root of roots) {
    for (const [p, sig] of scan(root, allowlistExts)) out.set(p, sig);
  }
  return out;
}

function scan(root: string, allowlistExts: string[] = DEFAULT_ALLOWLIST_EXTS): Map<string, string> {
  const out = new Map<string, string>();
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (isIgnoredPath(full)) continue;
      if (e.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!isAllowlisted(full, allowlistExts)) continue;
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (isTooLarge(st.size)) continue;
      out.set(full, `${st.mtimeMs}:${st.size}`);
    }
  }
  return out;
}

/** watch(): chokidar if available, else polling. */
export async function createWatcher(root: string | string[], onEvent: OnFileEvent, opts?: { allowlistExts?: string[] }): Promise<WatchDriver> {
  const chokidar = await createChokidarDriver(root, onEvent, opts?.allowlistExts);
  if (chokidar) return chokidar;
  return createPollingDriver(root, onEvent, { ...(opts?.allowlistExts ? { allowlistExts: opts.allowlistExts } : {}) });
}

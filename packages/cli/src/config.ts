// ~/.corpus config + health. `corpus init --url X --token Y`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { configPath, corpusHome, healthPath } from './paths.js';

export interface CorpusConfig {
  /** remote URL to (later) sync to; stored only, no network performed. */
  url?: string;
  /** auth token; stored only; never logged. */
  token?: string;
  /** watch root (single, back-compat). */
  watchRoot?: string;
  /** watch roots (multi-workspace). */
  watchRoots?: string[];
  /** allowlist overrides. */
  allowlistExts?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export function ensureHome(): void {
  mkdirSync(corpusHome(), { recursive: true });
}

export function loadConfig(): CorpusConfig {
  for (const p of [configPath(), `${configPath()}.json`]) {
    if (existsSync(p)) {
      try {
        return JSON.parse(readFileSync(p, 'utf8')) as CorpusConfig;
      } catch {
        return {};
      }
    }
  }
  return {};
}

export function saveConfig(cfg: CorpusConfig): CorpusConfig {
  ensureHome();
  const out: CorpusConfig = { ...cfg, updatedAt: new Date().toISOString() };
  writeFileSync(configPath(), JSON.stringify(out, null, 2), 'utf8'); // ~/.corpus/config
  return out;
}

export function initConfig(opts: { url?: string; token?: string; watchRoot?: string; watchRoots?: string[] }): { config: CorpusConfig; health: Record<string, unknown> } {
  ensureHome();
  const existing = loadConfig();
  const mergedRoots = opts.watchRoots !== undefined
    ? dedupeRoots(opts.watchRoots)
    : opts.watchRoot !== undefined
      ? dedupeRoots([...(existing.watchRoots ?? []), opts.watchRoot])
      : existing.watchRoots;
  const config = saveConfig({
    ...existing,
    ...(opts.url !== undefined ? { url: opts.url } : {}),
    ...(opts.token !== undefined ? { token: opts.token } : {}),
    ...(opts.watchRoot !== undefined ? { watchRoot: opts.watchRoot } : {}),
    ...(mergedRoots !== undefined ? { watchRoots: mergedRoots } : {}),
    ...(mergedRoots !== undefined && mergedRoots.length ? { watchRoot: mergedRoots[0] } : {}),
    createdAt: existing.createdAt ?? new Date().toISOString(),
  });

  const health = {
    ok: true,
    home: corpusHome(),
    configPresent: true,
    url: config.url ?? null,
    // NEVER include token in health output
    tokenPresent: typeof config.token === 'string' && config.token.length > 0,
    remote: config.url ? 'configured' : 'disabled',
    status: null,
    checkedAt: new Date().toISOString(),
    ts: new Date().toISOString(),
  };
  writeFileSync(healthPath(), JSON.stringify(health, null, 2), 'utf8');

  return { config, health };
}

function dedupeRoots(roots: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of roots) {
    const key = r.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

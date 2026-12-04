// corpus CLI. commands: init | watch | status | install-shell-hook.
// Remote-first: `corpus watch` POSTs to the ingest Edge Function and falls back
// to the offline FIFO queue. Shell hooks append to the same queue.
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { initConfig, loadConfig } from './config.js';
import { createWatcher } from './watcher.js';
import { ingestFile, type RemoteTarget } from './ingest.js';
import { shouldWatch } from './ignore.js';
import { installShellHook } from './hooks.js';
import { queueDepth, QUEUE_FLUSH_MS } from './queue.js';
import { appendLog } from './log.js';
import { corpusHome, queuePath, logFilePath, healthPath, configPath } from './paths.js';
import { loadState } from './state.js';
import { flushQueue, healthCheck, normalizeIngestEndpoint } from './transport.js';
import { loadHealth, saveHealth } from './health.js';

export const CLI_VERSION = '0.1.0' as const;

function parseArgs(argv: string[]): { command: string; flags: Record<string, string>; positional: string[]; multi: Record<string, string[]> } {
  const command = argv[0] ?? '';
  const flags: Record<string, string> = {};
  const multi: Record<string, string[]> = {};
  const positional: string[] = [];
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const eq = key.indexOf('=');
      let k: string; let v: string;
      if (eq >= 0) { k = key.slice(0, eq); v = key.slice(eq + 1); }
      else if (i + 1 < argv.length && !argv[i + 1]!.startsWith('--')) { k = key; v = argv[++i]!; }
      else { k = key; v = 'true'; }
      flags[k] = v;
      (multi[k] ??= []).push(v);
    } else positional.push(a);
  }
  return { command, flags, positional, multi };
}

function splitList(values: string[]): string[] {
  const out: string[] = [];
  for (const v of values) for (const part of v.split(/[;,]/)) { const t = part.trim(); if (t) out.push(t); }
  return out;
}

export async function runCli(argv: string[]): Promise<number> {
  const { command, flags, positional, multi } = parseArgs(argv);

  switch (command) {
    case 'init': {
      const url = flags['url'];
      const token = flags['token'];
      const watchRoot = flags['watch-root'] ?? flags['watchRoot'] ?? positional[0];
      const explicitRoots = [
        ...splitList(multi['watch-root'] ?? []),
        ...splitList(multi['watchRoot'] ?? []),
        ...splitList(multi['watch-roots'] ?? []),
        ...splitList(multi['watchRoots'] ?? []),
        ...splitList(multi['watch'] ?? []),
      ];
      const watchRoots = explicitRoots.length ? explicitRoots : (watchRoot !== undefined ? [watchRoot] : undefined);
      const { config, health } = initConfig({
        ...(url !== undefined ? { url } : {}),
        ...(token !== undefined ? { token } : {}),
        ...(watchRoot !== undefined ? { watchRoot } : {}),
        ...(watchRoots !== undefined ? { watchRoots } : {}),
      });

      // Test <ingest>?health=1 exactly as the spec requires.
      let probe: { ok: boolean; status: number; error?: string } | null = null;
      if (config.url) probe = await healthCheck(config.url, config.token);
      const out = {
        ok: true,
        command: 'init',
        home: health['home'],
        configPresent: true,
        url: config.url ?? null,
        ingestEndpoint: config.url ? normalizeIngestEndpoint(config.url) : null,
        tokenPresent: typeof config.token === 'string' && config.token.length > 0,
        remote: config.url ? (probe?.ok ? 'live' : 'unreachable') : 'disabled',
        remoteStatus: probe?.status ?? null,
        ...(probe?.error ? { remoteError: probe.error } : {}),
      };
      saveHealth({
        ok: probe?.ok ?? false,
        remote: config.url ? (probe?.ok ? 'live' : 'unreachable') : 'disabled',
        status: probe?.status ?? null,
        url: config.url ?? null,
        tokenPresent: typeof config.token === 'string' && config.token.length > 0,
        checkedAt: new Date().toISOString(),
        ...(probe?.error ? { error: probe.error } : {}),
      });
      process.stdout.write(JSON.stringify(out, null, 2) + '\n');
      appendLog(`init remote=${out.remote}`);
      return 0;
    }

    case 'watch': {
      const cfg = loadConfig();
      const explicitRoots = [
        ...positional,
        ...splitList(multi['root'] ?? []),
        ...splitList(multi['watch-root'] ?? []),
        ...splitList(multi['watchRoot'] ?? []),
        ...splitList(multi['watch-roots'] ?? []),
        ...splitList(multi['watchRoots'] ?? []),
      ].filter(Boolean);
      const configuredRoots = cfg.watchRoots ?? (cfg.watchRoot ? [cfg.watchRoot] : []);
      const base = explicitRoots.length ? explicitRoots : configuredRoots;
      const roots = (base.length ? base : [process.cwd()]).map((r) => resolve(r));
      const remote: RemoteTarget | undefined = cfg.url
        ? { url: cfg.url, ...(cfg.token ? { token: cfg.token } : {}) }
        : undefined;
      appendLog(`watch start ${roots.join(',')}${remote ? ' remote=on' : ' remote=off'}`);
      process.stdout.write(`corpus watch ${roots.join(' + ')}${remote ? ` -> ${normalizeIngestEndpoint(remote.url)}` : ' (offline queue only)'}\n`);

      const flush = async (): Promise<void> => {
        if (!remote) return;
        try {
          const res = await flushQueue(remote);
          if (res.processed > 0 || res.remaining > 0) appendLog(`flush processed=${res.processed} remaining=${res.remaining}`);
        } catch (e) {
          appendLog(`flush error ${(e as Error).message}`);
        }
      };

      // Drain anything the shell hooks captured before this daemon started.
      await flush();
      const timer = setInterval(() => { void flush(); }, QUEUE_FLUSH_MS);
      if (typeof timer.unref === 'function') timer.unref();

      const driver = await createWatcher(roots, async (kind, path) => {
        try {
          if (kind === 'unlink') {
            appendLog(`unlink ${path}`);
            return;
          }
          let byteLength: number | undefined;
          try {
            byteLength = statSync(path).size;
          } catch {
            byteLength = undefined;
          }
          if (!shouldWatch(path, byteLength, { ...(cfg.allowlistExts ? { allowlistExts: cfg.allowlistExts } : {}) })) return;
          const res = await ingestFile(path, { source: 'watch', ...(remote ? { remote } : {}) });
          if (!res.skipped) appendLog(`${kind} ${path} ${res.sent ? 'sent' : res.queued ? 'queued' : ''}`);
          // One human line per ingested file; diagnostics go to stderr. Never contains the token.
          if (res.report) {
            const stream = res.report.level === 'error' ? process.stderr : process.stdout;
            stream.write(res.report.line + '\n');
          }
          if (res.queued) await flush();
        } catch (e) {
          appendLog(`error ${path} ${(e as Error).message}`); // never crash watch
        }
      }, { ...(cfg.allowlistExts ? { allowlistExts: cfg.allowlistExts } : {}) });

      // Keep the process alive until SIGINT/SIGTERM, then flush and close cleanly.
      await new Promise<void>((resolveStop) => {
        const stop = (): void => resolveStop();
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
      });
      clearInterval(timer);
      await flush();
      await driver.close();
      appendLog('watch stop');
      return 0;
    }

    case 'status': {
      const cfg = loadConfig();
      const state = loadState();
      const lastHealth = loadHealth();
      const out = {
        ok: true,
        command: 'status',
        home: corpusHome(),
        configPath: configPath(),
        queuePath: queuePath(),
        logPath: logFilePath(),
        healthPath: healthPath(),
        remote: cfg.url ? 'configured' : 'disabled',
        ingestEndpoint: cfg.url ? normalizeIngestEndpoint(cfg.url) : null,
        url: cfg.url ?? null,
        tokenPresent: typeof cfg.token === 'string' && cfg.token.length > 0, // never print token
        lastHealth,
        watchRoot: cfg.watchRoot ?? null,
        watchRoots: cfg.watchRoots ?? (cfg.watchRoot ? [cfg.watchRoot] : []),
        queueDepth: queueDepth(),
        trackedFiles: Object.keys(state).length,
        version: CLI_VERSION,
      };
      process.stdout.write(JSON.stringify(out, null, 2) + '\n');
      return 0;
    }

    case 'install-shell-hook': {
      const result = installShellHook();
      process.stdout.write(JSON.stringify({ ok: true, command: 'install-shell-hook', ...result }, null, 2) + '\n');
      appendLog('install-shell-hook');
      return 0;
    }

    case '':
    case 'help':
    case '--help': {
      process.stdout.write(USAGE);
      return command === '' ? 1 : 0;
    }

    default:
      process.stderr.write(`unknown command: ${command}\n${USAGE}`);
      return 1;
  }
}

const USAGE = `corpus <command>

  init [--url X] [--token Y] [--watch-root DIR ...]   write ~/.corpus/config, probe <ingest>?health=1
                                                       multi-workspace: repeat --watch-root or pass comma-separated --watch-roots A,B
  watch [DIR ...]                                     watch -> POST ingest; offline FIFO fallback; multiple roots OK
  status                                          config + queue + last health (no secrets)
  install-shell-hook                              install corpus-sh.sh / corpus-sh.ps1 (queue, no Node)

remote-first; ~/.corpus/queue.jsonl drains every 30s while \`corpus watch\` runs.
`;

export { parseArgs };

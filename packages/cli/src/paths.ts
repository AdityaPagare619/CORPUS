// ~/.corpus paths. Node-only (CLI), not part of @corpus/parsers pure core.
import { homedir } from 'node:os';
import { join } from 'node:path';

export function corpusHome(): string {
  const env = process.env['CORPUS_HOME'];
  if (env && env.trim()) return env;
  return join(homedir(), '.corpus');
}

export function configPath(): string { return join(corpusHome(), 'config'); } // ~/.corpus/config
export function configPathRaw(): string { return join(corpusHome(), 'config'); }
export function queuePath(): string { return join(corpusHome(), 'queue.jsonl'); }
export function statePath(): string { return join(corpusHome(), 'state.json'); }
export function logsDir(): string { return join(corpusHome(), 'logs'); }
export function logFilePath(): string { return join(logsDir(), 'corpus.log'); }
export function hooksDir(): string { return join(corpusHome(), 'hooks'); }
export function healthPath(): string { return join(corpusHome(), 'health.json'); }

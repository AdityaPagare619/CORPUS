// Health probe cache: ~/.corpus/health.json. Never stores the token.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { corpusHome, healthPath } from './paths.js';

export interface CorpusHealth {
  ok: boolean;
  remote: 'live' | 'unreachable' | 'configured' | 'disabled';
  status: number | null;
  url: string | null;
  tokenPresent: boolean;
  checkedAt: string;
  error?: string;
}

export function saveHealth(health: CorpusHealth): CorpusHealth {
  mkdirSync(corpusHome(), { recursive: true });
  writeFileSync(healthPath(), JSON.stringify(health, null, 2), 'utf8');
  return health;
}

export function loadHealth(): CorpusHealth | null {
  if (!existsSync(healthPath())) return null;
  try {
    return JSON.parse(readFileSync(healthPath(), 'utf8')) as CorpusHealth;
  } catch {
    return null;
  }
}

// Persisted per-file state for sha256-skip + editDelta. Stores REDACTED prev text only.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { corpusHome, statePath } from './paths.js';

export interface FileState {
  /** sha256 of raw bytes. */
  hash: string;
  /** ms epoch last seen. */
  mtimeMs: number;
  /** redacted previous text (never raw secrets). */
  prevText?: string;
}

export type StateMap = Record<string, FileState>;

export function loadState(file = statePath()): StateMap {
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as StateMap;
  } catch {
    return {};
  }
}

export function saveState(state: StateMap, file = statePath()): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state, null, 2), 'utf8');
  void corpusHome;
}

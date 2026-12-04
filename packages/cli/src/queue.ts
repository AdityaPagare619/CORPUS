// Offline queue ~/.corpus/queue.jsonl. Append-only FIFO, deterministic idemKey. No remote.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { queuePath, corpusHome } from './paths.js';
import { sha256String } from './hash.js';

/** Queue flush cadence (no remote in scope; drainable manually). */
export const QUEUE_FLUSH_MS = 30000;
export const QUEUE_FLUSH_INTERVAL_MS = QUEUE_FLUSH_MS;

export interface QueueEntry {
  /** deterministic idempotency key. */
  idemKey: string;
  /** FIFO insertion order; monotonic. */
  seq: number;
  /** ms epoch. */
  ts: number;
  /** NormalizedItem or event payload. */
  payload: unknown;
}

function ensureHome(): void {
  mkdirSync(corpusHome(), { recursive: true });
}

/** Deterministic idemKey from stable content. */
export function deterministicIdemKey(parts: Array<string | number | undefined | null>): string {
  return sha256String(parts.map((p) => (p === undefined || p === null ? '' : String(p))).join('\n'));
}

export function enqueue(payload: unknown, opts?: { idemKey?: string; ts?: number; file?: string }): QueueEntry {
  const file = opts?.file ?? queuePath();
  ensureHome();
  mkdirSync(dirname(file), { recursive: true });

  const seq = readQueueLength(file);
  const entry: QueueEntry = {
    idemKey: opts?.idemKey ?? deterministicIdemKey([JSON.stringify(payload)]),
    seq,
    ts: opts?.ts ?? Date.now(),
    payload,
  };
  appendFileSync(file, JSON.stringify(entry) + '\n', 'utf8');
  return entry;
}

export function readQueueLength(file = queuePath()): number {
  return readQueue(file).length;
}

/** FIFO order = append order in the file. Tolerant of shell-hook lines lacking `payload`. */
export function readQueue(file = queuePath()): QueueEntry[] {
  if (!existsSync(file)) return [];
  const text = readFileSync(file, 'utf8');
  const out: QueueEntry[] = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try {
      const parsed = JSON.parse(t) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && 'payload' in parsed) {
        out.push({
          idemKey: typeof parsed['idemKey'] === 'string' ? (parsed['idemKey'] as string) : deterministicIdemKey([t]),
          seq: typeof parsed['seq'] === 'number' ? (parsed['seq'] as number) : out.length,
          ts: typeof parsed['ts'] === 'number' ? (parsed['ts'] as number) : 0,
          payload: parsed['payload'],
        });
      } else {
        // raw line (e.g. shell hook emitting a bare NormalizedItem): wrap, deterministic idem
        out.push({
          idemKey: typeof parsed['idemKey'] === 'string' ? (parsed['idemKey'] as string) : deterministicIdemKey([t]),
          seq: out.length,
          ts: typeof parsed['ts'] === 'number' ? (parsed['ts'] as number) : 0,
          payload: parsed,
        });
      }
    } catch {
      /* skip malformed line */
    }
  }
  return out;
}

export function pendingQueue(file = queuePath()): QueueEntry[] {
  return readQueue(file);
}

export function queueDepth(file = queuePath()): number {
  return readQueue(file).length;
}

function rewriteQueue(entries: QueueEntry[], file: string): void {
  ensureHome();
  writeFileSync(file, entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''), 'utf8');
}

/**
 * Drain FIFO: call `handler` for each entry in insertion order; remove on
 * success. A handler error leaves that entry (and stops) for later retry.
 */
export async function drainQueue(
  handler: (entry: QueueEntry) => void | Promise<void>,
  file = queuePath(),
): Promise<{ processed: number; remaining: number }> {
  const entries = readQueue(file);
  let processed = 0;
  const remaining: QueueEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    try {
      await handler(entry);
      processed++;
    } catch {
      remaining.push(...entries.slice(i));
      rewriteQueue(remaining, file);
      return { processed, remaining: remaining.length };
    }
  }
  rewriteQueue(remaining, file);
  return { processed, remaining: 0 };
}

export function clearQueue(file = queuePath()): void {
  rewriteQueue([], file);
}

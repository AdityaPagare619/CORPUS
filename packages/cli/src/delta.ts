// editDelta: linesAdded / linesRemoved / secondsSincePrev. Pure logic + injected timestamps.
import type { EditDelta } from '@corpus/contracts';

const MAX_DIFF_LINES = 5000;

function splitLines(s: string): string[] {
  if (s === '') return [];
  return s.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
}

/** Length of the longest common subsequence of two string arrays (bounded). */
function lcsLen(a: string[], b: string[]): number {
  const n = Math.min(a.length, MAX_DIFF_LINES);
  const m = Math.min(b.length, MAX_DIFF_LINES);
  if (n === 0 || m === 0) return 0;
  let prev = new Array<number>(m + 1).fill(0);
  let cur = new Array<number>(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    cur[0] = 0;
    for (let j = 1; j <= m; j++) {
      if (a[i - 1] === b[j - 1]) cur[j] = (prev[j - 1] ?? 0) + 1;
      else cur[j] = Math.max(prev[j] ?? 0, cur[j - 1] ?? 0);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[m] ?? 0;
}

export interface EditDeltaInput {
  prevText?: string;
  nextText: string;
  /** ms epoch of previous save; undefined on first sight. */
  prevMs?: number;
  /** ms epoch now. */
  nowMs: number;
}

export function computeEditDelta(input: EditDeltaInput): EditDelta {
  const a = splitLines(input.prevText ?? '');
  const b = splitLines(input.nextText);
  const common = lcsLen(a, b);
  const linesRemoved = Math.max(0, a.length - common);
  const linesAdded = Math.max(0, b.length - common);

  const out: EditDelta = { linesAdded, linesRemoved };
  if (input.prevMs !== undefined && Number.isFinite(input.prevMs)) {
    out.secondsSincePrev = Math.max(0, (input.nowMs - input.prevMs) / 1000);
  }
  return out;
}

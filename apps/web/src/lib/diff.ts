// diff.ts - REAL line-level diff between artifact versions (no fake).
export interface DiffLine {
  type: 'add' | 'del' | 'ctx';
  text: string;
}

export function lineDiff(a: string, b: string): DiffLine[] {
  const aLines = a.split(/\r?\n/);
  const bLines = b.split(/\r?\n/);
  // LCS-based simple diff
  const n = aLines.length;
  const m = bLines.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] = aLines[i] === bLines[j] ? (lcs[i + 1]![j + 1]! + 1) : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (aLines[i] === bLines[j]) { out.push({ type: 'ctx', text: aLines[i]! }); i++; j++; }
    else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) { out.push({ type: 'del', text: aLines[i]! }); i++; }
    else { out.push({ type: 'add', text: bLines[j]! }); j++; }
  }
  while (i < n) { out.push({ type: 'del', text: aLines[i]! }); i++; }
  while (j < m) { out.push({ type: 'add', text: bLines[j]! }); j++; }
  return out;
}

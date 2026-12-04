// kinds.ts - presentation mapping. No invented enums; inputs are contracts values.
import type { ArtifactKind, Evidence, Source, Status } from '@corpus/contracts';

export function iconForKind(kind: string): string {
  const map: Record<string, string> = {
    ipynb: '▤', py: '⌘', sql: '⌗', sh: '›_', md: '¶', log: '›_', csv: '▦', json: '{}', other: '▧',
    // prototype-era display kinds (meta.displayKind) kept as icons only
    notebook: '▤', terminal: '›_', java: 'J', pdf: '▧', image: '▧', video: '▷', r: 'R', file: '▧', spreadsheet: '▦', binary: '▧',
  };
  return map[kind] ?? '▧';
}

export function statusClass(status: Status | string | undefined): string {
  return `status-${status || 'ghost'}`;
}

export function evidenceLabel(evidence: Evidence | string | undefined): string {
  if (evidence === 'proof') return 'Verified Run';
  if (evidence === 'claimed') return 'Claimed';
  return 'Passive';
}

export function sourceLabel(source: Source | string | undefined): string {
  const map: Record<string, string> = { watch: 'WATCH', shell: 'SHELL', drop: 'DROP', upload: 'UPLOAD', clip: 'CLIP', mcp: 'MCP', manual: 'NOTE', system: 'SYSTEM' };
  return map[source ?? ''] ?? String(source ?? '').toUpperCase();
}

export function kindLabel(kind: ArtifactKind | string): string { return String(kind).toUpperCase(); }

export function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : bytes < 1_048_576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`;
}

export function agoLabel(date: Date | string | number): string {
  const days = Math.floor((Date.now() - new Date(date).getTime()) / 86_400_000);
  return days <= 0 ? 'today' : `${days}d ago`;
}

export function escapeHtml(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

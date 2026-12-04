// Pure text helpers. No Node built-ins.
import type { ArtifactKind } from '@corpus/contracts';

/** UTF-8 decode bytes (browser + Node `TextDecoder`; no Buffer, no fs). */
export function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    // Extremely defensive: never throw on weird bytes.
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return s;
  }
}

/** Strip a UTF-8 BOM if present. */
export function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

/** Normalize CRLF/CR to LF. */
export function normalizeNewlines(s: string): string {
  return s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/** Filename stem (no directory, no final extension). */
export function stemOf(filename: string): string {
  const base = filename.replace(/\\/g, '/').split('/').pop() ?? filename;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

/** Lowercased final extension without dot ('' if none). */
export function extensionOf(filename: string): string {
  const base = filename.replace(/\\/g, '/').split('/').pop() ?? filename;
  const dot = base.lastIndexOf('.');
  return dot >= 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : '';
}

/** Basename for title. */
export function baseName(filename: string): string {
  return (filename.replace(/\\/g, '/').split('/').pop() ?? filename) || 'Untitled';
}

/**
 * NUL/control-byte heuristic. Binary files are never dumped as text;
 * image/binary kinds are `evidence: 'claimed'` metadata-only traces.
 */
export function isProbablyBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 8000);
  if (n === 0) return false;
  let suspicious = 0;
  for (let i = 0; i < n; i++) {
    const b = bytes[i]!;
    if (b === 0) return true; // NUL -> binary
    if (b < 7 || (b > 13 && b < 32)) suspicious++;
  }
  return suspicious / n > 0.3;
}

const TEXT_MIME_PREFIXES = ['text/'];
const JSON_MIMES = new Set(['application/json', 'application/x-ipynb+json', 'application/x-ndjson']);

export function mimeSuggestsText(mimeType: string | undefined): boolean | undefined {
  if (!mimeType) return undefined;
  const m = mimeType.toLowerCase().split(';')[0]!.trim();
  if (m.startsWith('image/') || m.startsWith('audio/') || m.startsWith('video/')) return false;
  if (m === 'application/octet-stream' || m === 'application/pdf') return false;
  if (JSON_MIMES.has(m)) return true;
  if (TEXT_MIME_PREFIXES.some((p) => m.startsWith(p))) return true;
  if (m.includes('json') || m.includes('xml') || m.includes('javascript') || m.includes('sql')) return true;
  return undefined;
}

export interface KindDetection {
  kind: ArtifactKind;
  /** meta.displayKind for `other` kinds. */
  displayKind?: string;
}

const IMAGE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'tif', 'tiff', 'avif', 'heic',
]);

/** Detect ArtifactKind (never invents kinds; `other` + meta.displayKind for extras). */
export function detectKind(filename: string, mimeType?: string, isBinary?: boolean): KindDetection {
  const ext = extensionOf(filename);
  const m = (mimeType ?? '').toLowerCase();

  if (ext === 'ipynb' || m === 'application/x-ipynb+json') return { kind: 'ipynb' };
  if (ext === 'sql' || ext === 'hql') return { kind: 'sql' };
  if (ext === 'py') return { kind: 'py' };
  if (ext === 'sh' || ext === 'bash' || ext === 'zsh') return { kind: 'sh' };
  if (ext === 'md' || ext === 'markdown') return { kind: 'md' };
  if (ext === 'csv') return { kind: 'csv' };
  if (ext === 'json') return { kind: 'json' };
  if (ext === 'log') return { kind: 'log' };
  if (ext === 'pdf' || m === 'application/pdf') return { kind: 'other', displayKind: 'pdf' };
  if (ext === 'java') return { kind: 'other', displayKind: 'java' };
  if (IMAGE_EXTS.has(ext) || m.startsWith('image/')) return { kind: 'other', displayKind: 'image' };
  // `.R` (and lowercase `.r`) -> other; no invented kind.
  if (ext === 'r') return { kind: 'other' };

  if (isBinary === true) return { kind: 'other', displayKind: 'binary' };
  if (isBinary === false) return { kind: 'other' };
  return { kind: 'other' };
}

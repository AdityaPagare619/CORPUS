// Image / binary parser. kind='other' + meta.displayKind image|binary. evidence='claimed'. No raw bytes.
import type { RawParse } from '../types.js';

export function parseImage(bytes: Uint8Array, title: string): RawParse {
  return {
    kind: 'other',
    displayKind: 'image',
    title,
    text: `Image: ${title}\n[metadata-only trace; ${bytes.length} bytes; no OCR; no raw binary]`,
    evidence: 'claimed',
    meta: { image: true, byteLength: bytes.length, noOcr: true },
  };
}

export function parseBinary(bytes: Uint8Array, title: string, displayKind = 'binary'): RawParse {
  return {
    kind: 'other',
    displayKind,
    title,
    text: `Binary: ${title}\n[metadata-only trace; ${bytes.length} bytes; no raw binary]`,
    evidence: 'claimed',
    meta: { binary: true, byteLength: bytes.length },
  };
}

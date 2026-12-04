import { createHash } from 'node:crypto';

export function sha256String(s: string): string {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

export function sha256Bytes(b: Uint8Array): string {
  return createHash('sha256').update(b).digest('hex');
}

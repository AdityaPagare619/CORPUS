/**
 * FIPS 180-4 known-answer tests for sha256Hex.
 *
 * Tests live under packages/engine/tests/ and may use node:crypto as the
 * oracle — the purity constraint applies to src/ only.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/sha256.js';

/** Reference digest via Node's own SHA-256 implementation. */
function ref(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

describe('sha256Hex — FIPS 180-4 known-answer vectors', () => {
  // Static NIST/FIPS vectors (hardcoded for determinism, cross-checked in
  // the oracle-match test below).
  const fipsVectors: Array<[string, string]> = [
    // Empty string (FIPS 180-4 §B.1).
    [
      '',
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    ],
    // "abc" (FIPS 180-4 §B.1).
    [
      'abc',
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    ],
    // 448-bit message (FIPS 180-4 §B.2 — multi-block).
    [
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    ],
    // One-million 'a' characters (FIPS 180-4 §B.3).
    [
      'a'.repeat(1_000_000),
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
    ],
  ];

  it.each(fipsVectors)('FIPS vector: sha256(%j…) === expected', (input, expected) => {
    expect(sha256Hex(input)).toBe(expected);
  });

  it('produces a 64-char lowercase hex digest', () => {
    expect(sha256Hex('corpus')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('matches Node oracle for empty string', () => {
    expect(sha256Hex('')).toBe(ref(''));
  });

  it('matches Node oracle for single ASCII block (<= 55 bytes)', () => {
    const s = 'The quick brown fox jumps over the lazy dog';
    expect(sha256Hex(s)).toBe(ref(s));
  });

  it('matches Node oracle at the 55-byte boundary (single block, full)', () => {
    const s = 'a'.repeat(55);
    expect(sha256Hex(s)).toBe(ref(s));
  });

  it('matches Node oracle at the 56-byte boundary (spills to two blocks)', () => {
    const s = 'a'.repeat(56);
    expect(sha256Hex(s)).toBe(ref(s));
  });

  it('matches Node oracle for exactly 64 bytes', () => {
    const s = 'a'.repeat(64);
    expect(sha256Hex(s)).toBe(ref(s));
  });

  it('matches Node oracle for exactly 128 bytes (multiple of block size)', () => {
    const s = 'a'.repeat(128);
    expect(sha256Hex(s)).toBe(ref(s));
  });

  it('matches Node oracle for multi-byte UTF-8 (Latin, 2-byte code points)', () => {
    const s = 'ñoño cañon résumé naïve'; // mix of U+00F1, U+00E9, U+00EF, U+00E0
    expect(sha256Hex(s)).toBe(ref(s));
  });

  it('matches Node oracle for emoji (4-byte surrogate pair)', () => {
    const s = '🎃 Kiroween 🎃'; // U+1F383 — requires surrogate handling
    expect(sha256Hex(s)).toBe(ref(s));
  });

  it('contentHash pattern: sha256Hex(kind + "\\n" + text) is stable', () => {
    const kind = 'ipynb';
    const text = 'print("hello")';
    const expected = ref(`${kind}\n${text}`);
    expect(sha256Hex(`${kind}\n${text}`)).toBe(expected);
  });
});

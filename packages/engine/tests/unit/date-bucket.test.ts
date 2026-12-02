// Lean unit tests for date-bucket (IST boundary pair, tz override, format).
// Full PBT conservation coverage lives in engine.pbt.test.ts (P7).
import { describe, expect, it } from 'vitest';
import { dayKey } from '../../src/date-bucket';

describe('dayKey', () => {
  it('returns YYYY-MM-DD in Asia/Kolkata by default', () => {
    // 2026-01-15T10:30:00Z is 16:00 IST same day.
    expect(dayKey(new Date('2026-01-15T10:30:00Z'))).toBe('2026-01-15');
  });

  it('lands the IST boundary pair in distinct consecutive day buckets', () => {
    // 18:29:59Z = 23:59:59 IST (same day); 18:30:00Z = 00:00:00 IST (next day).
    const before = dayKey(new Date('2026-03-10T18:29:59Z'));
    const after = dayKey(new Date('2026-03-10T18:30:00Z'));
    expect(before).toBe('2026-03-10');
    expect(after).toBe('2026-03-11');
  });

  it('honors a tz override with DST (America/New_York spring-forward)', () => {
    // 2026-03-08 was the US DST transition (02:00 EST -> 03:00 EDT).
    // 07:00Z is 02:00 EST / 03:00 EDT boundary region; both must yield
    // exactly one well-formed bucket on 2026-03-08.
    const a = dayKey(new Date('2026-03-08T06:59:59Z'), 'America/New_York');
    const b = dayKey(new Date('2026-03-08T07:00:00Z'), 'America/New_York');
    expect(a).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(b).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(a).toBe('2026-03-08');
    expect(b).toBe('2026-03-08');
  });

  it('UTC override of the same instant as IST yields the correct offset', () => {
    // 18:45:00Z = 00:15:00 IST next day, but still the same UTC day.
    expect(dayKey(new Date('2026-03-10T18:45:00Z'))).toBe('2026-03-11');
    expect(dayKey(new Date('2026-03-10T18:45:00Z'), 'UTC')).toBe('2026-03-10');
  });
});

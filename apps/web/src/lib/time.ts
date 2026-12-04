// time.ts - IST (Asia/Kolkata) day bucketing helpers. Day keys are dynamic;
// nothing is hardcoded to "Today". Wraps the engine's pure dayKey.
import { dayKey } from '@corpus/engine';

export const TZ = 'Asia/Kolkata' as const;
const IST_OFFSET_MIN = 330; // Asia/Kolkata = UTC+05:30, no DST.

export function nowIso(): string {
  return new Date().toISOString();
}

/** Current IST day key YYYY-MM-DD (dynamic). */
export function todayKey(now: Date = new Date()): string {
  return dayKey(now, TZ);
}

/** IST day key for an arbitrary instant. */
export function keyFor(date: Date | string | number): string {
  return dayKey(toDate(date), TZ);
}

/** Build a UTC instant for a given IST wall-clock on a given IST day. */
export function istDayTime(day: string, hourMin: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = hourMin.split(':').map(Number);
  // IST wall time -> UTC by subtracting the offset.
  const utcMs = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, hh ?? 0, mm ?? 0) - IST_OFFSET_MIN * 60_000;
  return new Date(utcMs);
}

/** Day key N days before/after a reference day (IST calendar arithmetic). */
export function shiftDay(day: string, deltaDays: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const base = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  const shifted = new Date(base + deltaDays * 86_400_000);
  const yy = shifted.getUTCFullYear();
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/** A demo event's timestamp = (today - daysAgo) at hourIST in Asia/Kolkata. */
export function demoEventTs(daysAgo: number, hourIST: string, today: string = todayKey()): Date {
  return istDayTime(shiftDay(today, -daysAgo), hourIST);
}

export function toDate(v: Date | string | number): Date {
  if (v instanceof Date) return v;
  if (typeof v === 'number') return new Date(v);
  return new Date(v);
}

export function prettyDate(date: Date | string, options: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: TZ, ...options }).format(toDate(date));
}

export function timeLabel(date: Date | string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(toDate(date));
}

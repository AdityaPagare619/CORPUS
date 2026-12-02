// date-bucket.ts — Wave-1 leaf, zero dependencies (Intl built-in only).
// Day bucketing for rollup, mindmap, and pipeline; removes the Wave-3
// hidden dependency (refinement 1). DST-safe for any tz override.

/**
 * Format a timestamp as a `YYYY-MM-DD` day key in the given IANA timezone.
 *
 * Uses `Intl.DateTimeFormat('en-CA', ...)` because the `en-CA` locale
 * formats dates as `YYYY-MM-DD` directly, with no `node:*` builtins,
 * no external date libraries, and identical behavior in Node, Deno,
 * and the browser. Works for DST-shifted timezone overrides because
 * `Intl` performs true calendar conversion, not fixed-offset arithmetic.
 */
export function dayKey(ts: Date, tz = 'Asia/Kolkata'): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(ts);
}

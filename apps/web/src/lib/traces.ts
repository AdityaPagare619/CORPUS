// One capture must read as one trace.
//
// `processIngest` emits a `touch` event for arrival, and the app records the
// meaningful concept event (run / file / error / note) for the same artifact at
// the same instant. Rendering both makes every save look duplicated. The ledger
// keeps both (append-only); this presentation helper collapses only the arrival
// `touch` when a same-artifact concept event exists within a short window.
//
// `capsule` kind events are internal bookkeeping; they appear in Calendar and
// Provenance modals but NOT in the main trace rail.
import type { BronzeEvent } from '@corpus/contracts';

const SAME_CAPTURE_MS = 5_000;

// Event kinds that are internal bookkeeping and should not appear in the
// living-desk trace rail. They remain in the Bronze ledger and show in
// Calendar + Provenance views.
const INTERNAL_KINDS = new Set(['capsule']);

function ms(ts: BronzeEvent['ts']): number {
  return ts instanceof Date ? ts.getTime() : new Date(ts as unknown as string).getTime();
}

export function collapseTraceEvents(events: BronzeEvent[]): BronzeEvent[] {
  // Strip internal kinds first so they never reach the rail
  const railEvents = events.filter((e) => !INTERNAL_KINDS.has(e.kind));

  const anchors = new Map<string, number[]>();
  for (const e of railEvents) {
    if (e.kind === 'touch' || !e.artifactId) continue;
    const list = anchors.get(e.artifactId);
    const t = ms(e.ts);
    if (list) list.push(t);
    else anchors.set(e.artifactId, [t]);
  }
  return railEvents.filter((e) => {
    if (e.kind !== 'touch' || !e.artifactId) return true;
    const times = anchors.get(e.artifactId);
    if (!times) return true;
    const t = ms(e.ts);
    return !times.some((at) => Math.abs(at - t) <= SAME_CAPTURE_MS);
  });
}

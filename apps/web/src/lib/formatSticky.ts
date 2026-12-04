// formatSticky.ts — UI presentation layer for sticky body copy.
//
// NEVER modifies stored data; purely a display formatter.
// Maps ruleId + concept title + freshness + errorSignature to crisp,
// scannable human engineering guidance.
// Keep all logic pure (no imports from engine/ports).

export interface StickyFormatInput {
  body: string;
  ruleId?: string;
  conceptTitle?: string;
  freshnessPercent?: number;
  errorSignature?: string;
  watchMinutes?: number;
  linesAdded?: number;
}

/**
 * Returns a human-readable sticky body for display.
 * Falls through to the original body if no better template applies,
 * so existing manual / AI-authored stickies are never clobbered.
 */
export function formatStickyBody(input: StickyFormatInput): string {
  const { body, ruleId, conceptTitle, freshnessPercent, errorSignature, watchMinutes, linesAdded } = input;
  const title = conceptTitle ?? 'this concept';
  const pct = freshnessPercent ?? 0;

  // If no ruleId, the body was hand-authored — return as-is.
  if (!ruleId) return body;

  switch (ruleId) {
    case 'repeat-error': {
      const sig = errorSignature
        ? errorSignature.replace(/at line \d+/gi, '').replace(/\s+/g, ' ').trim().slice(0, 90)
        : 'exception';
      return `${sig} keeps recurring — inspect ${title} column alias or schema before the next lab run.`;
    }
    case 'watched-not-run': {
      const mins = watchMinutes ?? 0;
      return `Watched ${mins > 0 ? `${mins}m of ` : ''}${title} with 0 runs. Execute one quick snippet to convert Ghost → Owned.`;
    }
    case 'fading-soon':
      return `${title} fading (${pct}% fresh) — scan your notes or pass a 20-second check to reset the decay clock.`;
    case 'graveyard':
      return `${title} is below 15% fresh — it's entering the graveyard. Revive it: open the last artifact, run one line, verify in 20s.`;
    case 'unfinished': {
      const lines = linesAdded ?? 0;
      return lines >= 60
        ? `+${lines} lines arrived in one save for ${title}. Explain the core idea back in 20s to move from Borrowed → Owned.`
        : `${title} has an open note — close it out or snooze it for next session.`;
    }
    case 'behind-pace':
      return `${title} is behind your C-DAC pace. Even a 10-minute review pass will keep this syllabus node fresh.`;
    case 'first-trace':
      return `First trace for ${title} captured. The trail begins here — keep going and add a run or note to cement it.`;
    default:
      // Robotic "Concept is rotting (R=X) — reinforcement needed" → humanize it
      return body
        .replace(/Concept is rotting \(R=[\d.]+\)\s*[—\-]\s*reinforcement needed\.?/i,
          `${title} is fading (${pct}% fresh) — scan your notes or verify in 20s to reset the clock.`)
        .replace(/Concept is fading \(R=[\d.]+\)/i,
          `${title} is fading (${pct}% fresh).`);
  }
}

// mastery.ts — one honest source of truth for how a concept's mastery renders.
// Pure, zero I/O. Fixes the "NONE · 100% fresh" contradiction: a concept that
// was never engaged (status 'none', zero evidence) shows an em-dash in a quiet
// dashed ring and reads "Untouched" — never 100% / fresh. Only concepts with
// real history (ghost/borrowed/owned) show a numeric freshness % and band.
//
// The engine stays untouched (its `status==='none' -> R=1` keeps PBT green);
// this layer reinterprets that for display only.
import type { Band, ConceptState, Status } from '@corpus/contracts';

/** Honesty bucket used for colour + filter pills across Mindmap/Calendar/Vault. */
export type MasteryKind = 'owned' | 'borrowed' | 'ghost' | 'rotting' | 'untouched';

export interface Mastery {
  kind: MasteryKind;
  status: Status;
  /** null when untouched (no honest % exists). */
  band: Band | null;
  /** 0..100, or null when untouched. */
  percent: number | null;
  /** Ring centre text: '—' when untouched, else `38%`. */
  ringText: string;
  /** Ring fill fraction 0..1 for the SVG stroke-dashoffset (0 when untouched). */
  fill: number;
  /** Short status pill, e.g. '✓ Owned', '⚡ Borrowed', '👁 Ghost', '✕ Rotting', '○ Untouched'. */
  pill: string;
  /** One-line human label, e.g. 'Owned · Fresh', 'Rotting · 2%', 'Untouched'. */
  label: string;
  /** true for the dashed/quiet ring treatment (untouched + ghost). */
  dashed: boolean;
  /** true when the ring should pulse (rotting alert). */
  alert: boolean;
}

export const MASTERY_ORDER: MasteryKind[] = ['owned', 'borrowed', 'ghost', 'rotting', 'untouched'];
export const MASTERY_LABEL: Record<MasteryKind, string> = {
  owned: 'Owned', borrowed: 'Borrowed', ghost: 'Ghost', rotting: 'Rotting', untouched: 'Untouched',
};
export const MASTERY_GLYPH: Record<MasteryKind, string> = {
  owned: '✓', borrowed: '⚡', ghost: '👁', rotting: '✕', untouched: '○',
};
/** Rotting threshold matches the engine band (R < 0.40). */
const ROTTING_MAX = 0.4;

function bandWord(band: Band): string {
  return band === 'fresh' ? 'Fresh' : band === 'fading' ? 'Fading' : 'Rotting';
}

export interface MasteryInput {
  status: Status;
  /** Freshness ratio 0..1 as the store/engine computed it (may be 1 for 'none'). */
  R?: number;
  band?: Band;
  /** ghost concepts with 0 executed runs read "0 runs" instead of a %. */
  runs?: number;
}

/**
 * Resolve honest mastery display. `status==='none'` always wins and renders as
 * Untouched; a touched concept whose freshness has fallen below 40% renders as
 * Rotting regardless of its ghost/borrowed/owned base status.
 */
export function masteryOf(input: MasteryInput): Mastery {
  const status = input.status;
  if (status === 'none') {
    return {
      kind: 'untouched', status, band: null, percent: null, ringText: '—', fill: 0,
      pill: '○ Untouched', label: 'Untouched', dashed: true, alert: false,
    };
  }
  const R = clamp01(input.R ?? 0);
  const percent = Math.round(R * 100);
  const band: Band = input.band ?? (R >= 0.7 ? 'fresh' : R >= ROTTING_MAX ? 'fading' : 'rotting');
  const rotting = band === 'rotting';
  const kind: MasteryKind = rotting ? 'rotting' : (status as MasteryKind);
  const ghostRuns = status === 'ghost' && (input.runs ?? 0) === 0;

  let label: string;
  if (rotting) label = `Rotting · ${percent}%`;
  else if (ghostRuns) label = 'Ghost · 0 runs';
  else label = `${MASTERY_LABEL[kind]} · ${bandWord(band)}`;

  return {
    kind, status, band, percent, ringText: `${percent}%`, fill: R,
    pill: `${MASTERY_GLYPH[kind]} ${MASTERY_LABEL[kind]}`,
    label, dashed: status === 'ghost', alert: rotting,
  };
}

/** Convenience: resolve directly from a ConceptState + a freshness reading. */
export function masteryFromState(state: ConceptState, fresh: { R: number; band: Band }, runs = 0): Mastery {
  return masteryOf({ status: state.status, R: fresh.R, band: fresh.band, runs });
}

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}

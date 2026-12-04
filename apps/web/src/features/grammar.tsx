// grammar.tsx — shared visual-grammar components reused by Mindmap, Calendar,
// and Vault. Zero silos: one TypeStamp, one MasteryRing, one HonestyPill, all
// driven by the pure trailViewModel + mastery helpers and styled by grammar.css.
import type { CSSProperties } from 'react';
import { HonestyGlyph, TypeGlyph } from './desk/TrailGlyphs';
import type { Honesty, VisualType } from './desk/trailViewModel';
import type { Mastery, MasteryKind } from './mastery';

/** Map a MasteryKind to the matching honesty glyph so the ring/pill icons agree. */
const MASTERY_TO_HONESTY: Record<MasteryKind, Honesty> = {
  owned: 'verified', borrowed: 'borrowed', ghost: 'passive', rotting: 'failed', untouched: 'unrun',
};

export function TypeStamp({ type, tag, size = 'md' }: { type: VisualType; tag: string; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className={`cx-stamp${size === 'sm' ? ' cx-sm' : size === 'lg' ? ' cx-lg' : ''}`} data-vt={type} aria-hidden="true">
      <TypeGlyph type={type} />
      {size !== 'sm' && <em>{tag}</em>}
    </span>
  );
}

export function HonestyPill({ honesty, label }: { honesty: Honesty; label: string }) {
  return <span className="cx-pill" data-h={honesty}><HonestyGlyph honesty={honesty} />{label}</span>;
}

export function MasteryPill({ mastery }: { mastery: Mastery }) {
  return (
    <span className="cx-pill" data-h={mastery.kind}>
      <HonestyGlyph honesty={MASTERY_TO_HONESTY[mastery.kind]} />{mastery.label}
    </span>
  );
}

/**
 * Wax-crayon freshness ring. Untouched shows an em-dash in a quiet dashed ring
 * with 0 fill (never 100%). `size` is the outer px diameter.
 */
export function MasteryRing({ mastery, size = 44 }: { mastery: Mastery; size?: number }) {
  const stroke = Math.max(3, Math.round(size * 0.1));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - mastery.fill);
  const big = size >= 52;
  return (
    <span className={`cx-ring${big ? ' cx-ring-lg' : ''}`} data-m={mastery.kind} style={{ width: size, height: size } as CSSProperties}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle
          className="cx-ring-track"
          cx={size / 2} cy={size / 2} r={r}
          fill="none" strokeWidth={stroke}
          strokeDasharray={mastery.dashed && mastery.kind === 'untouched' ? '3 3' : undefined}
        />
        {mastery.fill > 0 && (
          <circle
            className="cx-ring-fill"
            cx={size / 2} cy={size / 2} r={r}
            fill="none" strokeWidth={stroke} strokeLinecap="round"
            strokeDasharray={c} strokeDashoffset={offset}
          />
        )}
      </svg>
      <b>{mastery.ringText}</b>
    </span>
  );
}

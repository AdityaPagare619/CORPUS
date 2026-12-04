// Inline SVG glyphs for the trail. currentColor only, so every glyph follows
// the stamp/pill ink token in both Field-Desk and Midnight Lab themes.
import type { ChapterIcon, Honesty, VisualType } from './trailViewModel';

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export function TypeGlyph({ type }: { type: VisualType }) {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
      {type === 'video' && <><rect x="2.5" y="4" width="15" height="12" rx="2.5" {...S} /><path d="M8.3 7.3 13.4 10l-5.1 2.7z" fill="currentColor" /></>}
      {type === 'notebook' && <><rect x="3" y="3" width="14" height="6" rx="1.6" {...S} /><rect x="3" y="11" width="14" height="6" rx="1.6" {...S} /><path d="M6 4.7 8.7 6 6 7.3z" fill="currentColor" /><path d="M6 14h7" {...S} /></>}
      {type === 'python' && <><path d="M7.2 3.5c-1.7 0-2.2.8-2.2 2v2.1c0 1.1-.6 1.9-1.6 2.4 1 .5 1.6 1.3 1.6 2.4v2.1c0 1.2.5 2 2.2 2" {...S} /><path d="M12.8 3.5c1.7 0 2.2.8 2.2 2v2.1c0 1.1.6 1.9 1.6 2.4-1 .5-1.6 1.3-1.6 2.4v2.1c0 1.2-.5 2-2.2 2" {...S} /><circle cx="10" cy="10" r="1.3" fill="currentColor" /></>}
      {type === 'sql' && <><ellipse cx="10" cy="5" rx="6" ry="2.2" {...S} /><path d="M4 5v10c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2V5" {...S} /><path d="M4 10c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2" {...S} /></>}
      {type === 'shell' && <><rect x="2.5" y="3.5" width="15" height="13" rx="2" {...S} /><path d="m6 8 2.6 2L6 12" {...S} /><path d="M10.6 12.6H14" {...S} /></>}
      {type === 'pdf' && <><path d="M5 2.5h6.5L15 6v11.5H5z" {...S} /><path d="M11.5 2.5V6H15" {...S} /><path d="M7.5 2.5v5l1.4-1 1.4 1v-5" {...S} /><path d="M7.5 11h5M7.5 14h4" {...S} /></>}
      {type === 'image' && <><rect x="2.5" y="3.5" width="15" height="13" rx="1.6" {...S} /><path d="M6 14v-3M10 14V8M14 14V9.5" {...S} /></>}
      {type === 'java' && <><path d="M4 8h10v3.6A4.4 4.4 0 0 1 9.6 16H8.4A4.4 4.4 0 0 1 4 11.6z" {...S} /><path d="M14 9h1.1a1.9 1.9 0 0 1 0 3.8H14" {...S} /><path d="M7.4 3.3c-.8.9.8 1.7 0 2.6M10.6 3.3c-.8.9.8 1.7 0 2.6" {...S} /></>}
      {type === 'note' && <><path d="M5 2.5h7.2l2.8 2.8v12.2H5z" {...S} /><path d="M7.5 8.5h5M7.5 11.5h5M7.5 14.5h3" {...S} /></>}
      {type === 'mcp' && <><path d="M10 2.5 11.6 7 16 8.6l-4.4 1.6L10 14.6l-1.6-4.4L4 8.6 8.4 7z" {...S} /><path d="M10 14.6v2.9M8.2 17.5h3.6" {...S} /></>}
      {type === 'data' && <><rect x="3" y="3.5" width="14" height="13" rx="1.4" {...S} /><path d="M3 8h14M3 12.3h14M8 3.5v13" {...S} /></>}
      {type === 'file' && <><path d="M5 2.5h7.2l2.8 2.8v12.2H5z" {...S} /><path d="M12.2 2.5v2.8H15" {...S} /></>}
    </svg>
  );
}

export function HonestyGlyph({ honesty }: { honesty: Honesty }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
      {honesty === 'verified' && <path d="m3 8.5 3 3 7-7" {...p} />}
      {honesty === 'borrowed' && <path d="M9.2 1.5 4 9h4l-1.2 5.5L12 7H8z" fill="currentColor" />}
      {honesty === 'passive' && <><path d="M1.5 8S4 3.6 8 3.6 14.5 8 14.5 8 12 12.4 8 12.4 1.5 8 1.5 8z" {...p} /><circle cx="8" cy="8" r="1.9" fill="currentColor" /></>}
      {honesty === 'failed' && <path d="m4.3 4.3 7.4 7.4m0-7.4-7.4 7.4" {...p} />}
      {honesty === 'claimed' && <><circle cx="8" cy="8" r="5.4" {...p} /><circle cx="8" cy="8" r="1.8" fill="currentColor" /></>}
      {honesty === 'unrun' && <circle cx="8" cy="8" r="5.4" {...p} strokeDasharray="2.4 2.2" />}
      {honesty === 'noted' && <path d="m3 13 1-3.4 6.8-6.8 2.4 2.4L6.4 12z" {...p} />}
    </svg>
  );
}

export function ChapterGlyph({ icon }: { icon: ChapterIcon }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      {icon === 'sun' && <><circle cx="8" cy="8" r="3" {...p} /><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" {...p} /></>}
      {icon === 'half' && <><circle cx="8" cy="8" r="5.5" {...p} /><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" /></>}
      {icon === 'moon' && <path d="M12.8 10.2A5.5 5.5 0 0 1 5.8 3.2a5.5 5.5 0 1 0 7 7z" {...p} />}
    </svg>
  );
}

export function SearchGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
      <circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="m10.4 10.4 3.6 3.6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

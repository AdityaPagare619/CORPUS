// VaultParts — small shared pieces for the Vault chambers.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CorpusStore } from '../../app/useCorpus';
import type { VerifyQuestion } from '../../ports/CorpusPort';
import { SYLLABUS_MODULES } from '../../data/seed';
import { TypeStamp, MasteryRing } from '../grammar';
import { masteryOf } from '../mastery';
import { EVIDENCE_LABEL, conceptPillLabel, type Lineage, type ConceptRead } from './vaultViewModel';

/** Shared grammar stamp (same as Trail / Mindmap / Calendar). */
export function Stamp({ l, size = 40 }: { l: Pick<Lineage, 'type' | 'tag' | 'evidence'>; size?: number }) {
  return <span className={`vw-stamp-wrap ${l.evidence === 'failed' ? 'is-failed' : ''}`}><TypeStamp type={l.type} tag={l.tag} size={size >= 44 ? 'lg' : size <= 30 ? 'sm' : 'md'} /></span>;
}

const EVIDENCE_H: Record<string, string> = { verified: 'verified', exit0: 'verified', failed: 'failed', claimed: 'claimed', watched: 'passive' };
const CONCEPT_H: Record<string, string> = { owned: 'owned', borrowed: 'borrowed', ghost: 'ghost', rotting: 'rotting', untracked: 'untouched', unmapped: 'borrowed' };

/** Evidence pill + concept pill — never contradicting each other. */
export function Pills({ l }: { l: Lineage }) {
  const ev = EVIDENCE_LABEL[l.evidence];
  return (
    <>
      {ev && <span className="cx-pill" data-h={EVIDENCE_H[l.evidence]}>{l.type === 'shell' && l.evidence === 'failed' ? `✕ Exit ${l.exitCode} · Error` : ev}</span>}
      {!(l.concept === 'untracked' && ev) && <span className="cx-pill" data-h={CONCEPT_H[l.concept]}>{conceptPillLabel(l)}</span>}
    </>
  );
}

export function Ring({ read, size = 52 }: { read?: ConceptRead; size?: number }) {
  const m = masteryOf({ status: read?.status ?? 'none', R: (read?.percent ?? 0) / 100, band: read?.band });
  return <MasteryRing mastery={m} size={size} />;
}

export function Mark({ text, q }: { text: string; q: string }) {
  const needle = q.trim();
  if (!needle) return <>{text}</>;
  const parts = text.split(new RegExp(`(${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'));
  return <>{parts.map((p, i) => (p.toLowerCase() === needle.toLowerCase() ? <mark key={i}>{p}</mark> : <span key={i}>{p}</span>))}</>;
}

/** Bespoke pill + popover (no native <select>). */
export function PopPill({ label, children, active, align = 'left', ariaLabel }: { label: ReactNode; children: (close: () => void) => ReactNode; active?: boolean; align?: 'left' | 'right'; ariaLabel?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', onDoc); document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey, true); };
  }, [open]);
  return (
    <span className="vw-pop-anchor" ref={ref}>
      <button type="button" className={`vw-pillbtn ${active ? 'on' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label={ariaLabel} onClick={() => setOpen((o) => !o)}>{label} <i aria-hidden>▾</i></button>
      {open && <div className={`vw-pop ${align}`} role="menu">{children(() => setOpen(false))}</div>}
    </span>
  );
}

export function CodeView({ text, q = '', maxLines = 400 }: { text: string; q?: string; maxLines?: number }) {
  const lines = (text || '').split(/\r?\n/).slice(0, maxLines);
  return (
    <pre className="vw-code" tabIndex={0}>
      {lines.map((ln, i) => <span key={i} className={`vw-ln ${/\[REDACTED:/.test(ln) ? 'redacted' : ''}`}><b>{i + 1}</b><code><Mark text={ln || ' '} q={q} /></code></span>)}
    </pre>
  );
}

/** Inline 20-second explain-back drill using the real verify port. */
export function VerifyDrill({ store, conceptId, onPassed, onClose }: { store: CorpusStore; conceptId: string; onPassed?: () => void; onClose: () => void }) {
  const [q, setQ] = useState<VerifyQuestion | null | 'loading'>('loading');
  const [picked, setPicked] = useState<number | null>(null);
  const [result, setResult] = useState<null | { correct: boolean }>(null);
  const [left, setLeft] = useState(20);
  useEffect(() => { let alive = true; void store.port.generateVerifyQuestion(conceptId).then((x) => { if (alive) setQ(x); }); return () => { alive = false; }; }, [store, conceptId]);
  useEffect(() => { if (result || q === 'loading' || !q) return; const t = window.setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000); return () => window.clearInterval(t); }, [q, result]);
  async function answer(i: number, stillFuzzy = false) {
    if (result || !q || q === 'loading') return;
    setPicked(i);
    const r = await store.port.submitVerify({ conceptId, answerIndex: i, stillFuzzy });
    setResult({ correct: r.correct && !stillFuzzy });
    await store.refresh();
    if (r.correct && !stillFuzzy) onPassed?.();
  }
  if (q === 'loading') return <div className="vw-drill"><span className="vw-muted">Loading a question from your syllabus…</span></div>;
  if (!q) return <div className="vw-drill"><span className="vw-muted">No seeded question for this concept yet.</span> <button className="vw-btn" onClick={onClose}>Close</button></div>;
  return (
    <div className="vw-drill" role="group" aria-label="20-second check">
      <div className="vw-drill-head"><b>⚡ 20-second check</b><span className={`vw-timer ${left <= 5 ? 'low' : ''}`}>{result ? '—' : `${left}s`}</span><button className="vw-x" onClick={onClose} aria-label="Close check">×</button></div>
      <p className="vw-drill-q">{q.question}</p>
      <div className="vw-drill-choices">
        {q.choices.map((c, i) => (
          <button key={i} disabled={Boolean(result)} className={`vw-choice ${result && i === q.answerIndex ? 'right' : ''} ${result && picked === i && i !== q.answerIndex ? 'wrong' : ''}`} onClick={() => void answer(i)}>
            <span>{String.fromCharCode(65 + i)}</span>{c}
          </button>
        ))}
      </div>
      {!result && <button className="vw-link" onClick={() => void answer(q.answerIndex, true)}>I’m still fuzzy on this — keep it Borrowed</button>}
      {result && <div className={`vw-drill-result ${result.correct ? 'ok' : 'no'}`}>{result.correct ? '✓ Recovered — freshness reset, status Owned.' : '✕ Not yet — status stays honest.'} <small>{q.explanation}</small></div>}
    </div>
  );
}

/** Searchable 77-concept picker (no native select). */
export function ConceptPicker({ store, onPick, onClose }: { store: CorpusStore; onPick: (slug: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const concepts = store.snapshot?.concepts ?? [];
  const ql = q.trim().toLowerCase();
  return (
    <div className="vw-picker" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search 77 C-DAC concepts…" aria-label="Search concepts" />
      <div className="vw-picker-list">
        {SYLLABUS_MODULES.map((m) => {
          const list = concepts.filter((c) => c.module === m.slug && (!ql || c.title.toLowerCase().includes(ql)));
          if (!list.length) return null;
          return <div key={m.slug}><span className="vw-picker-mod">{m.short}</span>{list.map((c) => <button key={c.slug} onClick={() => onPick(c.slug)}>{c.title}</button>)}</div>;
        })}
      </div>
    </div>
  );
}

export function useUndo() {
  const [undo, setUndo] = useState<null | { label: string; run: () => void }>(null);
  useEffect(() => { if (!undo) return; const t = window.setTimeout(() => setUndo(null), 4000); return () => window.clearTimeout(t); }, [undo]);
  const bar = undo ? <div className="vw-undo" role="status"><span>{undo.label}</span><button onClick={() => { undo.run(); setUndo(null); }}>Undo</button></div> : null;
  return { setUndo, bar };
}

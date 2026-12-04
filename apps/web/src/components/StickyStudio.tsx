// StickyStudio — full-canvas "Living Doubt & Synthesis Archive".
// Every day's stickies, never a daily garbage dump. Reads the same view-model
// as the rail; writes via CorpusPort + local overlay only.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CorpusStore } from '../app/useCorpus';
import { useToast } from '../app/Toasts';
import { keyFor } from '../lib/time';
import { SYLLABUS_MODULES } from '../data/seed';
import { SIGNALS, SIGNAL_LABEL, SIGNAL_LONG, TIER_LABEL, dayLabel, relTime, shortDay, type Signal, type StickyView, type Tier } from '../lib/stickyModel';
import { Composer, authorStamp, displayBody, useStickyActions, type StickyOverlayApi } from './FieldStickies';

type StatusFilter = 'all' | 'open' | 'resolved' | 'snoozed' | 'pinned';
type AuthorFilter = 'all' | 'user' | 'rule' | 'ai';
type Range = 'today' | '7' | '14' | 'all';
type WallGroup = 'signal' | 'tier' | 'module';

export interface StickyStudioProps {
  store: CorpusStore;
  api: StickyOverlayApi;
  views: StickyView[];
  today: string;
  onClose: () => void;
  onOpenArtifact: (id: string) => void;
  onOpenConcept: (id: string) => void;
}

export function StickyStudio(p: StickyStudioProps) {
  const { toast } = useToast();
  const setStatus = useStickyActions(p.store, p.api);
  const [mode, setMode] = useState<'ledger' | 'wall'>('ledger');
  const [wallGroup, setWallGroup] = useState<WallGroup>('signal');
  const [query, setQuery] = useState('');
  const [signals, setSignals] = useState<Set<Signal>>(new Set());
  const [status, setStatusFilter] = useState<StatusFilter>('all');
  const [author, setAuthor] = useState<AuthorFilter>('all');
  const [module, setModule] = useState('all');
  const [range, setRange] = useState<Range>('14');
  const [composing, setComposing] = useState(false);
  const [resolving, setResolving] = useState<string | null>(null);
  const [takeaway, setTakeaway] = useState('');
  const panelRef = useRef<HTMLDivElement>(null);

  const closeRef = useRef(p.onClose);
  closeRef.current = p.onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape' && !(document.activeElement as HTMLElement | null)?.closest('.fs-composer, .studio-resolve')) { e.stopPropagation(); closeRef.current(); } }
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); prev?.focus?.(); };
  }, []);

  const concepts = p.store.snapshot?.concepts ?? [];
  const moduleOf = (v: StickyView) => concepts.find((c) => c.slug === v.conceptIds[0])?.module ?? 'unmapped';
  const moduleName = (slug: string) => SYLLABUS_MODULES.find((m) => m.slug === slug)?.short ?? 'Unmapped';
  const artTitle = (id: string) => p.store.snapshot?.artifacts.find((a) => a.id === id)?.title ?? 'file';
  const isResolved = (v: StickyView) => v.status === 'done' || Boolean(v.takeaway);

  const since = range === 'all' ? '' : keyFor(new Date(Date.now() - (range === 'today' ? 0 : Number(range) - 1) * 86_400_000));
  const q = query.trim().toLowerCase();
  const list = useMemo(() => p.views.filter((v) => {
    if (since && v.day < since) return false;
    if (signals.size && !signals.has(v.signal)) return false;
    if (author !== 'all' && v.author !== author) return false;
    if (module !== 'all' && moduleOf(v) !== module) return false;
    if (status === 'open' && (v.status !== 'open' || v.takeaway)) return false;
    if (status === 'resolved' && !isResolved(v)) return false;
    if (status === 'snoozed' && v.status !== 'snoozed') return false;
    if (status === 'pinned' && !v.pinned) return false;
    if (q) {
      const hay = [displayBody(v, p.store), v.takeaway ?? '', ...v.tags.map((t) => `#${t}`), ...v.artifactIds.map(artTitle), ...v.fileHints, ...v.conceptIds.map((c) => p.store.conceptTitle(c))].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [p.views, since, signals, author, module, status, q]);

  const totals = {
    total: p.views.length,
    doubts: p.views.filter((v) => v.status === 'open' && !v.takeaway && (v.signal === 'insight' || v.signal === 'friction')).length,
    pinned: p.views.filter((v) => v.pinned && v.status === 'open').length,
    resolved: p.views.filter(isResolved).length,
  };

  const days = useMemo(() => {
    const m = new Map<string, StickyView[]>();
    for (const v of list) { const arr = m.get(v.day); if (arr) arr.push(v); else m.set(v.day, [v]); }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [list]);

  const daySummary = (day: string) => {
    const evs = (p.store.snapshot?.events ?? []).filter((e) => keyFor(e.ts) === day);
    const proof = evs.filter((e) => e.evidence === 'proof').length;
    const errors = evs.filter((e) => Number((e.payload as Record<string, unknown> | null)?.['exitCode'] ?? 0) > 0).length;
    return evs.length ? `${evs.length} traces · ${proof} proof · ${errors} error${errors === 1 ? '' : 's'}` : 'No Bronze traces captured';
  };

  const wallCols = useMemo((): Array<{ key: string; label: string; tone: string; items: StickyView[] }> => {
    if (wallGroup === 'signal') return SIGNALS.map((s) => ({ key: s, label: SIGNAL_LONG[s], tone: `sig-${s}`, items: list.filter((v) => v.signal === s) }));
    if (wallGroup === 'tier') return (['bronze', 'silver', 'gold'] as Tier[]).map((t) => ({ key: t, label: TIER_LABEL[t], tone: `tier-${t}`, items: list.filter((v) => v.tier === t) }));
    const mods = [...new Set(list.map(moduleOf))];
    return mods.map((m) => ({ key: m, label: moduleName(m), tone: '', items: list.filter((v) => moduleOf(v) === m) }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallGroup, list]);

  function pull(v: StickyView) {
    p.api.patch(v.id, { carriedTo: p.today, carriedFrom: v.day, status: 'open', snoozeUntil: undefined });
    if (!v.seed && v.status !== 'open') void p.store.port.updateStickyStatus(v.id, 'open').then(() => p.store.refresh());
    toast("Pulled to today's desk", `Carried over from ${shortDay(v.day)}`, 'success');
  }
  function resolve(v: StickyView) {
    p.api.patch(v.id, { takeaway: takeaway.trim() || 'Resolved', signal: 'win' });
    setStatus(v, 'done', { doneAt: new Date().toISOString() });
    setResolving(null); setTakeaway('');
    toast('Resolved → Gold · Win', takeaway.trim() || undefined, 'success');
  }

  function renderCard(v: StickyView) {
    const stamp = authorStamp(v.author);
    const resolved = isResolved(v);
    return (
      <article key={v.id} className={`studio-card sig-${v.signal} ${resolved ? 'resolved' : ''}`}>
        <div className="fs-z1">
          <span className="fs-signal"><i />{SIGNAL_LONG[v.signal]}</span>
          <span className={`fs-stamp ${stamp.cls}`}>{stamp.label}</span>
          {v.pinned && <span className="studio-flag">📌</span>}
          {v.seed && <span className="studio-flag seed" title="Seeded demo history">seed</span>}
          <span className="fs-meta">{mode === 'wall' ? shortDay(v.day) : relTime(v.createdAt)}</span>
        </div>
        <p className="studio-text">{displayBody(v, p.store)}</p>
        {v.takeaway && <div className="fs-takeaway"><b>Takeaway</b> {v.takeaway}</div>}
        {(v.carriedTo || v.tags.length > 0) && <div className="fs-tags">{v.carriedTo && <span className="carry">↺ on today’s desk</span>}{v.tags.map((t) => <span key={t}>#{t}</span>)}</div>}
        <div className="fs-z3">
          {v.conceptIds.map((id) => <button key={id} className="fs-link concept" onClick={() => { p.onClose(); p.onOpenConcept(id); }}>⬡ {p.store.conceptTitle(id)} ↗</button>)}
          {v.artifactIds.map((id) => <button key={id} className="fs-link file" onClick={() => { p.onClose(); p.onOpenArtifact(id); }}>📄 {artTitle(id)} ↗</button>)}
          {v.fileHints.map((h) => <span key={h} className="fs-link file ghost">📄 {h}</span>)}
        </div>
        {resolving === v.id ? (
          <form className="fs-resolve studio-resolve" onSubmit={(e) => { e.preventDefault(); resolve(v); }}>
            <input autoFocus value={takeaway} onChange={(e) => setTakeaway(e.target.value)} placeholder="One-line answer to this doubt" aria-label="Takeaway" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setResolving(null); } }} />
            <button className="fs-btn fs-btn-ink" type="submit">Save as Win</button>
          </form>
        ) : (
          <div className="studio-actions">
            {v.day !== p.today && v.carriedTo !== p.today && !resolved && <button onClick={() => pull(v)}>↗ Pull to today</button>}
            {v.artifactIds[0] && <button onClick={() => { p.onClose(); p.onOpenArtifact(v.artifactIds[0]!); }}>📄 Open source file</button>}
            {!v.takeaway && <button onClick={() => { setResolving(v.id); setTakeaway(''); }}>✓ Resolve with takeaway</button>}
            {resolved && <button onClick={() => { p.api.patch(v.id, { takeaway: undefined }); setStatus(v, 'open', { doneAt: undefined }); }}>Reopen</button>}
          </div>
        )}
      </article>
    );
  }

  const activeFilters = Boolean(q) || signals.size > 0 || status !== 'all' || author !== 'all' || module !== 'all' || range !== '14';

  return (
    <div className="studio-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div className="studio" role="dialog" aria-modal="true" aria-labelledby="studioTitle" tabIndex={-1} ref={panelRef}>
        <header className="studio-bar">
          <div>
            <span className="eyebrow"><i className="mp-dot mp-gold" /> 03 GOLD · STICKY STUDIO</span>
            <h2 id="studioTitle">Sticky Studio <em>—</em> living doubt &amp; synthesis archive</h2>
            <div className="studio-counts"><b>{totals.total}</b> total · <b>{totals.doubts}</b> open doubts · <b>{totals.pinned}</b> pinned · <b>{totals.resolved}</b> resolved</div>
          </div>
          <div className="studio-bar-actions">
            <div className="studio-seg" role="tablist" aria-label="View">
              <button role="tab" aria-selected={mode === 'ledger'} className={mode === 'ledger' ? 'on' : ''} onClick={() => setMode('ledger')}>Day-by-day ledger</button>
              <button role="tab" aria-selected={mode === 'wall'} className={mode === 'wall' ? 'on' : ''} onClick={() => setMode('wall')}>Pinboard wall</button>
            </div>
            <button className="fs-btn fs-btn-ink" onClick={() => setComposing((x) => !x)}>＋ New sticky</button>
            <button className="studio-close" onClick={p.onClose} aria-label="Close Sticky Studio">×</button>
          </div>
        </header>

        <div className="studio-filters">
          <label className="fs-search"><span aria-hidden>⌕</span><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search every day: notes, files, topics, #tags" aria-label="Search all stickies" /></label>
          <div className="fs-chips">
            {SIGNALS.map((s) => <button key={s} className={`fs-chip sig-${s} ${signals.has(s) ? 'on' : ''}`} aria-pressed={signals.has(s)} onClick={() => setSignals((cur) => { const n = new Set(cur); if (n.has(s)) n.delete(s); else n.add(s); return n; })}><i /> {SIGNAL_LABEL[s]}</button>)}
          </div>
          <select className="fs-select" value={status} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)} aria-label="Status"><option value="all">Any status</option><option value="open">Open</option><option value="resolved">Resolved</option><option value="snoozed">Snoozed</option><option value="pinned">Pinned</option></select>
          <select className="fs-select" value={author} onChange={(e) => setAuthor(e.target.value as AuthorFilter)} aria-label="Author"><option value="all">Any author</option><option value="user">My notes</option><option value="rule">Rules</option><option value="ai">Kiro MCP</option></select>
          <select className="fs-select" value={module} onChange={(e) => setModule(e.target.value)} aria-label="C-DAC module"><option value="all">All modules</option>{SYLLABUS_MODULES.map((m) => <option key={m.slug} value={m.slug}>{m.short}</option>)}</select>
          <select className="fs-select" value={range} onChange={(e) => setRange(e.target.value as Range)} aria-label="Date range"><option value="today">Today</option><option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="all">All time</option></select>
          {mode === 'wall' && <select className="fs-select" value={wallGroup} onChange={(e) => setWallGroup(e.target.value as WallGroup)} aria-label="Group wall by"><option value="signal">Group: signal</option><option value="tier">Group: B → S → G</option><option value="module">Group: C-DAC module</option></select>}
          {activeFilters && <button className="fs-btn" onClick={() => { setQuery(''); setSignals(new Set()); setStatusFilter('all'); setAuthor('all'); setModule('all'); setRange('14'); }}>Clear</button>}
        </div>

        <div className="studio-canvas">
          {composing && <div className="studio-composer"><Composer store={p.store} api={p.api} today={p.today} initial={{ artifactIds: [], conceptIds: [] }} onClose={() => setComposing(false)} compact /></div>}

          {!list.length && (
            <div className="fs-empty studio-empty"><span className="fs-empty-mark">✳</span><b>No stickies match these filters.</b><div><button className="fs-btn" onClick={() => { setQuery(''); setSignals(new Set()); setStatusFilter('all'); setAuthor('all'); setModule('all'); setRange('all'); }}>Clear filters</button></div></div>
          )}

          {mode === 'ledger' ? days.map(([day, items]) => (
            <section key={day} className="studio-day">
              <div className="studio-day-head">
                <b>{dayLabel(day)}</b>
                <span>{daySummary(day)}</span>
                <em>{items.length} sticky{items.length === 1 ? '' : 'ies'} · {items.filter((v) => !isResolved(v)).length} open</em>
              </div>
              <div className="studio-grid">{items.map(renderCard)}</div>
            </section>
          )) : (
            <div className="studio-wall">
              {wallCols.map((col) => (
                <section key={col.key} className={`studio-col ${col.tone}`}>
                  <div className="studio-col-head"><i /> {col.label} <b>{col.items.length}</b></div>
                  {col.items.map(renderCard)}
                  {!col.items.length && <div className="studio-col-empty">Nothing here.</div>}
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

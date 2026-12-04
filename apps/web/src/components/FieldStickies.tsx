// FieldStickies — 03 GOLD cognitive board (right rail of the Living Desk).
// Renders only; every write goes through CorpusPort (addSticky /
// updateStickyStatus) and presentation metadata goes to the local overlay.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { SilverArtifact } from '@corpus/contracts';
import type { CorpusStore } from '../app/useCorpus';
import { useToast } from '../app/Toasts';
import { formatStickyBody } from '../lib/formatSticky';
import { SYLLABUS_MODULES } from '../data/seed';
import {
  SIGNALS, SIGNAL_LABEL, SIGNAL_LONG, TIER_LABEL, KIND_FOR_SIGNAL,
  loadOverlay, saveOverlay, parseTags, relTime, shortDay, snoozeTarget, sortViews,
  type Overlay, type Signal, type SortMode, type StickyMeta, type StickyView, type Tier, type EffStatus,
} from '../lib/stickyModel';

export const DT_STICKY = 'application/x-corpus-sticky';
export const DT_ARTIFACT = 'application/x-corpus-artifact';

// ---------------------------------------------------------------------------
// Overlay hook (shared by the rail and the Studio)
// ---------------------------------------------------------------------------
export interface StickyOverlayApi {
  overlay: Overlay;
  patch: (id: string, m: Partial<StickyMeta>) => void;
  patchMany: (entries: Array<[string, Partial<StickyMeta>]>) => void;
}
export function useStickyOverlay(ws: string): StickyOverlayApi {
  const [overlay, setOverlay] = useState<Overlay>(() => loadOverlay(ws));
  useEffect(() => { setOverlay(loadOverlay(ws)); }, [ws]);
  const patchMany = useCallback((entries: Array<[string, Partial<StickyMeta>]>) => {
    setOverlay((o) => {
      const meta = { ...o.meta };
      for (const [id, m] of entries) meta[id] = { ...(meta[id] ?? {}), ...m };
      const next: Overlay = { v: 1, meta };
      saveOverlay(ws, next);
      return next;
    });
  }, [ws]);
  const patch = useCallback((id: string, m: Partial<StickyMeta>) => patchMany([[id, m]]), [patchMany]);
  return { overlay, patch, patchMany };
}

/** One status write path: overlay always, CorpusPort for real (non-seed) rows. */
export function useStickyActions(store: CorpusStore, api: StickyOverlayApi) {
  return useCallback((v: StickyView, status: EffStatus, extra: Partial<StickyMeta> = {}) => {
    api.patch(v.id, { status, ...extra });
    if (!v.seed) void store.port.updateStickyStatus(v.id, status).then(() => store.refresh());
  }, [store, api]);
}

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------
export function authorStamp(a: StickyView['author']): { cls: string; label: string } {
  if (a === 'ai') return { cls: 'stamp-mcp', label: '⚡ Kiro MCP' };
  if (a === 'user') return { cls: 'stamp-user', label: '✎ My note' };
  return { cls: 'stamp-rule', label: '⚙ Rule' };
}

export function displayBody(v: StickyView, store: CorpusStore): string {
  const cid = v.conceptIds[0];
  return formatStickyBody({ body: v.body, ruleId: v.body !== v.raw.body ? undefined : v.ruleId, conceptTitle: cid ? store.conceptTitle(cid) : undefined, freshnessPercent: cid ? store.freshness(cid).percent : undefined });
}

export function artifactOptions(store: CorpusStore): SilverArtifact[] {
  const latest = new Map<string, SilverArtifact>();
  for (const a of store.snapshot?.artifacts ?? []) { const cur = latest.get(a.lineageKey); if (!cur || a.version > cur.version) latest.set(a.lineageKey, a); }
  return [...latest.values()].sort((a, b) => new Date(b.lastTouched).getTime() - new Date(a.lastTouched).getTime()).slice(0, 60);
}

export function LinkPickers({ store, onAddArtifact, onAddConcept, exclude }: { store: CorpusStore; onAddArtifact: (id: string) => void; onAddConcept: (id: string) => void; exclude: string[] }) {
  const concepts = store.snapshot?.concepts ?? [];
  return (
    <div className="fs-pickers">
      <select aria-label="Attach a file" value="" onChange={(e) => { if (e.target.value) onAddArtifact(e.target.value); }}>
        <option value="">📄 Attach file…</option>
        {artifactOptions(store).filter((a) => !exclude.includes(a.id)).map((a) => <option key={a.id} value={a.id}>{a.title} · v{a.version}</option>)}
      </select>
      <select aria-label="Attach a C-DAC topic" value="" onChange={(e) => { if (e.target.value) onAddConcept(e.target.value); }}>
        <option value="">⬡ Attach C-DAC topic…</option>
        {SYLLABUS_MODULES.map((m) => {
          const list = concepts.filter((c) => c.module === m.slug && !exclude.includes(c.slug));
          return list.length ? <optgroup key={m.slug} label={m.short}>{list.map((c) => <option key={c.slug} value={c.slug}>{c.title}</option>)}</optgroup> : null;
        })}
      </select>
    </div>
  );
}

export function SignalSwatches({ value, onChange }: { value: Signal; onChange: (s: Signal) => void }) {
  return (
    <div className="fs-swatches" role="radiogroup" aria-label="Signal colour">
      {SIGNALS.map((s) => (
        <button key={s} type="button" role="radio" aria-checked={value === s} className={`fs-swatch sig-${s} ${value === s ? 'on' : ''}`} onClick={() => onChange(s)} title={SIGNAL_LONG[s]}>
          <i /> {SIGNAL_LABEL[s]}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Rail
// ---------------------------------------------------------------------------
type GroupMode = 'priority' | 'tier' | 'linked' | 'author';
const CAP = 5;

export interface FieldStickiesProps {
  store: CorpusStore;
  api: StickyOverlayApi;
  views: StickyView[];
  viewDay: string;
  today: string;
  isPast: boolean;
  activeArtifact: SilverArtifact | null;
  activeConceptIds: string[];
  onOpenArtifact: (id: string) => void;
  onOpenConcept: (id: string) => void;
  onVerify: (conceptId: string) => void;
  onOpenStudio: () => void;
}

export function FieldStickies(p: FieldStickiesProps) {
  const { toast } = useToast();
  const setStatus = useStickyActions(p.store, p.api);
  const [signals, setSignals] = useState<Set<Signal>>(new Set());
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<GroupMode>('priority');
  const [sort, setSort] = useState<SortMode>('urgency');
  const [showBacklog, setShowBacklog] = useState(false);
  const [showSnoozed, setShowSnoozed] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [collapsedBands, setCollapsedBands] = useState<Set<string>>(new Set());
  const [composer, setComposer] = useState<null | { artifactIds: string[]; conceptIds: string[] }>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [peeling, setPeeling] = useState<Set<string>>(new Set());
  const [arriving, setArriving] = useState<Set<string>>(new Set());
  const [undo, setUndo] = useState<null | { v: StickyView; label: string }>(null);
  const known = useRef<Set<string> | null>(null);
  const focusAfter = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // ---- which stickies belong on this day's board
  const board = useMemo(() => p.views.filter((v) => v.day === p.viewDay || (!p.isPast && (v.carriedTo === p.today || (v.pinnedSticky && (v.status !== 'done' || (v.doneAt ?? '').startsWith(p.today)))))), [p.views, p.viewDay, p.today, p.isPast]);
  const open = useMemo(() => board.filter((v) => v.status === 'open'), [board]);
  const snoozed = board.filter((v) => v.status === 'snoozed');
  const done = board.filter((v) => v.status === 'done' && (v.day === p.viewDay || (v.doneAt ?? '').startsWith(p.viewDay)));
  const pinnedCount = open.filter((v) => v.pinned).length;

  const activeIds = useMemo(() => new Set([p.activeArtifact?.id, ...p.activeConceptIds].filter(Boolean) as string[]), [p.activeArtifact, p.activeConceptIds]);
  const isLinkedToActive = useCallback((v: StickyView) => v.artifactIds.some((id) => activeIds.has(id)) || v.conceptIds.some((id) => activeIds.has(id)), [activeIds]);

  const artifactTitle = useCallback((id: string) => p.store.snapshot?.artifacts.find((a) => a.id === id)?.title ?? 'file', [p.store.snapshot]);
  const haystack = useCallback((v: StickyView) => [v.body, displayBody(v, p.store), v.takeaway ?? '', ...v.tags.map((t) => `#${t}`), ...v.artifactIds.map(artifactTitle), ...v.fileHints, ...v.conceptIds.map((c) => p.store.conceptTitle(c))].join(' ').toLowerCase(), [artifactTitle, p.store]);

  const q = query.trim().toLowerCase();
  const searched = useMemo(() => (q ? open.filter((v) => haystack(v).includes(q)) : open), [open, q, haystack]);
  const filtered = useMemo(() => {
    let list = signals.size ? searched.filter((v) => signals.has(v.signal)) : searched;
    if (group === 'linked') list = list.filter(isLinkedToActive);
    return sortViews(list, sort);
  }, [searched, signals, group, isLinkedToActive, sort]);
  const narrowing = Boolean(q) || signals.size > 0 || group !== 'priority';
  const visible = narrowing || showBacklog ? filtered : filtered.slice(0, CAP);
  const hiddenCount = filtered.length - visible.length;
  const linkedCount = open.filter(isLinkedToActive).length;

  // ---- arrival pulse for stickies that appear while the desk is open
  useEffect(() => {
    if (!p.store.snapshot) return;
    const ids = new Set(p.views.map((v) => v.id));
    if (known.current) {
      const fresh = [...ids].filter((id) => !known.current!.has(id));
      if (fresh.length) {
        setArriving((s) => new Set([...s, ...fresh]));
        window.setTimeout(() => setArriving((s) => { const n = new Set(s); fresh.forEach((id) => n.delete(id)); return n; }), 1200);
        listRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
    known.current = ids;
  }, [p.views, p.store.snapshot]);

  // keep keyboard focus on a card after Alt+↑/↓ reorders it
  useEffect(() => {
    if (!focusAfter.current) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-sticky-id="${CSS.escape(focusAfter.current)}"]`);
    el?.focus(); focusAfter.current = null;
  });

  // ---- keyboard: N opens composer, Esc closes it
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (document.activeElement as HTMLElement | null)?.tagName ?? '';
      if (/INPUT|TEXTAREA|SELECT/.test(tag) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() === 'n' && !p.isPast && !document.querySelector('.modal-backdrop, .studio-backdrop')) { e.preventDefault(); openComposer(); }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  useEffect(() => { if (!undo) return; const t = window.setTimeout(() => setUndo(null), 4000); return () => window.clearTimeout(t); }, [undo]);

  function openComposer(extraArtifact?: string) {
    const a = p.activeArtifact?.id;
    setComposer({ artifactIds: [...new Set([a, extraArtifact].filter(Boolean) as string[])], conceptIds: p.activeConceptIds.slice(0, 1) });
  }

  function clickChip(s: Signal | 'all', shift: boolean) {
    if (s === 'all') { setSignals(new Set()); return; }
    setSignals((cur) => {
      if (shift) { const n = new Set(cur); if (n.has(s)) n.delete(s); else n.add(s); return n; }
      return cur.size === 1 && cur.has(s) ? new Set() : new Set([s]);
    });
  }
  function clearFilters() { setSignals(new Set()); setQuery(''); setGroup('priority'); }

  // ---- actions
  function complete(v: StickyView) {
    setPeeling((s) => new Set(s).add(v.id));
    window.setTimeout(() => {
      setStatus(v, 'done', { doneAt: new Date().toISOString() });
      setPeeling((s) => { const n = new Set(s); n.delete(v.id); return n; });
      setUndo({ v, label: 'Sticky completed' });
    }, 220);
  }
  function reopen(v: StickyView) { setStatus(v, 'open', { snoozeUntil: undefined, doneAt: undefined }); }
  function snooze(v: StickyView, opt: 'tonight' | 'tomorrow' | 'weekend') {
    const until = snoozeTarget(opt);
    setStatus(v, 'snoozed', { snoozeUntil: until.toISOString() });
    setUndo({ v, label: `Snoozed until ${until.toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` });
  }
  function togglePin(v: StickyView, pinned = !v.pinned) { p.api.patch(v.id, { pinned }); toast(pinned ? 'Pinned to top' : 'Unpinned', pinned ? 'Stays on your desk across days until you unpin it.' : undefined, 'success'); }
  function linkArtifact(v: StickyView, artifactId: string) {
    if (v.artifactIds.includes(artifactId)) return;
    p.api.patch(v.id, { artifactIds: [...v.artifactIds, artifactId] });
    toast('File stitched to sticky', artifactTitle(artifactId), 'success');
  }
  function reorder(dragged: string, target: string | null, direction?: -1 | 1) {
    const ids = filtered.map((v) => v.id);
    const from = ids.indexOf(dragged);
    if (from === -1) return;
    ids.splice(from, 1);
    let to = target ? ids.indexOf(target) : from + (direction ?? 0);
    if (to < 0) to = 0; if (to > ids.length) to = ids.length;
    ids.splice(to, 0, dragged);
    p.api.patchMany(ids.map((id, i) => [id, { order: i }]));
    setSort('manual');
  }

  function onCardKey(e: ReactKeyboardEvent, v: StickyView) {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    focusAfter.current = v.id;
    reorder(v.id, null, e.key === 'ArrowUp' ? -1 : 1);
  }

  function dragTypes(e: DragEvent) { return Array.from(e.dataTransfer.types); }

  // ---- grouping
  const bands: Array<{ key: string; label: string; tone?: Tier; items: StickyView[] }> = useMemo(() => {
    if (group === 'tier') return (['gold', 'silver', 'bronze'] as Tier[]).map((t) => ({ key: t, label: TIER_LABEL[t], tone: t, items: visible.filter((v) => v.tier === t) }));
    if (group === 'author') return [
      { key: 'user', label: 'My notes', items: visible.filter((v) => v.author === 'user') },
      { key: 'ai', label: 'Kiro MCP / AI', items: visible.filter((v) => v.author === 'ai') },
      { key: 'rule', label: 'System rules', items: visible.filter((v) => v.author === 'rule') },
    ];
    return [{ key: 'all', label: '', items: visible }];
  }, [group, visible]);

  const counts = Object.fromEntries(SIGNALS.map((s) => [s, searched.filter((v) => v.signal === s).length])) as Record<Signal, number>;
  const emptyCopy = signals.size === 1 ? `No ${SIGNAL_LABEL[[...signals][0]!]} stickies ${p.isPast ? 'that day' : 'today'} — ${[...signals][0] === 'friction' ? 'your pipeline is clear.' : 'nothing waiting here.'}` : q ? `Nothing matches “${query}”.` : group === 'linked' ? 'No stickies are linked to the open file yet.' : `No open notes ${p.isPast ? 'that day' : 'right now'}.`;

  const cardProps = (v: StickyView) => ({
    v, store: p.store, active: isLinkedToActive(v), peeling: peeling.has(v.id), arriving: arriving.has(v.id),
    dragging: dragId === v.id, dropBefore: overId === v.id && dragId !== v.id,
    readOnly: p.isPast, api: p.api, today: p.today,
    onComplete: () => complete(v), onSnooze: (o: 'tonight' | 'tomorrow' | 'weekend') => snooze(v, o), onPin: () => togglePin(v),
    onOpenArtifact: p.onOpenArtifact, onOpenConcept: p.onOpenConcept, onVerify: p.onVerify, onResolve: (takeaway: string) => {
      p.api.patch(v.id, { takeaway: takeaway || 'Resolved', signal: 'win' });
      toast('Doubt resolved → Gold · Win', takeaway || undefined, 'success');
    },
    onKeyDown: (e: ReactKeyboardEvent) => onCardKey(e, v),
    onDragStart: (e: DragEvent) => { e.dataTransfer.setData(DT_STICKY, v.id); e.dataTransfer.effectAllowed = 'move'; setDragId(v.id); },
    onDragEnd: () => { setDragId(null); setOverId(null); },
    onDragOver: (e: DragEvent) => { const t = dragTypes(e); if (t.includes(DT_STICKY) || t.includes(DT_ARTIFACT)) { e.preventDefault(); setOverId(v.id); } },
    onDrop: (e: DragEvent) => {
      e.preventDefault(); setOverId(null);
      const art = e.dataTransfer.getData(DT_ARTIFACT); const sid = e.dataTransfer.getData(DT_STICKY);
      if (art) linkArtifact(v, art); else if (sid && sid !== v.id) reorder(sid, v.id);
      setDragId(null);
    },
  });

  return (
    <aside className="sticky-rail fs-rail" aria-label="Field stickies — Gold cognitive board">
      <header className="fs-head">
        <div className="fs-row1">
          <div>
            <span className="eyebrow fs-eyebrow"><i className="mp-dot mp-gold" /> 03 GOLD · COGNITIVE BOARD</span>
            <h2>Field stickies <span className="fs-count">{open.length} open · {pinnedCount} pinned</span></h2>
          </div>
          <div className="fs-head-actions">
            {!p.isPast && <button className="fs-btn fs-btn-ink" onClick={() => (composer ? setComposer(null) : openComposer())} aria-expanded={Boolean(composer)} title="New note (N)">＋ Note</button>}
            <button className="fs-btn" onClick={p.onOpenStudio} title="Sticky Studio — every day’s stickies">All days <b>{p.views.length}</b>↗</button>
          </div>
        </div>

        <div className="fs-chips" role="toolbar" aria-label="Filter by signal (Shift+click to combine)">
          <button className={`fs-chip ${signals.size === 0 ? 'on' : ''}`} aria-pressed={signals.size === 0} onClick={() => clickChip('all', false)}>All <b>{searched.length}</b></button>
          {SIGNALS.map((s) => (
            <button key={s} className={`fs-chip sig-${s} ${signals.has(s) ? 'on' : ''}`} aria-pressed={signals.has(s)} onClick={(e) => clickChip(s, e.shiftKey)} title={`${SIGNAL_LONG[s]} · Shift+click to combine`}>
              <i /> {SIGNAL_LABEL[s]} <b>{counts[s]}</b>
            </button>
          ))}
        </div>

        <div className="fs-tools">
          <label className="fs-search"><span aria-hidden>⌕</span><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search notes, files, topics, #tags" aria-label="Search stickies" onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }} /></label>
          <select className="fs-select" value={group} onChange={(e) => setGroup(e.target.value as GroupMode)} aria-label="Group or view">
            <option value="priority">Priority</option>
            <option value="tier">B → S → G tier</option>
            <option value="linked">Linked to open file</option>
            <option value="author">By author</option>
          </select>
          <button className="fs-select fs-sort" onClick={() => setSort((s) => (s === 'urgency' ? 'newest' : s === 'newest' ? 'manual' : 'urgency'))} title="Cycle sort: urgency → newest → manual (drag)">
            {sort === 'urgency' ? '⇅ Urgent' : sort === 'newest' ? '⇅ New' : '⇅ Drag'}
          </button>
        </div>
      </header>

      <div className="fs-body" ref={listRef}>
        {linkedCount > 0 && group !== 'linked' && p.activeArtifact && (
          <button className="fs-linked-banner" onClick={() => setGroup('linked')}>
            <i /> {linkedCount} sticky{linkedCount === 1 ? '' : 'ies'} linked to <b>{p.activeArtifact.title}</b> <span>Filter →</span>
          </button>
        )}

        {composer && <Composer store={p.store} api={p.api} today={p.today} initial={composer} onClose={() => setComposer(null)} />}

        {!composer && !p.isPast && (
          <div className={`fs-dropzone ${overId === '__new' ? 'over' : ''}`}
            onDragOver={(e) => { if (dragTypes(e).includes(DT_ARTIFACT)) { e.preventDefault(); setOverId('__new'); } }}
            onDragLeave={() => setOverId(null)}
            onDrop={(e) => { const a = e.dataTransfer.getData(DT_ARTIFACT); setOverId(null); if (a) { e.preventDefault(); openComposer(a); } }}
            onClick={() => openComposer()} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') openComposer(); }}>
            ✎ Jot a doubt or reminder… <kbd>N</kbd> <small>or drop a trail file here</small>
          </div>
        )}

        {dragId && (
          <div className={`fs-pinzone ${overId === '__pin' ? 'over' : ''}`}
            onDragOver={(e) => { if (dragTypes(e).includes(DT_STICKY)) { e.preventDefault(); setOverId('__pin'); } }}
            onDragLeave={() => setOverId(null)}
            onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData(DT_STICKY); const v = open.find((x) => x.id === id); if (v) togglePin(v, true); setDragId(null); setOverId(null); }}>
            📌 Drop here to pin across days
          </div>
        )}

        <div className="fs-list">
          {bands.map((band) => (
            <section key={band.key} className={`fs-band ${band.tone ? `tier-${band.tone}` : ''}`}>
              {band.label && (
                <button className="fs-band-head" onClick={() => setCollapsedBands((s) => { const n = new Set(s); if (n.has(band.key)) n.delete(band.key); else n.add(band.key); return n; })} aria-expanded={!collapsedBands.has(band.key)}>
                  {band.tone && <i className={`mp-dot mp-${band.tone}`} />} <span>{band.label}</span> <b>{band.items.length}</b> <em>{collapsedBands.has(band.key) ? '▸' : '▾'}</em>
                </button>
              )}
              {!collapsedBands.has(band.key) && band.items.map((v) => <StickyCard key={v.id} {...cardProps(v)} />)}
            </section>
          ))}

          {!filtered.length && (
            <div className="fs-empty">
              <span className="fs-empty-mark">✳</span>
              <b>{emptyCopy}</b>
              <div>
                {narrowing && <button className="fs-btn" onClick={clearFilters}>Clear filters</button>}
                {!p.isPast && <button className="fs-btn fs-btn-ink" onClick={() => openComposer()}>＋ Jot a note</button>}
              </div>
            </div>
          )}
        </div>

        {hiddenCount > 0 && <button className="fs-backlog" onClick={() => setShowBacklog(true)}>Stacked backlog <b>+{hiddenCount}</b> ▾</button>}
        {showBacklog && !narrowing && filtered.length > CAP && <button className="fs-backlog" onClick={() => setShowBacklog(false)}>Fold backlog ▴</button>}

        {snoozed.length > 0 && (
          <div className="fs-fold">
            <button className="fs-fold-head" onClick={() => setShowSnoozed((v) => !v)} aria-expanded={showSnoozed}>◷ Snoozed <b>{snoozed.length}</b> <em>{showSnoozed ? '▾' : '▸'}</em></button>
            {showSnoozed && snoozed.map((v) => (
              <div key={v.id} className={`fs-mini sig-${v.signal}`}><i /><span>{displayBody(v, p.store)}</span><small>until {v.snoozeUntil ? new Date(v.snoozeUntil).toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : 'later'}</small><button onClick={() => reopen(v)}>Wake</button></div>
            ))}
          </div>
        )}
        {done.length > 0 && (
          <div className="fs-fold">
            <button className="fs-fold-head" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>✓ Completed {p.isPast ? 'that day' : 'today'} <b>{done.length}</b> <em>{showDone ? '▾' : '▸'}</em></button>
            {showDone && done.map((v) => (
              <div key={v.id} className={`fs-mini done sig-${v.signal}`}><i /><span>{displayBody(v, p.store)}</span><button onClick={() => reopen(v)}>Reopen</button></div>
            ))}
          </div>
        )}
      </div>

      {undo && (
        <div className="fs-undo" role="status">
          <span>{undo.label}</span>
          <button onClick={() => { reopen(undo.v); setUndo(null); }}>Undo</button>
        </div>
      )}
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Composer
// ---------------------------------------------------------------------------
export function Composer({ store, api, today, initial, onClose, compact }: { store: CorpusStore; api: StickyOverlayApi; today: string; initial: { artifactIds: string[]; conceptIds: string[] }; onClose: () => void; compact?: boolean }) {
  const { toast } = useToast();
  const [body, setBody] = useState('');
  const [signal, setSignal] = useState<Signal>('insight');
  const [pin, setPin] = useState(false);
  const [artifactIds, setArtifactIds] = useState(initial.artifactIds);
  const [conceptIds, setConceptIds] = useState(initial.conceptIds);
  const [saving, setSaving] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);

  async function save() {
    const text = body.trim();
    if (!text || saving) return;
    setSaving(true);
    try {
      const s = await store.port.addSticky({ body: text, kind: KIND_FOR_SIGNAL[signal], artifactId: artifactIds[0], conceptId: conceptIds[0], day: today });
      api.patch(s.id, { signal, artifactIds, conceptIds, pinned: pin, tags: parseTags(text) });
      await store.refresh();
      toast('Sticky saved', `${SIGNAL_LABEL[signal]}${artifactIds.length + conceptIds.length ? ` · ${artifactIds.length + conceptIds.length} link${artifactIds.length + conceptIds.length === 1 ? '' : 's'}` : ''} · appended to Bronze`, 'success');
      onClose();
    } finally { setSaving(false); }
  }
  const title = (id: string) => store.snapshot?.artifacts.find((a) => a.id === id)?.title ?? 'file';

  return (
    <div className={`fs-composer sig-${signal} ${compact ? 'compact' : ''}`} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); } }}>
      <textarea ref={ref} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What’s the doubt, reminder or small win? Use #exam #doubt #interview" rows={3} aria-label="Sticky text" />
      {(artifactIds.length > 0 || conceptIds.length > 0) && (
        <div className="fs-links">
          <span className="fs-links-label">Auto-linked</span>
          {artifactIds.map((id) => <span key={id} className="fs-link file">📄 {title(id)} <button aria-label="Remove link" onClick={() => setArtifactIds((l) => l.filter((x) => x !== id))}>×</button></span>)}
          {conceptIds.map((id) => <span key={id} className="fs-link concept">⬡ {store.conceptTitle(id)} <button aria-label="Remove link" onClick={() => setConceptIds((l) => l.filter((x) => x !== id))}>×</button></span>)}
        </div>
      )}
      <LinkPickers store={store} exclude={[...artifactIds, ...conceptIds]} onAddArtifact={(id) => setArtifactIds((l) => [...l, id])} onAddConcept={(id) => setConceptIds((l) => [...l, id])} />
      <SignalSwatches value={signal} onChange={setSignal} />
      <div className="fs-composer-foot">
        <label className="fs-toggle"><input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} /> 📌 Pin across days</label>
        <span>
          <button className="fs-btn" onClick={onClose}>Cancel</button>
          <button className="fs-btn fs-btn-ink" disabled={!body.trim() || saving} onClick={() => void save()}>Save <kbd>⌘↵</kbd></button>
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------
interface CardProps {
  v: StickyView; store: CorpusStore; api: StickyOverlayApi; today: string;
  active: boolean; peeling: boolean; arriving: boolean; dragging: boolean; dropBefore: boolean; readOnly: boolean;
  onComplete: () => void; onSnooze: (o: 'tonight' | 'tomorrow' | 'weekend') => void; onPin: () => void;
  onOpenArtifact: (id: string) => void; onOpenConcept: (id: string) => void; onVerify: (id: string) => void; onResolve: (t: string) => void;
  onKeyDown: (e: ReactKeyboardEvent) => void;
  onDragStart: (e: DragEvent) => void; onDragEnd: () => void; onDragOver: (e: DragEvent) => void; onDrop: (e: DragEvent) => void;
}

const ERR_RE = /error|exception|failed|cannot resolve/i;

function StickyCard(c: CardProps) {
  const { v, store } = c;
  const [menu, setMenu] = useState<null | 'snooze' | 'more'>(null);
  const [editing, setEditing] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [takeaway, setTakeaway] = useState('');
  const [expanded, setExpanded] = useState(false);
  const text = displayBody(v, store);
  const long = text.length > 170;
  const cid = v.conceptIds[0];
  const fresh = cid ? store.freshness(cid) : null;
  const stamp = authorStamp(v.author);
  const fastener = v.pinned ? 'pin' : v.author === 'ai' ? 'bolt' : v.author === 'user' ? 'tape' : 'clip';

  useEffect(() => {
    if (!menu) return;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null); };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [menu]);

  // Context-aware primary action: the exact next step for this note.
  const primary = useMemo((): null | { label: string; run: () => void; tone: string } => {
    const events = store.snapshot?.events ?? [];
    if (v.ruleId === 'repeat-error' || (v.signal === 'friction' && ERR_RE.test(v.body))) {
      const err = [...events].reverse().find((e) => Number((e.payload as Record<string, unknown> | null)?.['exitCode'] ?? 0) > 0 && ((e.artifactId && v.artifactIds.includes(e.artifactId)) || (e.conceptId && v.conceptIds.includes(e.conceptId))));
      const target = err?.artifactId ?? v.artifactIds[0];
      if (target) return { label: '🔍 Open error trace', run: () => c.onOpenArtifact(target), tone: 'friction' };
    }
    if (v.author === 'user' && !v.takeaway && (v.signal === 'insight' || v.signal === 'friction')) return { label: '✓ Mark resolved', run: () => setResolving(true), tone: 'win' };
    if (cid && (v.signal === 'friction' || store.conceptState(cid).status === 'borrowed')) return { label: '⚡ Verify in 20s', run: () => c.onVerify(cid), tone: 'friction' };
    if (cid && (v.ruleId === 'watched-not-run' || v.signal === 'next' || v.signal === 'insight')) return { label: '▶ Open linked concept', run: () => c.onOpenConcept(cid), tone: 'next' };
    if (v.artifactIds[0]) return { label: '📄 Open file', run: () => c.onOpenArtifact(v.artifactIds[0]!), tone: 'next' };
    return null;
  }, [v, cid, store, c]);

  const meta = v.author === 'rule'
    ? (fresh && v.signal === 'friction' ? `${fresh.percent}% fresh · auto` : 'auto-generated')
    : relTime(v.createdAt);

  return (
    <article
      data-sticky-id={v.id}
      tabIndex={0}
      aria-label={`${SIGNAL_LONG[v.signal]} sticky: ${text}. Alt+Arrow keys reorder.`}
      className={`fs-card sig-${v.signal} ${c.active ? 'is-active' : ''} ${c.peeling ? 'is-peeling' : ''} ${c.arriving ? 'is-arriving' : ''} ${c.dragging ? 'is-dragging' : ''} ${c.dropBefore ? 'drop-before' : ''} ${editing ? 'is-editing' : ''}`}
      onKeyDown={c.onKeyDown}
      onDragOver={c.onDragOver}
      onDragLeave={() => void 0}
      onDrop={c.onDrop}
    >
      <span className={`fs-fastener f-${fastener}`} aria-hidden />
      <div className="fs-z1">
        {!c.readOnly && <span className="fs-grip" draggable onDragStart={c.onDragStart} onDragEnd={c.onDragEnd} title="Drag to reorder · Alt+↑/↓" aria-hidden>⋮⋮</span>}
        <span className="fs-signal"><i />{SIGNAL_LONG[v.signal]}</span>
        <span className={`fs-stamp ${stamp.cls}`}>{stamp.label}</span>
        {c.active && <span className="fs-activepill">● Active file</span>}
        <span className="fs-meta">{meta}</span>
        {!c.readOnly && <button className={`fs-pinbtn ${v.pinned ? 'on' : ''}`} onClick={c.onPin} aria-pressed={v.pinned} title={v.pinned ? 'Unpin' : 'Pin to top across days'}>📌</button>}
      </div>

      {(v.carriedFrom || (v.pinnedSticky && v.day !== c.today)) && (
        <div className="fs-provenance">{v.carriedFrom ? `↺ Carried over from ${shortDay(v.carriedFrom)}` : `📌 Pinned since ${shortDay(v.day)}`}</div>
      )}

      {editing ? (
        <Editor v={v} store={store} api={c.api} onClose={() => setEditing(false)} />
      ) : (
        <>
          <p className={`fs-text ${long && !expanded ? 'clamped' : ''}`} onClick={() => { if (!c.readOnly) setEditing(true); }} title={c.readOnly ? undefined : 'Click to edit, re-colour, tag or link'}>{text}</p>
          {long && <button className="fs-more" onClick={() => setExpanded((x) => !x)}>{expanded ? 'Show less ▴' : 'Read more ▾'}</button>}
          {v.takeaway && <div className="fs-takeaway"><b>Takeaway</b> {v.takeaway}</div>}
          {v.tags.length > 0 && <div className="fs-tags">{v.tags.map((t) => <span key={t}>#{t}</span>)}</div>}
          <div className="fs-z3">
            {v.conceptIds.map((id) => <button key={id} className="fs-link concept" onClick={() => c.onOpenConcept(id)} title="Open in Mindmap">⬡ {store.conceptTitle(id)} ↗</button>)}
            {v.artifactIds.map((id) => <button key={id} className="fs-link file" onClick={() => c.onOpenArtifact(id)} title="Open in Artifact Inspector">📄 {store.snapshot?.artifacts.find((a) => a.id === id)?.title ?? 'file'} ↗</button>)}
            {v.fileHints.map((h) => <span key={h} className="fs-link file ghost">📄 {h}</span>)}
            {!c.readOnly && <button className={`fs-link add ${v.tier === 'bronze' ? 'nudge' : ''}`} onClick={() => setEditing(true)}>＋ Link{v.tier === 'bronze' ? ' file/topic' : ''}</button>}
          </div>
        </>
      )}

      {resolving && (
        <form className="fs-resolve" onSubmit={(e) => { e.preventDefault(); c.onResolve(takeaway.trim()); setResolving(false); }}>
          <input autoFocus value={takeaway} onChange={(e) => setTakeaway(e.target.value)} placeholder="What solved it? (one line, optional)" aria-label="What solved it" onKeyDown={(e) => { if (e.key === 'Escape') setResolving(false); }} />
          <button className="fs-btn fs-btn-ink" type="submit">Promote to Win</button>
        </form>
      )}

      {!c.readOnly && !editing && (
        <div className="fs-z4">
          {primary ? <button className={`fs-primary tone-${primary.tone}`} onClick={primary.run}>{primary.label}</button> : <span />}
          <span className="fs-micro">
            <button onClick={c.onComplete} title="Done (peel off)">✓ Done</button>
            <span className="fs-pop-anchor">
              <button onClick={() => setMenu((m) => (m === 'snooze' ? null : 'snooze'))} aria-expanded={menu === 'snooze'} title="Snooze">◷</button>
              {menu === 'snooze' && (
                <div className="fs-pop" role="menu">
                  <button role="menuitem" onClick={() => { setMenu(null); c.onSnooze('tonight'); }}>Later tonight <small>+3h</small></button>
                  <button role="menuitem" onClick={() => { setMenu(null); c.onSnooze('tomorrow'); }}>Tomorrow <small>9:00 AM</small></button>
                  <button role="menuitem" onClick={() => { setMenu(null); c.onSnooze('weekend'); }}>Before weekend review <small>Sat</small></button>
                </div>
              )}
            </span>
            <span className="fs-pop-anchor">
              <button onClick={() => setMenu((m) => (m === 'more' ? null : 'more'))} aria-expanded={menu === 'more'} title="More">•••</button>
              {menu === 'more' && (
                <div className="fs-pop" role="menu">
                  <button role="menuitem" onClick={() => { setMenu(null); setEditing(true); }}>Edit, re-colour & link</button>
                  <button role="menuitem" onClick={() => { setMenu(null); c.onPin(); }}>{v.pinned ? 'Unpin' : 'Pin across days'}</button>
                  {v.author === 'user' && !v.takeaway && <button role="menuitem" onClick={() => { setMenu(null); setResolving(true); }}>Resolve with takeaway</button>}
                  <button role="menuitem" onClick={() => { setMenu(null); void navigator.clipboard?.writeText(text); }}>Copy text</button>
                </div>
              )}
            </span>
          </span>
        </div>
      )}
    </article>
  );
}

function Editor({ v, store, api, onClose }: { v: StickyView; store: CorpusStore; api: StickyOverlayApi; onClose: () => void }) {
  const [body, setBody] = useState(displayBody(v, store));
  const [signal, setSignal] = useState<Signal>(v.signal);
  const [tags, setTags] = useState(v.tags.map((t) => `#${t}`).join(' '));
  const [artifactIds, setArtifactIds] = useState(v.artifactIds);
  const [conceptIds, setConceptIds] = useState(v.conceptIds);
  const title = (id: string) => store.snapshot?.artifacts.find((a) => a.id === id)?.title ?? 'file';
  function save() {
    const original = displayBody(v, store);
    const next = body.trim();
    const keep = v.body !== v.raw.body ? v.body : undefined;
    api.patch(v.id, { body: next && next !== original ? next : keep, signal, tags: parseTags(`${tags} ${body}`), artifactIds, conceptIds });
    onClose();
  }
  return (
    <div className="fs-editor" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } }}>
      <textarea autoFocus value={body} onChange={(e) => setBody(e.target.value)} rows={4} aria-label="Edit sticky text" />
      <SignalSwatches value={signal} onChange={setSignal} />
      <input className="fs-taginput" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="#exam #doubt #interview" aria-label="Tags" />
      <div className="fs-links">
        {artifactIds.map((id) => <span key={id} className="fs-link file">📄 {title(id)} <button aria-label="Remove link" onClick={() => setArtifactIds((l) => l.filter((x) => x !== id))}>×</button></span>)}
        {conceptIds.map((id) => <span key={id} className="fs-link concept">⬡ {store.conceptTitle(id)} <button aria-label="Remove link" onClick={() => setConceptIds((l) => l.filter((x) => x !== id))}>×</button></span>)}
        {!artifactIds.length && !conceptIds.length && <span className="fs-links-label">Unlinked · Bronze raw note</span>}
      </div>
      <LinkPickers store={store} exclude={[...artifactIds, ...conceptIds]} onAddArtifact={(id) => setArtifactIds((l) => [...l, id])} onAddConcept={(id) => setConceptIds((l) => [...l, id])} />
      <div className="fs-composer-foot">
        <small>⌘↵ save · Esc cancel</small>
        <span><button className="fs-btn" onClick={onClose}>Cancel</button><button className="fs-btn fs-btn-ink" onClick={save}>Save</button></span>
      </div>
    </div>
  );
}

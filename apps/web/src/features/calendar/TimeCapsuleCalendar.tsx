// TimeCapsuleCalendar — 03 GOLD temporal command center.
// Past = immutable Bronze capsules · Today = live pulse · Future = decay
// cliffs R(t+Δd) + learner plans. Reads only via CorpusPort/store; plans live
// in calendarPlanStore; "Send to desk" is the explicit write (addSticky).
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent as RDragEvent, type MouseEvent as RMouseEvent, type ReactNode } from 'react';
import { DEFAULT_DECAY, getConceptStateAsOf } from '@corpus/engine';
import type { DayMindmapProjection } from '@corpus/contracts';
import type { CorpusStore } from '../../app/useCorpus';
import { useToast } from '../../app/Toasts';
import { SYLLABUS_MODULES } from '../../data/seed';
import { keyFor, prettyDate, shiftDay, todayKey, istDayTime } from '../../lib/time';
import { parseFileInWorker } from '../../parsers/workerClient';
import { MAX_FILE_BYTES } from '../../parsers/parse';
import { buildViews, SIGNAL_LONG, type StickyView } from '../../lib/stickyModel';
import { displayBody, useStickyActions, useStickyOverlay } from '../../components/FieldStickies';
import { HonestyPill, MasteryRing, TypeStamp } from '../grammar';
import { masteryOf } from '../mastery';
import { honestyLabel, istClock, moduleShortLabel } from '../desk/trailViewModel';
import { buildLineages, riskNodes, budgetFor, type ConceptRead, type ConceptStatus } from '../vault/vaultViewModel';
import { interviewPackMarkdown } from '../vault/kiroLens';
import { CodeView, ConceptPicker, PopPill, VerifyDrill, useUndo } from '../vault/VaultParts';
import {
  SLOTS, atRiskOn, attributedByDay, buildCapsule, dayNum, decayCliffs, diffDays, endOfDayMs, eventsByDay, istHour, mixLabel, mixTotal,
  mondayOf, rangeDays, rangeReview, slotForHour, type Cliff, type ConceptLite, type DayCapsule, type Slot, type StateLite,
} from './calendarViewModel';
import { useCalendarPlan, type BlockKind, type PlanBlock } from './calendarPlanStore';
import { parseQuickPlan } from './quickPlan';

export interface CalendarProps {
  store: CorpusStore;
  onResurrect: (day: string) => void;
  onOpenArtifact?: (id: string) => void;
  onOpenConcept?: (slug: string) => void;
  capsuleClosedToday: boolean;
}

type View = 'horizon' | 'week' | 'month';
type Filter = 'all' | 'verified' | 'issues' | 'passive' | 'stickies' | 'scheduled';
const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: 'All activity' }, { id: 'verified', label: '● Verified runs' }, { id: 'issues', label: '⚠ Errors & decay' },
  { id: 'passive', label: '👁 Passive only' }, { id: 'stickies', label: '📌 Has stickies' }, { id: 'scheduled', label: '🎯 Scheduled' },
];
const DT_PLAN = 'application/x-corpus-plan';
const DT_BLOCK = 'application/x-corpus-block';
const KIND_ICON: Record<BlockKind, string> = { verify: '⚡', study: '✎', exam: '🎯', doubt: '?', resurrect: '☠' };
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface PlanPayload { title: string; kind: BlockKind; minutes: number; conceptId?: string; artifactId?: string }

async function copyText(t: string): Promise<boolean> { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } }
const fmt = (day: string, o: Intl.DateTimeFormatOptions) => prettyDate(`${day}T12:00:00+05:30`, o);

export function Calendar(p: CalendarProps) {
  const { toast } = useToast();
  const store = p.store;
  const snap = store.snapshot;
  const ws = snap?.health.mode ?? 'demo';
  const today = todayKey();
  const nowMs = Date.now();
  const plan = useCalendarPlan(ws);
  const stickyApi = useStickyOverlay(ws);
  const setStickyStatus = useStickyActions(store, stickyApi);
  const { setUndo, bar: undoBar } = useUndo();

  const [view, setView] = useState<View>('horizon');
  const [anchor, setAnchor] = useState(today);
  const [selected, setSelected] = useState(today);
  const [range, setRange] = useState<null | { from: string; to: string }>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [module, setModule] = useState('all');
  const [dockOpen, setDockOpen] = useState(true);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quick, setQuick] = useState('');
  const [dropDay, setDropDay] = useState<string | null>(null);
  const dragAnchor = useRef<string | null>(null);
  const quickRef = useRef<HTMLInputElement>(null);

  // ---- data
  const concepts: ConceptLite[] = useMemo(() => (snap?.concepts ?? []).map((c) => ({ slug: c.slug, title: c.title, module: c.module })), [snap?.concepts]);
  const conceptBy = useMemo(() => new Map(concepts.map((c) => [c.slug, c])), [concepts]);
  const moduleNames = useMemo(() => Object.fromEntries(SYLLABUS_MODULES.map((m) => [m.slug, moduleShortLabel(m.slug, m.short)])), []);
  const stateOf = useCallback((slug: string): StateLite => { const s = store.conceptState(slug); return { status: s.status as StateLite['status'], lastReinforcedAt: s.lastReinforcedAt, stabilityDays: s.stabilityDays }; }, [store]);
  const byDay = useMemo(() => eventsByDay(snap?.events ?? []), [snap?.events]);
  const attributed = useMemo(() => attributedByDay(snap?.artifacts ?? []), [snap?.artifacts]);
  const capInput = useMemo(() => ({ events: snap?.events ?? [], artifacts: snap?.artifacts ?? [], conceptModule: (s: string) => conceptBy.get(s)?.module }), [snap, conceptBy]);
  const capCache = useMemo(() => new Map<string, DayCapsule>(), [capInput, byDay, attributed]); // eslint-disable-line react-hooks/exhaustive-deps
  const capsule = useCallback((day: string): DayCapsule => {
    let c = capCache.get(day);
    if (!c) { c = buildCapsule(day, byDay.get(day) ?? [], capInput, attributed.get(day) ?? []); if (day === today && p.capsuleClosedToday) c = { ...c, frozen: true }; capCache.set(day, c); }
    return c;
  }, [capCache, byDay, capInput, attributed, today, p.capsuleClosedToday]);
  const cliffs = useMemo(() => decayCliffs(concepts, stateOf, today, nowMs, 35), [concepts, stateOf, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const cliffsByDay = useMemo(() => { const m = new Map<string, Cliff[]>(); for (const c of cliffs) { const l = m.get(c.day); if (l) l.push(c); else m.set(c.day, [c]); } return m; }, [cliffs]);
  const stickyViews = useMemo(() => buildViews(snap?.stickies ?? [], stickyApi.overlay, snap?.artifacts ?? [], nowMs), [snap?.stickies, stickyApi.overlay, snap?.artifacts]); // eslint-disable-line react-hooks/exhaustive-deps
  const linkedStickyIds = useMemo(() => new Set(plan.blocks.map((b) => b.stickyId).filter(Boolean) as string[]), [plan.blocks]);
  const stickiesOnDay = useCallback((day: string): StickyView[] => stickyViews.filter((v) => !v.seed && !linkedStickyIds.has(v.id) && (
    (v.status === 'snoozed' && v.snoozeUntil && keyFor(v.snoozeUntil) === day) || (v.status !== 'snoozed' && v.day === day)
  )), [stickyViews, linkedStickyIds]);
  const blocksOn = useCallback((day: string) => plan.blocks.filter((b) => b.day === day).sort((a, b) => (a.time ?? a.slot).localeCompare(b.time ?? b.slot)), [plan.blocks]);

  // ---- visible days
  const days = useMemo(() => {
    if (view === 'week') return rangeDays(mondayOf(anchor), 7);
    if (view === 'month') { const first = `${anchor.slice(0, 8)}01`; return rangeDays(mondayOf(first), 42); }
    return rangeDays(shiftDay(mondayOf(anchor), -14), 35);
  }, [view, anchor]);
  const rangeLabel = view === 'month' ? fmt(`${anchor.slice(0, 8)}01`, { month: 'long', year: 'numeric' }) : `${fmt(days[0]!, { month: 'short', day: 'numeric' })} – ${fmt(days[days.length - 1]!, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  function nav(dir: -1 | 1) {
    if (view === 'month') { const [y, m] = anchor.split('-').map(Number); const d = new Date(Date.UTC(y!, m! - 1 + dir, 1)); setAnchor(d.toISOString().slice(0, 10)); }
    else setAnchor(shiftDay(anchor, dir * 7));
  }
  function goToday() { setAnchor(today); setSelected(today); setRange(null); }

  // ---- filters
  const matches = useCallback((day: string): boolean => {
    const c = capsule(day);
    const fut = day > today;
    const st = stickiesOnDay(day);
    const bl = blocksOn(day);
    let ok = true;
    if (filter === 'verified') ok = c.mix.verified > 0;
    else if (filter === 'issues') ok = c.errors > 0 || (cliffsByDay.get(day)?.length ?? 0) > 0;
    else if (filter === 'passive') ok = !fut && c.traces > 0 && c.mix.verified === 0 && c.mix.passive > 0;
    else if (filter === 'stickies') ok = st.length > 0;
    else if (filter === 'scheduled') ok = bl.length > 0 || (fut && st.length > 0);
    if (ok && module !== 'all') ok = c.modules.some((m) => m.slug === module) || bl.some((b) => b.conceptId && conceptBy.get(b.conceptId)?.module === module) || (cliffsByDay.get(day) ?? []).some((x) => x.module === module);
    return ok;
  }, [capsule, today, stickiesOnDay, blocksOn, filter, module, cliffsByDay, conceptBy]);

  // ---- plan actions
  function addBlock(day: string, x: PlanPayload & { slot?: Slot; time?: string; source: PlanBlock['source'] }) {
    if (day < today) { toast('Plans live in the future', 'Pick today or a later day — the past is an immutable capsule.', 'warning'); return null; }
    const b = plan.add({ day, slot: x.slot ?? 'evening', time: x.time, minutes: x.minutes, kind: x.kind, title: x.title, conceptId: x.conceptId, artifactId: x.artifactId, source: x.source });
    toast(`${KIND_ICON[x.kind]} Scheduled for ${fmt(day, { weekday: 'short', day: 'numeric', month: 'short' })}`, `${x.title} · ${x.minutes}m`, 'success');
    return b;
  }
  function moveBlock(id: string, day: string, slot?: Slot) {
    const b = plan.blocks.find((x) => x.id === id); if (!b) return;
    if (day < today) { toast('Plans live in the future', undefined, 'warning'); return; }
    const prev = { day: b.day, slot: b.slot };
    plan.patch(id, { day, slot: slot ?? b.slot });
    setUndo({ label: `Moved “${b.title}” to ${fmt(day, { weekday: 'short', day: 'numeric', month: 'short' })}`, run: () => plan.patch(id, prev) });
  }
  function deleteBlock(b: PlanBlock) { plan.remove(b.id); setUndo({ label: `Removed “${b.title}”`, run: () => plan.restore(b) }); }
  async function sendToDesk(b: PlanBlock) {
    const s = await store.port.addSticky({ body: `${KIND_ICON[b.kind]} Planned: ${b.title} · ${b.minutes}m${b.time ? ` · ${b.time}` : ''}`, kind: b.kind === 'doubt' ? 'insight' : 'todo', day: b.day, conceptId: b.conceptId, artifactId: b.artifactId });
    plan.patch(b.id, { stickyId: s.id });
    await store.refresh();
    toast('Sent to that day’s desk', 'Saved as a real sticky (1 Bronze event) — visible on the Living Desk and Sticky Studio.', 'success');
  }
  function autoSchedule() {
    const horizon = shiftDay(today, 7);
    const planned = new Set(plan.blocks.filter((b) => b.day >= today && b.conceptId).map((b) => b.conceptId));
    const picks = cliffs.filter((c) => c.day <= shiftDay(today, 10) && !planned.has(c.slug)).slice(0, 3);
    const fallback = picks.length ? picks : concepts.map((c) => ({ c, r: store.freshness(c.slug).percent, s: stateOf(c.slug).status })).filter((x) => x.s !== 'none' && x.r < 70 && !planned.has(x.c.slug)).sort((a, b) => a.r - b.r).slice(0, 3).map((x) => ({ slug: x.c.slug, title: x.c.title, module: x.c.module, day: shiftDay(today, 1), to: 'fading' as const, percent: x.r }));
    if (!fallback.length) { toast('Nothing is about to decay', 'Every studied concept stays fresh for the next 10 days.', 'success'); return; }
    fallback.forEach((c, i) => {
      let d = shiftDay(c.day, -1); if (d <= today) d = shiftDay(today, 1 + i); if (d > horizon) d = horizon;
      plan.add({ day: d, slot: 'evening', time: '19:00', minutes: 20, kind: 'verify', title: `${c.title} recall`, conceptId: c.slug, source: 'auto' });
    });
    toast(`✦ ${fallback.length} recovery block${fallback.length === 1 ? '' : 's'} scheduled`, 'Each sits the evening before its decay cliff.', 'success');
  }
  const parsedQuick = useMemo(() => (quick.trim().length > 2 ? parseQuickPlan(quick, today, concepts, moduleNames) : null), [quick, today, concepts, moduleNames]);
  function submitQuick() {
    if (!parsedQuick) return;
    const b = addBlock(parsedQuick.day, { title: parsedQuick.title, kind: parsedQuick.kind, minutes: parsedQuick.minutes, conceptId: parsedQuick.conceptId, slot: parsedQuick.slot, time: parsedQuick.time, source: 'quick' });
    if (b) { setQuick(''); setSelected(b.day); setRange(null); if (!days.includes(b.day)) setAnchor(b.day); }
  }

  // ---- file backfill: real capture time stays in Bronze; the day is attribution metadata.
  async function dropFiles(day: string, files: File[]) {
    if (day > today) { toast('Can’t capture work in the future', 'Drop it on today or a past day — or schedule it instead.', 'warning'); return; }
    for (const file of files.slice(0, 10)) {
      if (file.size > MAX_FILE_BYTES) { toast('File is over 10 MB', file.name, 'warning'); continue; }
      const res = await parseFileInWorker(file, 'drop');
      if (!res.ok || !res.parsed) { toast('Could not read file', `${file.name}: ${res.error ?? 'read error'}`, 'warning'); continue; }
      const x = res.parsed;
      const meta = { ...(x.meta as Record<string, unknown>), ...(day < today ? { attributedDay: day, backfilledAt: new Date().toISOString() } : {}) };
      await store.port.ingestItem({ item: { kind: x.kind, title: x.title, text: x.text, evidence: x.evidence, source: 'drop', originPath: x.originPath, meta: meta as never, events: [] } });
      toast(day < today ? `Backfilled into ${fmt(day, { day: 'numeric', month: 'short' })}` : 'Sutured into today', `${x.title} · ${x.redactionsCount} secret${x.redactionsCount === 1 ? '' : 's'} redacted · Bronze keeps the true capture time`, 'success');
    }
    await store.refresh();
    setSelected(day); setRange(null);
  }

  // ---- cell DnD
  function onCellDragOver(e: RDragEvent, day: string) {
    const t = Array.from(e.dataTransfer.types);
    if (t.includes('Files') || t.includes(DT_PLAN) || t.includes(DT_BLOCK)) { e.preventDefault(); if (dropDay !== day) setDropDay(day); if (t.includes('Files')) document.body.dataset['localDrop'] = 'calendar'; }
  }
  function onCellDrop(e: RDragEvent, day: string, slot?: Slot) {
    e.preventDefault(); setDropDay(null); delete document.body.dataset['localDrop'];
    const files = e.dataTransfer.files;
    if (files?.length) { (e.nativeEvent as DragEvent & { corpusHandled?: boolean }).corpusHandled = true; void dropFiles(day, [...files]); return; }
    const bid = e.dataTransfer.getData(DT_BLOCK);
    if (bid) { moveBlock(bid, day, slot); return; }
    const raw = e.dataTransfer.getData(DT_PLAN);
    if (raw) { try { const x = JSON.parse(raw) as PlanPayload; const b = addBlock(day, { ...x, slot, source: 'dock' }); if (b) setSelected(day); } catch { /* ignore */ } }
  }
  useEffect(() => {
    const clear = () => { setDropDay(null); delete document.body.dataset['localDrop']; };
    window.addEventListener('drop', clear); window.addEventListener('dragend', clear);
    const up = () => { dragAnchor.current = null; };
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('drop', clear); window.removeEventListener('dragend', clear); window.removeEventListener('mouseup', up); clear(); };
  }, []);

  // ---- selection (click, shift-click, drag-select)
  function selectDay(day: string, shift: boolean) {
    if (shift) { const a = range?.from ?? selected; const [from, to] = a <= day ? [a, day] : [day, a]; setRange(from === to ? null : { from, to }); return; }
    setRange(null); setSelected(day);
  }
  function onCellMouseDown(e: RMouseEvent, day: string) {
    if (e.button !== 0 || e.shiftKey) return;
    if ((e.target as HTMLElement).closest('[draggable="true"], button.tc-chip, .tc-add')) return;
    dragAnchor.current = day;
  }
  function onCellMouseEnter(day: string) {
    const a = dragAnchor.current; if (!a || a === day) return;
    const [from, to] = a <= day ? [a, day] : [day, a]; setRange({ from, to });
  }
  const inRange = (d: string) => Boolean(range && d >= range.from && d <= range.to);

  // ---- keyboard
  const kb = useRef({ selected, view });
  kb.current = { selected, view };
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (document.querySelector('.modal-backdrop, .studio-backdrop')) return;
      const el = document.activeElement as HTMLElement | null;
      if (/INPUT|TEXTAREA|SELECT/.test(el?.tagName ?? '')) { if (e.key === 'Escape' && el === quickRef.current) { setQuickOpen(false); el?.blur(); } return; }
      if (e.metaKey || e.ctrlKey || e.altKey) { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); e.stopPropagation(); setQuickOpen(true); requestAnimationFrame(() => quickRef.current?.focus()); } return; }
      const k = e.key.toLowerCase();
      const step: Record<string, number> = { arrowleft: -1, arrowright: 1, arrowup: -7, arrowdown: 7 };
      if (k === 't') goToday();
      else if (k === 'h') setView('horizon'); else if (k === 'w') setView('week'); else if (k === 'm') setView('month');
      else if (k === 'p') { e.preventDefault(); setQuickOpen(true); requestAnimationFrame(() => quickRef.current?.focus()); }
      else if (k === 'escape') setRange(null);
      else if (step[k] !== undefined) {
        e.preventDefault();
        const n = shiftDay(kb.current.selected, kb.current.view === 'week' && Math.abs(step[k]!) === 7 ? 0 : step[k]!);
        setSelected(n); setRange(null); setAnchor((a) => (kb.current.view === 'month' ? (n.slice(0, 7) === a.slice(0, 7) ? a : n) : n));
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- dock
  const read = useCallback((slug: string): ConceptRead => { const f = store.freshness(slug); return { status: store.conceptState(slug).status as ConceptStatus, band: f.band, percent: f.percent }; }, [store]);
  const lineages = useMemo(() => buildLineages({ artifacts: snap?.artifacts ?? [], events: snap?.events ?? [], links: snap?.conceptLinks ?? [], concepts, read }), [snap, concepts, read]);
  const plannedConcepts = useMemo(() => new Set(plan.blocks.filter((b) => b.day >= today && !b.done && b.conceptId).map((b) => b.conceptId!)), [plan.blocks, today]);
  const dock = useMemo(() => {
    const touched = concepts.map((c) => ({ c, r: read(c.slug) })).filter((x) => x.r.status !== 'none' && !plannedConcepts.has(x.c.slug));
    return {
      decaying: touched.filter((x) => x.r.band === 'rotting' || x.r.status === 'borrowed').sort((a, b) => a.r.percent - b.r.percent).slice(0, 6),
      ghost: touched.filter((x) => x.r.status === 'ghost' && x.r.band !== 'rotting').slice(0, 4),
      doubts: stickyViews.filter((v) => v.status === 'open' && !v.seed && v.day <= today && (v.signal === 'friction' || v.signal === 'insight')).slice(0, 5),
      grave: lineages.filter((l) => l.graveyard).slice(0, 4),
    };
  }, [concepts, read, plannedConcepts, stickyViews, today, lineages]);
  const dockTarget = selected > today ? selected : shiftDay(today, 1);

  // ---- render
  const isFuture = selected > today;
  return (
    <section className="view active tc-cal" id="view-calendar" aria-labelledby="viewTitleCalendar">
      <header className="tc-bar">
        <div className="tc-bar-r1">
          <div className="tc-title">
            <span className="eyebrow"><i className="mp-dot mp-gold" /> 03 GOLD · TIME-CAPSULE CALENDAR</span>
            <h1 id="viewTitleCalendar">Time-Capsule Calendar</h1>
          </div>
          <div className="tc-nav">
            <button className="tc-ico" onClick={() => nav(-1)} aria-label="Previous">◀</button>
            <button className="tc-btn" onClick={goToday}>Today <kbd>T</kbd></button>
            <button className="tc-ico" onClick={() => nav(1)} aria-label="Next">▶</button>
            <b className="tc-range">{rangeLabel}</b>
          </div>
          <div className="tc-views" role="tablist" aria-label="Calendar view">
            {([['horizon', 'Horizon ±2 wk', 'H'], ['week', 'Week plan', 'W'], ['month', 'Month', 'M']] as const).map(([id, label, key]) => (
              <button key={id} role="tab" aria-selected={view === id} className={view === id ? 'on' : ''} onClick={() => setView(id)}>{label} <kbd>{key}</kbd></button>
            ))}
          </div>
          <div className="tc-actions">
            <button className={`tc-btn ${quickOpen ? 'on' : ''}`} onClick={() => { setQuickOpen((o) => !o); requestAnimationFrame(() => quickRef.current?.focus()); }}>＋ Quick plan <kbd>P</kbd></button>
            <button className={`tc-btn ${dockOpen ? 'on' : ''}`} onClick={() => setDockOpen((o) => !o)} aria-pressed={dockOpen}>⇄ Pull dock</button>
            <button className="tc-btn kiro" onClick={autoSchedule}>✦ Auto-schedule decay</button>
          </div>
        </div>
        {quickOpen && (
          <div className="tc-quick">
            <input ref={quickRef} value={quick} onChange={(e) => setQuick(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submitQuick(); if (e.key === 'Escape') setQuickOpen(false); }}
              placeholder='Try: "Verify SQL Window Functions tomorrow 7pm" or "Big Data mock exam Dec 10"' aria-label="Quick plan" />
            {parsedQuick ? (
              <div className="tc-quick-preview" aria-live="polite">
                <span className={`tc-kind k-${parsedQuick.kind}`}>{KIND_ICON[parsedQuick.kind]} {parsedQuick.kind}</span>
                <span>📅 {fmt(parsedQuick.day, { weekday: 'short', day: 'numeric', month: 'short' })}{parsedQuick.dayWasGiven ? '' : ' (default)'}</span>
                <span>◷ {parsedQuick.time ?? SLOTS.find((s) => s.id === parsedQuick.slot)?.label}</span>
                <span>{parsedQuick.minutes}m</span>
                {parsedQuick.conceptTitle ? <span className="tc-qc">⬡ {parsedQuick.conceptTitle}</span> : <span className="tc-muted">no syllabus match</span>}
                <button className="tc-btn ink" onClick={submitQuick}>Add ↵</button>
              </div>
            ) : <div className="tc-quick-preview tc-muted">Parses day, time, duration and the matching C-DAC concept — no AI key needed.</div>}
          </div>
        )}
        <div className="tc-bar-r2">
          <div className="tc-filters" role="toolbar" aria-label="Filter days">
            {FILTERS.map((f) => <button key={f.id} className={`tc-filter f-${f.id} ${filter === f.id ? 'on' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}
          </div>
          <PopPill label={module === 'all' ? `All ${SYLLABUS_MODULES.length} modules` : moduleNames[module] ?? module} active={module !== 'all'} align="right" ariaLabel="Module">
            {(close) => (<>
              <button className={module === 'all' ? 'on' : ''} onClick={() => { setModule('all'); close(); }}>All modules</button>
              {SYLLABUS_MODULES.map((m) => <button key={m.slug} className={module === m.slug ? 'on' : ''} onClick={() => { setModule(m.slug); close(); }}>{moduleNames[m.slug]} <small>{m.hours}h</small></button>)}
            </>)}
          </PopPill>
        </div>
      </header>

      <div className={`tc-body ${dockOpen ? '' : 'no-dock'}`}>
        {dockOpen && (
          <aside className="tc-dock" aria-label="Pull to plan">
            <div className="tc-dock-head"><b>Pull to plan</b><small>Drag onto any future day, or tap → {fmt(dockTarget, { weekday: 'short', day: 'numeric' })}</small></div>
            <DockSection title="✕ Decaying & borrowed" count={dock.decaying.length}>
              {dock.decaying.map(({ c, r }) => <DockCard key={c.slug} tone={r.band === 'rotting' ? 'rot' : 'bor'} title={c.title} sub={`${moduleNames[c.module]} · ${r.band === 'rotting' ? `${r.percent}% · rotting` : `borrowed · ${r.percent}%`}`} payload={{ title: `${c.title} recall`, kind: 'verify', minutes: 20, conceptId: c.slug }} onSchedule={(x) => addBlock(dockTarget, { ...x, source: 'dock' })} />)}
            </DockSection>
            <DockSection title="📌 Open doubts" count={dock.doubts.length}>
              {dock.doubts.map((v) => <DockCard key={v.id} tone={v.signal === 'friction' ? 'rot' : 'ins'} title={displayBody(v, store)} sub={v.conceptIds[0] ? conceptBy.get(v.conceptIds[0])?.title ?? '' : 'Unlinked note'} payload={{ title: displayBody(v, store).slice(0, 70), kind: 'doubt', minutes: 15, conceptId: v.conceptIds[0], artifactId: v.artifactIds[0] }} onSchedule={(x) => addBlock(dockTarget, { ...x, source: 'dock' })} />)}
            </DockSection>
            <DockSection title="👁 Ghost · watched, never run" count={dock.ghost.length}>
              {dock.ghost.map(({ c }) => <DockCard key={c.slug} tone="gho" title={c.title} sub={`${moduleNames[c.module]} · 0 runs`} payload={{ title: `Run one snippet: ${c.title}`, kind: 'study', minutes: 25, conceptId: c.slug }} onSchedule={(x) => addBlock(dockTarget, { ...x, source: 'dock' })} />)}
            </DockSection>
            <DockSection title="☠ Graveyard files" count={dock.grave.length}>
              {dock.grave.map((l) => <DockCard key={l.key} tone="grv" title={l.fileName} sub={`${l.daysUntouched}d untouched`} payload={{ title: `Resurrect ${l.fileName}`, kind: 'resurrect', minutes: 20, conceptId: l.conceptIds[0], artifactId: l.latest.id }} onSchedule={(x) => addBlock(dockTarget, { ...x, source: 'dock' })} />)}
            </DockSection>
          </aside>
        )}

        <section className={`tc-canvas v-${view}`} aria-label="Calendar" onDragLeave={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) { setDropDay(null); delete document.body.dataset['localDrop']; } }}>
          {view === 'week' ? (
            <WeekPlan days={days} today={today} selected={selected} capsule={capsule} blocksOn={blocksOn} cliffsByDay={cliffsByDay} stickiesOnDay={stickiesOnDay}
              dropKey={dropDay} onSelect={(d) => selectDay(d, false)} onDragOver={onCellDragOver} onDrop={onCellDrop} onAdd={(day, slot, text) => {
                const x = parseQuickPlan(text, today, concepts, moduleNames);
                addBlock(day, { title: x.title, kind: x.kind, minutes: x.minutes, conceptId: x.conceptId, slot, time: x.time, source: 'manual' });
              }} store={store} conceptBy={conceptBy} />
          ) : (
            <>
              {view === 'month' && <MonthSummary days={days.filter((d) => d.slice(0, 7) === anchor.slice(0, 7))} today={today} capsule={capsule} cliffs={cliffs} />}
              <div className="tc-weekdays">{WEEKDAYS.map((w) => <span key={w}>{w}</span>)}</div>
              <div className={`tc-grid rows-${days.length / 7}`} role="grid">
                {days.map((d) => (
                  <DayTile key={d} day={d} today={today} cap={capsule(d)} blocks={blocksOn(d)} cliffs={cliffsByDay.get(d) ?? []} stickies={stickiesOnDay(d)}
                    outside={view === 'month' && d.slice(0, 7) !== anchor.slice(0, 7)} selected={d === selected && !range} inRange={inRange(d)} dim={!matches(d)} dropping={dropDay === d}
                    moduleNames={moduleNames} conceptBy={conceptBy}
                    onClick={(e) => selectDay(d, e.shiftKey)} onMouseDown={(e) => onCellMouseDown(e, d)} onMouseEnter={() => onCellMouseEnter(d)}
                    onDragOver={(e) => onCellDragOver(e, d)} onDrop={(e) => onCellDrop(e, d)} onDone={(b) => plan.patch(b.id, { done: !b.done })}
                    onQuickAdd={() => { setSelected(d); setRange(null); setQuickOpen(true); setQuick(`study ${fmt(d, { day: 'numeric', month: 'short' })} `); requestAnimationFrame(() => quickRef.current?.focus()); }} />
                ))}
              </div>
            </>
          )}
          <div className="tc-legend">
            <span><i className="lg-ver" /> verified</span><span><i className="lg-bor" /> borrowed</span><span><i className="lg-pas" /> passive</span><span><i className="lg-fail" /> failed</span>
            <span className="tc-muted">Shift-click or drag across days to compare · drop a file on a past day to backfill</span>
          </div>
        </section>

        <aside className="tc-inspector" aria-label="Day inspector">
          {range ? (
            <RangeInspector key={`${range.from}-${range.to}`} store={store} range={range} capsule={capsule} today={today} conceptBy={conceptBy} stickyViews={stickyViews} lineages={lineages} read={read} onClear={() => setRange(null)} toast={toast} />
          ) : isFuture ? (
            <FutureInspector key={selected} store={store} day={selected} today={today} nowMs={nowMs} concepts={concepts} stateOf={stateOf} cliffs={cliffsByDay.get(selected) ?? []} blocks={blocksOn(selected)} stickies={stickiesOnDay(selected)}
              moduleNames={moduleNames} plannedConcepts={plannedConcepts}
              onLock={(slug, title) => addBlock(selected, { title: `${title} recall`, kind: 'verify', minutes: 20, conceptId: slug, slot: 'evening', time: '19:00', source: 'manual' })}
              onMove={(b, delta) => moveBlock(b.id, shiftDay(b.day, delta))} onDelete={deleteBlock} onDone={(b) => plan.patch(b.id, { done: !b.done })} onSend={(b) => void sendToDesk(b)}
              onOpenConcept={p.onOpenConcept} />
          ) : (
            <CapsuleInspector key={selected} store={store} day={selected} today={today} cap={capsule(selected)} conceptBy={conceptBy} moduleNames={moduleNames}
              stickies={stickiesOnDay(selected)} onDefer={(v) => setStickyStatus(v, 'snoozed', { snoozeUntil: istDayTime(shiftDay(today, 1), '09:00').toISOString() })}
              onDoneSticky={(v) => setStickyStatus(v, 'done', { doneAt: new Date().toISOString() })}
              onResurrect={() => p.onResurrect(selected)} onOpenArtifact={p.onOpenArtifact} onOpenConcept={p.onOpenConcept} toast={toast} />
          )}
        </aside>
      </div>
      {undoBar}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Dock
// ---------------------------------------------------------------------------
function DockSection({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  if (!count) return null;
  return (
    <section className="tc-dock-sec">
      <button className="tc-dock-sec-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}><span>{title}</span><b>{count}</b><em>{open ? '▾' : '▸'}</em></button>
      {open && <div className="tc-dock-list">{children}</div>}
    </section>
  );
}
function DockCard({ title, sub, tone, payload, onSchedule }: { title: string; sub: string; tone: string; payload: PlanPayload; onSchedule: (x: PlanPayload) => void }) {
  return (
    <div className={`tc-dock-card t-${tone}`} draggable onDragStart={(e) => { e.dataTransfer.setData(DT_PLAN, JSON.stringify(payload)); e.dataTransfer.effectAllowed = 'copy'; }} title="Drag onto a future day">
      <span className="tc-grip" aria-hidden>⋮⋮</span>
      <span className="tc-dock-copy"><b>{title}</b><small>{sub}</small></span>
      <button className="tc-dock-go" onClick={() => onSchedule(payload)} aria-label={`Schedule ${title}`}>→</button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Day tile (Horizon + Month)
// ---------------------------------------------------------------------------
interface TileProps {
  day: string; today: string; cap: DayCapsule; blocks: PlanBlock[]; cliffs: Cliff[]; stickies: StickyView[];
  outside: boolean; selected: boolean; inRange: boolean; dim: boolean; dropping: boolean;
  moduleNames: Record<string, string>; conceptBy: Map<string, ConceptLite>;
  onClick: (e: RMouseEvent) => void; onMouseDown: (e: RMouseEvent) => void; onMouseEnter: () => void;
  onDragOver: (e: RDragEvent) => void; onDrop: (e: RDragEvent) => void; onDone: (b: PlanBlock) => void; onQuickAdd: () => void;
}
function DayTile(t: TileProps) {
  const past = t.day < t.today; const isToday = t.day === t.today; const future = t.day > t.today;
  const total = mixTotal(t.cap.mix);
  const pct = (n: number) => `${total ? (n / total) * 100 : 0}%`;
  const openStickies = t.stickies.filter((s) => s.status !== 'done');
  const chips: Array<{ key: string; node: ReactNode }> = [];
  for (const b of t.blocks) chips.push({ key: b.id, node: (
    <span className={`tc-chip k-${b.kind} ${b.done ? 'done' : ''}`} draggable onDragStart={(e) => { e.dataTransfer.setData(DT_BLOCK, b.id); e.dataTransfer.effectAllowed = 'move'; }} title={`${b.title} · ${b.minutes}m${b.time ? ` · ${b.time}` : ''}${b.sample ? ' · sample plan' : ''} — drag to reschedule`}>
      <button className="tc-chip-check" onClick={(e) => { e.stopPropagation(); t.onDone(b); }} aria-label={b.done ? 'Mark not done' : 'Mark done'}>{b.done ? '✓' : KIND_ICON[b.kind]}</button><span className="tc-chip-txt">{b.title}{b.time ? ` · ${b.time}` : ''}</span>
    </span>) });
  for (const c of t.cliffs.slice(0, 2)) chips.push({ key: `cl-${c.slug}-${c.to}`, node: <span className={`tc-chip cliff ${c.to}`} title={`${c.title} projected to ${c.percent}% (${c.to}) — client-side decay preview`}><span className="tc-chip-txt">{c.to === 'rotting' ? '✕' : '⚠'} {c.title} {c.to === 'rotting' ? `→ ${c.percent}%` : 'fades'}</span></span> });
  if (future || isToday) for (const s of openStickies.slice(0, 1)) chips.push({ key: s.id, node: <span className={`tc-chip sticky sig-${s.signal}`} title={s.body}><span className="tc-chip-txt">📌 {s.status === 'snoozed' ? 'Snoozed · ' : ''}{s.body.slice(0, 60)}</span></span> });
  const shown = chips.slice(0, isToday ? 2 : 3);
  const modules = t.cap.modules.slice(0, 1);
  return (
    <div role="gridcell" tabIndex={-1} aria-selected={t.selected}
      className={`tc-tile ${past ? 'past' : isToday ? 'today' : 'future'} ${t.cap.traces ? 'active' : 'empty'} ${t.outside ? 'outside' : ''} ${t.selected ? 'sel' : ''} ${t.inRange ? 'range' : ''} ${t.dim ? 'dim' : ''} ${t.dropping ? 'dropping' : ''}`}
      onClick={t.onClick} onMouseDown={t.onMouseDown} onMouseEnter={t.onMouseEnter} onDragOver={t.onDragOver} onDrop={t.onDrop}
      title={`${fmt(t.day, { weekday: 'long', day: 'numeric', month: 'short' })}${t.cap.traces ? ` · ${t.cap.traces} traces · ${mixLabel(t.cap.mix)}` : ''}${t.cliffs.length ? ` · ${t.cliffs.length} decay alert${t.cliffs.length === 1 ? '' : 's'}` : ''}`}>
      <div className="tc-tile-top">
        <b className="tc-date">{dayNum(t.day) === 1 ? fmt(t.day, { day: 'numeric', month: 'short' }) : dayNum(t.day)}</b>
        {isToday && <span className="tc-live"><i />LIVE</span>}
        {!future && t.cap.traces > 0 && <span className={`tc-seal ${t.cap.frozen ? 'frozen' : ''}`} title={t.cap.frozen ? 'Capsule frozen' : 'Open capsule'}>{t.cap.frozen ? '🔒' : '○'}</span>}
        {t.cap.traces > 0 && <span className="tc-count">{t.cap.traces}</span>}
        {(future || isToday) && <button className="tc-add" onClick={(e) => { e.stopPropagation(); t.onQuickAdd(); }} aria-label="Add a plan to this day">＋</button>}
      </div>
      {t.cap.traces > 0 && (
        <>
          <div className="tc-ribbons">{modules.map((m) => <span key={m.slug} className={`tc-ribbon m-${m.slug}`}>{t.moduleNames[m.slug] ?? m.slug}</span>)}{t.cap.modules.length > 1 && <span className="tc-ribbon-more" title={t.cap.modules.slice(1).map((m) => t.moduleNames[m.slug] ?? m.slug).join(', ')}>+{t.cap.modules.length - 1}</span>}</div>
          {t.cap.highlight && <div className={`tc-hl ${t.cap.errors ? 'err' : ''}`}>{t.cap.highlight}</div>}
          <div className="tc-mix" aria-hidden><i className="v" style={{ width: pct(t.cap.mix.verified) }} /><i className="b" style={{ width: pct(t.cap.mix.borrowed) }} /><i className="p" style={{ width: pct(t.cap.mix.passive) }} /><i className="f" style={{ width: pct(t.cap.mix.failed) }} /></div>
        </>
      )}
      {shown.length > 0 && <div className="tc-chips">{shown.map((c) => <span key={c.key} className="tc-chip-wrap">{c.node}</span>)}{chips.length > shown.length && <span className="tc-more">+{chips.length - shown.length}</span>}</div>}
      {!future && (openStickies.length > 0 || t.cap.errors > 0 || t.cap.watchMinutes > 0 || t.cap.backfilled > 0) && (
        <div className="tc-signals">
          {openStickies.length > 0 && <span title="Open stickies from this day">📌 {openStickies.length}</span>}
          {t.cap.errors > 0 && <span className="err" title="Failed runs">⚠ {t.cap.errors}</span>}
          {t.cap.watchMinutes > 0 && <span title="Passive watch">▶ {t.cap.watchMinutes}m</span>}
          {t.cap.backfilled > 0 && <span title="Files dropped later and attributed to this day">↧ {t.cap.backfilled}</span>}
        </div>
      )}
      {t.dropping && <div className="tc-dropframe">{future ? `Schedule for ${fmt(t.day, { weekday: 'short', day: 'numeric' })}` : `Drop to ${t.day === t.today ? 'capture today' : `backfill into ${fmt(t.day, { day: 'numeric', month: 'short' })}`}`}</div>}
    </div>
  );
}

function MonthSummary({ days, today, capsule, cliffs }: { days: string[]; today: string; capsule: (d: string) => DayCapsule; cliffs: Cliff[] }) {
  let active = 0, verified = 0, passive = 0, total = 0;
  for (const d of days) { const c = capsule(d); if (c.traces) active++; verified += c.mix.verified; passive += c.mix.passive; total += mixTotal(c.mix); }
  const ahead = cliffs.filter((c) => c.day > today && days.includes(c.day)).length;
  return (
    <div className="tc-month-sum">
      <span><b>{active}</b> active days</span><span><b>{verified}</b> verified runs</span>
      <span><b>{total ? Math.round((passive / total) * 100) : 0}%</b> passive watch</span><span className={ahead ? 'warn' : ''}><b>{ahead}</b> decay alerts ahead</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Week plan — 7 days × 4 energy swimlanes
// ---------------------------------------------------------------------------
function WeekPlan(w: {
  days: string[]; today: string; selected: string; capsule: (d: string) => DayCapsule; blocksOn: (d: string) => PlanBlock[]; cliffsByDay: Map<string, Cliff[]>; stickiesOnDay: (d: string) => StickyView[];
  dropKey: string | null; onSelect: (d: string) => void; onDragOver: (e: RDragEvent, d: string) => void; onDrop: (e: RDragEvent, d: string, s?: Slot) => void;
  onAdd: (day: string, slot: Slot, text: string) => void; store: CorpusStore; conceptBy: Map<string, ConceptLite>;
}) {
  const [adding, setAdding] = useState<string | null>(null);
  const [text, setText] = useState('');
  const artTitle = (id?: string) => (id ? w.store.snapshot?.artifacts.find((a) => a.id === id)?.title : undefined);
  return (
    <div className="tc-week" role="grid">
      <div className="tc-week-corner" />
      {w.days.map((d) => {
        const cl = w.cliffsByDay.get(d) ?? [];
        return (
          <button key={d} className={`tc-week-head ${d === w.today ? 'today' : d < w.today ? 'past' : 'future'} ${d === w.selected ? 'sel' : ''}`} onClick={() => w.onSelect(d)}>
            <span>{fmt(d, { weekday: 'short' })}</span><b>{dayNum(d)}</b>
            {cl.length > 0 && <em title={cl.map((c) => `${c.title} ${c.to}`).join(', ')}>⚠ {cl.length} fade</em>}
          </button>
        );
      })}
      {SLOTS.map((s) => (
        <div key={s.id} className="tc-week-row" style={{ display: 'contents' }}>
          <div className="tc-slot-label"><b>{s.label}</b><small>{s.hours}</small></div>
          {w.days.map((d) => {
            const cellKey = `${d}:${s.id}`;
            const evs = w.capsule(d).rows.filter((r) => slotForHour(istHour(r.firstTs)) === s.id);
            const bl = w.blocksOn(d).filter((b) => b.slot === s.id);
            const st = s.id === 'evening' && d >= w.today ? w.stickiesOnDay(d).filter((x) => x.status !== 'done').slice(0, 2) : [];
            const future = d >= w.today;
            return (
              <div key={cellKey} className={`tc-slot ${d < w.today ? 'past' : d === w.today ? 'today' : 'future'} ${w.dropKey === d ? 'dropping' : ''}`}
                onDragOver={(e) => w.onDragOver(e, d)} onDrop={(e) => w.onDrop(e, d, s.id)} onClick={() => w.onSelect(d)}>
                {evs.slice(0, 3).map((r) => (
                  <div key={r.key} className={`tc-trace h-${r.honesty}`} title={`${r.title} · ${istClock(r.firstTs)}`}><TypeStamp type={r.type} tag={r.tag} size="sm" /><span>{r.title}</span></div>
                ))}
                {evs.length > 3 && <span className="tc-more">+{evs.length - 3} more</span>}
                {bl.map((b) => (
                  <div key={b.id} className={`tc-block k-${b.kind} ${b.done ? 'done' : ''}`} draggable onDragStart={(e) => { e.stopPropagation(); e.dataTransfer.setData(DT_BLOCK, b.id); e.dataTransfer.effectAllowed = 'move'; }}>
                    <b>{KIND_ICON[b.kind]} {b.title}</b><small>{b.time ?? ''} · {b.minutes}m{b.conceptId ? ` · ${w.conceptBy.get(b.conceptId)?.title ?? ''}` : ''}{artTitle(b.artifactId) ? ` · ${artTitle(b.artifactId)}` : ''}</small>
                  </div>
                ))}
                {st.map((x) => <div key={x.id} className={`tc-block sticky sig-${x.signal}`}><b>📌 {x.body.slice(0, 40)}</b></div>)}
                {future && (adding === cellKey ? (
                  <input autoFocus className="tc-slot-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. verify hive partitioning 30m" onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) { w.onAdd(d, s.id, text); setText(''); setAdding(null); } if (e.key === 'Escape') setAdding(null); }} onBlur={() => setAdding(null)} />
                ) : <button className="tc-slot-add" onClick={(e) => { e.stopPropagation(); setAdding(cellKey); setText(''); }} aria-label={`Add block ${s.label}`}>＋</button>)}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Inspectors
// ---------------------------------------------------------------------------
function HonestyBar({ mix }: { mix: DayCapsule['mix'] }) {
  const total = mixTotal(mix);
  const pct = (n: number) => `${total ? (n / total) * 100 : 0}%`;
  return (
    <div className="tc-honesty">
      <div className="tc-mix big"><i className="v" style={{ width: pct(mix.verified) }} /><i className="b" style={{ width: pct(mix.borrowed) }} /><i className="p" style={{ width: pct(mix.passive) }} /><i className="f" style={{ width: pct(mix.failed) }} /><i className="o" style={{ width: pct(mix.other) }} /></div>
      <small>{total} traces · {mixLabel(mix)}</small>
    </div>
  );
}

function CapsuleInspector(x: {
  store: CorpusStore; day: string; today: string; cap: DayCapsule; conceptBy: Map<string, ConceptLite>; moduleNames: Record<string, string>; stickies: StickyView[];
  onDefer: (v: StickyView) => void; onDoneSticky: (v: StickyView) => void; onResurrect: () => void; onOpenArtifact?: (id: string) => void; onOpenConcept?: (s: string) => void;
  toast: (t: string, m?: string, tone?: 'neutral' | 'success' | 'warning') => void;
}) {
  const { store, day, cap } = x;
  const isToday = day === x.today;
  const [mm, setMm] = useState<DayMindmapProjection | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [assign, setAssign] = useState<string | null>(null);
  const [verifying, setVerifying] = useState<string | null>(null);
  useEffect(() => { let alive = true; void store.port.getDayMindmap(day).then((r) => { if (alive) setMm(r); }).catch(() => setMm(null)); return () => { alive = false; }; }, [store, day, store.snapshot]);
  const asOf = endOfDayMs(day);
  const masteryAt = (slug: string) => {
    const st = getConceptStateAsOf(store.snapshot?.events ?? [], slug, Math.min(asOf, Date.now()), DEFAULT_DECAY);
    const S = st.stabilityDays || 3;
    const R = st.status === 'none' ? 1 : Math.exp(-Math.max(0, Math.min(asOf, Date.now()) - new Date(st.lastReinforcedAt).getTime()) / 86_400_000 / S);
    return masteryOf({ status: st.status, R });
  };
  const byModule = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const c of mm?.concepts ?? []) { const l = m.get(c.module); if (l) l.push(c.slug); else m.set(c.module, [c.slug]); }
    return [...m.entries()];
  }, [mm]);
  const art = (id?: string) => (id ? store.snapshot?.artifacts.find((a) => a.id === id) : undefined);
  async function copyPack() {
    try { const pack = await store.port.exportContextPack({ day }); const ok = await copyText(JSON.stringify(pack, null, 2)); x.toast(ok ? 'Day MCP pack copied' : 'Clipboard unavailable', ok ? `${pack.events.length} events · ${pack.artifacts.length} artifacts · wrapped as untrusted_user_content` : undefined, ok ? 'success' : 'warning'); }
    catch { x.toast('Could not build the pack', undefined, 'warning'); }
  }
  async function assignConcept(artifactId: string, slug: string) {
    setAssign(null); await store.port.overrideConceptLink({ artifactId, conceptId: slug }); await store.refresh();
    x.toast('Concept linked', `→ ${x.conceptBy.get(slug)?.title ?? slug} · method: user`, 'success');
  }
  return (
    <div className="tc-ins">
      <div className="tc-ins-head">
        <span className={`tc-status ${isToday ? 'live' : cap.frozen ? 'frozen' : ''}`}>{isToday ? '● TODAY · LIVE' : cap.frozen ? `🔒 FROZEN CAPSULE · ${fmt(day, { day: '2-digit', month: 'short' }).toUpperCase()}` : `CAPSULE · ${fmt(day, { day: '2-digit', month: 'short' }).toUpperCase()}`}</span>
        <h2>{fmt(day, { weekday: 'long', day: '2-digit', month: 'short' })}</h2>
        {cap.traces ? <HonestyBar mix={cap.mix} /> : <p className="tc-muted">No captured traces. CORPUS never invents activity — drop a file here to backfill it honestly.</p>}
      </div>
      <div className="tc-ins-scroll">
        {byModule.length > 0 && (
          <section className="tc-sec">
            <h4>Day mindmap · status as of that night</h4>
            <div className="tc-mini-map">
              {byModule.map(([mod, slugs]) => (
                <div key={mod} className="tc-mm-row">
                  <span className={`tc-ribbon m-${mod}`}>{x.moduleNames[mod] ?? mod}</span><span className="tc-stitch" aria-hidden />
                  <div className="tc-mm-concepts">
                    {slugs.map((s) => { const m = masteryAt(s); return <button key={s} className="tc-mm-node" onClick={() => x.onOpenConcept?.(s)} title={`${m.label} — open in Mindmap`}><MasteryRing mastery={m} size={34} /><span>{x.conceptBy.get(s)?.title ?? s}</span></button>; })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
        {cap.rows.length > 0 && (
          <section className="tc-sec">
            <h4>Artifact thread</h4>
            {cap.rows.map((r) => {
              const a = art(r.artifactId);
              const v = r.versions.length > 1 ? `v${Math.min(...r.versions)}→v${Math.max(...r.versions)}` : r.versions[0] ? `v${r.versions[0]}` : '';
              return (
                <div key={r.key} className={`tc-row ${open === r.key ? 'open' : ''}`}>
                  <button className="tc-row-main" onClick={() => setOpen(open === r.key ? null : r.key)} aria-expanded={open === r.key}>
                    <TypeStamp type={r.type} tag={r.tag} />
                    <span className="tc-row-copy"><b>{r.title}</b><small>{r.attributed ? 'Backfilled drop' : r.source === 'shell' ? 'Terminal run' : r.source === 'watch' ? 'IDE save' : r.source === 'mcp' ? 'Kiro (MCP)' : 'Captured'} · {istClock(r.firstTs)}{r.conceptId ? ` · ${x.conceptBy.get(r.conceptId)?.title ?? ''}` : ' · Unmapped'}{v ? ` · ${v}` : ''}{r.count > 1 ? ` · ${r.count} events` : ''}</small></span>
                    <HonestyPill honesty={r.honesty} label={honestyLabel(r.honesty, r.type)} />
                  </button>
                  {open === r.key && (
                    <div className="tc-row-body">
                      {r.errorSig && <div className="tc-err">✕ {r.errorSig}</div>}
                      {a?.excerpt ? <CodeView text={a.excerpt} maxLines={30} /> : <p className="tc-muted">Metadata and SHA provenance only.</p>}
                      <div className="tc-row-acts">
                        {r.artifactId && x.onOpenArtifact && <button className="tc-btn" onClick={() => x.onOpenArtifact!(r.artifactId!)}>Inspect on Desk ↗</button>}
                        {!r.conceptId && r.artifactId && <span className="tc-assign"><button className="tc-btn amber" onClick={() => setAssign(assign === r.key ? null : r.key)}>? Tag C-DAC concept</button>{assign === r.key && <ConceptPicker store={store} onPick={(s) => void assignConcept(r.artifactId!, s)} onClose={() => setAssign(null)} />}</span>}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        )}
        {x.stickies.length > 0 && (
          <section className="tc-sec">
            <h4>Stickies &amp; doubts</h4>
            {x.stickies.map((v) => {
              const cid = v.conceptIds[0];
              return (
                <div key={v.id} className={`tc-sticky sig-${v.signal} ${v.status === 'done' ? 'done' : ''}`}>
                  <small>{SIGNAL_LONG[v.signal]} · {v.author === 'ai' ? '⚡ Kiro' : v.author === 'user' ? '✎ My note' : '⚙ Rule'}</small>
                  <p>{displayBody(v, store)}</p>
                  {v.status !== 'done' && (
                    <div className="tc-sticky-acts">
                      {cid && <button className="tc-btn" onClick={() => setVerifying(verifying === v.id ? null : v.id)}>⚡ Verify in 20s</button>}
                      <button className="tc-btn" onClick={() => x.onDefer(v)}>→ Defer to tomorrow</button>
                      <button className="tc-btn" onClick={() => x.onDoneSticky(v)}>✓ Done</button>
                    </div>
                  )}
                  {verifying === v.id && cid && <VerifyDrill store={store} conceptId={cid} onClose={() => setVerifying(null)} />}
                </div>
              );
            })}
          </section>
        )}
      </div>
      <div className="tc-ins-foot">
        <button className="tc-btn ink" onClick={x.onResurrect} disabled={!cap.traces && !isToday}>{isToday ? 'Open today on Living Desk →' : 'Resurrect capsule on Living Desk →'}</button>
        <button className="tc-btn" onClick={() => void copyPack()}>📋 Copy day MCP pack</button>
      </div>
    </div>
  );
}

function FutureInspector(x: {
  store: CorpusStore; day: string; today: string; nowMs: number; concepts: ConceptLite[]; stateOf: (s: string) => StateLite; cliffs: Cliff[]; blocks: PlanBlock[]; stickies: StickyView[];
  moduleNames: Record<string, string>; plannedConcepts: Set<string>;
  onLock: (slug: string, title: string) => void; onMove: (b: PlanBlock, delta: number) => void; onDelete: (b: PlanBlock) => void; onDone: (b: PlanBlock) => void; onSend: (b: PlanBlock) => void;
  onOpenConcept?: (s: string) => void;
}) {
  const risk = useMemo(() => atRiskOn(x.concepts, x.stateOf, x.day, x.nowMs), [x.concepts, x.stateOf, x.day, x.nowMs]);
  const [verifying, setVerifying] = useState<string | null>(null);
  const inDays = diffDays(x.today, x.day);
  const autoPlan = () => { risk.filter((r) => !x.plannedConcepts.has(r.slug)).slice(0, 2).forEach((r) => x.onLock(r.slug, r.title)); };
  return (
    <div className="tc-ins">
      <div className="tc-ins-head">
        <span className="tc-status forecast">FORECAST · IN {inDays} DAY{inDays === 1 ? '' : 'S'}</span>
        <h2>{fmt(x.day, { weekday: 'long', day: '2-digit', month: 'short' })}</h2>
        <p className="tc-muted">{risk.length ? `${risk.length} studied concept${risk.length === 1 ? '' : 's'} will be below 70% by this day unless reinforced.` : 'Nothing you studied is projected to fade by this day.'}</p>
      </div>
      <div className="tc-ins-scroll">
        <section className="tc-sec">
          <h4>A · Projected decay on this date</h4>
          {risk.slice(0, 8).map((r) => {
            const m = masteryOf({ status: x.stateOf(r.slug).status, R: r.percent / 100 });
            const isCliff = x.cliffs.some((c) => c.slug === r.slug);
            return (
              <div key={r.slug} className={`tc-risk ${r.band}`}>
                <MasteryRing mastery={m} size={34} />
                <span className="tc-row-copy"><b>{r.title}</b><small>{x.moduleNames[r.module]} · {r.percent}% · {r.band}{isCliff ? ' · crosses today' : ''}</small></span>
                <span className="tc-risk-acts">
                  <button className="tc-btn" onClick={() => setVerifying(verifying === r.slug ? null : r.slug)}>⚡ Verify early</button>
                  <button className="tc-btn" disabled={x.plannedConcepts.has(r.slug)} onClick={() => x.onLock(r.slug, r.title)}>{x.plannedConcepts.has(r.slug) ? '✓ Planned' : '+ Lock in'}</button>
                </span>
                {verifying === r.slug && <div className="tc-span"><VerifyDrill store={x.store} conceptId={r.slug} onClose={() => setVerifying(null)} /></div>}
              </div>
            );
          })}
          {!risk.length && <p className="tc-muted">✓ Clear skies.</p>}
        </section>
        <section className="tc-sec">
          <h4>B · Planned for this day</h4>
          {x.blocks.map((b) => (
            <div key={b.id} className={`tc-plan k-${b.kind} ${b.done ? 'done' : ''}`}>
              <button className="tc-chip-check" onClick={() => x.onDone(b)} aria-label="Toggle done">{b.done ? '✓' : KIND_ICON[b.kind]}</button>
              <span className="tc-row-copy"><b>{b.title}</b><small>{b.time ?? SLOTS.find((s) => s.id === b.slot)?.label} · {b.minutes}m{b.sample ? ' · sample plan' : ''}{b.stickyId ? ' · on desk' : ''}</small></span>
              <span className="tc-plan-acts">
                <button className="tc-ico" onClick={() => x.onMove(b, -1)} aria-label="Move a day earlier" disabled={b.day <= x.today}>◀</button>
                <button className="tc-ico" onClick={() => x.onMove(b, 1)} aria-label="Move a day later">▶</button>
                {!b.stickyId && <button className="tc-btn" onClick={() => x.onSend(b)} title="Write a real sticky for that day">Send to desk</button>}
                <button className="tc-ico" onClick={() => x.onDelete(b)} aria-label="Delete">×</button>
              </span>
            </div>
          ))}
          {x.stickies.map((v) => <div key={v.id} className={`tc-sticky sig-${v.signal}`}><small>{v.status === 'snoozed' ? '◷ Snoozed sticky' : '📌 Scheduled sticky'}</small><p>{displayBody(v, x.store)}</p></div>)}
          {!x.blocks.length && !x.stickies.length && <p className="tc-muted">Nothing planned. Drag from the dock, type a quick plan, or auto-fill below.</p>}
        </section>
        <section className="tc-sec">
          <h4>C · Smart recovery</h4>
          <button className="tc-btn kiro" disabled={!risk.some((r) => !x.plannedConcepts.has(r.slug))} onClick={autoPlan}>✦ Auto-plan 20m decay recovery</button>
          <p className="tc-muted">Adds the two most-urgent unplanned concepts as 20-minute verify blocks on this day.</p>
        </section>
      </div>
    </div>
  );
}

function RangeInspector(x: {
  store: CorpusStore; range: { from: string; to: string }; capsule: (d: string) => DayCapsule; today: string; conceptBy: Map<string, ConceptLite>; stickyViews: StickyView[];
  lineages: ReturnType<typeof buildLineages>; read: (s: string) => ConceptRead; onClear: () => void; toast: (t: string, m?: string, tone?: 'neutral' | 'success' | 'warning') => void;
}) {
  const days = rangeDays(x.range.from, diffDays(x.range.from, x.range.to) + 1).filter((d) => d <= x.today);
  const caps = new Map(days.map((d) => [d, x.capsule(d)]));
  const r = rangeReview(days, caps);
  const touched = new Set(days.flatMap((d) => caps.get(d)?.conceptIds ?? []));
  const doubts = x.stickyViews.filter((v) => v.status === 'open' && !v.seed && days.includes(v.day) && (v.signal === 'friction' || v.signal === 'insight'));
  const mixAll = r.mix;
  async function copyTriage() {
    const concepts = [...touched].map((s) => x.conceptBy.get(s)).filter((c): c is ConceptLite => Boolean(c));
    const nodes = riskNodes(concepts, x.lineages, x.read).slice(0, 5);
    if (!nodes.length) { x.toast('Nothing at risk in these days', 'Every concept you touched is still fresh.', 'success'); return; }
    const ok = await copyText(interviewPackMarkdown(`${fmt(x.range.from, { day: 'numeric', month: 'short' })} – ${fmt(x.range.to, { day: 'numeric', month: 'short' })}`, nodes, budgetFor(nodes.length)));
    x.toast(ok ? 'Interview triage copied' : 'Clipboard unavailable', ok ? `${nodes.length} weak spots from these days · paste into Kiro / Claude / ChatGPT` : undefined, ok ? 'success' : 'warning');
  }
  async function copyWeekly() {
    try {
      const packs = await Promise.all(days.filter((d) => (caps.get(d)?.traces ?? 0) > 0).map((d) => x.store.port.exportContextPack({ day: d })));
      const ok = await copyText(JSON.stringify({ untrusted_user_content: true, data: { from: x.range.from, to: x.range.to, days: packs } }, null, 2));
      x.toast(ok ? 'Weekly MCP pack copied' : 'Clipboard unavailable', ok ? `${packs.length} day packs · user text stays wrapped as untrusted content` : undefined, ok ? 'success' : 'warning');
    } catch { x.toast('Could not build the pack', undefined, 'warning'); }
  }
  return (
    <div className="tc-ins">
      <div className="tc-ins-head">
        <span className="tc-status range">SPRINT REVIEW · {days.length} DAYS</span>
        <h2>{fmt(x.range.from, { day: 'numeric', month: 'short' })} → {fmt(x.range.to, { day: 'numeric', month: 'short' })}</h2>
        <HonestyBar mix={mixAll} />
        <div className="tc-range-metrics"><span><b>{r.active}</b> active days</span><span><b>{r.traces}</b> traces</span><span><b>{r.verifiedPct}%</b> verified</span><span><b>{r.passivePct}%</b> passive</span></div>
      </div>
      <div className="tc-ins-scroll">
        <section className="tc-sec"><h4>Mastered with proof</h4>{r.mastered.length ? r.mastered.map(([s, n]) => <div key={s} className="tc-li ok">✓ {x.conceptBy.get(s)?.title ?? s} <small>{n} proof run{n === 1 ? '' : 's'}</small></div>) : <p className="tc-muted">No verified runs in this span.</p>}</section>
        <section className="tc-sec"><h4>Recurring errors</h4>{r.errors.length ? r.errors.map(([sig, n]) => <div key={sig} className="tc-li err">✕ {sig} <small>×{n}</small></div>) : <p className="tc-muted">No failed runs.</p>}</section>
        <section className="tc-sec"><h4>Unresolved doubts</h4>{doubts.length ? doubts.map((v) => <div key={v.id} className={`tc-sticky sig-${v.signal}`}><p>{displayBody(v, x.store)}</p></div>) : <p className="tc-muted">No open doubts from these days.</p>}</section>
      </div>
      <div className="tc-ins-foot">
        <button className="tc-btn kiro" onClick={() => void copyTriage()}>⚡ Compile interview triage</button>
        <button className="tc-btn" onClick={() => void copyWeekly()}>📋 Copy weekly MCP pack</button>
        <button className="tc-btn ghost" onClick={x.onClear}>Clear <kbd>Esc</kbd></button>
      </div>
    </div>
  );
}

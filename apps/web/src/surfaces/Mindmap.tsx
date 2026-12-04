import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DayMindmapProjection } from '@corpus/contracts';
import type { CorpusStore } from '../app/useCorpus';
import { useToast } from '../app/Toasts';
import { SYLLABUS_MODULES } from '../data/seed';
import { keyFor, prettyDate } from '../lib/time';
import { DT_ARTIFACT } from '../components/FieldStickies';
import { parseFileInWorker } from '../parsers/workerClient';
import { MAX_FILE_BYTES } from '../parsers/parse';
import { shiftDay, todayKey } from '../lib/time';
import { useCalendarPlan } from '../features/calendar/calendarPlanStore';
import { buildLineages, type ConceptRead, type ConceptStatus } from '../features/vault/vaultViewModel';
import { grillQuestion } from '../features/vault/kiroLens';
import { VerifyDrill } from '../features/vault/VaultParts';
import { TypeStamp, MasteryRing, MasteryPill } from '../features/grammar';
import { inferVisualType } from '../features/desk/trailViewModel';
import { masteryOf, MASTERY_LABEL, MASTERY_GLYPH, type MasteryKind } from '../features/mastery';
import {
  buildNodes, conceptHistory, filterNodes, forecastDelta, rollupModules, statusCounts,
  STATUS_FILTERS, type MapView, type MmConcept, type MmInput, type MmModuleRollup, type MmNode, type Scope, type StatusFilter,
} from '../features/mindmap/mindmapViewModel';
import {
  DEFAULT_PREFS, loadCustomConcepts, loadPrefs, savePrefs, saveCustomConcepts, slugifyConcept, withCustom,
  type Connector, type CustomConcept, type Density, type MindmapPrefs,
} from '../features/mindmap/mindmapStore';

export interface MindmapProps {
  store: CorpusStore;
  selectedConceptId: string | null;
  onSelectConcept: (id: string) => void;
  onOpenArtifact: (id: string) => void;
  /** Opens the shared 20-second Verify modal for a concept. */
  onVerify: (conceptId: string) => void;
  day?: string;
}

const MODULES = SYLLABUS_MODULES.map((m) => ({ slug: m.slug, short: m.short, title: m.title, hours: m.hours }));
const VIEWS: Array<{ id: MapView; label: string }> = [
  { id: 'lineage', label: 'Lineage Map' }, { id: 'atlas', label: 'Atlas Grid' }, { id: 'ledger', label: 'Ledger' },
];
const PRESETS = [-14, -7, 0, 7, 14];

export function Mindmap(p: MindmapProps) {
  const { toast } = useToast();
  const snap = p.store.snapshot;
  const day = p.day ?? snap?.dayKey ?? keyFor(new Date());
  const nowMs = Date.now();

  const [view, setView] = useState<MapView>('lineage');
  const [scope, setScope] = useState<Scope>('today');
  const [moduleSlug, setModuleSlug] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [replay, setReplay] = useState(false);
  const [drawerSlug, setDrawerSlug] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<MindmapPrefs>(() => loadPrefs());
  const [custom, setCustom] = useState<CustomConcept[]>(() => loadCustomConcepts());
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [mindmap, setMindmap] = useState<DayMindmapProjection | null>(null);

  useEffect(() => { void p.store.port.getDayMindmap(day).then(setMindmap).catch(() => setMindmap(null)); }, [p.store, day, p.store.realtimeTick]);
  const todaySlugs = useMemo(() => new Set((mindmap?.concepts ?? []).map((c) => c.slug)), [mindmap]);

  const concepts: MmConcept[] = useMemo(() => {
    const server: MmConcept[] = (snap?.concepts ?? []).map((c) => ({
      slug: c.slug, title: c.title, module: c.module, hours: (c as { weightHours?: number }).weightHours ?? 0,
      keywords: c.keywords ?? [], source: c.source ?? 'seed',
      seedQuestionCount: ((c as { seed_questions?: unknown[] }).seed_questions ?? (c as { seedQuestions?: unknown[] }).seedQuestions ?? []).length,
    }));
    return withCustom(server, custom);
  }, [snap?.concepts, custom]);

  const input: MmInput = useMemo(() => ({
    events: snap?.events ?? [], concepts, artifacts: snap?.artifacts ?? [], links: snap?.conceptLinks ?? [],
    stickies: (snap?.stickies ?? []).map((s) => ({ ...(s.conceptId ? { conceptId: s.conceptId } : {}), body: s.body, status: s.status })),
    modules: MODULES, nowMs, maxEvidence: prefs.showEvidence ? 3 : 0,
  }), [snap?.events, snap?.artifacts, snap?.conceptLinks, snap?.stickies, concepts, nowMs, prefs.showEvidence]);

  const nodes = useMemo(() => buildNodes(input, offset), [input, offset]);
  const rollups = useMemo(() => rollupModules(input, nodes), [input, nodes]);
  const nodeBySlug = nodes; // Map

  const filterBase = { scope, moduleSlug, query, todaySlugs, hideUntouched: prefs.hideUntouched };
  const counts = useMemo(() => statusCounts(rollups, filterBase), [rollups, scope, moduleSlug, query, todaySlugs, prefs.hideUntouched]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtered = useMemo(() => filterNodes(rollups, { ...filterBase, status }), [rollups, scope, moduleSlug, query, status, todaySlugs, prefs.hideUntouched]); // eslint-disable-line react-hooks/exhaustive-deps

  const delta = useMemo(() => forecastDelta(input, offset), [input, offset]);
  const drawerNode = drawerSlug ? nodeBySlug.get(drawerSlug) ?? null : null;

  // Replay animation: step the ruler one day per 350ms, −14 → +14, then stop.
  useEffect(() => {
    if (!replay) return;
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { setReplay(false); return; }
    const t = window.setInterval(() => setOffset((o) => { if (o >= 14) { setReplay(false); return 14; } return o + 1; }), 350);
    return () => window.clearInterval(t);
  }, [replay]);
  function startReplay() { if (offset >= 14) setOffset(-14); setReplay(true); }

  const setPref = useCallback(<K extends keyof MindmapPrefs>(k: K, v: MindmapPrefs[K]) => {
    setPrefs((prev) => { const next = { ...prev, [k]: v }; savePrefs(next); return next; });
  }, []);

  const openConcept = useCallback((slug: string) => { setDrawerSlug(slug); p.onSelectConcept(slug); }, [p]);

  // Keyboard: arrows across visible nodes, Enter opens drawer, Esc closes, [ ] step ruler.
  const visibleSlugs = useMemo(() => filtered.flatMap((r) => r.nodes.map((n) => n.slug)), [filtered]);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (document.activeElement as HTMLElement | null)?.tagName ?? '';
      if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
      if (e.key === 'Escape') { if (drawerSlug) { setDrawerSlug(null); e.stopPropagation(); } setCustomizeOpen(false); setAddOpen(false); return; }
      if (e.key === '[') { setOffset((o) => Math.max(-14, o - 1)); return; }
      if (e.key === ']') { setOffset((o) => Math.min(14, o + 1)); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!visibleSlugs.length) return;
        e.preventDefault();
        const i = drawerSlug ? visibleSlugs.indexOf(drawerSlug) : -1;
        const ni = i < 0 ? 0 : Math.max(0, Math.min(visibleSlugs.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
        const slug = visibleSlugs[ni]; if (slug) openConcept(slug);
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [visibleSlugs, drawerSlug, openConcept]);

  const plan = useCalendarPlan(snap?.health.mode ?? 'demo');
  const scheduleRecall = useCallback((slug: string, title: string) => {
    const day = shiftDay(todayKey(), 1);
    if (plan.blocks.some((b) => b.conceptId === slug && b.day >= todayKey() && !b.done)) { toast('Already planned', ` has an upcoming recall on your Calendar.`); return; }
    plan.add({ day, slot: 'evening', time: '19:00', minutes: 20, kind: 'verify', title: ` recall`, conceptId: slug, source: 'manual' });
    toast('📅 Recall scheduled · tomorrow 7 PM', ` · 20m · visible on the Time-Capsule Calendar`, 'success');
  }, [plan, toast]);
  const dropFiles = useCallback(async (files: File[], slug: string) => {
    const title = p.store.conceptTitle(slug);
    for (const file of files.slice(0, 10)) {
      if (file.size > MAX_FILE_BYTES) { toast('File is over 10 MB', file.name, 'warning'); continue; }
      const res = await parseFileInWorker(file, 'drop');
      if (!res.ok || !res.parsed) { toast('Could not read file', `: `, 'warning'); continue; }
      const x = res.parsed;
      await p.store.port.ingestItem({ item: { kind: x.kind, title: x.title, text: x.text, evidence: x.evidence, source: 'drop', originPath: x.originPath, meta: x.meta as never, events: [], manualConceptSlug: slug }, manualConceptSlug: slug });
      toast(`Sutured onto `, ` ·  secret redacted · linked by you (confidence 1.0)`, 'success');
    }
    await p.store.refresh();
  }, [p.store, toast]);

  const linkArtifact = useCallback(async (artifactId: string, slug: string) => {
    try { await p.store.port.overrideConceptLink({ artifactId, conceptId: slug }); await p.store.refresh(); toast('Stitched to concept', `Linked to ${p.store.conceptTitle(slug)}`, 'success'); }
    catch { toast('Could not link', 'The stitch was not saved.', 'warning'); }
  }, [p.store, toast]);

  const scopeCounts = { today: todaySlugs.size, full: concepts.length };
  const offsetLabel = offset === 0 ? 'Today' : offset < 0 ? `${Math.abs(offset)}d ago · history` : `+${offset}d · forecast`;

  return (
    <section className="view active mm2" id="view-mindmap" aria-labelledby="viewTitleMindmap" data-density={prefs.density}>
      <header className="mm-topbar">
        <div className="mm-title">
          <span className="eyebrow"><i className="mp-dot mp-gold" /> 03 GOLD · COURSE ATLAS · 11 MODULES · 1,200 HOURS</span>
          <h1 id="viewTitleMindmap">The living <em>lineage.</em></h1>
        </div>
        <div className="mm-scope" role="group" aria-label="Scope">
          <button aria-pressed={scope === 'today'} onClick={() => { setScope('today'); setModuleSlug(null); }}>✦ Today's Thread <b>{scopeCounts.today}</b></button>
          <button aria-pressed={scope === 'module'} onClick={() => { setScope('module'); if (!moduleSlug) setModuleSlug(MODULES[0]!.slug); }}>Current Module</button>
          <button aria-pressed={scope === 'full'} onClick={() => { setScope('full'); setModuleSlug(null); }}>◈ Full Course <b>{scopeCounts.full}</b></button>
        </div>
        <div className="mm-views" role="group" aria-label="View mode">
          {VIEWS.map((v) => <button key={v.id} aria-pressed={view === v.id} onClick={() => setView(v.id)}>{v.label}</button>)}
        </div>
        <div className="mm-tools">
          <button className="mm-tool" aria-expanded={customizeOpen} onClick={() => { setCustomizeOpen((v) => !v); setAddOpen(false); }}>⚙ Customize</button>
          <button className="mm-tool" aria-expanded={addOpen} onClick={() => { setAddOpen((v) => !v); setCustomizeOpen(false); }}>+ Concept</button>
          {customizeOpen && <CustomizePopover prefs={prefs} onSet={setPref} onClose={() => setCustomizeOpen(false)} />}
          {addOpen && <AddConceptPopover onClose={() => setAddOpen(false)} onAdd={(c) => { const next = [...custom, c]; setCustom(next); saveCustomConcepts(next); setAddOpen(false); setScope('full'); setModuleSlug(c.module); openConcept(c.slug); toast('Concept added', `${c.title} is now in your lineage`, 'success'); }} />}
        </div>
      </header>

      <div className="mm-statusbar" role="group" aria-label="Status filter">
        {STATUS_FILTERS.map((s) => (
          <button key={s} className={`mm-chip${s === 'all' ? '' : ` chip-${s}`}${counts[s] === 0 && s !== 'all' ? ' is-zero' : ''}`} aria-pressed={status === s}
            onClick={() => setStatus((cur) => (cur === s ? 'all' : s))}>
            {s !== 'all' && <i className={`mm-dot dot-${s}`} aria-hidden="true" />}
            {s === 'all' ? 'All' : MASTERY_LABEL[s as MasteryKind]} <b>{counts[s]}</b>
          </button>
        ))}
      </div>

      <div className={`mm-body${drawerSlug ? ' drawer-open' : ''}`}>
        <ModuleRail
          rollups={rollups} scope={scope} moduleSlug={moduleSlug} query={query} todayCount={todaySlugs.size} fullCount={concepts.length}
          onQuery={setQuery} onPickModule={(slug) => { setModuleSlug(slug); setScope('module'); }}
          onToday={() => { setScope('today'); setModuleSlug(null); }} onAll={() => { setScope('full'); setModuleSlug(null); }}
        />

        <div className="mm-canvas">
          {view === 'lineage' && (
            <LineageMap
              rollups={filtered} prefs={prefs} connector={prefs.connector} hovered={hovered} activeSlug={drawerSlug}
              onHover={setHovered} onOpen={openConcept} onOpenArtifact={p.onOpenArtifact}
              onInlineVerify={p.onVerify} onLinkArtifact={linkArtifact}
              onTriage={(slug) => { setScope('module'); setModuleSlug(slug); setStatus('all'); }} onDropFiles={(files, slug) => void dropFiles(files, slug)}
            />
          )}
          {view === 'atlas' && <AtlasGrid rollups={rollups} onOpen={openConcept} onFocusModule={(slug) => { setView('lineage'); setScope('module'); setModuleSlug(slug); }} />}
          {view === 'ledger' && <LedgerTable rollups={filtered} prefs={prefs} activeSlug={drawerSlug} onOpen={openConcept} onOpenArtifact={p.onOpenArtifact} />}
          {!filtered.length && (
            <div className="mm-empty"><b>No concepts match this lens.</b><small>Clear a filter, switch scope, or search a different concept.</small>
              <button onClick={() => { setStatus('all'); setQuery(''); setScope('full'); setModuleSlug(null); }}>Reset to Full Course</button></div>
          )}
        </div>

        {drawerNode && (
          <ConceptDrawer
            node={drawerNode} store={p.store} offset={offset} events={input.events} nowMs={nowMs}
            onClose={() => setDrawerSlug(null)} onOpenArtifact={(id) => p.onOpenArtifact(id)} onVerify={p.onVerify}
            onPin={async (body, kind) => { try { await p.store.port.addSticky({ body, kind, conceptId: drawerNode.slug }); await p.store.refresh(); toast('Sticky pinned', 'It is on your Living Desk too', 'success'); } catch { toast('Could not pin', '', 'warning'); } }}
            onLinkArtifact={(id) => linkArtifact(id, drawerNode.slug)}
            onJumpOffset={setOffset} onSchedule={() => scheduleRecall(drawerNode.slug, drawerNode.title)} planned={plan.blocks.some((b) => b.conceptId === drawerNode.slug && b.day >= todayKey() && !b.done)} unmapped={(snap?.artifacts ?? []).filter((a) => !(snap?.conceptLinks ?? []).some((l) => l.artifactId === a.id))}
          />
        )}
      </div>

      <TimeRuler
        offset={offset} replay={replay} label={offsetLabel} delta={delta} focusTitle={drawerNode?.title ?? null}
        focusMastery={drawerNode?.mastery ?? null} dayLabel={prettyDate(day, { month: 'short', day: 'numeric' })}
        onOffset={(o) => { setOffset(o); setReplay(false); }} onReplay={() => (replay ? setReplay(false) : startReplay())}
        onHighlight={() => { setStatus('rotting'); setScope('full'); setModuleSlug(null); }}
      />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Zone 1 — 11-module Atlas rail
// ---------------------------------------------------------------------------
function ModuleRail({ rollups, scope, moduleSlug, query, todayCount, fullCount, onQuery, onPickModule, onToday, onAll }: {
  rollups: MmModuleRollup[]; scope: Scope; moduleSlug: string | null; query: string; todayCount: number; fullCount: number;
  onQuery: (q: string) => void; onPickModule: (slug: string) => void; onToday: () => void; onAll: () => void;
}) {
  const q = query.trim().toLowerCase();
  return (
    <aside className="mm-rail" aria-label="C-DAC module atlas">
      <div className="mm-rail-quick">
        <button aria-pressed={scope === 'today'} onClick={onToday}>✦ Today's Thread <b>{todayCount}</b></button>
        <button aria-pressed={scope === 'full' && moduleSlug === null} onClick={onAll}>◈ All 11 Modules <b>{fullCount}</b></button>
      </div>
      <div className="mm-rail-search">
        <span aria-hidden="true">⌕</span>
        <input type="search" value={query} placeholder="Jump to module or concept…" aria-label="Jump to module or concept" onChange={(e) => onQuery(e.target.value)} />
      </div>
      <div className="mm-rail-list">
        {rollups.map((r) => {
          const matches = q ? r.nodes.filter((n) => `${n.title} ${n.moduleShort}`.toLowerCase().includes(q)).length : 0;
          const total = r.total || 1;
          const seg = (k: MasteryKind) => `${(r.counts[k] / total) * 100}%`;
          return (
            <button key={r.slug} className={`mm-module${moduleSlug === r.slug ? ' is-active' : ''}`} aria-pressed={moduleSlug === r.slug} onClick={() => onPickModule(r.slug)}>
              <span className="mm-module-top">
                <span className="mm-module-idx">{String(r.index + 1).padStart(2, '0')}</span>
                <span className="mm-module-name">{r.short}</span>
                <span className="mm-module-hours">{r.hours}h</span>
                {q && matches > 0 && <span className="mm-module-match">{matches}</span>}
              </span>
              <span className="mm-health" aria-hidden="true">
                <i className="h-owned" style={{ width: seg('owned') }} /><i className="h-borrowed" style={{ width: seg('borrowed') }} />
                <i className="h-ghost" style={{ width: seg('ghost') }} /><i className="h-rotting" style={{ width: seg('rotting') }} /><i className="h-untouched" style={{ width: seg('untouched') }} />
              </span>
              <span className="mm-module-foot">
                <span>{r.owned}/{r.total} owned</span>
                {r.rotting > 0 && <span className="mm-rot-dot">● {r.rotting} rotting</span>}
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Zone 2a — Lineage Map (Module pillar → concept node → evidence, SVG stitched)
// ---------------------------------------------------------------------------
interface Stitch { key: string; d: string; kind: MasteryKind; slug: string }
function LineageMap({ rollups, prefs, connector, hovered, activeSlug, onHover, onOpen, onOpenArtifact, onInlineVerify, onLinkArtifact, onTriage, onDropFiles }: {
  rollups: MmModuleRollup[]; prefs: MindmapPrefs; connector: Connector; hovered: string | null; activeSlug: string | null;
  onHover: (slug: string | null) => void; onOpen: (slug: string) => void; onOpenArtifact: (id: string) => void;
  onInlineVerify: (slug: string) => void;
  onLinkArtifact: (artifactId: string, slug: string) => void; onTriage: (slug: string) => void; onDropFiles: (files: File[], slug: string) => void;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [stitches, setStitches] = useState<Stitch[]>([]);
  const [dropSlug, setDropSlug] = useState<string | null>(null);

  const recompute = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const base = canvas.getBoundingClientRect();
    const out: Stitch[] = [];
    const curve = (x1: number, y1: number, x2: number, y2: number) => {
      const mx = x1 + (x2 - x1) * 0.5;
      return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
    };
    for (const pillar of canvas.querySelectorAll<HTMLElement>('[data-pillar]')) {
      const mod = pillar.dataset['pillar']!;
      const pr = pillar.getBoundingClientRect();
      const px = pr.right - base.left + canvas.scrollLeft;
      const py = pr.top + pr.height / 2 - base.top + canvas.scrollTop;
      for (const node of canvas.querySelectorAll<HTMLElement>(`[data-node-left="${CSS.escape(mod)}"]`)) {
        const slug = node.dataset['slug']!;
        const kind = (node.dataset['kind'] as MasteryKind) ?? 'untouched';
        const nr = node.getBoundingClientRect();
        const nx = nr.left - base.left + canvas.scrollLeft;
        const ny = nr.top + nr.height / 2 - base.top + canvas.scrollTop;
        out.push({ key: `a-${slug}`, d: curve(px, py, nx, ny), kind, slug });
      }
    }
    for (const right of canvas.querySelectorAll<HTMLElement>('[data-node-right]')) {
      const slug = right.dataset['slug']!;
      const kind = (right.dataset['kind'] as MasteryKind) ?? 'untouched';
      const ev = canvas.querySelector<HTMLElement>(`[data-evidence="${CSS.escape(slug)}"]`);
      if (!ev) continue;
      const rr = right.getBoundingClientRect();
      const er = ev.getBoundingClientRect();
      const x1 = rr.right - base.left + canvas.scrollLeft;
      const y1 = rr.top + rr.height / 2 - base.top + canvas.scrollTop;
      const x2 = er.left - base.left + canvas.scrollLeft;
      const y2 = er.top + er.height / 2 - base.top + canvas.scrollTop;
      out.push({ key: `b-${slug}`, d: curve(x1, y1, x2, y2), kind, slug });
    }
    setStitches(out);
  }, []);

  useLayoutEffect(() => { recompute(); }, [recompute, rollups, prefs]);
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    let raf = 0;
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(recompute); };
    const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(recompute); });
    ro.observe(canvas);
    canvas.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); canvas.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); };
  }, [recompute]);

  function onDrop(e: React.DragEvent, slug: string) {
    const id = e.dataTransfer.getData(DT_ARTIFACT);
    setDropSlug(null); delete document.body.dataset['localDrop'];
    if (e.dataTransfer.files?.length) { e.preventDefault(); (e.nativeEvent as DragEvent & { corpusHandled?: boolean }).corpusHandled = true; onDropFiles([...e.dataTransfer.files], slug); return; }
    if (id) { e.preventDefault(); onLinkArtifact(id, slug); }
  }

  return (
    <div className={`mm-lineage conn-${connector}`} ref={canvasRef} data-hover={hovered ?? ''}>
      <svg className="mm-stitches" aria-hidden="true">
        {stitches.map((s) => (
          <path key={s.key} d={s.d} className={`stitch stitch-${s.kind}${hovered ? (s.slug === hovered ? ' is-hot' : ' is-dim') : ''}${activeSlug && s.slug === activeSlug ? ' is-hot' : ''}`} />
        ))}
      </svg>
      {rollups.map((r) => (
        <section className="mm-group" key={r.slug} aria-label={r.short}>
          <article className="mm-pillar" data-pillar={r.slug}>
            <span className="mm-pillar-idx">{String(r.index + 1).padStart(2, '0')}</span>
            <h3>{r.short}</h3>
            <p>{r.hours} hrs · {r.owned}/{r.total} owned{r.rotting ? ` · ${r.rotting} rotting` : ''}</p>
            <button className="mm-triage" onClick={() => onTriage(r.slug)}>⚡ Triage module</button>
          </article>
          <div className="mm-nodes">
            {r.nodes.map((n) => (
              <NodeCard key={n.slug} node={n} prefs={prefs} active={activeSlug === n.slug} dropping={dropSlug === n.slug}
                onOpen={() => onOpen(n.slug)} onHover={onHover} onOpenArtifact={onOpenArtifact} onInlineVerify={onInlineVerify}
                onDragOver={(e) => { const ty = Array.from(e.dataTransfer.types); if (ty.includes(DT_ARTIFACT) || ty.includes('Files')) { e.preventDefault(); setDropSlug(n.slug); if (ty.includes('Files')) document.body.dataset['localDrop'] = 'mindmap'; } }}
                onDragLeave={() => { setDropSlug((cur) => (cur === n.slug ? null : cur)); delete document.body.dataset['localDrop']; }} onDrop={(e) => onDrop(e, n.slug)} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function NodeCard({ node, prefs, active, dropping, onOpen, onHover, onOpenArtifact, onInlineVerify, onDragOver, onDragLeave, onDrop }: {
  node: MmNode; prefs: MindmapPrefs; active: boolean; dropping: boolean; onOpen: () => void; onHover: (slug: string | null) => void;
  onOpenArtifact: (id: string) => void; onInlineVerify: (slug: string) => void;
  onDragOver: (e: React.DragEvent) => void; onDragLeave: () => void; onDrop: (e: React.DragEvent) => void;
}) {
  const m = node.mastery;
  const canVerify = m.kind === 'borrowed' || m.kind === 'rotting' || m.kind === 'ghost';
  return (
    <div className={`mm-node m-${m.kind}${active ? ' is-active' : ''}${dropping ? ' is-dropping' : ''}`}
      onMouseEnter={() => onHover(node.slug)} onMouseLeave={() => onHover(null)}
      onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      <span className="mm-node-left" data-node-left={node.module} data-slug={node.slug} data-kind={m.kind} aria-hidden="true" />
      <button className="mm-node-hit" onClick={onOpen} aria-label={`${node.title}. ${m.label}. ${node.hours} hours. ${node.evidenceCount} files.`}>
        <MasteryRing mastery={m} size={44} />
        <span className="mm-node-copy">
          <span className="mm-node-title">{node.title}{node.custom && <i className="mm-custom" title="Your concept">✎</i>}</span>
          <span className="mm-node-meta"><MasteryPill mastery={m} />{prefs.showHours && node.hours > 0 && <span className="mm-hours">{node.hours}h</span>}</span>
          <span className="mm-node-badges">
            {node.evidenceCount > 0 && <span className="mm-badge">📄 {node.evidenceCount} file{node.evidenceCount === 1 ? '' : 's'}</span>}
            {prefs.showStickies && node.stickyCount > 0 && <span className="mm-badge badge-sticky" title={node.stickyPreview}>📌 {node.stickyCount} sticky</span>}
            {canVerify && <span className="mm-badge badge-verify" role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); onInlineVerify(node.slug); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); onInlineVerify(node.slug); } }}>⚡ Verify</span>}
          </span>
        </span>
      </button>
      {dropping && <span className="mm-dropframe">Drop to suture onto {node.title}</span>}
      <span className="mm-node-right" data-node-right data-slug={node.slug} data-kind={m.kind} aria-hidden="true" />
      {prefs.showEvidence && (
        <div className="mm-evidence" data-evidence={node.slug}>
          {node.evidence.length ? node.evidence.map((e) => (
            <button key={e.id} className="mm-ev" onClick={() => onOpenArtifact(e.id)} title={e.title}>
              <TypeStamp type={e.type} tag={e.tag} size="sm" />
              <span className="mm-ev-copy"><b>{e.title}</b><small>{e.evidence === 'proof' ? '✓ Verified' : e.evidence === 'claimed' ? '◎ Claimed' : '○ Passive'} · v{e.version}</small></span>
            </button>
          )) : <span className="mm-ev-empty">+ Drop or link evidence</span>}
          {node.evidenceCount > node.evidence.length && <button className="mm-ev-more" onClick={onOpen}>+{node.evidenceCount - node.evidence.length} more files</button>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Zone 2b — Atlas Grid (11-module bird's-eye heatmap)
// ---------------------------------------------------------------------------
function AtlasGrid({ rollups, onOpen, onFocusModule }: { rollups: MmModuleRollup[]; onOpen: (slug: string) => void; onFocusModule: (slug: string) => void }) {
  return (
    <div className="mm-atlas">
      {rollups.map((r) => {
        const total = r.total || 1;
        return (
          <section className="mm-atlas-card" key={r.slug} aria-label={r.title}>
            <header>
              <span className="mm-atlas-idx">{String(r.index + 1).padStart(2, '0')}</span>
              <h3>{r.short}</h3><span className="mm-atlas-hours">{r.hours}h</span>
              <button className="mm-atlas-focus" onClick={() => onFocusModule(r.slug)} aria-label={`Open ${r.short} lineage`}>↗</button>
            </header>
            <div className="mm-atlas-bar" aria-hidden="true"><i style={{ width: `${(r.owned / total) * 100}%` }} /></div>
            <p className="mm-atlas-stat">{r.owned}/{r.total} owned{r.rotting ? ` · ${r.rotting} rotting` : ''}</p>
            <div className="mm-atlas-tiles">
              {r.nodes.map((n) => (
                <button key={n.slug} className={`mm-tile m-${n.mastery.kind}`} title={`${n.title} · ${n.mastery.label}`} onClick={() => onOpen(n.slug)}>
                  {n.stickyCount > 0 && <i className="mm-tile-pin" aria-hidden="true" />}
                  <span className="mm-tile-fresh">{n.mastery.ringText}</span>
                </button>
              ))}
              {!r.nodes.length && <span className="mm-atlas-empty">No concepts in this lens</span>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Zone 2c — Ledger (dense audit table)
// ---------------------------------------------------------------------------
function LedgerTable({ rollups, prefs, activeSlug, onOpen, onOpenArtifact }: {
  rollups: MmModuleRollup[]; prefs: MindmapPrefs; activeSlug: string | null; onOpen: (slug: string) => void; onOpenArtifact: (id: string) => void;
}) {
  return (
    <div className="mm-ledger" role="table" aria-label="Concept ledger">
      <div className="mm-ledger-head" role="row"><span role="columnheader">Concept</span><span role="columnheader">Status</span><span role="columnheader">Evidence</span></div>
      {rollups.map((r) => (
        <div className="mm-ledger-group" key={r.slug}>
          <div className="mm-ledger-module" role="row"><span>{String(r.index + 1).padStart(2, '0')} · {r.short}</span><span>{r.owned}/{r.total} owned{r.rotting ? ` · ${r.rotting} rotting` : ''}</span></div>
          {r.nodes.map((n) => (
            <div className={`mm-ledger-row${activeSlug === n.slug ? ' is-active' : ''}`} role="row" key={n.slug}>
              <button className="mm-ledger-main" role="cell" onClick={() => onOpen(n.slug)}>
                <MasteryRing mastery={n.mastery} size={34} />
                <span><b>{n.title}</b><small>{n.moduleShort}{prefs.showHours && n.hours ? ` · ${n.hours}h` : ''}{n.stickyCount ? ` · 📌 ${n.stickyCount}` : ''}</small></span>
              </button>
              <span className="mm-ledger-status" role="cell"><MasteryPill mastery={n.mastery} /></span>
              <span className="mm-ledger-ev" role="cell">
                {n.evidence.length ? n.evidence.map((e) => <button key={e.id} className="mm-ev-chip" onClick={() => onOpenArtifact(e.id)} title={e.title}><TypeStamp type={e.type} tag={e.tag} size="sm" /></button>) : <small>—</small>}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Zone 3 — Concept Studio drawer
// ---------------------------------------------------------------------------
function ConceptDrawer({ node, store, offset, events, nowMs, onClose, onOpenArtifact, onVerify, onPin, onLinkArtifact, onJumpOffset, onSchedule, planned, unmapped }: {
  node: MmNode; store: CorpusStore; offset: number; events: MmInput['events']; nowMs: number;
  onClose: () => void; onOpenArtifact: (id: string) => void; onVerify: (slug: string) => void;
  onPin: (body: string, kind: 'stuck' | 'todo' | 'insight' | 'plan') => void; onLinkArtifact: (id: string) => void;
  onJumpOffset: (o: number) => void; onSchedule: () => void; planned: boolean; unmapped: Array<{ id: string; title: string }>;
}) {
  const { toast } = useToast();
  const [tab, setTab] = useState<'pin' | 'link' | null>(null);
  const [body, setBody] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [kiro, setKiro] = useState<null | 'loading' | { files: number; status: string; wrapped: boolean }>(null);
  const history = useMemo(() => conceptHistory(events, node.slug, nowMs), [events, node.slug, nowMs]);
  const m = node.mastery;
  const diagnosis = diagnose(node);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus(); setVerifying(false); setKiro(null); setTab(null); }, [node.slug]);

  // Every place this concept lives — the "tool scatter" made visible.
  const snap = store.snapshot;
  const lineages = useMemo(() => {
    const read = (s: string): ConceptRead => { const f = store.freshness(s); return { status: store.conceptState(s).status as ConceptStatus, band: f.band, percent: f.percent }; };
    const concepts = (snap?.concepts ?? []).map((c) => ({ slug: c.slug, title: c.title, module: c.module }));
    return buildLineages({ artifacts: snap?.artifacts ?? [], events: snap?.events ?? [], links: snap?.conceptLinks ?? [], concepts, read }).filter((l) => l.conceptIds.includes(node.slug));
  }, [snap, store, node.slug]);
  const scatter = useMemo(() => {
    const byType = new Map<string, { type: MmNode['evidence'][number]['type']; tag: string; n: number; versions: number }>();
    for (const l of lineages) { const k = l.tag; const cur = byType.get(k); if (cur) { cur.n++; cur.versions += l.versions.length; } else byType.set(k, { type: l.type, tag: l.tag, n: 1, versions: l.versions.length }); }
    return [...byType.values()];
  }, [lineages]);
  const stickies = (snap?.stickies ?? []).filter((s) => s.conceptId === node.slug && s.status !== 'done');
  const grill = useMemo(() => grillQuestion({ concept: { title: node.title }, lineages }), [node.title, lineages]);

  async function askKiro() {
    setKiro('loading');
    const res = await store.port.callMcpTool({ tool: 'corpus_concept', args: { slug: node.slug, includeArtifacts: true } });
    if (!res.ok) { setKiro(null); toast('MCP call failed', res.error, 'warning'); return; }
    const env = res.result as { untrusted_user_content?: boolean; data?: { state?: { status?: string }; artifacts?: unknown[] } };
    setKiro({ files: env?.data?.artifacts?.length ?? 0, status: env?.data?.state?.status ?? 'none', wrapped: env?.untrusted_user_content === true });
  }
  async function copyPack() {
    try {
      const pack = await store.port.exportContextPack({ conceptSlug: node.slug });
      const text = JSON.stringify({ ...pack, interviewQuestion: grill.question }, null, 2);
      await navigator.clipboard.writeText(text);
      toast('Concept MCP pack copied', `${pack.artifacts.length} artifacts · ${pack.events.length} events · user text wrapped as untrusted content`, 'success');
    } catch { toast('Clipboard unavailable', undefined, 'warning'); }
  }
  async function kiroPin() {
    const res = await store.port.callMcpTool({ tool: 'corpus_sticky', args: { body: `Kiro: ${node.title} is ${m.label.toLowerCase()} — ${grill.question.slice(0, 140)}`, conceptId: node.slug } });
    await store.refresh();
    toast(res.ok ? '⚡ Kiro pinned a reminder' : 'MCP write failed', res.ok ? 'corpus_sticky · exactly 1 Bronze event · now on your Living Desk' : res.error, res.ok ? 'success' : 'warning');
  }

  const PIN_KINDS: Array<{ kind: 'stuck' | 'insight' | 'todo' | 'plan'; label: string }> = [
    { kind: 'stuck', label: 'Friction' }, { kind: 'insight', label: 'Doubt' }, { kind: 'todo', label: 'Next step' }, { kind: 'plan', label: 'Win' },
  ];

  return (
    <aside className="mm-drawer" aria-label={`Concept studio: ${node.title}`}>
      <div className="mm-drawer-head">
        <div><span className="eyebrow">{node.moduleShort}{node.hours ? ` · ${node.hours} hrs` : ''}</span><h2>{node.title}</h2></div>
        <button ref={closeRef} className="mm-drawer-close" aria-label="Close concept studio" onClick={onClose}>×</button>
      </div>
      <div className="mm-diag">
        <MasteryRing mastery={m} size={56} />
        <p>{diagnosis}</p>
      </div>
      <div className="mm-drawer-actions">
        <button className="mm-act primary" onClick={() => setVerifying((v) => !v)} aria-expanded={verifying}>⚡ Verify in 20s</button>
        <button className={`mm-act${tab === 'pin' ? ' is-open' : ''}`} onClick={() => setTab(tab === 'pin' ? null : 'pin')}>+ Pin sticky</button>
        <button className={`mm-act${tab === 'link' ? ' is-open' : ''}`} onClick={() => setTab(tab === 'link' ? null : 'link')}>+ Link file</button>
        <button className="mm-act" onClick={onSchedule} disabled={planned}>{planned ? '✓ Recall planned' : '📅 Plan recall'}</button>
      </div>
      {verifying && <VerifyDrill store={store} conceptId={node.slug} onClose={() => setVerifying(false)} onPassed={() => toast('✓ Owned · freshness reset', `${node.title} — the ring and stitches update live`, 'success')} />}
      {tab === 'pin' && (
        <div className="mm-pin">
          <textarea autoFocus value={body} placeholder="Pin a doubt, a next step or a win for this concept…" aria-label="Sticky body" onChange={(e) => setBody(e.target.value)} />
          <div className="mm-pin-row">
            {PIN_KINDS.map((k) => <button key={k.kind} onClick={() => { if (body.trim()) { onPin(body.trim(), k.kind); setBody(''); setTab(null); } }}>Pin as {k.label}</button>)}
          </div>
        </div>
      )}
      {tab === 'link' && (
        <div className="mm-link">
          {unmapped.length ? <>
            <small>Bind an unmapped artifact to this concept — or drop a file from your computer onto the node:</small>
            {unmapped.slice(0, 8).map((a) => <button key={a.id} onClick={() => { onLinkArtifact(a.id); setTab(null); }}>{a.title}</button>)}
          </> : <small>No unmapped artifacts. Drop a file from your computer straight onto this concept's node.</small>}
        </div>
      )}

      <div className="mm-drawer-section">
        <span className="eyebrow">Where it lives · {lineages.length} file{lineages.length === 1 ? '' : 's'} across {scatter.length} tool{scatter.length === 1 ? '' : 's'}</span>
        {scatter.length ? <div className="mm-scatter">{scatter.map((s) => <span key={s.tag}><TypeStamp type={s.type} tag={s.tag} size="sm" />{s.n} {s.tag}{s.versions > s.n ? ` · ${s.versions} versions` : ''}</span>)}</div> : <p className="mm-quiet">Nothing captured yet. CORPUS never invents evidence.</p>}
        {lineages.slice(0, 5).map((l) => (
          <div className="mm-drawer-ev" key={l.key}>
            <TypeStamp type={l.type} tag={l.tag} size="sm" />
            <span><b>{l.fileName}</b><small>{l.evidence === 'failed' ? `✕ ${l.errorSig ?? 'Failed run'}` : l.evidence === 'verified' || l.evidence === 'exit0' ? '✓ Verified run' : l.evidence === 'claimed' ? '◎ Claimed' : l.type === 'video' ? `👁 Watched${l.watchMinutes ? ` ${l.watchMinutes}m` : ''}` : '○ Passive'} · {l.versions.length > 1 ? `v1→v${l.latest.version}` : `v${l.latest.version}`} · {l.daysUntouched ? `${l.daysUntouched}d ago` : 'today'}</small></span>
            <button className="mm-inspect" onClick={() => onOpenArtifact(l.latest.id)}>Inspect ↗</button>
          </div>
        ))}
        {lineages.length > 5 && <p className="mm-quiet">+{lineages.length - 5} more in the Vault</p>}
      </div>

      <section className="mm-kiro" aria-label="Kiro lens">
        <div className="mm-kiro-head"><b>⚡ Kiro lens</b><small>your AI reads this concept through MCP</small></div>
        <p className="mm-kiro-q">{grill.question}{grill.source && <small>Built from {grill.source} — your own code, not a generic quiz.</small>}</p>
        <div className="mm-kiro-acts">
          <button className="mm-act kiro" onClick={() => void askKiro()} disabled={kiro === 'loading'}>{kiro === 'loading' ? 'Calling MCP…' : 'Run corpus_concept'}</button>
          <button className="mm-act" onClick={() => void copyPack()}>📋 Copy MCP pack</button>
          <button className="mm-act" onClick={() => void kiroPin()}>⚡ Let Kiro pin a reminder</button>
        </div>
        {kiro && typeof kiro === 'object' && <span className="mm-kiro-proof">✓ Kiro sees status “{kiro.status}” and {kiro.files} linked file{kiro.files === 1 ? '' : 's'}{kiro.wrapped ? ' · wrapped as untrusted_user_content' : ''}</span>}
      </section>

      <div className="mm-drawer-section">
        <span className="eyebrow">Field stickies on this concept</span>
        {stickies.length ? stickies.slice(0, 4).map((s) => (
          <div key={s.id} className={`vw-sticky k-${s.kind}`}><span>{s.author === 'ai' ? '⚡ Kiro' : s.author === 'user' ? '✎ Me' : '⚙ Rule'}</span>{s.body}</div>
        )) : <p className="mm-quiet">No doubts pinned yet.</p>}
      </div>

      <div className="mm-drawer-section">
        <span className="eyebrow">Mastery history (SCD-2)</span>
        {history.length ? (
          <div className="mm-history">
            {history.map((h, i) => (
              <button key={i} className="mm-hist" onClick={() => onJumpOffset(Math.max(-14, Math.min(0, h.offsetDays)))} title={`${h.mastery.label} on ${h.dayLabel}`}>
                <i className={`mm-dot dot-${h.mastery.kind}`} aria-hidden="true" /><b>{h.dayLabel}</b><small>{MASTERY_GLYPH[h.mastery.kind]} {h.mastery.ringText}</small>
              </button>
            ))}
            <span className="mm-hist-now" data-off={offset}>{offset === 0 ? 'now' : offset < 0 ? `${Math.abs(offset)}d ago` : `+${offset}d`}</span>
          </div>
        ) : <p className="mm-quiet">No recorded transitions yet — this concept has no Bronze history.</p>}
      </div>
      <button className="mm-act" onClick={() => onVerify(node.slug)}>Open full verify sheet ↗</button>
    </aside>
  );
}

function diagnose(node: MmNode): string {
  const m = node.mastery;
  switch (m.kind) {
    case 'untouched': return `Untouched — no capture has ever been linked to ${node.title}. Drop a file, run it, or pass a 20s check to bring it to life.`;
    case 'ghost': return `Ghost — watched or read with ${node.runs} unassisted run${node.runs === 1 ? '' : 's'}. Run a snippet or pass a 20s check to own it.`;
    case 'borrowed': return `Borrowed — leaning on an AI patch or paste. Explain it back in a 20s check to make it yours.`;
    case 'rotting': return `Rotting (${m.ringText} fresh) — decaying fast. One 20s check resets the clock to 100%.`;
    default: return `Owned · ${m.band} (${m.ringText} fresh) — reinforced and verifiable. Keep it fresh with an occasional check.`;
  }
}

// ---------------------------------------------------------------------------
// Bottom — archival time-travel ruler
// ---------------------------------------------------------------------------
function TimeRuler({ offset, replay, label, delta, focusTitle, focusMastery, dayLabel, onOffset, onReplay, onHighlight }: {
  offset: number; replay: boolean; label: string; delta: { newlyRotting: string[]; newlyFading: string[] }; focusTitle: string | null;
  focusMastery: ReturnType<typeof masteryOf> | null; dayLabel: string; onOffset: (o: number) => void; onReplay: () => void; onHighlight: () => void;
}) {
  const pct = ((offset + 14) / 28) * 100;
  const trackRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const setFromClientX = useCallback((clientX: number) => {
    const el = trackRef.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    onOffset(Math.round(ratio * 28) - 14);
  }, [onOffset]);

  useEffect(() => {
    function move(e: PointerEvent) { if (dragging.current) setFromClientX(e.clientX); }
    function up() { dragging.current = false; }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [setFromClientX]);

  const impact = offset === 0
    ? `Today · ${dayLabel}`
    : offset < 0
      ? `⏮ Replaying ${Math.abs(offset)}d ago · SCD-2 history`
      : delta.newlyRotting.length ? `⚠ +${offset}d · ${delta.newlyRotting.length} topic${delta.newlyRotting.length === 1 ? '' : 's'} drop to Rotting`
        : delta.newlyFading.length ? `+${offset}d · ${delta.newlyFading.length} topic${delta.newlyFading.length === 1 ? '' : 's'} start Fading`
          : `+${offset}d · no new decay cliffs`;

  return (
    <div className="mm-ruler" role="group" aria-label="Time travel and decay forecast">
      <div className="mm-ruler-left">
        <button className="mm-replay" aria-pressed={replay} onClick={onReplay}>{replay ? '⏸ Pause' : '▶ Replay'}</button>
      </div>
      <div className="mm-ruler-track-wrap">
        <div ref={trackRef} className="mm-ruler-track" onPointerDown={(e) => { dragging.current = true; setFromClientX(e.clientX); }}
          role="slider" tabIndex={0} aria-valuemin={-14} aria-valuemax={14} aria-valuenow={offset} aria-label="Day offset from today"
          onKeyDown={(e) => { if (e.key === 'ArrowLeft') onOffset(Math.max(-14, offset - 1)); if (e.key === 'ArrowRight') onOffset(Math.min(14, offset + 1)); }}>
          <span className="mm-track-history" />
          <span className="mm-track-forecast" />
          <span className="mm-track-today" />
          <span className="mm-thumb" style={{ left: `${pct}%` }} aria-hidden="true" />
        </div>
        <div className="mm-presets">
          {PRESETS.map((d) => <button key={d} aria-pressed={offset === d} onClick={() => onOffset(d)}>{d === 0 ? 'TODAY' : d > 0 ? `+${d}d` : `${d}d`}</button>)}
        </div>
      </div>
      <div className="mm-ruler-right">
        {offset > 0 && delta.newlyRotting.length ? <button onClick={onHighlight} title={delta.newlyRotting.join(', ')}>{impact} · show them</button> : <b>{impact}</b>}
        <small>{focusTitle ? `${focusTitle} · ${focusMastery?.label ?? ''}` : label} · SCD-2 replay + client-side decay preview (no state written)</small>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Popovers
// ---------------------------------------------------------------------------
function CustomizePopover({ prefs, onSet, onClose }: { prefs: MindmapPrefs; onSet: <K extends keyof MindmapPrefs>(k: K, v: MindmapPrefs[K]) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { function d(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); } document.addEventListener('mousedown', d); return () => document.removeEventListener('mousedown', d); }, [onClose]);
  const toggle = (k: keyof MindmapPrefs, label: string) => (
    <label className="mm-pop-toggle"><input type="checkbox" checked={Boolean(prefs[k])} onChange={(e) => onSet(k, e.target.checked as never)} /> {label}</label>
  );
  return (
    <div className="mm-pop" ref={ref} role="dialog" aria-label="Customize mindmap">
      {toggle('hideUntouched', 'Hide untouched concepts')}
      {toggle('showStickies', 'Show sticky badges on nodes')}
      {toggle('showEvidence', 'Show evidence file cards')}
      {toggle('showHours', 'Show syllabus hour weights')}
      <div className="mm-pop-seg"><span>Density</span><div>{(['comfortable', 'compact'] as Density[]).map((d) => <button key={d} aria-pressed={prefs.density === d} onClick={() => onSet('density', d)}>{d === 'comfortable' ? 'Comfortable' : 'Compact'}</button>)}</div></div>
      <div className="mm-pop-seg"><span>Connector</span><div>{(['stitch', 'curve'] as Connector[]).map((c) => <button key={c} aria-pressed={prefs.connector === c} onClick={() => onSet('connector', c)}>{c === 'stitch' ? 'Surgical stitch' : 'Clean curve'}</button>)}</div></div>
    </div>
  );
}

function AddConceptPopover({ onClose, onAdd }: { onClose: () => void; onAdd: (c: CustomConcept) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState('');
  const [module, setModule] = useState(MODULES[0]!.slug);
  const [hours, setHours] = useState(4);
  const [keywords, setKeywords] = useState('');
  useEffect(() => { function d(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); } document.addEventListener('mousedown', d); return () => document.removeEventListener('mousedown', d); }, [onClose]);
  function submit() {
    const t = title.trim(); if (!t) return;
    onAdd({ slug: slugifyConcept(t, module), title: t, module, hours: Math.max(0, hours), keywords: keywords.split(',').map((k) => k.trim()).filter(Boolean), createdAt: new Date().toISOString() });
  }
  return (
    <div className="mm-pop mm-pop-add" ref={ref} role="dialog" aria-label="Add a custom concept">
      <label>Title<input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Delta Lake time travel" /></label>
      <label>Module<div className="mm-pop-modules">{MODULES.map((m) => <button key={m.slug} aria-pressed={module === m.slug} onClick={() => setModule(m.slug)}>{m.short}</button>)}</div></label>
      <label>Hours<input type="number" min={0} value={hours} onChange={(e) => setHours(Number(e.target.value))} /></label>
      <label>Keywords<input value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="comma, separated" /></label>
      <button className="mm-pop-submit" onClick={submit}>Add to lineage</button>
    </div>
  );
}

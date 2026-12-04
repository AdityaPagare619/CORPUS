// TodayTrail — the Living Desk left rail. Render-only: every decision comes
// from the pure trailViewModel. Writes go through CorpusPort only.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { BronzeEvent } from '@corpus/contracts';
import type { CorpusStore } from '../../app/useCorpus';
import { useToast } from '../../app/Toasts';
import { SYLLABUS_MODULES } from '../../data/seed';
import { DT_ARTIFACT } from '../../components/FieldStickies';
import {
  FILTERS, FILTER_LABEL, SOURCE_LABEL, SOURCE_SHORT, TYPE_META,
  buildTrail, highlightTargets, honestyLabel, moduleShortLabel, navigationOrder, resolveSelection, msOf,
  type Honesty, type TrailCard, type TrailConcept, type TrailFilter, type TrailMode, type VisualType,
} from './trailViewModel';
import { ChapterGlyph, HonestyGlyph, SearchGlyph, TypeGlyph } from './TrailGlyphs';

export interface TodayTrailProps {
  store: CorpusStore;
  /** Day-scoped, touch-collapsed events (same list the outcome strip uses). */
  events: BronzeEvent[];
  isPast: boolean;
  dayLabel: string;
  activeArtifactId: string | null;
  onSelectArtifact: (id: string) => void;
  onGoVault: () => void;
}

const MODULE_ORDER = SYLLABUS_MODULES.map((m) => m.slug);
const MODULE_NAMES: Record<string, string> = Object.fromEntries(SYLLABUS_MODULES.map((m) => [m.slug, moduleShortLabel(m.slug, m.short)]));
const MODES: Array<{ id: TrailMode; label: string }> = [
  { id: 'timeline', label: 'Timeline' },
  { id: 'type', label: 'Type' },
  { id: 'module', label: 'Module' },
];
const EMPTY_SET: ReadonlySet<string> = new Set();
const AUTO_SEARCH_AT = 10;

const EMPTY_COPY: Record<TrailFilter, { title: string; body: string }> = {
  all: { title: 'No traces yet.', body: 'Save a file, run a command, or drop something onto the desk.' },
  verified: { title: 'No verified runs yet.', body: 'Run a cell or a script with exit 0 to earn proof.' },
  errors: { title: 'Zero failed runs — your terminal is clean.', body: 'Failed commands land here with a normalized error signature.' },
  passive: { title: 'Nothing passively watched or read.', body: 'Videos and slides you only consume show up here.' },
  unmapped: { title: 'Everything is tagged to the syllabus.', body: 'New ad-hoc files without a topic will wait here.' },
};

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Keep an element visible inside the trail list without scrolling the page. */
function reveal(list: HTMLElement, el: HTMLElement): void {
  const lr = list.getBoundingClientRect();
  const er = el.getBoundingClientRect();
  const stickyPad = 44;
  if (er.top < lr.top + stickyPad) list.scrollTop -= lr.top + stickyPad - er.top;
  else if (er.bottom > lr.bottom - 8) list.scrollTop += er.bottom - lr.bottom + 8;
}

export function TodayTrail(p: TodayTrailProps) {
  const { store, events, onSelectArtifact } = p;
  const { toast } = useToast();
  const snap = store.snapshot;
  const [filter, setFilter] = useState<TrailFilter>('all');
  const [mode, setMode] = useState<TrailMode>('timeline');
  const [newestFirst, setNewestFirst] = useState(true);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(EMPTY_SET);
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(EMPTY_SET);
  const listRef = useRef<HTMLDivElement>(null);
  const seen = useRef<Set<string> | null>(null);

  const concepts: TrailConcept[] = useMemo(() => (snap?.concepts ?? []).map((c) => ({ slug: c.slug, title: c.title, module: c.module })), [snap]);
  const view = useMemo(() => buildTrail(
    { events, artifacts: snap?.artifacts ?? [], concepts, links: snap?.conceptLinks ?? [], moduleOrder: MODULE_ORDER, moduleNames: MODULE_NAMES },
    { filter, mode, newestFirst, query },
  ), [events, snap, concepts, filter, mode, newestFirst, query]);

  const activeId = resolveSelection(view, selectedId, p.activeArtifactId);
  const highlighted = highlightTargets(view, activeId, expanded);
  const nav = useMemo(() => navigationOrder(view, expanded), [view, expanded]);

  const select = useCallback((id: string, artifactId: string | undefined) => {
    setSelectedId(id);
    if (artifactId) onSelectArtifact(artifactId);
    else toast('Trace has no artifact', 'This event is still preserved in the Bronze ledger.');
  }, [onSelectArtifact, toast]);

  const toggleStack = useCallback((foldKey: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(foldKey)) next.delete(foldKey); else next.add(foldKey);
      return next;
    });
  }, []);

  // Live capture entrance: new event ids after first paint get a 1.2s stitch pulse
  // and the newest one is handed to the inspector.
  useEffect(() => {
    if (!seen.current) { seen.current = new Set(events.map((e) => e.id)); return; }
    const known = seen.current;
    const added = events.filter((e) => !known.has(e.id));
    for (const e of added) known.add(e.id);
    if (!added.length || added.length > 6) return; // bulk reloads (reset/resync) don't animate
    setFresh(new Set(added.map((e) => e.id)));
    const withArtifact = added.filter((e) => e.artifactId && e.kind !== 'sticky' && e.kind !== 'capsule');
    const newest = withArtifact.reduce<BronzeEvent | null>((a, b) => (!a || msOf(b.ts) >= msOf(a.ts) ? b : a), null);
    if (newest?.artifactId) { setSelectedId(newest.id); onSelectArtifact(newest.artifactId); }
  }, [events, onSelectArtifact]);

  useEffect(() => {
    if (!fresh.size) return;
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>('.trail-card.is-new');
    if (list && el) reveal(list, el);
    const t = window.setTimeout(() => setFresh(EMPTY_SET), 1400);
    return () => window.clearTimeout(t);
  }, [fresh]);

  const focusNav = useCallback((navId: string) => {
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>(`[data-trail-nav="${CSS.escape(navId)}"]`);
    if (!list || !el) return;
    el.focus({ preventScroll: true });
    reveal(list, el);
  }, []);

  function onListKey(e: ReactKeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (target.closest('.trail-picker')) return;
    const navId = target.closest<HTMLElement>('[data-trail-nav]')?.dataset['trailNav']
      ?? target.closest<HTMLElement>('[data-card-nav]')?.dataset['cardNav'];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!nav.length) return;
      const idx = navId ? nav.findIndex((n) => n.navId === navId) : -1;
      const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(nav.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)));
      const next = nav[nextIdx];
      if (!next) return;
      focusNav(next.navId);
      select(next.selectId, next.artifactId);
    } else if (e.key === 'Enter' && navId && target.matches('[data-trail-nav]')) {
      e.preventDefault();
      const n = nav.find((x) => x.navId === navId);
      if (n) select(n.selectId, n.artifactId);
      document.getElementById('deskInspector')?.focus();
    } else if (e.key === ' ' && navId && target.matches('[data-trail-nav]') && !navId.startsWith('m:')) {
      const card = view.groups.flatMap((g) => g.cards).find((c) => c.id === navId);
      if (card?.stack) { e.preventDefault(); toggleStack(card.foldKey); }
    }
  }

  const closePicker = useCallback(() => setPickerFor(null), []);
  const assignConcept = useCallback(async (card: TrailCard, slug: string) => {
    const artifactId = card.lead.artifactId;
    setPickerFor(null);
    if (!artifactId) return;
    try {
      await store.port.overrideConceptLink({ artifactId, conceptId: slug });
      await store.refresh();
      toast('Tagged to the syllabus', `${card.lead.title} → ${store.conceptTitle(slug)}`, 'success');
    } catch {
      toast('Could not tag this trace', 'The link was not saved. Try again.', 'warning');
    }
  }, [store, toast]);

  const showSearch = searchOpen || query !== '' || view.counts.all > AUTO_SEARCH_AT;
  const countLabel = view.cardCount === view.eventCount
    ? `${view.cardCount} item${view.cardCount === 1 ? '' : 's'}`
    : `${view.cardCount} item${view.cardCount === 1 ? '' : 's'} · ${view.eventCount} captures`;
  const resetFilters = () => { setFilter('all'); setQuery(''); };

  return (
    <aside className="trace-rail trail-rail panel" data-scrolled={scrolled ? 'true' : 'false'} aria-label={p.isPast ? 'Capsule trace stream' : "Today's trace stream"}>
      <div className="trail-controls">
        <header className="trail-head">
          <span className="trail-eyebrow">{p.isPast ? 'CAPSULE ACTIVITY · BRONZE LEDGER' : "TODAY'S ACTIVITY · BRONZE LEDGER"}</span>
          <div className="trail-title-row">
            <h2>{p.isPast ? p.dayLabel : "Today's trail"}</h2>
            <span className="trail-count" aria-label={`${countLabel} shown`}>{countLabel}</span>
          </div>
        </header>

        <div className="trail-tally" role="group" aria-label="Filter the trail">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              className={`tally-${f}${view.counts[f] === 0 && f !== 'all' ? ' is-zero' : ''}`}
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
            >
              <b>{view.counts[f]}</b><span>{FILTER_LABEL[f]}</span>
            </button>
          ))}
        </div>

        <div className="trail-toolbar">
          <div className="trail-modes" role="group" aria-label="Organize the trail">
            {MODES.map((m) => (
              <button key={m.id} type="button" aria-pressed={mode === m.id} onClick={() => setMode(m.id)}>{m.label}</button>
            ))}
          </div>
          <button
            type="button"
            className="trail-sort"
            aria-label={newestFirst ? 'Sorted newest first. Switch to oldest first.' : 'Sorted oldest first. Switch to newest first.'}
            onClick={() => setNewestFirst((v) => !v)}
          >
            <span aria-hidden="true">{newestFirst ? '↓' : '↑'}</span> {newestFirst ? 'Newest' : 'Oldest'}
          </button>
          {view.counts.all <= AUTO_SEARCH_AT && (
            <button
              type="button"
              className={`trail-search-toggle${searchOpen ? ' is-open' : ''}`}
              aria-label={searchOpen ? 'Hide trail filter' : 'Filter the trail'}
              aria-expanded={searchOpen}
              onClick={() => { setSearchOpen((v) => !v); if (searchOpen) setQuery(''); }}
            >
              <SearchGlyph />
            </button>
          )}
        </div>

        {showSearch && (
          <div className="trail-search">
            <SearchGlyph />
            <input
              type="search"
              value={query}
              placeholder="Filter by name, type, or topic…"
              aria-label="Filter trail by name, type, or topic"
              autoFocus={searchOpen}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setQuery(''); setSearchOpen(false); } }}
            />
          </div>
        )}
      </div>

      <div
        className="trail-list"
        ref={listRef}
        aria-label="Trail items"
        onKeyDown={onListKey}
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 2)}
      >
        {view.groups.length ? view.groups.map((g) => (
          <section className="trail-group" key={`${mode}:${g.key}`} aria-label={`${g.label}, ${g.cards.length} items`}>
            <div className={`trail-group-head${g.type ? ` type-${g.type}` : ''}`}>
              <span className="trail-group-label">
                {g.icon ? <ChapterGlyph icon={g.icon} /> : g.type ? <i className="trail-group-dot" aria-hidden="true" /> : <i className="trail-group-dot is-module" aria-hidden="true" />}
                <b>{g.label}</b>
                <em>· {g.cards.length} {g.cards.length === 1 ? 'item' : 'items'}</em>
              </span>
              {g.summary && <small>{g.summary}</small>}
            </div>
            {g.cards.map((c) => (
              <TrailCardView
                key={c.id}
                card={c}
                active={highlighted.has(c.id)}
                activeMemberId={[...highlighted].find((h) => h.startsWith('m:'))?.slice(2) ?? null}
                expanded={Boolean(c.stack) && expanded.has(c.foldKey)}
                isNew={c.members.some((m) => fresh.has(m.id))}
                pickerOpen={pickerFor === c.id}
                concepts={concepts}
                onSelect={select}
                onToggle={() => toggleStack(c.foldKey)}
                onOpenPicker={() => setPickerFor(c.id)}
                onClosePicker={closePicker}
                onPick={(slug) => void assignConcept(c, slug)}
              />
            ))}
          </section>
        )) : (
          <div className="trail-empty" role="status">
            <span className="trail-empty-mark" aria-hidden="true">{filter === 'errors' && !query ? '✓' : '∅'}</span>
            <b>{query ? `Nothing matches “${query}”.` : EMPTY_COPY[filter].title}</b>
            <small>{query ? 'Try a file name, an extension like ipynb, or a topic.' : EMPTY_COPY[filter].body}</small>
            {(filter !== 'all' || query) && <button type="button" onClick={resetFilters}>Reset to All</button>}
          </div>
        )}
      </div>

      <div className="rail-footer"><span className="tiny-stitch" /><span>IMMUTABLE EVENT LEDGER</span><button type="button" onClick={p.onGoVault}>View ledger ↗</button></div>
    </aside>
  );
}

interface TrailCardViewProps {
  card: TrailCard;
  active: boolean;
  activeMemberId: string | null;
  expanded: boolean;
  isNew: boolean;
  pickerOpen: boolean;
  concepts: TrailConcept[];
  onSelect: (id: string, artifactId: string | undefined) => void;
  onToggle: () => void;
  onOpenPicker: () => void;
  onClosePicker: () => void;
  onPick: (slug: string) => void;
}

function TrailCardView({ card, active, activeMemberId, expanded, isNew, pickerOpen, concepts, onSelect, onToggle, onOpenPicker, onClosePicker, onPick }: TrailCardViewProps) {
  const lead = card.lead;
  const type: VisualType = lead.type;
  const pill = honestyLabel(card.honesty, type);
  const classes = [
    'trail-card', `type-${type}`,
    active ? 'is-active' : '', card.stack ? 'is-stack' : '', isNew ? 'is-new' : '',
    card.honesty === 'failed' ? 'is-failed' : '', expanded ? 'is-expanded' : '',
  ].filter(Boolean).join(' ');
  const watch = lead.watchMinutes ?? card.members.find((m) => m.watchMinutes)?.watchMinutes;
  const errSig = card.honesty === 'failed' ? lead.errorSignature ?? card.members.find((m) => m.errorSignature)?.errorSignature : undefined;
  const exitCode = lead.exitCode;

  return (
    <article
      className={classes}
      data-card-nav={card.id}
      draggable={Boolean(lead.artifactId)}
      onDragStart={(ev) => { if (!lead.artifactId) return; ev.dataTransfer.setData(DT_ARTIFACT, lead.artifactId); ev.dataTransfer.effectAllowed = 'link'; }}
    >
      <span className="trail-stamp" aria-hidden="true"><TypeGlyph type={type} /><em>{lead.tag}</em></span>
      <div className="trail-body">
        <div className="trail-row1">
          <button
            type="button"
            className="trail-card-hit"
            data-trail-nav={card.id}
            title={lead.artifactId ? `${lead.fullTitle} — click to inspect · drag onto a sticky to link it` : lead.fullTitle}
            aria-current={active ? 'true' : undefined}
            aria-label={`${lead.title}. ${TYPE_META[type].bucket}. ${pill}.${card.conceptTitle ? ` ${card.moduleLabel ?? ''} ${card.conceptTitle}.` : ' Unmapped.'} ${SOURCE_LABEL[lead.source] ?? lead.source} at ${lead.clock}.${card.stack ? ` ${card.stack.label}.` : ''}`}
            onClick={() => onSelect(card.id, lead.artifactId)}
          >
            <span className="trail-card-title">{lead.title}</span>
          </button>
          <HonestyPill honesty={card.honesty} label={pill} />
        </div>

        <div className="trail-row2">
          {card.conceptSlug ? (
            <span className="trail-concept" title={`${card.moduleLabel ?? ''} · ${card.conceptTitle ?? ''}`}>
              <i className="trail-module-dot" aria-hidden="true" />
              {card.moduleLabel && <b>{card.moduleLabel}</b>}
              {card.moduleLabel && <span className="trail-sep" aria-hidden="true">·</span>}
              <span className="trail-concept-name">{card.conceptTitle}</span>
            </span>
          ) : lead.artifactId ? (
            <button type="button" className="trail-tag" aria-expanded={pickerOpen} onClick={onOpenPicker}>
              <span aria-hidden="true">?</span> Unmapped — Tag C-DAC topic <span aria-hidden="true">▾</span>
            </button>
          ) : (
            <span className="trail-concept is-quiet">Not linked to the syllabus</span>
          )}
        </div>

        {pickerOpen && <TagPicker concepts={concepts} onPick={onPick} onClose={onClosePicker} />}

        <div className="trail-row3">
          <span>{SOURCE_LABEL[lead.source] ?? lead.source}</span>
          <span className="trail-sep" aria-hidden="true">·</span>
          <time dateTime={lead.iso}>{lead.clock}</time>
          {exitCode !== undefined && <span className={`trail-exit ${exitCode === 0 ? 'is-ok' : 'is-fail'}`}>exit {exitCode}</span>}
          {type === 'notebook' && lead.executedCells ? <span className="trail-fact">{lead.executedCells} cells run</span> : null}
          {type === 'pdf' && lead.pages ? <span className="trail-fact">{lead.pages} pages</span> : null}
          {!card.stack && lead.version !== undefined && <span className="trail-ver">v{lead.version}</span>}
          {card.stack && (
            <button type="button" className="trail-stack-btn" aria-expanded={expanded} onClick={onToggle}>
              {card.stack.label} <span aria-hidden="true">{expanded ? '▴' : '▾'}</span>
            </button>
          )}
          {type === 'mcp' && <span className="trail-chip">via Kiro MCP</span>}
        </div>

        {type === 'video' && (
          <div className="trail-callout">
            <b>{watch ? `${watch} min watched` : 'Watched'}</b>
            <span aria-hidden="true">·</span>
            <span>{card.codeRuns === 0 ? '0 code runs' : `${card.codeRuns} code run${card.codeRuns === 1 ? '' : 's'}`}</span>
          </div>
        )}
        {errSig && <div className="trail-errsig" title={errSig}>{errSig}</div>}
        {type === 'note' && lead.snippet && <div className="trail-snippet">{lead.snippet}</div>}
      </div>

      {card.stack && expanded && (
        <div className="trail-members" role="group" aria-label={`${card.stack.count} captures of ${lead.title}`}>
          {card.members.map((m) => {
            const on = activeMemberId === m.id;
            return (
              <button
                key={m.id}
                type="button"
                className={`trail-member${on ? ' is-active' : ''}`}
                data-trail-nav={`m:${m.id}`}
                aria-current={on ? 'true' : undefined}
                onClick={() => onSelect(m.id, m.artifactId)}
              >
                <time dateTime={m.iso}>{m.clock}</time>
                <span>{SOURCE_SHORT[m.source] ?? m.source}</span>
                {m.version !== undefined && <b>v{m.version}</b>}
                <i className={`trail-mini h-${m.honesty}`}>{honestyLabel(m.honesty, m.type)}</i>
              </button>
            );
          })}
        </div>
      )}
    </article>
  );
}

function HonestyPill({ honesty, label }: { honesty: Honesty; label: string }) {
  return <span className={`trail-pill h-${honesty}`}><HonestyGlyph honesty={honesty} />{label}</span>;
}

function TagPicker({ concepts, onPick, onClose }: { concepts: TrailConcept[]; onPick: (slug: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function down(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); }
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, [onClose]);
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return SYLLABUS_MODULES
      .map((m) => ({
        slug: m.slug,
        label: moduleShortLabel(m.slug, m.short),
        items: concepts.filter((c) => c.module === m.slug && (!needle || `${c.title} ${m.short} ${m.slug}`.toLowerCase().includes(needle))),
      }))
      .filter((g) => g.items.length);
  }, [concepts, q]);
  return (
    <div className="trail-picker" ref={ref} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <input type="search" autoFocus value={q} placeholder="Search 11 C-DAC modules…" aria-label="Search syllabus topics" onChange={(e) => setQ(e.target.value)} />
      <div className="trail-picker-list">
        {groups.length ? groups.map((g) => (
          <div key={g.slug} className="trail-picker-group">
            <span>{g.label}</span>
            {g.items.map((c) => <button key={c.slug} type="button" onClick={() => onPick(c.slug)}>{c.title}</button>)}
          </div>
        )) : <p className="trail-picker-empty">No topic matches “{q}”.</p>}
      </div>
    </div>
  );
}

// VaultWorkbench — 02 SILVER. Living Vault (time-machine) · Graveyard
// (resurrection) · 30-min Triage (war-room), with a Kiro lens on every surface
// so your AI can see — and act on — your real code, errors and decay.
// UI only renders; reads/writes go through CorpusPort.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CorpusStore } from '../../app/useCorpus';
import { useToast } from '../../app/Toasts';
import { SYLLABUS_MODULES } from '../../data/seed';
import { lineDiff } from '../../lib/diff';
import { keyFor } from '../../lib/time';
import { moduleShortLabel } from '../desk/trailViewModel';
import {
  buildLineages, askVault, riskNodes, budgetFor, reasonLabel, prescription, matchesFormat, sortLineages, previewLines, provenanceLabel,
  cleanPath, shortDate, dayKeyIST, lineCount, editDelta, FORMAT_FILTERS, SORT_LABEL,
  type Lineage, type FormatFilter, type SortMode, type ConceptRead, type ConceptStatus, type AskAnswer, type TriageNode,
} from './vaultViewModel';
import { fixMemory, grillQuestion, lineagePack, interviewPackMarkdown } from './kiroLens';
import { useVaultStore, type Chamber, type VaultStore } from './vaultStore';
import { CodeView, ConceptPicker, Mark, Pills, PopPill, Ring, Stamp, VerifyDrill, useUndo } from './VaultParts';

export interface VaultProps {
  store: CorpusStore;
  onOpenArtifact: (id: string) => void;
  onOpenMindmapConcept: (id: string) => void;
  onOpenDay?: (day: string) => void;
  onOpenCalendar?: () => void;
  onOpenUpload?: () => void;
  /** Tab to open on mount (the desk's Interview-prep button opens 'triage'). */
  initialChamber?: Chamber;
}

const EXAMPLES = ['BroadcastHashJoin', 'NULLS LAST', 'AnalysisException', 'PARTITIONED BY', 'REDACTED'];
const ASK_EXAMPLES = ['Where did I use BroadcastHashJoin?', 'What Hive errors did I hit?', 'Where did I write NULLS LAST?'];

async function copy(text: string): Promise<boolean> { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } }

export function Vault(p: VaultProps) {
  const { toast } = useToast();
  const snap = p.store.snapshot;
  const ws = snap?.health.mode ?? 'demo';
  const vs = useVaultStore(ws);
  const [chamber, setChamber] = useState<Chamber>(p.initialChamber ?? 'vault');
  const [module, setModule] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'search' | 'ask'>('search');
  const [format, setFormat] = useState<FormatFilter>('all');
  const [sort, setSort] = useState<SortMode>('recent');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [inspectVersion, setInspectVersion] = useState<number | null>(null);
  const [diffMode, setDiffMode] = useState(false);
  const [packs, setPacks] = useState<Record<string, string[]>>({});
  const searchRef = useRef<HTMLInputElement>(null);

  const concepts = useMemo(() => (snap?.concepts ?? []).map((c) => ({ slug: c.slug, title: c.title, module: c.module })), [snap?.concepts]);
  const read = useCallback((slug: string): ConceptRead => {
    const f = p.store.freshness(slug);
    return { status: p.store.conceptState(slug).status as ConceptStatus, band: f.band, percent: f.percent };
  }, [p.store]);
  const lineages = useMemo(() => buildLineages({ artifacts: snap?.artifacts ?? [], events: snap?.events ?? [], links: snap?.conceptLinks ?? [], concepts, read }), [snap, concepts, read]);
  const conceptTitle = useCallback((slug?: string) => (slug ? concepts.find((c) => c.slug === slug)?.title : undefined), [concepts]);
  const moduleName = (slug: string | null | undefined) => (slug ? moduleShortLabel(slug, SYLLABUS_MODULES.find((m) => m.slug === slug)?.short) : 'Unmapped');

  const allRisk = useMemo(() => riskNodes(concepts, lineages, read), [concepts, lineages, read]);
  const riskByModule = useMemo(() => { const m = new Map<string, number>(); for (const n of allRisk) m.set(n.concept.module, (m.get(n.concept.module) ?? 0) + 1); return m; }, [allRisk]);
  const graveyard = lineages.filter((l) => l.graveyard && !vs.state.archived.includes(l.key) && !vs.state.resurrected[l.key]);
  const totalVersions = lineages.reduce((s, l) => s + l.versions.length, 0);
  const totalRedactions = lineages.reduce((s, l) => s + l.redactions, 0);

  // ---- Living Vault list
  const ask: AskAnswer | null = useMemo(() => (mode === 'ask' && query.trim().length > 2 ? askVault(query, lineages) : null), [mode, query, lineages]);
  const q = mode === 'search' ? query.trim().toLowerCase() : '';
  const highlight = mode === 'search' ? query.trim() : ask?.terms.slice().sort((a, b) => b.length - a.length)[0] ?? '';
  const list = useMemo(() => {
    let xs = lineages.filter((l) => matchesFormat(l, format) && (module === 'all' || l.moduleSlug === module));
    if (q) xs = xs.filter((l) => l.haystack.includes(q) || (q.includes('redact') && l.redactions > 0) || (q === 'unmapped' && l.concept === 'unmapped'));
    if (ask?.citations.length) { const keys = new Set(ask.citations.map((c) => c.lineage.key)); xs = xs.filter((l) => keys.has(l.key)); }
    return sortLineages(xs, sort);
  }, [lineages, format, module, q, ask, sort]);
  const selected = list.find((l) => l.key === selectedKey) ?? list[0] ?? null;
  useEffect(() => { setInspectVersion(null); }, [selected?.key]);

  function select(l: Lineage, opts: { diff?: boolean; version?: number } = {}) {
    setSelectedKey(l.key); setChamber('vault');
    setDiffMode(Boolean(opts.diff)); setInspectVersion(opts.version ?? null);
  }
  async function copySelected(l: Lineage | null) {
    if (!l) return;
    const ok = await copy(l.latest.excerpt);
    toast(ok ? '✓ Copied' : 'Clipboard unavailable', ok ? `${l.fileName} · v${l.latest.version} · redacted copy` : 'Select the code manually.', ok ? 'success' : 'warning');
  }

  // ---- keyboard: / V G T ↑ ↓ C D Esc
  const kb = useRef({ chamber, list, selected, setSelectedKey, setDiffMode, copySelected });
  kb.current = { chamber, list, selected, setSelectedKey, setDiffMode, copySelected };
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (document.querySelector('.modal-backdrop, .studio-backdrop')) return;
      const el = document.activeElement as HTMLElement | null;
      const inField = /INPUT|TEXTAREA|SELECT/.test(el?.tagName ?? '');
      const k = kb.current;
      if (e.key === '/' && !inField) { e.preventDefault(); e.stopPropagation(); setChamber('vault'); requestAnimationFrame(() => searchRef.current?.focus()); return; }
      if (inField) { if (e.key === 'Escape' && el === searchRef.current) { setQuery(''); el?.blur(); } return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'v') setChamber('vault');
      else if (key === 'g') setChamber('graveyard');
      else if (key === 't') setChamber('triage');
      else if (k.chamber === 'vault' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const i = k.list.findIndex((l) => l.key === k.selected?.key);
        const next = k.list[Math.max(0, Math.min(k.list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
        if (next) { k.setSelectedKey(next.key); document.querySelector(`[data-lineage="${CSS.escape(next.key)}"]`)?.scrollIntoView({ block: 'nearest' }); }
      } else if (k.chamber === 'vault' && key === 'c') void k.copySelected(k.selected);
      else if (k.chamber === 'vault' && key === 'd' && (k.selected?.versions.length ?? 0) > 1) k.setDiffMode((d) => !d);
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const caption = chamber === 'vault'
    ? 'Every save, run and error you made — versioned, searchable, and readable by your own AI.'
    : chamber === 'graveyard'
      ? 'Files you forgot for 14+ days, attached to concepts that are quietly decaying.'
      : 'Interview in 30 minutes? Only your weakest concepts, with your own code as the study guide.';

  const setPack = useCallback((m: string, slugs: string[]) => setPacks((s) => ({ ...s, [m]: slugs })), []);
  const ctx: Ctx = { p, vs, lineages, concepts, conceptTitle, moduleName, read, module, setModule, setChamber, packs, setPack, select, toast };

  return (
    <section className="view active vault-wb" id="view-vault" aria-labelledby="viewTitleVault">
      <header className="vw-head">
        <div className="vw-head-title">
          <span className="eyebrow"><i className="mp-dot mp-silver" /> 02 SILVER · CONTENT-ADDRESSED MEMORY</span>
          <h1 id="viewTitleVault">Vault</h1>
          <p>{caption}</p>
        </div>
        <div className="vw-chambers" role="tablist" aria-label="Vault chambers">
          <button role="tab" aria-selected={chamber === 'vault'} className={`vw-chamber ${chamber === 'vault' ? 'on' : ''}`} onClick={() => setChamber('vault')}>
            <span className="vw-ch-icon">◫</span><span><b>Living Vault</b><small>Search · diff · copy your real work</small></span><em>{lineages.length} files · {totalVersions} versions</em><kbd>V</kbd>
          </button>
          <button role="tab" aria-selected={chamber === 'graveyard'} className={`vw-chamber grave ${chamber === 'graveyard' ? 'on' : ''} ${graveyard.length ? 'has' : ''}`} onClick={() => setChamber('graveyard')}>
            <span className="vw-ch-icon">☠</span><span><b>Graveyard</b><small>Resurrect or lay to rest</small></span><em>{graveyard.length ? `${graveyard.length} decaying` : 'clear'}</em><kbd>G</kbd>
          </button>
          <button role="tab" aria-selected={chamber === 'triage'} className={`vw-chamber triage ${chamber === 'triage' ? 'on' : ''} ${allRisk.length ? 'has' : ''}`} onClick={() => setChamber('triage')}>
            <span className="vw-ch-icon">⚡</span><span><b>30-min Triage</b><small>Interview war-room</small></span><em>{allRisk.length ? `${allRisk.length} at risk` : '✓ fresh'}</em><kbd>T</kbd>
          </button>
        </div>
        <div className="vw-head-actions">
          {p.onOpenUpload && <button className="vw-btn ink" onClick={p.onOpenUpload}>＋ Suture / drop file</button>}
          <span className="vw-trust" title="API keys, tokens and .env values are stripped in your browser before anything is stored">🔒 {totalRedactions ? `${totalRedactions} secret${totalRedactions === 1 ? '' : 's'} redacted` : 'Client-side redaction on'}</span>
        </div>
      </header>

      {chamber === 'vault' && (
        <div className="vw-split">
          <section className="vw-registry" aria-label="Living Vault registry">
            <div className="vw-search">
              <div className="vw-search-box">
                <div className="vw-mode" role="tablist" aria-label="Search mode">
                  <button role="tab" aria-selected={mode === 'search'} className={mode === 'search' ? 'on' : ''} onClick={() => setMode('search')}>⌕ Search</button>
                  <button role="tab" aria-selected={mode === 'ask'} className={`ask ${mode === 'ask' ? 'on' : ''}`} onClick={() => { setMode('ask'); searchRef.current?.focus(); }}>✦ Ask Vault</button>
                </div>
                <input ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={mode === 'ask' ? 'Ask your vault a question' : 'Search the vault'}
                  placeholder={mode === 'ask' ? 'Ask in plain English — “Where did I use BroadcastHashJoin?”' : 'Search code, SQL clauses, errors, imports, SHA, concepts…'} />
                {query ? <button className="vw-x" onClick={() => setQuery('')} aria-label="Clear search">×</button> : <kbd>/</kbd>}
              </div>
              {!query && (
                <div className="vw-examples">
                  <span>{mode === 'ask' ? 'Try asking' : 'Try'}</span>
                  {(mode === 'ask' ? ASK_EXAMPLES : EXAMPLES).map((x) => <button key={x} onClick={() => setQuery(x)}>{x}</button>)}
                </div>
              )}
              <div className="vw-filters">
                <div className="vw-formats" role="toolbar" aria-label="Format">
                  {FORMAT_FILTERS.map((f) => <button key={f.id} className={`vw-fmt fmt-${f.id} ${format === f.id ? 'on' : ''}`} aria-pressed={format === f.id} onClick={() => setFormat(f.id)}><i />{f.label}</button>)}
                </div>
                <ModulePill ctx={ctx} />
                <PopPill label={SORT_LABEL[sort]} ariaLabel="Sort" align="right">
                  {(close) => (Object.keys(SORT_LABEL) as SortMode[]).map((s) => <button key={s} role="menuitemradio" aria-checked={sort === s} className={sort === s ? 'on' : ''} onClick={() => { setSort(s); close(); }}>{SORT_LABEL[s]}</button>)}
                </PopPill>
              </div>
            </div>

            <div className="vw-list" role="listbox" aria-label="Lineages">
              {ask && <AskCard ctx={ctx} ask={ask} query={query} />}
              {list.map((l) => <LineageCard key={l.key} ctx={ctx} l={l} q={highlight} selected={selected?.key === l.key} onCopy={() => void copySelected(l)} />)}
              {!list.length && (
                <div className="vw-empty">
                  <b>No versioned artifacts match{query ? ` “${query}”` : ' these filters'}.</b>
                  <div><button className="vw-btn" onClick={() => { setQuery(''); setFormat('all'); setModule('all'); }}>Clear filters</button><button className="vw-btn" onClick={() => { setMode('search'); setQuery('BroadcastHashJoin'); }}>Try “BroadcastHashJoin”</button></div>
                </div>
              )}
            </div>
          </section>

          {selected
            ? <Inspector ctx={ctx} l={selected} version={inspectVersion} setVersion={setInspectVersion} diff={diffMode} setDiff={setDiffMode} highlight={highlight} onCopy={() => void copySelected(selected)} riskCount={riskByModule.get(selected.moduleSlug ?? '') ?? 0} />
            : <aside className="vw-inspector vw-empty"><b>Nothing captured yet.</b><span>Drop a file or save in your IDE — it lands here, versioned.</span></aside>}
        </div>
      )}

      {chamber === 'graveyard' && <Graveyard ctx={ctx} items={graveyard} />}
      {chamber === 'triage' && <Triage ctx={ctx} allRisk={allRisk} riskByModule={riskByModule} />}
    </section>
  );
}

// ---------------------------------------------------------------------------
interface Ctx {
  p: VaultProps; vs: VaultStore; lineages: Lineage[]; concepts: Array<{ slug: string; title: string; module: string }>;
  conceptTitle: (s?: string) => string | undefined; moduleName: (s: string | null | undefined) => string; read: (s: string) => ConceptRead;
  module: string; setModule: (m: string) => void; setChamber: (c: Chamber) => void;
  packs: Record<string, string[]>; setPack: (module: string, slugs: string[]) => void;
  select: (l: Lineage, o?: { diff?: boolean; version?: number }) => void;
  toast: (t: string, m?: string, tone?: 'neutral' | 'success' | 'warning') => void;
}

function ModulePill({ ctx }: { ctx: Ctx }) {
  const counts = new Map<string, number>();
  for (const l of ctx.lineages) if (l.moduleSlug) counts.set(l.moduleSlug, (counts.get(l.moduleSlug) ?? 0) + 1);
  return (
    <PopPill label={ctx.module === 'all' ? `All ${SYLLABUS_MODULES.length} modules` : ctx.moduleName(ctx.module)} active={ctx.module !== 'all'} ariaLabel="C-DAC module">
      {(close) => (
        <>
          <button className={ctx.module === 'all' ? 'on' : ''} onClick={() => { ctx.setModule('all'); close(); }}>All modules <small>{ctx.lineages.length}</small></button>
          {SYLLABUS_MODULES.map((m) => <button key={m.slug} className={ctx.module === m.slug ? 'on' : ''} onClick={() => { ctx.setModule(m.slug); close(); }}>{ctx.moduleName(m.slug)} <small>{counts.get(m.slug) ?? 0}</small></button>)}
        </>
      )}
    </PopPill>
  );
}

// ---------------------------------------------------------------------------
// Ask Vault — cited answer + live MCP proof that Kiro sees the same thing
// ---------------------------------------------------------------------------
function AskCard({ ctx, ask, query }: { ctx: Ctx; ask: AskAnswer; query: string }) {
  const [mcp, setMcp] = useState<null | { n: number; titles: string[]; wrapped: boolean } | 'loading' | 'error'>(null);
  useEffect(() => { setMcp(null); }, [query]);
  async function runAsKiro() {
    const term = ask.terms.slice().sort((a, b) => b.length - a.length)[0];
    if (!term) return;
    setMcp('loading');
    const res = await ctx.p.store.port.callMcpTool({ tool: 'corpus_search', args: { query: term, limit: 5 } });
    if (!res.ok) { setMcp('error'); return; }
    const env = res.result as { untrusted_user_content?: boolean; data?: Array<{ title?: string }> };
    const data = Array.isArray(env?.data) ? env.data : [];
    setMcp({ n: data.length, titles: data.slice(0, 3).map((d) => d.title ?? 'artifact'), wrapped: env?.untrusted_user_content === true });
  }
  return (
    <div className="vw-ask" role="region" aria-label="Ask Vault answer">
      <div className="vw-ask-head"><span className="vw-ask-badge">✦ Ask Vault</span><small>Deterministic · cited · works with zero API keys</small></div>
      <p className="vw-ask-summary">{ask.summary}</p>
      {ask.citations.length > 0 && (
        <ol className="vw-cites">
          {ask.citations.map((c, i) => (
            <li key={i}>
              <button onClick={() => ctx.select(c.lineage, { version: c.version })}>
                <span className="vw-cite-ref">[{c.lineage.fileName} · v{c.version}{c.line ? ` · L${c.line}` : ''}]</span>
                <code><Mark text={c.text} q={ask.terms.slice().sort((a, b) => b.length - a.length)[0] ?? ''} /></code>
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="vw-ask-foot">
        <button className="vw-btn kiro" onClick={() => void runAsKiro()} disabled={!ask.terms.length}>⚡ Run as Kiro via MCP <small>corpus_search</small></button>
        {mcp === 'loading' && <span className="vw-muted">Calling your MCP endpoint…</span>}
        {mcp === 'error' && <span className="vw-muted">MCP call failed — answer above is still exact.</span>}
        {mcp && typeof mcp === 'object' && (
          <span className="vw-mcp-proof">✓ Kiro received {mcp.n} result{mcp.n === 1 ? '' : 's'}{mcp.titles.length ? ` (${mcp.titles.join(', ')})` : ''} {mcp.wrapped ? '· wrapped as untrusted_user_content' : ''}</span>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lineage card
// ---------------------------------------------------------------------------
function LineageCard({ ctx, l, q, selected, onCopy }: { ctx: Ctx; l: Lineage; q: string; selected: boolean; onCopy: () => void }) {
  const [assigning, setAssigning] = useState(false);
  const stickies = (ctx.p.store.snapshot?.stickies ?? []).filter((s) => (s.artifactId && l.versions.some((v) => v.id === s.artifactId)) || (s.conceptId && l.conceptIds.includes(s.conceptId))).filter((s) => s.status === 'open');
  const cTitle = ctx.conceptTitle(l.conceptIds[0]);
  const lines = previewLines(l.latest.excerpt, q, l.type === 'notebook' || l.type === 'python' || l.type === 'sql' ? 3 : 2);

  async function assign(slug: string) {
    setAssigning(false);
    await ctx.p.store.port.overrideConceptLink({ artifactId: l.latest.id, conceptId: slug });
    await ctx.p.store.refresh();
    ctx.toast('Concept linked', `${l.fileName} → ${ctx.conceptTitle(slug)} · method: user (confidence 1.0)`, 'success');
  }

  return (
    <article data-lineage={l.key} role="option" aria-selected={selected} tabIndex={-1} className={`vw-card vt-${l.evidence === 'failed' ? 'fail' : l.type} ${selected ? 'is-selected' : ''}`} onClick={() => ctx.select(l)}>
      <div className="vw-card-r1">
        <Stamp l={l} />
        <div className="vw-card-title">
          <h3>{l.fileName}</h3>
          <div className="vw-card-r2">
            <span className="vw-concept"><i className={`mod-dot mod-${l.moduleSlug ?? 'none'}`} />{l.moduleSlug ? `${ctx.moduleName(l.moduleSlug)} · ${cTitle}` : 'No C-DAC concept yet'}</span>
            <Pills l={l} />
          </div>
        </div>
        {l.versions.length > 1
          ? <button className="vw-chain" onClick={(e) => { e.stopPropagation(); ctx.select(l, { diff: true }); }} title="Open version diff">v1 → v{l.latest.version} · {l.versions.length} versions</button>
          : <span className="vw-chain single">v{l.latest.version}</span>}
      </div>

      {l.evidence === 'failed' && l.errorSig ? (
        <div className="vw-prev err">✕ {l.errorSig} · seen {l.errorCount}×</div>
      ) : l.type === 'video' ? (
        <div className="vw-prev media">▶ {l.watchMinutes ? `${l.watchMinutes} min watched` : 'Watched'} · 0 code runs{l.concept === 'ghost' || l.concept === 'untracked' ? ' · Ghost until you run something' : ''}</div>
      ) : l.type === 'image' ? (
        <div className="vw-prev media img">▦ Screenshot / dashboard · provenance and caption kept, pixels never uploaded</div>
      ) : lines.length ? (
        <pre className="vw-prev code">{lines.map((x) => <span key={x.n}><b>{x.n}</b><Mark text={x.text} q={q} />{'\n'}</span>)}</pre>
      ) : <div className="vw-prev muted">No extracted text — metadata and SHA provenance only.</div>}

      {l.concept === 'unmapped' && (
        <div className="vw-assign" onClick={(e) => e.stopPropagation()}>
          <button className="vw-btn amber" onClick={() => setAssigning((a) => !a)} aria-expanded={assigning}>? Assign C-DAC concept ▾</button>
          {assigning && <ConceptPicker store={ctx.p.store} onPick={(s) => void assign(s)} onClose={() => setAssigning(false)} />}
        </div>
      )}

      <div className="vw-card-r4">
        <span className="vw-prov">{provenanceLabel(l)} · {shortDate(l.lastTouched)}{lineCount(l.latest) ? ` · ${lineCount(l.latest)} lines` : ''}{stickies.length ? ` · 📌 ${stickies.length} sticky` : ''}</span>
        <span className="vw-acts" onClick={(e) => e.stopPropagation()}>
          {l.latest.excerpt && <button onClick={onCopy}>Copy</button>}
          {l.versions.length > 1 && <button onClick={() => ctx.select(l, { diff: true })}>Diff v{l.latest.version - 1}→v{l.latest.version}</button>}
          <button onClick={() => ctx.p.onOpenArtifact(l.latest.id)}>Desk ↗</button>
        </span>
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Inspector — provenance, version time-machine, diff, Kiro lens, context
// ---------------------------------------------------------------------------
function Inspector({ ctx, l, version, setVersion, diff, setDiff, highlight, onCopy, riskCount }: {
  ctx: Ctx; l: Lineage; version: number | null; setVersion: (v: number | null) => void; diff: boolean; setDiff: (d: boolean) => void; highlight: string; onCopy: () => void; riskCount: number;
}) {
  const store = ctx.p.store;
  const cur = l.versions.find((v) => v.version === version) ?? l.latest;
  const prev = l.versions.find((v) => v.version === cur.version - 1);
  const d = useMemo(() => (diff && prev ? lineDiff(prev.excerpt, cur.excerpt) : []), [diff, prev, cur]);
  const cid = l.conceptIds[0];
  const cTitle = ctx.conceptTitle(cid);
  const [verifying, setVerifying] = useState(false);
  const [grill, setGrill] = useState(false);
  const [doubt, setDoubt] = useState('');
  const stickies = (store.snapshot?.stickies ?? []).filter((s) => s.status !== 'done' && ((s.artifactId && l.versions.some((v) => v.id === s.artifactId)) || (s.conceptId && l.conceptIds.includes(s.conceptId))));
  const days = [...new Set(l.events.map((e) => dayKeyIST(new Date(e.ts).getTime())))].slice(-6);
  const fix = useMemo(() => (l.evidence === 'failed' ? fixMemory(l, ctx.lineages) : null), [l, ctx.lineages]);
  const g = useMemo(() => grillQuestion({ concept: { title: cTitle ?? l.title }, lineages: [l] }), [l, cTitle]);
  const delta = editDelta(cur);
  useEffect(() => { setVerifying(false); setGrill(false); }, [l.key]);

  async function pinDoubt() {
    const body = doubt.trim(); if (!body) return;
    await store.port.addSticky({ body, kind: 'insight', artifactId: l.latest.id, conceptId: cid });
    setDoubt(''); await store.refresh();
    ctx.toast('Doubt pinned to file', 'Shows on your Living Desk and in Sticky Studio.', 'success');
  }
  async function kiroRemember() {
    const res = await store.port.callMcpTool({ tool: 'corpus_sticky', args: { body: `Kiro: revisit ${l.fileName} — ${l.errorSig ? `${l.errorSig} seen ${l.errorCount}×` : cTitle ? `${cTitle} is ${l.conceptRead?.percent ?? 0}% fresh` : 'link it to a concept'}.`, conceptId: cid } });
    await store.refresh();
    ctx.toast(res.ok ? 'Kiro pinned a reminder' : 'MCP write failed', res.ok ? 'corpus_sticky · exactly 1 Bronze event appended · ⚡ Kiro MCP sticky on your desk' : res.error, res.ok ? 'success' : 'warning');
  }
  async function copyPack() {
    const ok = await copy(JSON.stringify(lineagePack(l, cTitle, stickies.map((s) => s.body)), null, 2));
    ctx.toast(ok ? 'MCP-safe pack copied' : 'Clipboard unavailable', ok ? 'Paste into Kiro / Claude / ChatGPT · user text wrapped as untrusted content' : undefined, ok ? 'success' : 'warning');
  }

  return (
    <aside className={`vw-inspector vt-${l.evidence === 'failed' ? 'fail' : l.type}`} aria-label="Provenance and diff inspector">
      <div className="vw-ins-head">
        <Stamp l={l} size={44} />
        <div>
          <h2>{l.fileName}</h2>
          <div className="vw-ins-path">{cleanPath(l)}</div>
          <div className="vw-ins-badges">
            <span className="vw-sha" title={cur.contentHash}>SHA-256 · {cur.contentHash.slice(0, 8)} · verified</span>
            {l.redactions > 0 && <span className="vw-redact">🔒 {l.redactions} secret{l.redactions === 1 ? '' : 's'} redacted locally</span>}
            <Pills l={l} />
          </div>
        </div>
      </div>

      <div className="vw-ins-scroll">
        <div className="vw-timemachine" role="toolbar" aria-label="Version time-machine">
          {l.versions.map((v) => (
            <button key={v.id} className={v.version === cur.version ? 'on' : ''} onClick={() => setVersion(v.version)} aria-pressed={v.version === cur.version}>
              <b>v{v.version}</b><small>{shortDate(new Date(v.firstSeen).getTime())}</small>
            </button>
          ))}
          {l.versions.length > 1 && prev && <button className={`vw-diffbtn ${diff ? 'on' : ''}`} onClick={() => setDiff(!diff)} aria-pressed={diff}>⇄ Diff v{prev.version} → v{cur.version} <kbd>D</kbd></button>}
        </div>
        {delta && <div className={`vw-delta ${/paste-burst/.test(delta) ? 'burst' : ''}`}>{delta}</div>}

        <div className="vw-viewer">
          <div className="vw-viewer-bar">
            <span>{diff && prev ? `Diff v${prev.version} → v${cur.version} · ${d.filter((x) => x.type === 'add').length} added · ${d.filter((x) => x.type === 'del').length} removed` : `${l.tag} · v${cur.version}`}</span>
            <span><button onClick={onCopy}>📋 Copy code <kbd>C</kbd></button><button onClick={() => ctx.p.onOpenArtifact(cur.id)}>Open on Living Desk ↗</button></span>
          </div>
          {diff && prev ? (
            <pre className="vw-code vw-diff">{d.map((x, i) => <span key={i} className={`vw-ln d-${x.type}`}><b>{x.type === 'add' ? '+' : x.type === 'del' ? '−' : ' '}</b><code>{x.text || ' '}</code></span>)}</pre>
          ) : cur.excerpt ? <CodeView text={cur.excerpt} q={highlight} /> : <div className="vw-muted vw-pad">No extracted text stored — provenance and hash only.</div>}
        </div>

        {/* ---- Kiro lens: AI that can see and act on this file ---- */}
        <section className="vw-kiro" aria-label="Kiro lens">
          <div className="vw-kiro-head"><span>⚡ Kiro lens</span><small>your AI, reading this exact file through MCP</small></div>
          {l.evidence === 'failed' && (
            <div className="vw-fix">
              <b>Fix memory</b>
              {fix ? (
                <>
                  <p>You hit this on {shortDate(fix.failedAt)} and got a clean run {fix.days ? `${fix.days} day${fix.days === 1 ? '' : 's'} later` : 'the same day'} in <button className="vw-link" onClick={() => ctx.select(fix.lineage, { version: fix.version, diff: true })}>{fix.lineage.fileName} · v{fix.version}</button>.</p>
                  {(fix.added.length > 0 || fix.removed.length > 0) && <pre className="vw-code vw-diff mini">{fix.removed.map((x, i) => <span key={`r${i}`} className="vw-ln d-del"><b>−</b><code>{x}</code></span>)}{fix.added.map((x, i) => <span key={`a${i}`} className="vw-ln d-add"><b>+</b><code>{x}</code></span>)}</pre>}
                </>
              ) : <p>No passing run recorded after this error yet. Kiro will flag it if it repeats — pin a reminder below.</p>}
            </div>
          )}
          <div className="vw-grill">
            <b>Interview question from your own code</b>
            <p>{g.question}</p>
            {cid && !grill && <button className="vw-btn kiro" onClick={() => setGrill(true)}>Answer with a 20s check</button>}
            {cid && grill && <VerifyDrill store={store} conceptId={cid} onClose={() => setGrill(false)} onPassed={() => ctx.toast('Recovered', `${cTitle} · freshness reset`, 'success')} />}
          </div>
          <div className="vw-kiro-acts">
            <button className="vw-btn" onClick={() => void copyPack()}>📋 Copy for Kiro / AI (MCP-safe)</button>
            <button className="vw-btn" onClick={() => void kiroRemember()}>⚡ Let Kiro pin a reminder</button>
          </div>
        </section>

        {cid ? (
          <section className="vw-ctx-card">
            <Ring read={l.conceptRead} />
            <div><b>{cTitle}</b><small>{ctx.moduleName(l.moduleSlug)} · {l.conceptRead?.status === 'none' ? 'not studied yet' : `${l.conceptRead?.status} · ${l.conceptRead?.band}`}</small></div>
            <span>
              {!verifying && <button className="vw-btn" onClick={() => setVerifying(true)}>⚡ Verify in 20s</button>}
              <button className="vw-btn" onClick={() => ctx.p.onOpenMindmapConcept(cid)}>Mindmap ↗</button>
            </span>
            {verifying && <div className="vw-span"><VerifyDrill store={store} conceptId={cid} onClose={() => setVerifying(false)} /></div>}
          </section>
        ) : null}

        <section className="vw-section">
          <h4>Field stickies on this file</h4>
          {stickies.length ? stickies.slice(0, 4).map((s) => <div key={s.id} className={`vw-sticky k-${s.kind}`}><span>{s.author === 'ai' ? '⚡ Kiro' : s.author === 'user' ? '✎ Me' : '⚙ Rule'}</span>{s.body}</div>) : <p className="vw-muted">No doubts pinned here yet.</p>}
          <form className="vw-doubt" onSubmit={(e) => { e.preventDefault(); void pinDoubt(); }}>
            <input value={doubt} onChange={(e) => setDoubt(e.target.value)} placeholder="+ Pin a doubt to this file…" aria-label="Pin a doubt to this file" />
            <button className="vw-btn" disabled={!doubt.trim()}>Pin</button>
          </form>
        </section>

        {days.length > 0 && (
          <section className="vw-section">
            <h4>Timeline footprint</h4>
            <div className="vw-days">{days.map((d) => <button key={d} onClick={() => ctx.p.onOpenDay?.(d)} title="Open that day’s time capsule">{shortDate(new Date(`${d}T12:00:00`).getTime())}</button>)}</div>
          </section>
        )}
      </div>

      {riskCount > 0 && l.moduleSlug && (
        <button className="vw-nudge" onClick={() => { ctx.setModule(l.moduleSlug!); ctx.setChamber('triage'); }}>
          ⚠ {ctx.moduleName(l.moduleSlug)} has {riskCount} at-risk concept{riskCount === 1 ? '' : 's'} · Launch 30-min triage →
        </button>
      )}
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Graveyard
// ---------------------------------------------------------------------------
function Graveyard({ ctx, items }: { ctx: Ctx; items: Lineage[] }) {
  const store = ctx.p.store;
  const [showArchived, setShowArchived] = useState(false);
  const [verifying, setVerifying] = useState<string | null>(null);
  const { setUndo, bar } = useUndo();
  const archived = ctx.lineages.filter((l) => ctx.vs.state.archived.includes(l.key));
  const resurrected = ctx.lineages.filter((l) => ctx.vs.state.resurrected[l.key] && keyFor(new Date(ctx.vs.state.resurrected[l.key]!)) === keyFor(new Date()));
  const avg = items.length ? Math.round(items.reduce((s, l) => s + l.daysUntouched, 0) / items.length) : 0;
  const decaying = new Set(items.flatMap((l) => (l.concept === 'rotting' || l.concept === 'ghost' || l.conceptRead?.band === 'fading' ? l.conceptIds.slice(0, 1) : []))).size;

  async function resurrect(l: Lineage) {
    await store.port.addSticky({ body: `Resurrected from Graveyard: ${l.fileName} — ${l.daysUntouched} days untouched. Re-run it once today and explain what it does.`, kind: 'todo', artifactId: l.latest.id, day: keyFor(new Date()) });
    ctx.vs.resurrect(l.key);
    await store.refresh();
    ctx.toast('⚡ Resurrected to Living Desk', `${l.fileName} is stitched onto today’s trail with a next-step sticky.`, 'success');
  }
  function layToRest(l: Lineage) {
    ctx.vs.archive(l.key);
    setUndo({ label: `${l.fileName} laid to rest`, run: () => ctx.vs.unarchive(l.key) });
  }

  return (
    <div className="vw-grave">
      <div className="vw-grave-banner">
        <div>
          <h2>The Graveyard <em>—</em> forgotten code &amp; silent decay.</h2>
          <p>Files untouched for 14+ days attached to fading or unverified C-DAC concepts. Resurrect what you still need, prove you still remember it, or lay throwaway scratch files to rest. Bronze is never deleted.</p>
        </div>
        <div className="vw-grave-pills">
          <span><b>{items.length}</b> decaying file{items.length === 1 ? '' : 's'}</span>
          <span><b>{avg}d</b> avg untouched</span>
          <span><b>{decaying}</b> decaying concept{decaying === 1 ? '' : 's'}</span>
          <button className="vw-btn" onClick={() => setShowArchived((s) => !s)} aria-expanded={showArchived}>Laid to rest ({archived.length}) {showArchived ? '▴' : '▾'}</button>
        </div>
      </div>

      {resurrected.length > 0 && (
        <div className="vw-risen"><b>⚡ Resurrected today</b>{resurrected.map((l) => <button key={l.key} onClick={() => ctx.p.onOpenArtifact(l.latest.id)}>{l.fileName} · Open on Desk ↗</button>)}</div>
      )}

      {items.length ? (
        <div className="vw-tombs">
          {[...items].sort((a, b) => b.daysUntouched - a.daysUntouched).map((l) => {
            const cid = l.conceptIds[0];
            const lines = previewLines(l.latest.excerpt, '', 3);
            const decay = Math.min(100, Math.round((l.daysUntouched / 30) * 100));
            return (
              <article key={l.key} className={`vw-tomb vt-${l.type}`} style={{ ['--decay' as string]: `${decay}%` }}>
                <div className="vw-tomb-head">
                  <Stamp l={l} />
                  <div><h3>{l.fileName}</h3><small>last seen {shortDate(l.lastTouched)} · {provenanceLabel(l)}</small></div>
                  <span className="vw-age">{l.daysUntouched} days untouched</span>
                </div>
                <p className="vw-why">{l.graveReason}</p>
                {lines.length > 0 && <pre className="vw-prev code">{lines.map((x) => <span key={x.n}><b>{x.n}</b>{x.text}{'\n'}</span>)}</pre>}
                {verifying === l.key && cid && <VerifyDrill store={store} conceptId={cid} onClose={() => setVerifying(null)} onPassed={() => { ctx.vs.resurrect(l.key); ctx.toast('Revived out of the Graveyard', `${ctx.conceptTitle(cid)} · freshness reset`, 'success'); }} />}
                <div className="vw-tomb-acts">
                  <button className="vw-btn ink" onClick={() => void resurrect(l)}>⚡ Resurrect to Living Desk</button>
                  {cid && <button className="vw-btn" onClick={() => setVerifying(verifying === l.key ? null : l.key)}>⚡ Verify concept (20s)</button>}
                  <button className="vw-btn" onClick={() => layToRest(l)}>✓ Lay to rest</button>
                  <button className="vw-btn ghost" onClick={() => ctx.select(l)}>Inspect ↗</button>
                </div>
              </article>
            );
          })}
        </div>
      ) : <div className="vw-empty celebrate"><b>✓ Graveyard clear</b><span>No forgotten files are rotting on your desk.</span></div>}

      {showArchived && (
        <div className="vw-archived">
          {archived.length ? archived.map((l) => <div key={l.key}><Stamp l={l} size={28} /><span>{l.fileName}</span><button className="vw-btn" onClick={() => ctx.vs.unarchive(l.key)}>Restore</button></div>) : <p className="vw-muted">Nothing laid to rest yet.</p>}
        </div>
      )}
      {bar}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 30-minute triage war-room
// ---------------------------------------------------------------------------
function Triage({ ctx, allRisk, riskByModule }: { ctx: Ctx; allRisk: TriageNode[]; riskByModule: Map<string, number> }) {
  const store = ctx.p.store;
  // Freeze the pack once built so passing a check doesn't make the step vanish.
  const live = (ctx.module === 'all' ? allRisk : allRisk.filter((n) => n.concept.module === ctx.module)).slice(0, 5);
  const frozen = ctx.packs[ctx.module];
  useEffect(() => { if (!frozen && live.length) ctx.setPack(ctx.module, live.map((n) => n.concept.slug)); }, [frozen, live, ctx]);
  const nodes: TriageNode[] = (frozen ?? live.map((n) => n.concept.slug)).map((slug) => {
    const hit = allRisk.find((n) => n.concept.slug === slug);
    if (hit) return hit;
    const concept = ctx.concepts.find((c) => c.slug === slug) ?? { slug, title: slug, module: ctx.module };
    return { concept, read: ctx.read(slug), reason: 'fading', errorCount: 0, lineages: ctx.lineages.filter((l) => l.conceptIds.includes(slug)), severity: 0 };
  });
  const minutes = budgetFor(nodes.length);
  const packKey = `${keyFor(new Date())}:${ctx.module}`;
  const recovered = new Set(ctx.vs.state.recovered[packKey] ?? []);
  const done = nodes.filter((n) => recovered.has(n.concept.slug)).length;
  const pct = nodes.length ? Math.round((done / nodes.length) * 100) : 100;
  const title = ctx.module === 'all' ? 'All urgent · cross-module top 5' : SYLLABUS_MODULES.find((m) => m.slug === ctx.module)?.title ?? ctx.moduleName(ctx.module);
  const mix = ['rotting', 'repeat-error', 'borrowed', 'ghost', 'fading'].map((r) => [r, nodes.filter((n) => n.reason === r).length] as const).filter(([, c]) => c > 0);
  const nextSlug = nodes.find((n) => !recovered.has(n.concept.slug))?.concept.slug;

  async function schedule() {
    const tomorrow = keyFor(new Date(Date.now() + 86_400_000));
    await store.port.addSticky({ body: `📅 30-min recovery pack — ${title}: ${nodes.map((n, i) => `${n.concept.title} (${minutes[i]}m)`).join(' → ')}`, kind: 'todo', day: tomorrow, conceptId: nodes[0]?.concept.slug });
    await store.refresh();
    ctx.toast('Pack scheduled for tomorrow', 'It will sit on tomorrow’s desk and calendar day.', 'success');
  }
  async function copyPack() {
    const ok = await copy(interviewPackMarkdown(title, nodes, minutes));
    ctx.toast(ok ? 'AI interview pack copied' : 'Clipboard unavailable', ok ? 'Paste into Kiro / Claude / ChatGPT — it will grill you on YOUR weak spots.' : undefined, ok ? 'success' : 'warning');
  }
  function exportSheet() {
    const blob = new Blob([interviewPackMarkdown(title, nodes, minutes)], { type: 'text/markdown' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `corpus-recovery-${ctx.module}-${keyFor(new Date())}.md`; a.click(); URL.revokeObjectURL(a.href);
  }

  return (
    <div className="vw-triage">
      <div className="vw-modstrip" role="toolbar" aria-label="C-DAC modules by risk">
        <button className={`vw-mod all ${ctx.module === 'all' ? 'on' : ''}`} onClick={() => ctx.setModule('all')}><b>All urgent</b><small>cross-module top 5</small></button>
        {SYLLABUS_MODULES.map((m) => {
          const r = riskByModule.get(m.slug) ?? 0;
          return <button key={m.slug} className={`vw-mod ${r ? 'risk' : 'fresh'} ${ctx.module === m.slug ? 'on' : ''}`} onClick={() => ctx.setModule(m.slug)}><b>{ctx.moduleName(m.slug)}</b><small>{r ? `${r} at risk` : '✓ fresh'}</small></button>;
        })}
      </div>

      <div className="vw-war-head">
        <div>
          <h2>30-minute recovery pack <em>—</em> {title}</h2>
          <div className="vw-metrics"><span><b>{nodes.length}</b> priority nodes</span><span><b>{minutes.reduce((s, x) => s + x, 0) || 0}m</b> budget</span><span>{mix.length ? mix.map(([r, c]) => `${c} ${r === 'repeat-error' ? 'repeat error' : r}`).join(' · ') : 'nothing at risk'}</span></div>
          <div className="vw-ready" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Readiness"><i style={{ width: `${pct}%` }} /></div>
          <small className="vw-ready-label">{done} of {nodes.length} recovered — {pct}% ready</small>
        </div>
        <div className="vw-war-acts">
          <button className="vw-btn" onClick={() => void schedule()} disabled={!nodes.length}>📅 Schedule for tomorrow</button>
          <button className="vw-btn kiro" onClick={() => void copyPack()} disabled={!nodes.length}>⚡ Copy AI interview pack</button>
          <button className="vw-btn" onClick={exportSheet} disabled={!nodes.length}>⇩ Export sheet (.md)</button>
          {ctx.p.onOpenCalendar && <button className="vw-btn ghost" onClick={ctx.p.onOpenCalendar}>Calendar ↗</button>}
        </div>
      </div>

      {nodes.length ? (
        <ol className="vw-steps">
          {nodes.map((n, i) => <StepCard key={n.concept.slug} ctx={ctx} n={n} i={i} minutes={minutes[i] ?? 5} done={recovered.has(n.concept.slug)} next={n.concept.slug === nextSlug} onToggle={(on) => ctx.vs.setRecovered(packKey, n.concept.slug, on)} />)}
        </ol>
      ) : (
        <div className="vw-empty celebrate"><b>✓ All concepts in this module are fresh.</b><span>Switch to an at-risk module, or run a random 20-second spot check.</span>
          {ctx.module !== 'all' && <button className="vw-btn" onClick={() => ctx.setModule('all')}>Show all urgent</button>}
        </div>
      )}
    </div>
  );
}

function StepCard({ ctx, n, i, minutes, done, next, onToggle }: { ctx: Ctx; n: TriageNode; i: number; minutes: number; done: boolean; next: boolean; onToggle: (on: boolean) => void }) {
  const store = ctx.p.store;
  const [open, setOpen] = useState<string | null>(null);
  const [drill, setDrill] = useState(false);
  const g = useMemo(() => grillQuestion(n), [n]);
  const stickies = (store.snapshot?.stickies ?? []).filter((s) => s.conceptId === n.concept.slug && s.status !== 'done').slice(0, 3);
  const openL = n.lineages.find((l) => l.key === open);
  return (
    <li className={`vw-step r-${n.reason} ${done ? 'is-done' : ''} ${next ? 'is-next' : ''}`}>
      <div className="vw-step-top">
        <span className="vw-step-n">{String(i + 1).padStart(2, '0')}</span>
        <span className="vw-step-min">{minutes} min</span>
        <h3>{n.concept.title}</h3>
        <span className={`vw-reason r-${done ? 'ok' : n.reason}`}>{done ? `✓ Recovered · ${n.read.status === 'owned' ? 'Owned ' : ''}${n.read.percent}%` : reasonLabel(n)}</span>
        <label className="vw-check"><input type="checkbox" checked={done} onChange={(e) => onToggle(e.target.checked)} /> {done ? '✓ Recovered' : 'Mark reviewed'}</label>
      </div>
      <p className="vw-rx">{prescription(n)}</p>
      {n.lineages.length > 0 && (
        <div className="vw-evidence">
          <span>Your own evidence</span>
          {n.lineages.slice(0, 4).map((l) => <button key={l.key} className={`vw-evchip vt-${l.evidence === 'failed' ? 'fail' : l.type} ${open === l.key ? 'on' : ''}`} onClick={() => setOpen(open === l.key ? null : l.key)}><em>{l.tag}</em>{l.fileName}</button>)}
        </div>
      )}
      {openL && (
        <div className="vw-step-code">
          {openL.latest.excerpt ? <CodeView text={openL.latest.excerpt} maxLines={40} /> : <p className="vw-muted vw-pad">No extracted text — {provenanceLabel(openL)}.</p>}
          <button className="vw-link" onClick={() => ctx.select(openL)}>Open in Living Vault ↗</button>
        </div>
      )}
      {stickies.length > 0 && <div className="vw-step-stickies">{stickies.map((s) => <div key={s.id} className={`vw-sticky k-${s.kind}`}><span>{s.author === 'user' ? '✎ Your note' : s.author === 'ai' ? '⚡ Kiro' : '⚙ Rule'}</span>{s.body}</div>)}</div>}
      <div className="vw-step-grill"><b>⚡ Kiro would ask:</b> {g.question}{g.source && <small> — from {g.source}</small>}</div>
      <div className="vw-step-acts">
        {!drill && !done && <button className="vw-btn ink" onClick={() => setDrill(true)}>⚡ Verify in 20s</button>}
        <button className="vw-btn ghost" onClick={() => ctx.p.onOpenMindmapConcept(n.concept.slug)}>Mindmap ↗</button>
      </div>
      {drill && <VerifyDrill store={store} conceptId={n.concept.slug} onClose={() => setDrill(false)} onPassed={() => { onToggle(true); setDrill(false); ctx.toast('✓ Recovered · Owned', `${n.concept.title} — next step highlighted`, 'success'); }} />}
    </li>
  );
}

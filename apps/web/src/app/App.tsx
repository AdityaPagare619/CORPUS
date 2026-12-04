import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPort, type CorpusPort, type PortKind } from '../ports';
import { useCorpus } from './useCorpus';
import { ToastProvider, useToast } from './Toasts';
import { Topbar, type View } from '../components/Topbar';
import { DemoDock } from '../components/DemoDock';
import { StitchToast, type StitchState } from '../components/StitchToast';
import { LivingDesk } from '../surfaces/LivingDesk';
// Secondary surfaces are code-split to keep the initial bundle under budget.
const Mindmap = lazy(() => import('../surfaces/Mindmap').then((m) => ({ default: m.Mindmap })));
const Calendar = lazy(() => import('../surfaces/Calendar').then((m) => ({ default: m.Calendar })));
const Vault = lazy(() => import('../surfaces/Vault').then((m) => ({ default: m.Vault })));

import { UploadModal, VerifyModal, BridgeModal, SearchModal, QuickModal, CapsuleModal, StickyModal, ArtifactModal, type StitchInfo } from '../components/Modals';
import { parseFileInWorker } from '../parsers/workerClient';
import { MAX_FILE_BYTES } from '../parsers/parse';
import { keyFor, todayKey } from '../lib/time';
import type { CloseDayResult, SilverArtifact } from '../ports/CorpusPort';
import type { Chamber } from '../features/vault/vaultStore';

export type Modal = null | 'upload' | 'verify' | 'bridge' | 'search' | 'quick' | 'capsule' | 'sticky' | 'artifact';

const STORAGE_THEME = 'corpus-theme';

export function App({ portKind = 'demo' }: { portKind?: PortKind }) {
  const port = useMemo<CorpusPort>(() => createPort(portKind), [portKind]);
  return <ToastProvider><Shell port={port} portKind={portKind} /></ToastProvider>;
}

function Shell({ port, portKind }: { port: CorpusPort; portKind: PortKind }) {
  const { toast } = useToast();
  const store = useCorpus(port);
  const [view, setView] = useState<View>('desk');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => { try { return localStorage.getItem(STORAGE_THEME) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; } });
  const [modal, setModal] = useState<Modal>(null);
  const [healthOpen, setHealthOpen] = useState(false);
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(null);
  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);
  const [verifyConceptId, setVerifyConceptId] = useState<string | null>(null);
  const [artifactModalId, setArtifactModalId] = useState<string | null>(null);
  const [capsule, setCapsule] = useState<CloseDayResult | null>(null);
  const [capsuleFrozen, setCapsuleFrozen] = useState(false);
  const [deskDay, setDeskDay] = useState<string | null>(null);
  // Which Vault tab opens next; reset once the user leaves the Vault.
  const [vaultChamber, setVaultChamber] = useState<Chamber>('vault');
  const [stitch, setStitch] = useState<StitchState>({ show: false, title: '', message: '', steps: 0 });
  const [dropActive, setDropActive] = useState(false);
  const dragDepth = useRef(0);

  useEffect(() => { document.body.dataset['theme'] = theme; try { localStorage.setItem(STORAGE_THEME, theme); } catch { /* ignore */ } }, [theme]);

  // Smart default: prefer a code artifact with proof/multi-version over a plain PDF/image stub.
  // Priority: (1) today's proof artifact, (2) any ipynb/py/sql/java with version>1,
  // (3) any executable kind, (4) first artifact.
  useEffect(() => {
    if (activeArtifactId || !store.snapshot) return;
    const pick = pickLandingArtifact(store.snapshot.artifacts, (id) => store.artifactEvidence(id));
    if (pick) setActiveArtifactId(pick);
  }, [store.snapshot, activeArtifactId, store]);

  // The stitch toast confirms an ingest; it should not sit on screen forever.
  useEffect(() => {
    if (!stitch.show) return;
    const t = window.setTimeout(() => setStitch((s) => ({ ...s, show: false })), 6500);
    return () => window.clearTimeout(t);
  }, [stitch]);

  useEffect(() => {
    if (!selectedConceptId && store.snapshot?.concepts[0]) setSelectedConceptId(store.snapshot.concepts[0].slug);
  }, [store.snapshot, selectedConceptId]);

  const goView = useCallback((v: View) => { setView(v); window.scrollTo({ top: 0 }); }, []);
  useEffect(() => { if (view !== 'vault') setVaultChamber('vault'); }, [view]);

  // ----------------------------------------------------------- ingest
  const ingestFiles = useCallback(async (files: File[], source: 'drop' | 'upload' = 'drop') => {
    for (const file of files.slice(0, 20)) {
      if (file.size > MAX_FILE_BYTES) { toast('File is over 10 MB', `${file.name} was not ingested.`, 'warning'); continue; }
      const res = await parseFileInWorker(file, source);
      if (!res.ok || !res.parsed) { toast('Could not read file', `${file.name}: ${res.error ?? 'read error'}`, 'warning'); continue; }
      const p = res.parsed;
      await port.ingestItem({ item: { kind: p.kind, title: p.title, text: p.text, evidence: p.evidence, source, originPath: p.originPath, meta: p.meta as never, events: [] } });
      showStitch({ title: `${p.title} sutured`, message: `SHA-256 recorded · ${p.redactionsCount} secret${p.redactionsCount === 1 ? '' : 's'} redacted`, redactions: p.redactionsCount });
    }
    await store.refresh();
  }, [port, store, toast]);

  function showStitch(info: StitchInfo) {
    setStitch({ show: true, title: info.title, message: info.message + (info.redactions ? ` · ${info.redactions} secret(s) redacted locally` : ''), steps: 3 });
  }

  // External capture (corpus watch / corpus-sh / MCP) arrives via Realtime: fire the Bronze->Silver->Gold stitch, no reload.
  useEffect(() => {
    const rt = store.lastRealtime;
    if (!rt) return;
    const rec = (rt.record ?? {}) as Record<string, unknown>;
    const str = (k: string, d: string) => (typeof rec[k] === 'string' ? (rec[k] as string) : d);
    if (rt.table === 'stickies') showStitch({ title: 'Sticky pinned live', message: `${str('author', 'external')} / ${str('kind', 'note')} arrived over Realtime` });
    else showStitch({ title: `Live trace from ${str('source', 'external')}`, message: `${str('kind', 'event')} appended to Bronze · Gold refreshed` });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.realtimeTick]);

  // ----------------------------------------------------------- demo triggers
  async function simulateSave() {
    await port.ingestItem({ item: { kind: 'py', title: 'window_lab.py', text: 'ROW_NUMBER() OVER (PARTITION BY department ORDER BY salary DESC NULLS LAST)\n# simulated Ctrl+S', evidence: 'none', source: 'watch', lineageKey: 'py:window_lab', originPath: '~/CDAC_Labs/python/window_lab.py', meta: { editDelta: { linesAdded: 8, linesRemoved: 2, secondsSincePrev: 92 }, simulated: true }, events: [], manualConceptSlug: 'dbms.sql.window' }, manualConceptSlug: 'dbms.sql.window' });
    await store.refresh();
    showStitch({ title: 'window_lab.py saved', message: 'Simulated corpus watch · iterative edit delta observed', conceptId: 'dbms.sql.window' });
  }
  async function simulateHive() {
    const res = await port.ingestItem({ item: { kind: 'log', title: 'Hive AnalysisException', text: 'FAILED: SemanticException [Error 10004]: Invalid table alias or column reference near bucket_col', evidence: 'none', source: 'shell', lineageKey: 'log:hive_analysisexception', meta: { exitCode: 1, errorSignature: 'AnalysisException: cannot resolve column', simulated: true }, events: [], manualConceptSlug: 'bigdata.hive.bucket' }, manualConceptSlug: 'bigdata.hive.bucket' });
    const errArtifactId = res.artifact?.id ?? res.emitted.find((e) => e.artifactId)?.artifactId;
    // Friction (stuck) + linked to the failing run so "Open error trace" jumps straight to it.
    await port.addSticky({ body: 'Hive failed again: AnalysisException: cannot resolve column. Compare the projected schema to the bucketing column name.', kind: 'stuck', conceptId: 'bigdata.hive.bucket', artifactId: errArtifactId });
    await store.refresh();
    toast('VM Hive error captured', 'Exit code 1 · normalized signature appended · sticky rule fired.', 'warning');
  }
  async function dropSample() {
    try {
      const res = await fetch('/samples/lab4_window_functions.ipynb'); const text = await res.text();
      await port.ingestItem({ item: { kind: 'ipynb', title: 'lab4_window_functions.ipynb', text, evidence: 'none', source: 'upload', originPath: 'lab4_window_functions.ipynb', meta: {}, events: [] } });
      await store.refresh(); showStitch({ title: 'Sample notebook sutured', message: 'Executed cells + planted key handled honestly' });
    } catch { toast('Sample unavailable', 'lab4_window_functions.ipynb', 'warning'); }
  }
  async function closeDay() {
    const result = await port.closeDay({ day: todayKey() }); setCapsule(result); setCapsuleFrozen(true); setModal('capsule'); await store.refresh(); toast('Day capsule frozen', 'Cross-tool synthesis saved to today’s local projection.', 'success');
  }
  async function resetSandbox() { await port.resetSandbox(); await store.refresh(); toast('Sandbox reset', 'Seeded 77-concept judge workspace restored.', 'success'); }

  // ----------------------------------------------------------- keyboard
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const key = e.key.toLowerCase();
      const tag = (document.activeElement as HTMLElement | null)?.tagName ?? '';
      const inField = /INPUT|TEXTAREA|SELECT/.test(tag);
      if ((e.metaKey || e.ctrlKey) && key === 'k') { e.preventDefault(); setModal('search'); }
      else if ((e.metaKey || e.ctrlKey) && key === 'j') { e.preventDefault(); setModal('quick'); }
      else if (e.key === 'Escape') { setModal(null); setHealthOpen(false); setDropActive(false); }
      else if (!e.metaKey && !e.ctrlKey && !e.altKey && !inField) {
        const nav: Record<string, View> = { '1': 'desk', '2': 'mindmap', '3': 'calendar', '4': 'vault' };
        if (nav[key]) goView(nav[key]!);
        if (key === '/') { e.preventDefault(); setModal('search'); }
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [goView]);

  // ----------------------------------------------------------- global drop
  useEffect(() => {
    function hasFiles(e: DragEvent) { return e.dataTransfer?.types?.includes('Files'); }
    function onEnter(e: DragEvent) { if (hasFiles(e)) { e.preventDefault(); dragDepth.current++; setDropActive(true); } }
    function onLeave(e: DragEvent) { if (hasFiles(e)) { dragDepth.current = Math.max(0, dragDepth.current - 1); if (dragDepth.current === 0) setDropActive(false); } }
    function onOver(e: DragEvent) { if (hasFiles(e)) e.preventDefault(); }
    function onDrop(e: DragEvent) { if ((e as DragEvent & { corpusHandled?: boolean }).corpusHandled) { dragDepth.current = 0; setDropActive(false); return; } if (e.dataTransfer?.files?.length) { e.preventDefault(); dragDepth.current = 0; setDropActive(false); void ingestFiles([...e.dataTransfer.files], 'drop'); } }
    window.addEventListener('dragenter', onEnter); window.addEventListener('dragleave', onLeave); window.addEventListener('dragover', onOver); window.addEventListener('drop', onDrop);
    return () => { window.removeEventListener('dragenter', onEnter); window.removeEventListener('dragleave', onLeave); window.removeEventListener('dragover', onOver); window.removeEventListener('drop', onDrop); };
  }, [ingestFiles]);

  const mode = store.snapshot?.health.mode ?? (portKind === 'supabase' ? 'supabase' : 'demo');

  return (
    <>
      <Topbar view={view} onView={(v) => { if (v === 'desk') setDeskDay(null); goView(v); }} store={store} theme={theme} onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))} onOpenUpload={() => setModal('upload')} onOpenSearch={() => setModal('search')} onOpenBridge={() => setModal('bridge')} healthOpen={healthOpen} onToggleHealth={() => setHealthOpen((v) => !v)} mode={mode} />
      <DemoDock onSimulateSave={() => void simulateSave()} onSimulateHive={() => void simulateHive()} onDropSample={() => void dropSample()} onQuickTrace={() => setModal('quick')} onReset={() => void resetSandbox()} />

      <main className="app-shell" id="appShell">
        <Suspense fallback={<div className="surface-loading" role="status">Opening surface…</div>}>
        {view === 'desk' && <LivingDesk store={store} day={deskDay} onReturnToday={() => setDeskDay(null)} activeArtifactId={activeArtifactId} onSelectArtifact={setActiveArtifactId} onVerify={(id) => { setVerifyConceptId(id); setModal('verify'); }} onOpenStickyModal={() => setModal('sticky')} onCloseDay={() => void closeDay()} onShowProvenance={(id) => { setArtifactModalId(id); setModal('artifact'); }} onGoVault={() => goView('vault')} onGoMindmapConcept={(cid) => { setSelectedConceptId(cid); goView('mindmap'); }} onOpenBridge={() => setModal('bridge')} onGoTriage={() => { setVaultChamber('triage'); goView('vault'); }} capsuleFrozen={capsuleFrozen} />}
        {view === 'mindmap' && <Mindmap store={store} selectedConceptId={selectedConceptId} onSelectConcept={setSelectedConceptId} onOpenArtifact={(id) => { setActiveArtifactId(id); setDeskDay(null); goView('desk'); }} onVerify={(id) => { setVerifyConceptId(id); setModal('verify'); }} day={store.snapshot?.dayKey ?? keyFor(new Date())} />}
        {view === 'calendar' && <Calendar store={store} onResurrect={(day) => { setDeskDay(day); goView('desk'); }} onOpenArtifact={(id) => { setActiveArtifactId(id); setDeskDay(null); goView('desk'); }} onOpenConcept={(id) => { setSelectedConceptId(id); goView('mindmap'); }} capsuleClosedToday={capsuleFrozen} />}
        {view === 'vault' && <Vault store={store} onOpenArtifact={(id) => { setActiveArtifactId(id); setDeskDay(null); goView('desk'); }} onOpenMindmapConcept={(id) => { setSelectedConceptId(id); goView('mindmap'); }} onOpenDay={(day) => { setDeskDay(day); goView('desk'); }} onOpenCalendar={() => goView('calendar')} onOpenUpload={() => setModal('upload')} initialChamber={vaultChamber} />}
        </Suspense>
      </main>

      <footer className="app-footer"><span><b>CORPUS</b> / Find your ghosts before the interviewer does.</span><span>{mode === 'supabase' ? 'SUPABASE PORT' : mode === 'offline' ? 'OFFLINE SANDBOX / CLIENT-ONLY MODE' : 'DEMO PORT / CLIENT-ONLY MODE'} / {new Date().getFullYear()}</span><span>BRONZE IS APPEND-ONLY · GOLD IS REBUILDABLE</span></footer>

      <div className={`drop-overlay ${dropActive ? 'active' : ''}`} aria-hidden={!dropActive}><div className="drop-frame"><span className="eyebrow">GLOBAL DROP / BRONZE INGEST</span><div className="drop-symbol">＋</div><h2>Drop it here.<br /><em>We'll suture the trail.</em></h2><p>.ipynb · .sql · .py · .java · .pdf · .csv · .md · .log · image</p><span className="drop-hint">LOCAL PARSING · CLIENT-SIDE SECRET REDACTION</span></div></div>
      <StitchToast stitch={stitch} onClose={() => setStitch((s) => ({ ...s, show: false }))} />

      {modal === 'upload' && <UploadModal store={store} onClose={() => setModal(null)} onIngested={(id) => { if (id) setActiveArtifactId(id); setDeskDay(null); goView('desk'); setModal(null); }} onOpenStitch={showStitch} />}
      {modal === 'verify' && verifyConceptId && <VerifyModal store={store} conceptId={verifyConceptId} onClose={() => setModal(null)} />}
      {modal === 'bridge' && <BridgeModal store={store} onClose={() => setModal(null)} />}
      {modal === 'search' && <SearchModal store={store} onClose={() => setModal(null)} onOpenArtifact={(id) => { setActiveArtifactId(id); setDeskDay(null); goView("desk"); }} onOpenConcept={(id) => { setSelectedConceptId(id); goView("mindmap"); }} />}
      {modal === 'quick' && <QuickModal store={store} onClose={() => setModal(null)} />}
      {modal === 'capsule' && capsule && <CapsuleModal result={capsule} onClose={() => setModal(null)} onOpenCalendar={() => { setModal(null); goView('calendar'); }} />}
      {modal === 'sticky' && <StickyModal store={store} selectedConceptId={selectedConceptId} onClose={() => setModal(null)} />}
      {modal === 'artifact' && artifactModalId && <ArtifactModal store={store} artifactId={artifactModalId} onClose={() => setModal(null)} />}
    </>
  );
}

const CODE_KINDS = new Set(['ipynb', 'py', 'sql', 'java', 'log']);
const LANDING_PREFERENCE = [/lab4_window_functions\.ipynb$/i, /window_lab\.py$/i];

/**
 * Cold-load artifact for the inspector: show real executed code first, never a
 * metadata-only PDF stub. Order: named demo notebooks (latest version), then a
 * code artifact with proof, then any multi-version code artifact, then any code.
 */
export function pickLandingArtifact(artifacts: SilverArtifact[], evidenceOf: (id: string) => string): string | null {
  if (!artifacts.length) return null;
  const latest = (list: SilverArtifact[]) => [...list].sort((a, b) => b.version - a.version || new Date(b.lastTouched).getTime() - new Date(a.lastTouched).getTime())[0];
  for (const re of LANDING_PREFERENCE) {
    const hit = latest(artifacts.filter((a) => re.test(a.title)));
    if (hit) return hit.id;
  }
  const code = artifacts.filter((a) => CODE_KINDS.has(a.kind));
  return (latest(code.filter((a) => evidenceOf(a.id) === 'proof')) ?? latest(code.filter((a) => a.version > 1)) ?? latest(code) ?? artifacts[0])!.id;
}

import type { CorpusStore } from '../app/useCorpus';
import { SYLLABUS_TITLE, SEED_CONCEPT_COUNT } from '../data/seed';

export type View = 'desk' | 'mindmap' | 'calendar' | 'vault';

const NAV: Array<{ view: View; label: string; kbd: string }> = [
  { view: 'desk', label: 'Living Desk', kbd: '1' },
  { view: 'mindmap', label: 'Mindmap', kbd: '2' },
  { view: 'calendar', label: 'Calendar', kbd: '3' },
  { view: 'vault', label: 'Vault', kbd: '4' },
];

export interface TopbarProps {
  view: View;
  onView: (v: View) => void;
  store: CorpusStore;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenUpload: () => void;
  onOpenSearch: () => void;
  onOpenBridge: () => void;
  healthOpen: boolean;
  onToggleHealth: () => void;
  mode: string;
}

export function Topbar(p: TopbarProps) {
  const h = p.store.snapshot?.health;
  const modeLabel = p.mode === 'supabase' ? 'LIVE LAKEHOUSE' : p.mode === 'offline' ? 'OFFLINE SANDBOX' : 'JUDGE SANDBOX';
  // Pipeline errors = the port failed to load/refresh the ledger. Student lab
  // errors (exit code != 0) are captured data, not pipeline failures; they live
  // in the trail's Errors chip and in this popover's lab-error line.
  const pipelineErrors = p.store.error ? 1 : 0;
  return (
    <header className="topbar" aria-label="CORPUS navigation">
      <a className="brand" href="#desk" aria-label="CORPUS home" onClick={(e) => { e.preventDefault(); p.onView('desk'); }}>
        <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M5 7h22M5 16h22M5 25h22" /><path d="M9 4v24M23 4v24" /><path d="M9 7l4 4-4 4 4 4-4 4" /></svg>
        <span>CORPUS</span><small>FIELD SYSTEM / 02</small>
      </a>
      <nav className="primary-nav" aria-label="Workspace surfaces">
        {NAV.map((n) => (
          <button key={n.view} className={`nav-tab ${p.view === n.view ? 'active' : ''}`} onClick={() => p.onView(n.view)}>
            <span>{n.label}</span><kbd>{n.kbd}</kbd>
          </button>
        ))}
      </nav>
      <div className="top-actions">
        <button className="health-pill" aria-haspopup="dialog" aria-expanded={p.healthOpen} onClick={p.onToggleHealth}>
          <span className="health-dot" style={pipelineErrors ? { background: 'var(--terra)', boxShadow: '0 0 0 3px var(--terra-soft)' } : undefined} /><span>{h ? `${h.bronzeEvents} traces · ${pipelineErrors} pipeline error${pipelineErrors === 1 ? '' : 's'}` : 'Loading ledger…'}</span>{h && <span className="health-mode">{modeLabel}</span>}<span className="chevron">⌄</span>
        </button>
        <button className="btn btn-primary upload-trigger" onClick={p.onOpenUpload}><span aria-hidden="true">＋</span> Suture / Upload</button>
        <button className="icon-button" title="Search (⌘K)" aria-label="Open search" onClick={p.onOpenSearch}>⌕<kbd>⌘K</kbd></button>
        <button className="bridge-button" onClick={p.onOpenBridge}><span className="bridge-dot" /> AI Bridge</button>
        <button className="theme-switch" aria-label={p.theme === 'dark' ? 'Switch to Atelier Field-Desk theme' : 'Switch to Midnight Lab theme'} onClick={p.onToggleTheme}>
          <span className="theme-sun">☼</span><span className="theme-track"><i /></span><span className="theme-moon">☾</span>
        </button>
      </div>
      {p.healthOpen && (
        <div className="health-popover">
          <div className="popover-head"><strong>Pipeline health</strong><span className="eyebrow">{p.mode === 'demo' ? 'LOCAL DEMOPORT' : p.mode === 'offline' ? 'OFFLINE SANDBOX' : p.mode.toUpperCase()}</span></div>
          <div className="pipeline-counts">
            <div><b>{h?.bronzeEvents ?? 0}</b><span>Bronze events</span></div>
            <div><b>{h?.silverArtifacts ?? 0}</b><span>Silver artifacts</span></div>
            <div><b>{h?.goldConcepts ?? SEED_CONCEPT_COUNT}</b><span>Gold concepts</span></div>
          </div>
          <div className="daemon-line"><span className="health-dot" style={pipelineErrors ? { background: 'var(--terra)' } : undefined} /><span><b>Pipeline</b> · {pipelineErrors ? `ledger refresh failed: ${p.store.error}` : 'ingest, hashing and projections healthy'}</span></div>
          {(h?.failed ?? 0) > 0 && (
            <div className="daemon-line"><span className="health-dot" style={{ background: 'var(--ochre)', boxShadow: '0 0 0 3px var(--ochre-soft)' }} /><span><b>{h!.failed} lab error{h!.failed === 1 ? '' : 's'} captured</b> · exit code ≠ 0 from your own runs, kept as evidence</span></div>
          )}
          <div className="daemon-line"><span className="health-dot" /><span><b>corpus watch</b> · {p.mode !== 'supabase' ? 'simulated (no daemon)' : 'remote ingest configured'}</span></div>
          <div className="daemon-line"><span className="health-dot" /><span><b>corpus-sh</b> · {p.mode !== 'supabase' ? 'simulated (no hook)' : 'queued to remote ingest'}</span></div>
          <p className="micro-note">{p.mode !== 'supabase' ? 'Browser demo telemetry only. Local CLI and Supabase are not connected.' : `${SYLLABUS_TITLE}. Live Supabase-backed workspace; secrets stay server-side.`}</p>
        </div>
      )}
    </header>
  );
}

import { useState } from 'react';

export interface DemoDockProps {
  onSimulateSave: () => void;
  onSimulateHive: () => void;
  onDropSample: () => void;
  onQuickTrace: () => void;
  onReset: () => void;
  /** Port mode; the dock starts collapsed on a live backend. */
  mode?: string;
}

export function DemoDock(p: DemoDockProps) {
  const live = p.mode === 'supabase';
  const [collapsed, setCollapsed] = useState(live);
  return (
    <div className={`demo-dock ${collapsed ? 'collapsed' : ''}`} aria-label="Sandbox simulation controls">
      <div className="dock-label">
        <span className="dock-bolt">ϟ</span><span>SANDBOX TRIGGERS</span>
        <button aria-expanded={!collapsed} aria-label={collapsed ? 'Expand sandbox triggers' : 'Collapse sandbox triggers'} onClick={() => setCollapsed((c) => !c)}>{collapsed ? '+' : '−'}</button>
      </div>
      <div className="dock-actions" hidden={collapsed}>
        <button className="dock-button" onClick={p.onSimulateSave}><span>⌘S</span> Simulate Spyder Ctrl+S</button>
        <button className="dock-button" onClick={p.onSimulateHive}><span>›_</span> Simulate VM Hive Error</button>
        <button className="dock-button" onClick={p.onDropSample}><span>↧</span> Drop Sample .ipynb</button>
        <button className="dock-button" onClick={p.onQuickTrace}><span>⌘J</span> Quick Trace</button>
        <button className="dock-button" onClick={p.onReset}><span>↺</span> Reset</button>
      </div>
      <span className="dock-disclaimer">{live ? 'Writes go to your live workspace' : 'Seeded judge workspace · actions are simulated'}</span>
    </div>
  );
}

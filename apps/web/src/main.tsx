import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import './styles/atelier.css';
import './styles/refine.css';
import './styles/stickies.css';
import './styles/trail.css';
import './styles/grammar.css';
import './styles/mindmap.css';
import './styles/calendar.css';
import './styles/vault.css';

// Adapter selection: hybrid DemoPort by default; SupabasePort when configured.
// Auto-select live mode when a Supabase URL + publishable/anon key are present
// (and VITE_CORPUS_PORT isn't explicitly 'demo'); SupabasePort still falls back
// to DemoPort if a call fails, and uses DemoPort when unconfigured.
const env = (import.meta.env ?? {}) as Record<string, string | undefined>;
const supabaseConfigured = Boolean(env['VITE_SUPABASE_URL'] && (env['VITE_SUPABASE_ANON_KEY'] || env['VITE_SUPABASE_PUBLISHABLE_KEY']));
const portKind = env['VITE_CORPUS_PORT'] === 'demo'
  ? 'demo'
  : env['VITE_CORPUS_PORT'] === 'supabase' || supabaseConfigured
    ? 'supabase'
    : 'demo';

const container = document.getElementById('root');
if (!container) throw new Error('root element not found');

createRoot(container).render(
  <React.StrictMode>
    <App portKind={portKind} />
  </React.StrictMode>,
);

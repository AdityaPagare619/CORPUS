// vaultStore.ts — local presentation state for the Vault (localStorage).
// Archiving a file "lays it to rest" visually only; Bronze stays immutable.
import { useCallback, useState } from 'react';

export type Chamber = 'vault' | 'graveyard' | 'triage';
export interface VaultState {
  v: 1;
  archived: string[];               // lineage keys laid to rest
  resurrected: Record<string, string>; // lineage key -> ISO time
  recovered: Record<string, string[]>; // pack key -> concept slugs recovered
}
const KEY = (ws: string) => `corpus.vault.v1.${ws}`;
const EMPTY: VaultState = { v: 1, archived: [], resurrected: {}, recovered: {} };

function load(ws: string): VaultState {
  try { const raw = localStorage.getItem(KEY(ws)); if (raw) { const p = JSON.parse(raw) as VaultState; if (p?.v === 1) return { ...EMPTY, ...p }; } } catch { /* blocked */ }
  return EMPTY;
}

export function useVaultStore(ws: string) {
  const [state, setState] = useState<VaultState>(() => load(ws));
  const update = useCallback((fn: (s: VaultState) => VaultState) => {
    setState((s) => { const n = fn(s); try { localStorage.setItem(KEY(ws), JSON.stringify(n)); } catch { /* ignore */ } return n; });
  }, [ws]);
  return {
    state,
    archive: (key: string) => update((s) => ({ ...s, archived: [...new Set([...s.archived, key])] })),
    unarchive: (key: string) => update((s) => ({ ...s, archived: s.archived.filter((k) => k !== key) })),
    resurrect: (key: string) => update((s) => ({ ...s, resurrected: { ...s.resurrected, [key]: new Date().toISOString() } })),
    setRecovered: (pack: string, slug: string, on: boolean) => update((s) => {
      const cur = new Set(s.recovered[pack] ?? []); if (on) cur.add(slug); else cur.delete(slug);
      return { ...s, recovered: { ...s.recovered, [pack]: [...cur] } };
    }),
  };
}
export type VaultStore = ReturnType<typeof useVaultStore>;

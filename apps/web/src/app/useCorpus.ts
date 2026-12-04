// useCorpus - React state bound ONLY to CorpusPort. No @supabase here.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CorpusPort, CorpusSnapshot, RealtimePayload } from '../ports/CorpusPort';
import { keyFor, TZ, todayKey } from '../lib/time';
import { MODULE_BY_SLUG } from '../data/seed';
import { DEFAULT_DECAY, getConceptStateAsOf, projectFreshness, type ConceptState, type Band } from '@corpus/engine';

export interface CorpusStore {
  port: CorpusPort;
  snapshot: CorpusSnapshot | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  // derived helpers bound to real engine
  conceptState: (slug: string) => ConceptState;
  freshness: (slug: string, offsetDays?: number) => { R: number; band: Band; percent: number };
  conceptIdsForArtifact: (artifactId: string) => string[];
  artifactEvidence: (artifactId: string) => 'none' | 'claimed' | 'proof';
  conceptTitle: (slug: string | undefined) => string;
  moduleName: (slug: string) => string;
  // realtime
  realtimeTick: number;
  lastRealtime: RealtimePayload | null;
}

const DEFAULT_STATE: ConceptState = { conceptId: '', status: 'none', band: 'fresh', lastReinforcedAt: new Date(0), stabilityDays: 0, reinforcements: 0, validFrom: new Date(0), validTo: null };

export function useCorpus(port: CorpusPort): CorpusStore {
  const [snapshot, setSnapshot] = useState<CorpusSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [realtimeTick, setRealtimeTick] = useState(0);
  const [lastRealtime, setLastRealtime] = useState<RealtimePayload | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const snap = await port.snapshot();
      if (mounted.current) { setSnapshot(snap); setError(null); }
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : 'snapshot failed');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [port]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const unsub = port.subscribeRealtime((p: RealtimePayload) => { setLastRealtime(p); setRealtimeTick((t) => t + 1); void refresh(); });
    return () => { mounted.current = false; unsub(); };
  }, [port, refresh]);

  const conceptStates = useMemo(() => snapshot?.conceptStates ?? [], [snapshot]);

  const conceptState = useCallback((slug: string): ConceptState => {
    if (!snapshot) return { ...DEFAULT_STATE, conceptId: slug };
    // derive live from event stream for honesty (real engine, not cached truth)
    return getConceptStateAsOf(snapshot.events, slug, Date.now(), DEFAULT_DECAY);
  }, [snapshot, conceptStates.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const freshness = useCallback((slug: string, offsetDays = 0) => {
    const state = conceptState(slug);
    const { R, band } = projectFreshness(state, offsetDays, DEFAULT_DECAY);
    // incorporate elapsed time since lastReinforced for today's read
    const now = Date.now();
    const lastMs = state.lastReinforcedAt instanceof Date ? state.lastReinforcedAt.getTime() : new Date(state.lastReinforcedAt).getTime();
    const elapsedDays = state.status === 'none' ? 0 : Math.max(0, (now - lastMs) / 86_400_000) + offsetDays;
    const S = state.stabilityDays || (state.status === 'owned' ? 10 : state.status === 'borrowed' ? 5 : 3);
    const Rnow = state.status === 'none' ? 1 : Math.exp(-elapsedDays / S);
    const r = offsetDays === 0 ? clamp01(Rnow) : clamp01(R);
    const b: Band = r >= 0.7 ? 'fresh' : r >= 0.4 ? 'fading' : 'rotting';
    return { R: r, band: b, percent: Math.round(r * 100) };
  }, [conceptState]);

  const conceptIdsForArtifact = useCallback((artifactId: string): string[] => {
    return (snapshot?.conceptLinks ?? []).filter((l) => l.artifactId === artifactId).map((l) => l.conceptId);
  }, [snapshot]);

  const artifactEvidence = useCallback((artifactId: string): 'none' | 'claimed' | 'proof' => {
    const evs = (snapshot?.events ?? []).filter((e) => e.artifactId === artifactId);
    if (evs.some((e) => e.evidence === 'proof')) return 'proof';
    if (evs.some((e) => e.evidence === 'claimed')) return 'claimed';
    return 'none';
  }, [snapshot]);

  const conceptTitle = useCallback((slug: string | undefined): string => {
    if (!slug) return 'Unmapped';
    return snapshot?.concepts.find((c) => c.slug === slug)?.title ?? slug;
  }, [snapshot]);

  const moduleName = useCallback((slug: string): string => {
    return MODULE_BY_SLUG.get(slug)?.short ?? slug;
  }, []);

  return { port, snapshot, loading, error, refresh, conceptState, freshness, conceptIdsForArtifact, artifactEvidence, conceptTitle, moduleName, realtimeTick, lastRealtime };
}

function clamp01(n: number): number { return Math.max(0, Math.min(1, n)); }

export { TZ, todayKey, keyFor };

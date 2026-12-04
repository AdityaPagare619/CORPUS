// calendarPlanStore.ts — learner study plans (future blocks, exam milestones).
// Plans are intentions, not evidence: they live on this device (localStorage)
// and never touch the Bronze ledger. "Send to desk" is the explicit, opt-in
// bridge that writes a real sticky through CorpusPort for that day.
import { useCallback, useEffect, useState } from 'react';
import { shiftDay, todayKey } from '../../lib/time';
import type { Slot } from './calendarViewModel';

export type BlockKind = 'verify' | 'study' | 'exam' | 'doubt' | 'resurrect';
export interface PlanBlock {
  id: string;
  day: string;          // IST day key
  slot: Slot;
  time?: string;        // 'HH:MM' (24h) when given
  minutes: number;
  kind: BlockKind;
  title: string;
  conceptId?: string;
  artifactId?: string;
  stickyId?: string;    // set once sent to the desk
  done?: boolean;
  sample?: boolean;     // seeded demo plan, labelled in the UI
  source: 'dock' | 'quick' | 'auto' | 'manual' | 'seed';
  createdAt: string;
}
interface PlanState { v: 1; blocks: PlanBlock[]; seeded: boolean }
const KEY = (ws: string) => `corpus.calendarPlan.v1.${ws}`;

function load(ws: string): PlanState {
  try { const raw = localStorage.getItem(KEY(ws)); if (raw) { const p = JSON.parse(raw) as PlanState; if (p?.v === 1 && Array.isArray(p.blocks)) return p; } } catch { /* blocked */ }
  return { v: 1, blocks: [], seeded: false };
}

let seq = 0;
export function newBlockId(): string { seq += 1; return `pb-${Date.now().toString(36)}-${seq}`; }

/** Two realistic sample plans so a first-time judge sees the future alive. */
function sampleBlocks(today = todayKey()): PlanBlock[] {
  const now = new Date().toISOString();
  return [
    { id: newBlockId(), day: shiftDay(today, 3), slot: 'evening', time: '19:00', minutes: 20, kind: 'verify', title: 'SQL Window Functions recall', conceptId: 'dbms.sql.window', source: 'seed', sample: true, createdAt: now },
    { id: newBlockId(), day: shiftDay(today, 7), slot: 'morning', time: '10:00', minutes: 60, kind: 'exam', title: 'C-DAC Big Data lab checkpoint', conceptId: 'bigdata.hive.part', source: 'seed', sample: true, createdAt: now },
  ];
}

export function useCalendarPlan(ws: string) {
  const [state, setState] = useState<PlanState>(() => load(ws));
  useEffect(() => { setState(load(ws)); }, [ws]);
  const update = useCallback((fn: (s: PlanState) => PlanState) => {
    setState((s) => { const n = fn(s); try { localStorage.setItem(KEY(ws), JSON.stringify(n)); } catch { /* ignore */ } return n; });
  }, [ws]);
  useEffect(() => { if (!state.seeded) update((s) => ({ ...s, seeded: true, blocks: s.blocks.length ? s.blocks : sampleBlocks() })); }, [state.seeded, update]);
  return {
    blocks: state.blocks,
    add: (b: Omit<PlanBlock, 'id' | 'createdAt'>) => { const block: PlanBlock = { ...b, id: newBlockId(), createdAt: new Date().toISOString() }; update((s) => ({ ...s, blocks: [...s.blocks, block] })); return block; },
    patch: (id: string, m: Partial<PlanBlock>) => update((s) => ({ ...s, blocks: s.blocks.map((b) => (b.id === id ? { ...b, ...m } : b)) })),
    remove: (id: string) => update((s) => ({ ...s, blocks: s.blocks.filter((b) => b.id !== id) })),
    restore: (b: PlanBlock) => update((s) => ({ ...s, blocks: [...s.blocks.filter((x) => x.id !== b.id), b] })),
  };
}
export type CalendarPlan = ReturnType<typeof useCalendarPlan>;

// DemoPort - hybrid simulation backed by the REAL pure engine (@corpus/engine)
// + ground-truth seeds. No fake hardcoded production proof. Deterministic
// seed 77 concepts + seed/demo-events.json with daysAgo IST anchoring.
// Persists to localStorage; Reset restores a clean seeded sandbox.
//
// Bronze append-only; Gold rebuildable. Engine purity preserved: all truth
// comes from processIngest / getConceptStateAsOf / projectFreshness /
// computeDailySheet / computeStickies / getDayMindmap / dispatch.
import {
  DEFAULT_DECAY,
  processIngest,
  deriveLineageKey,
  emptySnapshot,
  getConceptStateAsOf,
  projectFreshness,
  computeDailySheet,
  computeStickies,
  getDayMindmap,
  dispatch,
  dispatchWrite,
  wrapUntrusted,
  assertSafeResponse,
  type EngineSnapshot,
  type Clock,
} from '@corpus/engine';
import {
  NormalizedItemSchema,
  type BronzeEvent,
  type ConceptLink,
  type ConceptNode,
  type ConceptState,
  type DailySheet,
  type DayMindmapProjection,
  type Evidence,
  type McpToolName,
  type MCPRequest,
  type MCPResponse,
  type NormalizedItem,
  type SilverArtifact,
  type Source,
  type StickyNote,
  type StickyRuleId,
} from '@corpus/contracts';
import type {
  AddStickyInput,
  CloseDayInput,
  CloseDayResult,
  ContextPack,
  CorpusPort,
  CorpusSnapshot,
  CreatedMcpToken,
  DeskSticky,
  IngestItemInput,
  McpToken,
  PortHealth,
  RealtimePayload,
  RealtimeUnsubscribe,
  StickyKind,
  StickyStatus,
  VerifyQuestion,
  VerifyResult,
} from './CorpusPort';
import { CANONICAL_MCP_TOOLS } from './CorpusPort';
import { loadSeedConcepts, loadDemoEvents, SEED_TZ, SEED_USER_ID, SEED_CONCEPT_COUNT } from '../data/seed';
import { TZ, todayKey, demoEventTs, keyFor, toDate, nowIso } from '../lib/time';
import { collapseTraceEvents } from '../lib/traces';

const STORAGE_KEY = 'corpus-demo-v1';
const decay = DEFAULT_DECAY;

interface PersistedState {
  events: BronzeEvent[];
  artifacts: SilverArtifact[];
  conceptStates: ConceptState[];
  conceptLinks: ConceptLink[];
  stickies: DeskSticky[];
  closedDays: string[];
  eventSeq: number;
  stickySeq: number;
}

function reviveEvent(e: BronzeEvent): BronzeEvent {
  return { ...e, ts: toDate(e.ts) };
}
function reviveArtifact(a: SilverArtifact): SilverArtifact {
  return { ...a, firstSeen: toDate(a.firstSeen), lastTouched: toDate(a.lastTouched) };
}
function reviveConceptState(s: ConceptState): ConceptState {
  return {
    ...s,
    lastReinforcedAt: toDate(s.lastReinforcedAt),
    validFrom: toDate(s.validFrom),
    validTo: s.validTo ? toDate(s.validTo) : s.validTo ?? null,
  };
}

// Truthful colour: decay / errors / unfinished = friction (stuck),
// watched-not-run = insight (Ghost gap), pacing = next session (todo).
const RULE_TO_KIND: Record<StickyRuleId, StickyKind> = {
  'watched-not-run': 'insight',
  'fading-soon': 'stuck',
  'repeat-error': 'stuck',
  'unfinished': 'stuck',
  'behind-pace': 'todo',
  'first-trace': 'insight',
  'graveyard': 'stuck',
};

export class DemoPort implements CorpusPort {
  private concepts: ConceptNode[];
  private events: BronzeEvent[] = [];
  private artifacts: SilverArtifact[] = [];
  private conceptStates: ConceptState[] = [];
  private conceptLinks: ConceptLink[] = [];
  private stickyNotes: DeskSticky[] = [];
  private closedDays = new Set<string>();
  private eventSeq = 0;
  private stickySeq = 0;
  private listeners = new Set<(p: RealtimePayload) => void>();
  private ready: Promise<void>;

  constructor() {
    this.concepts = loadSeedConcepts();
    this.ready = this.bootstrap();
  }

  // ------------------------------------------------------------------ init
  private async bootstrap(): Promise<void> {
    if (this.restore()) return;
    await this.buildSeed();
    this.persist();
  }

  async whenReady(): Promise<void> {
    return this.ready;
  }

  private async buildSeed(): Promise<void> {
    let snap: EngineSnapshot = emptySnapshot();
    this.events = [];
    this.artifacts = [];
    this.conceptLinks = [];
    const today = todayKey();
    // Oldest first, so version numbers follow real time (v1 = first save).
    const demoEvents = [...loadDemoEvents()].sort((a, b) => b.daysAgo - a.daysAgo || a.hourIST.localeCompare(b.hourIST));

    for (const d of demoEvents) {
      const ts = demoEventTs(d.daysAgo, d.hourIST, today);
      const item = this.toNormalizedItem({
        kind: this.safeKind(d.kind),
        title: d.title,
        lineageKey: d.lineageKey,
        originPath: d.originPath,
        text: d.text ?? '',
        evidence: this.safeEvidence(d.evidence),
        source: this.safeSource(d.source),
        meta: (d.meta ?? {}) as NormalizedItem['meta'],
        idemKey: d.idemKey,
      });
      const clock: Clock = { now: () => ts };
      const { snapshot } = processIngest(snap, item, this.concepts, decay, clock);
      snap = snapshot;
      // mirror engine output
      this.artifacts = snap.artifacts;
      const artifactId = this.latestArtifactIdForLineage(item.lineageKey ?? '', snap.artifacts);
      // append touch event already in snap; add explicit concept event for honesty
      const conceptEvent: BronzeEvent = {
        id: this.nextEventId('demo'),
        userId: SEED_USER_ID,
        ts,
        source: this.safeSource(d.source),
        kind: this.safeEventKind(d.eventKind),
        artifactId,
        conceptId: d.conceptSlug,
        evidence: this.safeEvidence(d.evidence),
        payload: { ...(d.meta ?? {}), demo: true },
        idemKey: d.idemKey ? `${d.idemKey}:concept` : undefined,
      };
      snap = { ...snap, events: [...snap.events, conceptEvent] };
      if (d.conceptSlug) {
        this.addLink(artifactId, d.conceptSlug, 0.9, 'rule');
      }
    }

    this.events = snap.events.map(reviveEvent).sort((a, b) => toDate(a.ts).getTime() - toDate(b.ts).getTime());
    this.artifacts = snap.artifacts.map(reviveArtifact);
    this.recomputeConceptStates();
    this.stickyNotes = this.computeDeskStickies(today);
    this.eventSeq = this.events.length;
    this.persist();
  }

  // ------------------------------------------------------------- persistence
  private restore(): boolean {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const p = JSON.parse(raw) as PersistedState;
      this.events = (p.events ?? []).map(reviveEvent);
      this.artifacts = (p.artifacts ?? []).map(reviveArtifact);
      this.conceptStates = (p.conceptStates ?? []).map(reviveConceptState);
      this.conceptLinks = p.conceptLinks ?? [];
      this.stickyNotes = p.stickies ?? [];
      this.closedDays = new Set(p.closedDays ?? []);
      this.eventSeq = p.eventSeq ?? this.events.length;
      this.stickySeq = p.stickySeq ?? this.stickyNotes.length;
      return true;
    } catch {
      return false;
    }
  }

  private persist(): void {
    try {
      const p: PersistedState = {
        events: this.events,
        artifacts: this.artifacts,
        conceptStates: this.conceptStates,
        conceptLinks: this.conceptLinks,
        stickies: this.stickyNotes,
        closedDays: [...this.closedDays],
        eventSeq: this.eventSeq,
        stickySeq: this.stickySeq,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
    } catch { /* storage may be blocked */ }
  }

  // --------------------------------------------------------------- helpers
  private safeKind(k: string): NormalizedItem['kind'] {
    const allowed = ['py', 'ipynb', 'sql', 'sh', 'md', 'log', 'csv', 'json', 'other'];
    return (allowed.includes(k) ? k : 'other') as NormalizedItem['kind'];
  }
  private safeEvidence(e: string): Evidence {
    return e === 'proof' || e === 'claimed' ? e : 'none';
  }
  private safeSource(s: string): Source {
    const allowed = ['watch', 'shell', 'drop', 'upload', 'clip', 'mcp', 'manual'];
    return (allowed.includes(s) ? s : 'manual') as Source;
  }
  private safeEventKind(k: string): BronzeEvent['kind'] {
    const allowed = ['touch', 'watch', 'read', 'run', 'note', 'file', 'ai', 'verify', 'sticky', 'capsule'];
    return (allowed.includes(k) ? k : 'touch') as BronzeEvent['kind'];
  }

  private toNormalizedItem(partial: Partial<NormalizedItem> & { kind: NormalizedItem['kind']; title: string }): NormalizedItem {
    const candidate = {
      kind: partial.kind,
      title: partial.title || 'Untitled',
      lineageKey: partial.lineageKey,
      originPath: partial.originPath,
      text: partial.text ?? '',
      evidence: partial.evidence ?? 'none',
      source: partial.source ?? 'manual',
      meta: partial.meta ?? {},
      events: [],
      manualConceptSlug: partial.manualConceptSlug,
      idemKey: partial.idemKey,
    };
    const parsed = NormalizedItemSchema.safeParse(candidate);
    return parsed.success ? parsed.data : (candidate as NormalizedItem);
  }

  private nextEventId(prefix = 'evt'): string {
    this.eventSeq += 1;
    return `${prefix}-${this.eventSeq}`;
  }

  private latestArtifactIdForLineage(lineageKey: string, artifacts: SilverArtifact[]): string | undefined {
    const matches = artifacts.filter((a) => a.lineageKey === lineageKey).sort((a, b) => b.version - a.version);
    return matches[0]?.id;
  }

  private addLink(artifactId: string | undefined, conceptId: string, confidence: number, method: ConceptLink['method']): void {
    if (!artifactId || !conceptId) return;
    // override: replace any existing link for artifact+concept
    this.conceptLinks = this.conceptLinks.filter((l) => !(l.artifactId === artifactId && l.conceptId === conceptId));
    this.conceptLinks.push({ artifactId, conceptId, confidence, method });
  }

  private recomputeConceptStates(): void {
    const nowMs = Date.now();
    this.conceptStates = this.concepts.map((c) => getConceptStateAsOf(this.events, c.slug, nowMs, decay));
  }

  private conceptIdsForArtifact(artifactId: string): string[] {
    return this.conceptLinks.filter((l) => l.artifactId === artifactId).map((l) => l.conceptId);
  }

  // deterministic engine stickies + persisted user stickies
  private computeDeskStickies(day: string): DeskSticky[] {
    // Rule cards are recomputed every read; apply any stored done/snoozed
    // override so a completed rule card stays completed (and can be undone).
    const overrides = new Map(this.stickyNotes.filter((s) => s.author === 'rule').map((s) => [s.id, s.status] as const));
    const ruleCards = computeStickies(this.events, this.artifacts, this.conceptStates, day, TZ, decay)
      .map((s, i) => this.stickyFromContract(s, i))
      .map((c) => ({ ...c, status: overrides.get(c.id) ?? c.status }));
    const user = this.stickyNotes.filter((s) => s.author === 'user' || s.author === 'ai');
    return [...user, ...ruleCards];
  }

  private stickyFromContract(s: StickyNote, index: number): DeskSticky {
    return {
      id: `rule-${s.day}-${s.ruleId}-${index}`,
      day: s.day,
      kind: RULE_TO_KIND[s.ruleId] ?? 'insight',
      author: 'rule',
      body: s.body,
      ruleId: s.ruleId,
      artifactId: s.artifactId,
      conceptId: s.conceptId,
      status: 'open',
      pinned: s.priority >= 4,
      createdAt: nowIso(),
    };
  }

  private appendEvent(partial: Omit<BronzeEvent, 'id' | 'userId' | 'ts'> & { ts?: Date }): BronzeEvent {
    const event: BronzeEvent = {
      id: this.nextEventId('evt'),
      userId: SEED_USER_ID,
      ts: partial.ts ?? new Date(),
      source: partial.source,
      kind: partial.kind,
      artifactId: partial.artifactId,
      conceptId: partial.conceptId,
      evidence: partial.evidence,
      payload: partial.payload,
      idemKey: partial.idemKey,
    };
    this.events = [...this.events, event].sort((a, b) => toDate(a.ts).getTime() - toDate(b.ts).getTime());
    this.recomputeConceptStates();
    this.emit({ table: 'events', eventType: 'INSERT', record: event });
    this.persist();
    return event;
  }

  private emit(p: RealtimePayload): void {
    for (const l of this.listeners) l(p);
  }

  // --------------------------------------------------------------- reads
  today(): string {
    return todayKey();
  }

  async snapshot(): Promise<CorpusSnapshot> {
    await this.ready;
    const day = this.today();
    const health: PortHealth = {
      bronzeEvents: this.events.length,
      silverArtifacts: this.artifacts.length,
      goldConcepts: this.concepts.length,
      failed: this.events.filter((e) => (e.payload as Record<string, unknown> | null)?.['exitCode'] !== undefined && Number((e.payload as Record<string, unknown>)['exitCode']) > 0).length,
      mode: 'demo',
      lastSync: nowIso(),
    };
    return {
      concepts: this.concepts,
      artifacts: this.artifacts,
      events: this.events,
      conceptStates: this.conceptStates,
      conceptLinks: this.conceptLinks,
      stickies: this.computeDeskStickies(day),
      dayKey: day,
      tz: TZ,
      health,
    };
  }

  async getDayMindmap(day?: string): Promise<DayMindmapProjection> {
    await this.ready;
    return getDayMindmap(this.events, this.artifacts, this.concepts, this.conceptStates, day ?? this.today(), TZ);
  }

  async getConceptStateAsOf(conceptId: string, asOf: Date | string | number): Promise<ConceptState> {
    await this.ready;
    return getConceptStateAsOf(this.events, conceptId, toDate(asOf).getTime(), decay);
  }

  async projectFreshness(conceptId: string, offsetDays: number): Promise<{ R: number; band: ConceptState['band'] }> {
    await this.ready;
    const state = await this.getConceptStateAsOf(conceptId, Date.now());
    return projectFreshness(state, offsetDays, decay);
  }

  async dailySheet(day?: string): Promise<DailySheet> {
    await this.ready;
    return computeDailySheet(this.events, this.artifacts, this.conceptStates, day ?? this.today(), TZ);
  }

  async stickies(day?: string): Promise<StickyNote[]> {
    await this.ready;
    return computeStickies(this.events, this.artifacts, this.conceptStates, day ?? this.today(), TZ, decay);
  }

  // --------------------------------------------------------------- writes
  async ingestItem(input: IngestItemInput): Promise<{ artifact: SilverArtifact | null; emitted: BronzeEvent[] }> {
    await this.ready;
    const item = this.toNormalizedItem({ ...input.item, manualConceptSlug: input.manualConceptSlug ?? input.item.manualConceptSlug });
    const snap: EngineSnapshot = { artifacts: this.artifacts, events: this.events, conceptStates: new Map(this.conceptStates.map((s) => [s.conceptId, s])) };
    const clock: Clock = { now: () => new Date() };
    const result = processIngest(snap, item, this.concepts, decay, clock);
    const beforeIds = new Set(this.artifacts.map((a) => a.id));
    const newArtifact = result.snapshot.artifacts.find((a) => !beforeIds.has(a.id)) ?? null;
    this.artifacts = result.snapshot.artifacts.map(reviveArtifact);
    this.events = result.snapshot.events.map(reviveEvent);
    // append concept event + link
    const conceptSlug = item.manualConceptSlug;
    const artifactId = newArtifact?.id ?? this.latestArtifactIdForLineage(item.lineageKey ?? deriveLineageKey(item.kind, item.originPath ?? item.title), this.artifacts);
    if (conceptSlug) {
      this.addLink(artifactId, conceptSlug, 1, 'user');
      this.events = [...this.events, {
        id: this.nextEventId('evt'), userId: SEED_USER_ID, ts: new Date(),
        source: item.source, kind: (item.evidence === 'proof' ? 'run' : 'file') as BronzeEvent['kind'], artifactId, conceptId: conceptSlug,
        evidence: item.evidence, payload: { title: item.title }, idemKey: undefined,
      }].sort((a, b) => toDate(a.ts).getTime() - toDate(b.ts).getTime());
    }
    this.recomputeConceptStates();
    this.persist();
    this.emit({ table: 'events', eventType: 'INSERT', record: result.emittedEvents });
    // A repeat upload of identical content is an idempotent touch, not a
    // failure. Return the resolved artifact so callers can select it instead of
    // reporting "rejected" when the engine correctly created no new version.
    const resolvedArtifact = artifactId ? this.artifacts.find((a) => a.id === artifactId) ?? null : null;
    return { artifact: resolvedArtifact, emitted: result.emittedEvents };
  }

  async closeDay(input?: CloseDayInput): Promise<CloseDayResult> {
    await this.ready;
    const day = input?.day ?? this.today();
    const sheet = computeDailySheet(this.events, this.artifacts, this.conceptStates, day, TZ);
    const dayEvents = collapseTraceEvents(this.events.filter((e) => keyFor(e.ts) === day));
    const artifactIds = [...new Set(dayEvents.map((e) => e.artifactId).filter(Boolean) as string[])];
    const conceptIds = [...new Set(dayEvents.map((e) => e.conceptId).filter(Boolean) as string[])];
    const proofCount = dayEvents.filter((e) => e.evidence === 'proof').length;
    const errorCount = dayEvents.filter((e) => Number((e.payload as Record<string, unknown> | null)?.['exitCode'] ?? 0) > 0).length;
    const borrowed = conceptIds.filter((id) => this.conceptStates.find((s) => s.conceptId === id)?.status === 'borrowed');
    const capsule = {
      title: 'From scattered traces to a recoverable thread',
      summary: `${artifactIds.length} artifact records connect ${conceptIds.length} syllabus concepts. ${proofCount} proof-bearing traces and ${errorCount} failed command${errorCount === 1 ? '' : 's'} are retained in the same immutable day ledger.`,
      next: borrowed.length ? `Revisit concept ${borrowed[0]} with a 20-second explain-back before the next lab.` : 'Warm up with one concept that is fading before opening a new topic.',
      traceCount: dayEvents.length,
      artifactCount: artifactIds.length,
      proofCount,
      errorCount,
    };
    this.closedDays.add(day);
    this.appendEvent({ source: 'manual', kind: 'capsule', evidence: 'none', payload: { day, artifactCount: artifactIds.length, conceptCount: conceptIds.length }, conceptId: undefined, artifactId: undefined });
    // add warmup sticky
    const sticky: DeskSticky = {
      id: `s${this.nextStickyId()}`, day, kind: 'todo', author: 'ai', body: `9:00 AM warmup: ${capsule.next}`,
      conceptId: borrowed[0], status: 'open', pinned: true, createdAt: nowIso(),
    };
    this.stickyNotes = [sticky, ...this.stickyNotes];
    this.persist();
    return { day, sheet, capsule, frozen: true };
  }

  private nextStickyId(): string {
    this.stickySeq += 1;
    return `${this.stickySeq}-${Date.now()}`;
  }

  async addSticky(input: AddStickyInput): Promise<DeskSticky> {
    await this.ready;
    const day = input.day ?? this.today();
    const sticky: DeskSticky = {
      id: `s${this.nextStickyId()}`,
      day,
      kind: input.kind ?? 'todo',
      author: 'user',
      body: input.body,
      conceptId: input.conceptId,
      artifactId: input.artifactId,
      status: 'open',
      pinned: true,
      createdAt: nowIso(),
    };
    this.stickyNotes = [sticky, ...this.stickyNotes];
    this.appendEvent({ source: 'manual', kind: 'sticky', evidence: 'none', conceptId: input.conceptId, artifactId: input.artifactId, payload: { stickyId: sticky.id, author: 'user' } });
    this.persist();
    this.emit({ table: 'stickies', eventType: 'INSERT', record: sticky });
    return sticky;
  }

  async updateStickyStatus(id: string, status: StickyStatus): Promise<DeskSticky | null> {
    await this.ready;
    const idx = this.stickyNotes.findIndex((s) => s.id === id);
    if (idx === -1) {
      // rule-based card: persist override
      const card = (await this.snapshot()).stickies.find((s) => s.id === id);
      if (!card) return null;
      const stored: DeskSticky = { ...card, status, pinned: false };
      this.stickyNotes = [stored, ...this.stickyNotes.filter((s) => s.id !== id)];
      this.appendEvent({ source: 'manual', kind: 'sticky', evidence: 'none', conceptId: card.conceptId, payload: { stickyId: id, stickyStatus: status } });
      this.persist();
      return stored;
    }
    const updated = { ...this.stickyNotes[idx]!, status, pinned: false };
    this.stickyNotes = this.stickyNotes.map((s) => (s.id === id ? updated : s));
    this.appendEvent({ source: 'manual', kind: 'sticky', evidence: 'none', conceptId: updated.conceptId, payload: { stickyId: id, stickyStatus: status } });
    this.persist();
    return updated;
  }

  // --------------------------------------------------------------- verify
  async generateVerifyQuestion(conceptId: string): Promise<VerifyQuestion | null> {
    await this.ready;
    const concept = this.concepts.find((c) => c.slug === conceptId);
    if (!concept) return null;
    const list = concept.seed_questions ?? [];
    if (list.length) {
      // Use the WHOLE offline MCQ bank, not just seed_questions[0]. Rotate by
      // current reinforcement count. submitVerify() re-generates before it
      // appends the verify event, so the question shown and the question graded
      // are identical.
      const state = await this.getConceptStateAsOf(conceptId, Date.now());
      const seed = list[state.reinforcements % list.length]!;
      return { conceptId, question: seed.question, choices: seed.choices, answerIndex: seed.answerIndex, explanation: seed.explanation, source: 'seed' };
    }
    return {
      conceptId,
      question: `What is the core responsibility of ${concept.title}?`,
      choices: [`Understand and apply ${concept.title} to a real task.`, 'Replace all data validation with a visual label.', 'Assume the output is correct without checking.', 'Avoid testing edge cases or failures.'],
      answerIndex: 0,
      explanation: `A useful explanation connects ${concept.title} to its inputs, transformation, constraints, and observable output.`,
      source: 'synthetic',
    };
  }

  async submitVerify(input: { conceptId: string; answerIndex: number; stillFuzzy?: boolean; artifactId?: string }): Promise<VerifyResult> {
    await this.ready;
    const q = await this.generateVerifyQuestion(input.conceptId);
    const correct = !!q && input.answerIndex === q.answerIndex && !input.stillFuzzy;
    const event = this.appendEvent({
      source: 'manual', kind: 'verify', evidence: correct ? 'proof' : 'none', conceptId: input.conceptId, artifactId: input.artifactId,
      payload: { answer: input.answerIndex, correct, stillFuzzy: !correct },
    });
    void event;
    const state = await this.getConceptStateAsOf(input.conceptId, Date.now());
    return { correct, stillFuzzy: !correct, conceptId: input.conceptId, state };
  }

  // ------------------------------------------------------- linking / proof
  async overrideConceptLink(input: { artifactId: string; conceptId: string }): Promise<ConceptLink> {
    await this.ready;
    const link: ConceptLink = { artifactId: input.artifactId, conceptId: input.conceptId, confidence: 1, method: 'user' };
    this.addLink(input.artifactId, input.conceptId, 1, 'user');
    this.appendEvent({ source: 'manual', kind: 'touch', evidence: 'none', artifactId: input.artifactId, conceptId: input.conceptId, payload: { manualConceptOverride: true } });
    this.persist();
    return link;
  }

  async markArtifactAsRun(input: { artifactId: string; note?: string }): Promise<{ ok: boolean; artifactId: string }> {
    await this.ready;
    const conceptId = this.conceptIdsForArtifact(input.artifactId)[0];
    this.appendEvent({
      source: 'manual', kind: 'run', evidence: 'proof', artifactId: input.artifactId, conceptId,
      payload: { userMarkedRun: true, notOSVerified: true, note: input.note },
    });
    this.persist();
    return { ok: true, artifactId: input.artifactId };
  }

  // --------------------------------------------------------------- MCP
  artifactEvidence(artifactId: string): Evidence {
    const evs = this.events.filter((e) => e.artifactId === artifactId);
    if (evs.some((e) => e.evidence === "proof")) return "proof";
    if (evs.some((e) => e.evidence === "claimed")) return "claimed";
    return "none";
  }

  async callMcpTool(request: MCPRequest): Promise<MCPResponse> {
    await this.ready;
    const { tool, args } = request;
    // write tools via engine dispatchWrite
    if (tool === 'corpus_log' || tool === 'corpus_sticky') {
      const res = dispatchWrite(tool as McpToolName, args, SEED_USER_ID);
      if (!res.ok) return { tool, ok: false, error: res.error };
      for (const ev of res.events) {
        this.events = [...this.events, ev].sort((a, b) => toDate(a.ts).getTime() - toDate(b.ts).getTime());
        if (tool === 'corpus_sticky') {
          const p = ev.payload as Record<string, unknown>;
          const sticky: DeskSticky = {
            id: `s${this.nextStickyId()}`, day: this.today(), kind: /error|exception|failed|cannot resolve/i.test(String(p['body'] ?? '')) ? 'stuck' : 'todo', author: 'ai', body: String(p['body'] ?? ''), conceptId: ev.conceptId, artifactId: ev.artifactId, status: 'open', pinned: true, createdAt: nowIso(),
          };
          this.stickyNotes = [sticky, ...this.stickyNotes];
          this.emit({ table: 'stickies', eventType: 'INSERT', record: sticky });
        }
      }
      this.recomputeConceptStates();
      this.persist();
      return { tool, ok: true, result: { appended: true, events: res.events.length } };
    }

    const check = dispatch(tool, args ?? {});
    if (!check.ok) return { tool, ok: false, error: check.error };

    const snap = await this.snapshot();
    const parsed = check.parsed as Record<string, unknown>;
    let data: unknown;
    switch (tool) {
      case 'corpus_today': {
        const day = (parsed['day'] as string) ?? this.today();
        data = { day, mindmap: await this.getDayMindmap(day), sheet: await this.dailySheet(day), health: snap.health };
        break;
      }
      case 'corpus_search': {
        const q = String(parsed['query'] ?? '').toLowerCase();
        const kind = parsed['kind'] as string | undefined;
        const limit = (parsed['limit'] as number) ?? 20;
        data = snap.artifacts
          .filter((a) => !kind || a.kind === kind)
          .filter((a) => `${a.title} ${a.excerpt} ${a.originPath}`.toLowerCase().includes(q))
          .slice(0, limit)
          .map((a) => ({ id: a.id, title: a.title, kind: a.kind, lineageKey: a.lineageKey, version: a.version, evidence: this.artifactEvidence(a.id) }));
        break;
      }
      case 'corpus_concept': {
        const slug = String(parsed['slug'] ?? '');
        const state = await this.getConceptStateAsOf(slug, (parsed['asOf'] as string) ?? Date.now());
        data = { concept: snap.concepts.find((c) => c.slug === slug) ?? null, state, artifacts: snap.artifacts.filter((a) => this.conceptIdsForArtifact(a.id).includes(slug)).map((a) => ({ id: a.id, title: a.title })) };
        break;
      }
      case 'corpus_stuck': {
        data = snap.events.filter((e) => Number((e.payload as Record<string, unknown> | null)?.['exitCode'] ?? 0) > 0 || (e.payload as Record<string, unknown> | null)?.['errorSignature']).slice(-((parsed['limit'] as number) ?? 20));
        break;
      }
      default:
        data = {};
    }
    const result = wrapUntrusted(data);
    const safe = assertSafeResponse(tool as McpToolName, result);
    if (!safe.safe) return { tool, ok: false, error: safe.error };
    return { tool, ok: true, result };
  }

  async listMcpTokens(): Promise<McpToken[]> {
    return []; // DemoPort: no real tokens generated
  }

  async createMcpToken(input: { name?: string; scopes?: string[] }): Promise<CreatedMcpToken> {
    // honest: local demo bridge generates NO real token
    const id = `demo-${Date.now()}`;
    return { id, name: input.name ?? null, scopes: input.scopes ?? ['read'], createdAt: nowIso(), lastUsedAt: null, revokedAt: null, token: `demo-not-a-real-token-${id}` };
  }

  async revokeMcpToken(id: string): Promise<{ ok: boolean; id: string }> {
    return { ok: true, id };
  }

  async exportContextPack(input?: { day?: string; conceptSlug?: string }): Promise<ContextPack> {
    const snap = await this.snapshot();
    const day = input?.day ?? snap.dayKey;
    const linkByArtifact = new Map(snap.conceptLinks.map((l) => [l.artifactId, l.conceptId]));
    return {
      generatedAt: nowIso(),
      day,
      conceptSlug: input?.conceptSlug,
      tools: CANONICAL_MCP_TOOLS,
      untrusted_user_content: true,
      concepts: snap.conceptStates.map((s) => ({ slug: s.conceptId, title: snap.concepts.find((c) => c.slug === s.conceptId)?.title ?? s.conceptId, status: s.status, band: s.band })),
      artifacts: snap.artifacts.map((a) => ({ id: a.id, title: a.title, kind: a.kind, lineageKey: a.lineageKey, version: a.version, evidence: this.artifactEvidence(a.id), conceptId: linkByArtifact.get(a.id) })),
      events: snap.events,
      stickies: snap.stickies,
    };
  }

  subscribeRealtime(cb: (payload: RealtimePayload) => void): RealtimeUnsubscribe {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async resetSandbox(): Promise<void> {
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
    this.events = [];
    this.artifacts = [];
    this.conceptStates = [];
    this.conceptLinks = [];
    this.stickyNotes = [];
    this.closedDays.clear();
    this.eventSeq = 0;
    this.stickySeq = 0;
    await this.buildSeed();
    this.emit({ table: 'events', eventType: 'INSERT', record: { reset: true } });
  }
}

export const SEED_TZ_EXPORT = SEED_TZ;
export const SEED_USER_ID_EXPORT = SEED_USER_ID;
export const SEED_CONCEPT_COUNT_EXPORT = SEED_CONCEPT_COUNT;

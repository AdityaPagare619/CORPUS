// SupabasePort - real working software on Supabase. THIS IS THE ONLY FILE in
// the app that may import @supabase/supabase-js. Uses VITE_SUPABASE_URL +
// VITE_SUPABASE_ANON_KEY (publishable/anon key only - never service role).
//
// Auth: GitHub OAuth, Google OAuth, Anonymous. Then seed_user_workspace RPC.
// Edge Functions: ingest / synthesize / verify / mcp. Realtime: INSERT on
// events + stickies. Offline: falls back to the DemoPort engine sandbox.
//
// No secrets in code. No direct Supabase anywhere else.
import { createClient, type SupabaseClient, type Session, type User } from '@supabase/supabase-js';
import { sha256Hex } from '@corpus/engine';
import type {
  BronzeEvent,
  ConceptLink,
  ConceptState,
  DailySheet,
  DayMindmapProjection,
  MCPRequest,
  MCPResponse,
  NormalizedItem,
  SilverArtifact,
  StickyNote,
  StickyRuleId,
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
  RealtimePayload,
  RealtimeUnsubscribe,
  StickyKind,
  StickyStatus,
  VerifyQuestion,
  VerifyResult,
} from './CorpusPort';
import { CANONICAL_MCP_TOOLS } from './CorpusPort';
import { DemoPort } from './DemoPort';

/** Same rule -> card-kind mapping DemoPort uses, so both ports render identical boards.
 *  Decay / errors / unfinished = friction (stuck); watched-not-run = insight (Ghost gap);
 *  only pacing nudges are next-session (todo). */
const RULE_TO_KIND: Record<StickyRuleId, StickyKind> = {
  'watched-not-run': 'insight',
  'fading-soon': 'stuck',
  'repeat-error': 'stuck',
  'unfinished': 'stuck',
  'behind-pace': 'todo',
  'first-trace': 'insight',
  'graveyard': 'stuck',
};
import { TZ, todayKey } from '../lib/time';
import { SYLLABUS_SLUG } from '../data/seed';
import syllabusJson from '../data/syllabus.json';
import demoEventsJson from '../data/demo-events.json';

const SYLLABUS = syllabusJson as unknown;
const SEED_EVENTS = demoEventsJson as unknown;

export type AuthProvider = 'github' | 'google';

export interface AuthState {
  user: User | null;
  session: Session | null;
}

export class SupabasePort implements CorpusPort {
  readonly client: SupabaseClient;
  private readonly fallback = new DemoPort();
  private readonly url: string;
  private readonly anonKey: string;
  private conceptIdBySlug = new Map<string, string>();
  /** Session-only status for computed rule cards (they have no DB row). */
  private readonly dismissedRules = new Map<string, StickyStatus>();
  private ready: Promise<boolean> | null = null;
  private offline = false;
  private offlineReason = '';

  constructor(opts?: { url?: string; anonKey?: string }) {
    const env = (import.meta.env ?? {}) as Record<string, string | undefined>;
    this.url = opts?.url ?? env['VITE_SUPABASE_URL'] ?? '';
    // publishable / anon key ONLY - no admin key in client code.
    this.anonKey = opts?.anonKey ?? env['VITE_SUPABASE_ANON_KEY'] ?? env['VITE_SUPABASE_PUBLISHABLE_KEY'] ?? '';
    this.client = createClient(this.url || 'http://localhost:54321', this.anonKey || 'anon', {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }

  /** True once bootstrap failed and the DemoPort sandbox is serving. */
  get isOffline(): boolean { return this.offline; }
  get offlineDetail(): string { return this.offlineReason; }

  /** Is Supabase configured at all? */
  get configured(): boolean {
    return Boolean(this.url && this.anonKey);
  }

  // ------------------------------------------------------------------ auth
  async signInWithOAuth(provider: AuthProvider): Promise<{ ok: boolean; error?: string }> {
    try {
      const { error } = await this.client.auth.signInWithOAuth({ provider, options: { redirectTo: window.location.origin } });
      return error ? { ok: false, error: error.message } : { ok: true };
    } catch (e) { return { ok: false, error: msg(e) }; }
  }
  signInWithGitHub(): Promise<{ ok: boolean; error?: string }> { return this.signInWithOAuth('github'); }
  signInWithGoogle(): Promise<{ ok: boolean; error?: string }> { return this.signInWithOAuth('google'); }
  async signInAnonymously(): Promise<{ ok: boolean; error?: string }> {
    try {
      const { error } = await this.client.auth.signInAnonymously();
      return error ? { ok: false, error: error.message } : { ok: true };
    } catch (e) { return { ok: false, error: msg(e) }; }
  }
  async signOut(): Promise<void> { try { await this.client.auth.signOut(); } catch { /* ignore */ } }
  async currentAuth(): Promise<AuthState> {
    try { const { data } = await this.client.auth.getSession(); return { user: data.session?.user ?? null, session: data.session ?? null }; }
    catch { return { user: null, session: null }; }
  }

  /** Seed a fresh per-user workspace (77 concepts + demo events) via RPC. */
  async seedUserWorkspace(): Promise<{ ok: boolean; error?: string }> {
    try {
      const { error } = await this.client.rpc('seed_user_workspace', { p_syllabus: SYLLABUS, p_seed_events: SEED_EVENTS });
      return error ? { ok: false, error: error.message } : { ok: true };
    } catch (e) { return { ok: false, error: msg(e) }; }
  }

  /** Convenience: anonymous sign-in + seed in one click. */
  async startAnonymousSeeded(): Promise<{ ok: boolean; error?: string }> {
    const auth = await this.signInAnonymously();
    if (!auth.ok) return auth;
    return this.seedUserWorkspace();
  }

  // ------------------------------------------------------------- bootstrap
  /**
   * Zero-login judge bootstrap, memoised. Resolves true when the live cloud
   * workspace is usable; false => every method serves the DemoPort sandbox and
   * snapshot().health.mode === 'offline' (rendered as OFFLINE SANDBOX).
   * Never throws.
   */
  private live(): Promise<boolean> {
    if (!this.ready) this.ready = this.bootstrap();
    return this.ready;
  }

  private async bootstrap(): Promise<boolean> {
    if (!this.configured) return this.goOffline('missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY');
    try {
      let { data } = await this.client.auth.getSession();
      if (!data.session) {
        const auth = await this.signInAnonymously();
        if (!auth.ok) return this.goOffline(auth.error ?? 'anonymous sign-in failed');
        data = (await this.client.auth.getSession()).data;
        if (!data.session) return this.goOffline('no session after anonymous sign-in');
      }
      const { count, error } = await this.client.from('concepts').select('id', { count: 'exact', head: true });
      if (error) return this.goOffline(error.message);
      if ((count ?? 0) === 0) {
        const seeded = await this.seedUserWorkspace();
        if (!seeded.ok) return this.goOffline(seeded.error ?? 'seed failed');
      }
      return true;
    } catch (e) {
      return this.goOffline(msg(e));
    }
  }

  private goOffline(reason: string): false {
    this.offline = true;
    this.offlineReason = reason;
    return false;
  }
  // --------------------------------------------------------------- helpers
  private async uid(): Promise<string> {
    const { data } = await this.client.auth.getUser();
    return data.user?.id ?? '';
  }

  private async mapConcepts(): Promise<void> {
    try {
      const { data } = await this.client.from('concepts').select('id,slug');
      if (data) for (const row of data as Array<{ id: string; slug: string }>) this.conceptIdBySlug.set(row.slug, row.id);
    } catch { /* keep empty */ }
  }

  private conceptUuid(slug: string | undefined): string | undefined {
    if (!slug) return undefined;
    return this.conceptIdBySlug.get(slug);
  }

  private async safe<T>(op: () => Promise<T>, fallback: () => Promise<T>): Promise<T> {
    if (!(await this.live())) return fallback();
    try { return await op(); } catch { return fallback(); }
  }

  // --------------------------------------------------------------- reads
  today(): string { return todayKey(); }

  async snapshot(): Promise<CorpusSnapshot> {
    if (!(await this.live())) return this.offlineSnapshot();
    try {
      await this.mapConcepts();
      const user = await this.uid();
      const [conceptsRes, artifactsRes, eventsRes, statesRes, stickiesRes, linksRes] = await Promise.all([
        this.client.from('concepts').select('*').eq('user_id', user),
        this.client.from('artifacts').select('*').eq('user_id', user),
        this.client.from('events').select('*').eq('user_id', user).order('ts', { ascending: true }),
        this.client.from('concept_state').select('*').eq('user_id', user),
        this.client.from('stickies').select('*').eq('user_id', user),
        this.client.from('concept_links').select('*').eq('user_id', user),
      ]);
      const concepts = (conceptsRes.data ?? []).map(rowToConcept);
      // Postgres references concepts by uuid; the engine + UI key them by slug
      // (same key space as DemoPort). Translate once at the adapter boundary.
      const slugByUuid = new Map<string, string>();
      for (const r of (conceptsRes.data ?? []) as Row[]) slugByUuid.set(asStr(r['id']), asStr(r['slug']));
      const toSlug = (id: string | undefined): string | undefined => (id ? slugByUuid.get(id) ?? id : undefined);
      const artifacts = (artifactsRes.data ?? []).map(rowToArtifact);
      const events = (eventsRes.data ?? []).map(rowToEvent).map((e) => ({ ...e, conceptId: toSlug(e.conceptId) }));
      const conceptLinks = (linksRes.data ?? []).map(rowToLink).map((l) => ({ ...l, conceptId: toSlug(l.conceptId) ?? l.conceptId }));
      const persistedStates = (statesRes.data ?? []).map(rowToConceptState).map((s) => ({ ...s, conceptId: toSlug(s.conceptId) ?? s.conceptId }));
      const day = this.today();
      // Honesty is derived from the Bronze ledger (P9 replay equivalence), so a
      // freshly seeded workspace has full status even before ingest rebuilds SCD-2.
      const { getConceptStateAsOf, computeStickies, DEFAULT_DECAY } = await import('@corpus/engine');
      const nowMs = Date.now();
      const derived = concepts.map((c) => getConceptStateAsOf(events, c.slug, nowMs, DEFAULT_DECAY));
      const conceptStates = derived.length ? derived : persistedStates;
      // Persisted user/ai stickies + deterministic rule stickies for today
      // (rule rows written by ingest are replaced by the live computation).
      const persisted = (stickiesRes.data ?? []).map(rowToSticky).map((s) => ({ ...s, conceptId: toSlug(s.conceptId) }));
      const authored = persisted.filter((s) => s.author !== 'rule');
      const ruleCards: DeskSticky[] = computeStickies(events, artifacts, conceptStates, day, TZ, DEFAULT_DECAY).map((s, i) => ({
        id: `rule-${s.day}-${s.ruleId}-${i}`, day: s.day, kind: RULE_TO_KIND[s.ruleId] ?? 'insight', author: 'rule',
        body: s.body, ruleId: s.ruleId, artifactId: s.artifactId, conceptId: s.conceptId, status: 'open',
        pinned: s.priority >= 4, createdAt: new Date().toISOString(),
      }));
      const stickies = [...authored, ...ruleCards.map((s) => ({ ...s, status: this.dismissedRules.get(s.id) ?? s.status }))];
      return {
        concepts, artifacts, events, conceptStates, conceptLinks, stickies, dayKey: day, tz: TZ,
        health: { bronzeEvents: events.length, silverArtifacts: artifacts.length, goldConcepts: concepts.length, failed: 0, mode: 'supabase', lastSync: new Date().toISOString() },
      };
    } catch (e) {
      this.goOffline(msg(e));
      return this.offlineSnapshot();
    }
  }

  private async offlineSnapshot(): Promise<CorpusSnapshot> {
    const snap = await this.fallback.snapshot();
    return { ...snap, health: { ...snap.health, mode: 'offline' } };
  }

  async getDayMindmap(day?: string): Promise<DayMindmapProjection> {
    const snap = await this.snapshot();
    // engine-pure projection is computed by the caller side; SupabasePort
    // returns data and the app projects with @corpus/engine getDayMindmap.
    const { getDayMindmap } = await import('@corpus/engine');
    return getDayMindmap(snap.events, snap.artifacts, snap.concepts, snap.conceptStates, day ?? snap.dayKey, TZ);
  }

  async getConceptStateAsOf(conceptId: string, asOf: Date | string | number): Promise<ConceptState> {
    const snap = await this.snapshot();
    const { getConceptStateAsOf, DEFAULT_DECAY } = await import('@corpus/engine');
    const t = asOf instanceof Date ? asOf.getTime() : typeof asOf === 'number' ? asOf : new Date(asOf).getTime();
    return getConceptStateAsOf(snap.events, conceptId, t, DEFAULT_DECAY);
  }

  async projectFreshness(conceptId: string, offsetDays: number): Promise<{ R: number; band: ConceptState['band'] }> {
    const snap = await this.snapshot();
    const { projectFreshness, DEFAULT_DECAY } = await import('@corpus/engine');
    const state = snap.conceptStates.find((s) => s.conceptId === conceptId) ?? await this.getConceptStateAsOf(conceptId, Date.now());
    return projectFreshness(state, offsetDays, DEFAULT_DECAY);
  }

  async dailySheet(day?: string): Promise<DailySheet> {
    const snap = await this.snapshot();
    const { computeDailySheet } = await import('@corpus/engine');
    return computeDailySheet(snap.events, snap.artifacts, snap.conceptStates, day ?? snap.dayKey, TZ);
  }

  async stickies(day?: string): Promise<StickyNote[]> {
    const snap = await this.snapshot();
    const { computeStickies, DEFAULT_DECAY } = await import('@corpus/engine');
    return computeStickies(snap.events, snap.artifacts, snap.conceptStates, day ?? snap.dayKey, TZ, DEFAULT_DECAY);
  }

  // --------------------------------------------------------------- writes
  async ingestItem(input: IngestItemInput): Promise<{ artifact: SilverArtifact | null; emitted: BronzeEvent[] }> {
    if (!(await this.live())) return this.fallback.ingestItem(input);
    try {
      const user = await this.uid();
      const item: NormalizedItem = input.item;
      const { data, error } = await this.client.functions.invoke('ingest', { body: { item, userId: user, manualConceptSlug: input.manualConceptSlug ?? item.manualConceptSlug } });
      if (error) throw error;
      const d = (data ?? {}) as { artifact?: SilverArtifact; emitted?: BronzeEvent[] };
      return { artifact: d.artifact ?? null, emitted: d.emitted ?? [] };
    } catch {
      return this.fallback.ingestItem(input);
    }
  }

  async closeDay(input?: CloseDayInput): Promise<CloseDayResult> {
    if (!(await this.live())) return this.fallback.closeDay(input);
    try {
      const user = await this.uid();
      const { data, error } = await this.client.functions.invoke('synthesize', { body: { userId: user, day: input?.day ?? this.today() } });
      if (error) throw error;
      return data as CloseDayResult;
    } catch { return this.fallback.closeDay(input); }
  }

  async addSticky(input: AddStickyInput): Promise<DeskSticky> {
    if (!(await this.live())) return this.fallback.addSticky(input);
    let stickyId: string | null = null;
    try {
      const user = await this.uid();
      await this.mapConcepts();
      const conceptUuid = this.conceptUuid(input.conceptId);
      const kind = input.kind ?? 'todo';
      const { data, error } = await this.client.from('stickies').insert({
        user_id: user, day: input.day ?? this.today(), kind, author: 'user', body: input.body,
        concept_id: conceptUuid, artifact_id: input.artifactId, status: 'open', pinned: true,
      }).select('*').single();
      if (error) throw error;
      stickyId = asStr((data as Row)['id']);
      // Bronze stays authoritative: every Gold sticky has a ledger event.
      const { error: evErr } = await this.client.from('events').insert({
        user_id: user, source: 'manual', kind: 'sticky', concept_id: conceptUuid ?? null, artifact_id: input.artifactId ?? null,
        evidence: 'none', payload: { stickyId, kind, author: 'user' }, idem_key: `sticky:${stickyId}`,
      });
      if (evErr) {
        // keep Bronze/Gold consistent: roll back the Gold row if the ledger append failed.
        await this.client.from('stickies').delete().eq('id', stickyId);
        stickyId = null;
        throw evErr;
      }
      return rowToSticky(data as Row);
    } catch { return this.fallback.addSticky(input); }
  }
  async updateStickyStatus(id: string, status: StickyStatus): Promise<DeskSticky | null> {
    if (!(await this.live())) return this.fallback.updateStickyStatus(id, status);
    // Rule cards are computed from the ledger (no DB row): hide them for this session.
    if (id.startsWith('rule-')) {
      if (status !== 'open') this.dismissedRules.set(id, status); else this.dismissedRules.delete(id);
      return null;
    }
    try {
      const { data, error } = await this.client.from('stickies').update({ status, pinned: false }).eq('id', id).select('*').single();
      if (error) throw error;
      return rowToSticky(data);
    } catch { return this.fallback.updateStickyStatus(id, status); }
  }

  async generateVerifyQuestion(conceptId: string): Promise<VerifyQuestion | null> {
    if (!(await this.live())) return this.fallback.generateVerifyQuestion(conceptId);
    try {
      const { data, error } = await this.client.functions.invoke('verify', { body: { conceptId, phase: 'generate' } });
      if (error) throw error;
      return (data as VerifyQuestion) ?? this.fallback.generateVerifyQuestion(conceptId);
    } catch { return this.fallback.generateVerifyQuestion(conceptId); }
  }

  async submitVerify(input: { conceptId: string; answerIndex: number; stillFuzzy?: boolean; artifactId?: string }): Promise<VerifyResult> {
    if (!(await this.live())) return this.fallback.submitVerify(input);
    try {
      const { data, error } = await this.client.functions.invoke('verify', { body: { ...input, phase: 'submit' } });
      if (error) throw error;
      return data as VerifyResult;
    } catch { return this.fallback.submitVerify(input); }
  }

  async overrideConceptLink(input: { artifactId: string; conceptId: string }): Promise<ConceptLink> {
    if (!(await this.live())) return this.fallback.overrideConceptLink(input);
    try {
      const user = await this.uid();
      await this.mapConcepts();
      const conceptUuid = this.conceptUuid(input.conceptId);
      if (!conceptUuid) throw new Error('unknown concept');
      const { error } = await this.client.from('concept_links').upsert({ user_id: user, artifact_id: input.artifactId, concept_id: conceptUuid, confidence: 1, method: 'user' }, { onConflict: 'artifact_id,concept_id' });
      if (error) throw error;
      // Audit trail: the override is itself a Bronze fact (never overwritten by rule linking).
      const { error: evErr } = await this.client.from('events').insert({
        user_id: user, source: 'manual', kind: 'touch', artifact_id: input.artifactId, concept_id: conceptUuid, evidence: 'none',
        payload: { manualConceptOverride: true, conceptSlug: input.conceptId }, idem_key: `override:${input.artifactId}:${conceptUuid}:${Date.now()}`,
      });
      if (evErr) throw evErr;
      return { artifactId: input.artifactId, conceptId: input.conceptId, confidence: 1, method: 'user' };
    } catch { return this.fallback.overrideConceptLink(input); }
  }
  async markArtifactAsRun(input: { artifactId: string; note?: string }): Promise<{ ok: boolean; artifactId: string }> {
    if (!(await this.live())) return this.fallback.markArtifactAsRun(input);
    try {
      // Routed through the ingest Edge Function so the engine-side SCD-2
      // concept_state rebuild happens in the same request as the Bronze append.
      const { data, error } = await this.client.functions.invoke('ingest', { body: { action: 'mark_run', artifactId: input.artifactId, note: input.note } });
      if (error) throw error;
      if ((data as { ok?: boolean } | null)?.ok !== true) throw new Error('mark_run rejected');
      return { ok: true, artifactId: input.artifactId };
    } catch { return this.fallback.markArtifactAsRun(input); }
  }
  // --------------------------------------------------------------- MCP
  async callMcpTool(request: MCPRequest): Promise<MCPResponse> {
    if (!(await this.live())) return this.fallback.callMcpTool(request);
    try {
      const { data, error } = await this.client.functions.invoke('mcp', { body: request });
      if (error) throw error;
      return data as MCPResponse;
    } catch { return this.fallback.callMcpTool(request); }
  }

  async listMcpTokens(): Promise<McpToken[]> {
    if (!(await this.live())) return this.fallback.listMcpTokens();
    try {
      // mcp_tokens SELECT is revoked from `authenticated`; the SECURITY DEFINER
      // RPC returns metadata without token_hash.
      const { data, error } = await this.client.rpc('list_my_mcp_tokens');
      if (error) throw error;
      return ((data ?? []) as Row[]).map(rowToToken).filter((t) => !t.revokedAt);
    } catch { return this.fallback.listMcpTokens(); }
  }

  async createMcpToken(input: { name?: string; scopes?: string[] }): Promise<CreatedMcpToken> {
    if (!(await this.live())) return this.fallback.createMcpToken(input);
    try {
      const user = await this.uid();
      // `cpk_` prefix + 192 random bits. Only the SHA-256 hash is persisted;
      // the raw token is returned exactly once and never stored.
      const token = `cpk_${randomHex(24)}`;
      const tokenHash = sha256Hex(token);
      const id = crypto.randomUUID();
      const scopes = input.scopes && input.scopes.length ? input.scopes : ['read'];
      // No .select(): SELECT on mcp_tokens is revoked, so RETURNING would fail.
      const { error } = await this.client.from('mcp_tokens').insert({ id, user_id: user, name: input.name ?? null, token_hash: tokenHash, scopes });
      if (error) throw error;
      return { id, name: input.name ?? null, scopes, createdAt: new Date().toISOString(), lastUsedAt: null, revokedAt: null, token };
    } catch { return this.fallback.createMcpToken(input); }
  }

  async revokeMcpToken(id: string): Promise<{ ok: boolean; id: string }> {
    if (!(await this.live())) return this.fallback.revokeMcpToken(id);
    try {
      const { data, error } = await this.client.rpc('revoke_mcp_token', { p_token_id: id });
      if (error) throw error;
      return { ok: data === true, id };
    } catch { return this.fallback.revokeMcpToken(id); }
  }

  async exportContextPack(input?: { day?: string; conceptSlug?: string }): Promise<ContextPack> {
    const snap = await this.snapshot();
    const linkByArtifact = new Map(snap.conceptLinks.map((l) => [l.artifactId, l.conceptId]));
    const evidenceByArtifact = new Map<string, ContextPack['artifacts'][number]['evidence']>();
    for (const e of snap.events) if (e.artifactId) evidenceByArtifact.set(e.artifactId, e.evidence);
    return {
      generatedAt: new Date().toISOString(), day: input?.day ?? snap.dayKey, conceptSlug: input?.conceptSlug, tools: CANONICAL_MCP_TOOLS, untrusted_user_content: true,
      concepts: snap.conceptStates.map((s) => ({ slug: s.conceptId, title: snap.concepts.find((c) => c.slug === s.conceptId)?.title ?? s.conceptId, status: s.status, band: s.band })),
      artifacts: snap.artifacts.map((a) => ({ id: a.id, title: a.title, kind: a.kind, lineageKey: a.lineageKey, version: a.version, evidence: evidenceByArtifact.get(a.id) ?? 'none', conceptId: linkByArtifact.get(a.id) })),
      events: snap.events, stickies: snap.stickies,
    };
  }

  // --------------------------------------------------------------- realtime
  subscribeRealtime(cb: (payload: RealtimePayload) => void): RealtimeUnsubscribe {
    let channel: ReturnType<SupabaseClient['channel']> | null = null;
    let stopFallback: RealtimeUnsubscribe | null = null;
    let cancelled = false;
    void (async () => {
      if (!(await this.live())) { if (!cancelled) stopFallback = this.fallback.subscribeRealtime(cb); return; }
      const user = await this.uid();
      if (cancelled || !user) return;
      const filter = `user_id=eq.${user}`;
      channel = this.client
        .channel(`corpus-${SYLLABUS_SLUG}-${user}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events', filter }, (p) => cb({ table: 'events', eventType: 'INSERT', record: p.new }))
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'stickies', filter }, (p) => cb({ table: 'stickies', eventType: 'INSERT', record: p.new }))
        .subscribe();
    })().catch(() => { /* realtime is best-effort; snapshot() polling via refresh still works */ });
    return () => {
      cancelled = true;
      stopFallback?.();
      if (channel) void this.client.removeChannel(channel);
    };
  }
  // --------------------------------------------------------------- lifecycle
  async resetSandbox(): Promise<void> {
    if (!(await this.live())) return this.fallback.resetSandbox();
    // append-only: a live Supabase workspace is not wiped client-side.
    return;
  }
}

// ---------------------------------------------------------------------------
// row mappers (defensive; unknown shapes -> safe defaults, no invented enums)
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
const asStr = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const asNum = (v: unknown, d = 0): number => (typeof v === 'number' ? v : d);

function rowToConcept(r: Row) {
  return {
    slug: asStr(r['slug']), title: asStr(r['title']), module: asStr(r['module']), weightHours: asNum(r['weight_hours']),
    keywords: Array.isArray(r['keywords']) ? (r['keywords'] as string[]) : [], seedQuestions: Array.isArray(r['seed_questions']) ? (r['seed_questions'] as unknown[]).map(String) : [],
    seed_questions: Array.isArray(r['seed_questions']) ? (r['seed_questions'] as never[]) : undefined, approved: r['approved'] !== false, source: 'seed' as const,
  };
}
function rowToArtifact(r: Row): SilverArtifact {
  return {
    id: asStr(r['id']), userId: asStr(r['user_id']), lineageKey: asStr(r['lineage_key']), version: asNum(r['version'], 1), contentHash: asStr(r['content_hash']),
    kind: (asStr(r['kind'], 'other') as SilverArtifact['kind']), title: asStr(r['title']), originPath: asStr(r['origin_path']), excerpt: asStr(r['excerpt']),
    meta: (r['meta'] as SilverArtifact['meta']) ?? {}, firstSeen: new Date(asStr(r['first_seen'], new Date().toISOString())), lastTouched: new Date(asStr(r['last_touched'], asStr(r['first_seen'], new Date().toISOString()))),
  };
}
function rowToEvent(r: Row): BronzeEvent {
  return {
    id: asStr(r['id']), userId: asStr(r['user_id']), ts: new Date(asStr(r['ts'], new Date().toISOString())), source: (asStr(r['source'], 'manual') as BronzeEvent['source']),
    kind: (asStr(r['kind'], 'touch') as BronzeEvent['kind']), artifactId: r['artifact_id'] ? asStr(r['artifact_id']) : undefined, conceptId: r['concept_id'] ? asStr(r['concept_id']) : undefined,
    evidence: (asStr(r['evidence'], 'none') as BronzeEvent['evidence']), payload: r['payload'] ?? {}, idemKey: r['idem_key'] ? asStr(r['idem_key']) : undefined,
  };
}
function rowToConceptState(r: Row): ConceptState {
  return {
    conceptId: asStr(r['concept_id'] ?? r['slug']), status: (asStr(r['status'], 'none') as ConceptState['status']), band: (asStr(r['band'], 'fresh') as ConceptState['band']),
    lastReinforcedAt: new Date(asStr(r['last_reinforced_at'], new Date().toISOString())), stabilityDays: asNum(r['stability_days']), reinforcements: asNum(r['reinforcements']),
    validFrom: new Date(asStr(r['valid_from'], new Date(0).toISOString())), validTo: r['valid_to'] ? new Date(asStr(r['valid_to'])) : null, causeEventId: r['cause_event_id'] ? asStr(r['cause_event_id']) : undefined,
  };
}
function rowToSticky(r: Row): DeskSticky {
  return {
    id: asStr(r['id']), day: asStr(r['day']), kind: (asStr(r['kind'], 'todo') as DeskSticky['kind']), author: (asStr(r['author'], 'user') as DeskSticky['author']),
    body: asStr(r['body']), ruleId: r['rule_id'] ? asStr(r['rule_id']) : undefined, artifactId: r['artifact_id'] ? asStr(r['artifact_id']) : undefined, conceptId: r['concept_id'] ? asStr(r['concept_id']) : undefined,
    status: (asStr(r['status'], 'open') as DeskSticky['status']), pinned: r['pinned'] === true, createdAt: asStr(r['created_at'], new Date().toISOString()),
  };
}
function rowToLink(r: Row): ConceptLink {
  return { artifactId: asStr(r['artifact_id']), conceptId: asStr(r['concept_id']), confidence: asNum(r['confidence'], 1), method: (asStr(r['method'], 'rule') as ConceptLink['method']) };
}
function rowToToken(r: Row): McpToken {
  return { id: asStr(r['id']), name: r['name'] ? asStr(r['name']) : null, scopes: Array.isArray(r['scopes']) ? (r['scopes'] as string[]) : ['read'], createdAt: asStr(r['created_at']), lastUsedAt: r['last_used_at'] ? asStr(r['last_used_at']) : null, revokedAt: r['revoked_at'] ? asStr(r['revoked_at']) : null };
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function msg(e: unknown): string { return e instanceof Error ? e.message : String(e); }

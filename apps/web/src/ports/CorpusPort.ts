// CorpusPort - the strict adapter boundary between the CORPUS UI and any
// backend. The UI talks ONLY to this interface; it never imports @supabase,
// never runs engine internals for truth, and never invents enums.
//
// Two implementations ship:
//   - DemoPort: hybrid simulation backed by the REAL pure engine + seeds.
//   - SupabasePort: real working software backed by Supabase (auth, Postgres,
//     Edge Functions, Realtime) with offline DemoPort fallback.
//
// No method deletes anything. Bronze is append-only; Gold is rebuildable.

import type {
  BronzeEvent,
  ConceptLink,
  ConceptNode,
  ConceptState,
  DailySheet,
  DayMindmapProjection,
  Evidence,
  McpToolName,
  MCPRequest,
  MCPResponse,
  NormalizedItem,
  SilverArtifact,
  Source,
  Status,
  StickyNote,
  Band,
} from '@corpus/contracts';

// ---------------------------------------------------------------------------
// Re-exports so surfaces import contracts through the boundary.
// ---------------------------------------------------------------------------
export type {
  BronzeEvent,
  ConceptLink,
  ConceptNode,
  ConceptState,
  DailySheet,
  DayMindmapProjection,
  Evidence,
  McpToolName,
  MCPRequest,
  MCPResponse,
  NormalizedItem,
  SilverArtifact,
  Source,
  Status,
  StickyNote,
  Band,
};

// ---------------------------------------------------------------------------
// Canonical six MCP tools (no old names, no delete/update).
// ---------------------------------------------------------------------------
export const CANONICAL_MCP_TOOLS = [
  'corpus_today',
  'corpus_search',
  'corpus_concept',
  'corpus_stuck',
  'corpus_log',
  'corpus_sticky',
] as const satisfies readonly McpToolName[];

// ---------------------------------------------------------------------------
// App-level sticky (persistence shape from the stickies table + contracts
// rule ids). Status/author/kind mirror the real CHECK constraints; we do not
// invent new enums.
// ---------------------------------------------------------------------------
export type StickyKind = 'insight' | 'todo' | 'stuck' | 'plan';
export type StickyAuthor = 'ai' | 'rule' | 'user';
export type StickyStatus = 'open' | 'done' | 'snoozed';

export interface DeskSticky {
  id: string;
  day: string; // DayKey YYYY-MM-DD (Asia/Kolkata)
  kind: StickyKind;
  author: StickyAuthor;
  body: string;
  ruleId?: string;
  artifactId?: string;
  conceptId?: string;
  status: StickyStatus;
  pinned: boolean;
  createdAt: string; // ISO
}

// ---------------------------------------------------------------------------
// Verify (20-second explain-back, offline MCQ mirror of SeedQuestionMcq)
// ---------------------------------------------------------------------------
export interface VerifyQuestion {
  conceptId: string;
  question: string;
  choices: string[];
  answerIndex: number;
  explanation: string;
  source: 'seed' | 'synthetic';
}

export interface VerifyResult {
  correct: boolean;
  stillFuzzy: boolean;
  conceptId: string;
  state: ConceptState | null;
}

// ---------------------------------------------------------------------------
// MCP tokens (mcp_tokens table). scopes mirror DB default {'read'}.
// ---------------------------------------------------------------------------
export interface McpToken {
  id: string;
  name: string | null;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface CreatedMcpToken extends McpToken {
  /** Full secret returned exactly once at creation; never persisted in plain. */
  token: string;
}

// ---------------------------------------------------------------------------
// Context pack (1-click export). Canonical six tools; untrusted user content.
// ---------------------------------------------------------------------------
export interface ContextPack {
  generatedAt: string;
  day: string;
  conceptSlug?: string;
  tools: readonly McpToolName[];
  untrusted_user_content: true;
  concepts: Array<{ slug: string; title: string; status: Status; band: Band }>;
  artifacts: Array<{ id: string; title: string; kind: string; lineageKey: string; version: number; evidence: Evidence; conceptId?: string }>;
  events: BronzeEvent[];
  stickies: DeskSticky[];
}

// ---------------------------------------------------------------------------
// Realtime
// ---------------------------------------------------------------------------
export type RealtimeTable = 'events' | 'stickies' | 'concept_state' | 'artifacts';
export interface RealtimePayload {
  table: RealtimeTable;
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  record: unknown;
}
export type RealtimeUnsubscribe = () => void;

// ---------------------------------------------------------------------------
// Port health / honesty
// ---------------------------------------------------------------------------
export interface PortHealth {
  bronzeEvents: number;
  silverArtifacts: number;
  goldConcepts: number;
  failed: number;
  mode: 'demo' | 'supabase' | 'offline';
  lastSync: string | null;
}

// ---------------------------------------------------------------------------
// Read model returned to surfaces.
// ---------------------------------------------------------------------------
export interface CorpusSnapshot {
  concepts: ConceptNode[];
  artifacts: SilverArtifact[];
  events: BronzeEvent[];
  conceptStates: ConceptState[];
  conceptLinks: ConceptLink[];
  stickies: DeskSticky[];
  dayKey: string; // current IST day, dynamic - never hardcoded "Today"
  tz: string; // Asia/Kolkata
  health: PortHealth;
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------
export interface CloseDayInput {
  day?: string;
}
export interface CloseDayResult {
  day: string;
  sheet: DailySheet;
  capsule: { title: string; summary: string; next: string; traceCount: number; artifactCount: number; proofCount: number; errorCount: number };
  frozen: true;
}

export interface AddStickyInput {
  body: string;
  kind?: StickyKind;
  conceptId?: string;
  artifactId?: string;
  day?: string;
}

export interface OverrideConceptLinkInput {
  artifactId: string;
  conceptId: string; // syllabus slug
}

export interface MarkArtifactAsRunInput {
  artifactId: string;
  note?: string;
}

export interface IngestItemInput {
  item: NormalizedItem;
  /** optional explicit concept override (linker method 'user') */
  manualConceptSlug?: string;
}

// ---------------------------------------------------------------------------
// CorpusPort - full surface. Every method is async; no throws for unknowns.
// ---------------------------------------------------------------------------
export interface CorpusPort {
  /** snapshot read */
  snapshot(): Promise<CorpusSnapshot>;

  /** current IST day key (dynamic) */
  today(): string;

  /** day mindmap projection via engine getDayMindmap (never hardcoded Today) */
  getDayMindmap(dayKey?: string): Promise<DayMindmapProjection>;

  /** SCD-2 point-in-time concept state via engine getConceptStateAsOf */
  getConceptStateAsOf(conceptId: string, asOf: Date | string | number): Promise<ConceptState>;

  /** SCD-2 freshness projection R(t) at a day offset via engine projectFreshness */
  projectFreshness(conceptId: string, offsetDays: number): Promise<{ R: number; band: Band }>;

  /** daily sheet via engine computeDailySheet */
  dailySheet(dayKey?: string): Promise<DailySheet>;

  /** deterministic stickies via engine computeStickies */
  stickies(dayKey?: string): Promise<StickyNote[]>;

  // ---- writes -------------------------------------------------------------
  ingestItem(input: IngestItemInput): Promise<{ artifact: SilverArtifact | null; emitted: BronzeEvent[] }>;
  closeDay(input?: CloseDayInput): Promise<CloseDayResult>;
  addSticky(input: AddStickyInput): Promise<DeskSticky>;
  updateStickyStatus(id: string, status: StickyStatus): Promise<DeskSticky | null>;

  // verify
  generateVerifyQuestion(conceptId: string): Promise<VerifyQuestion | null>;
  submitVerify(input: { conceptId: string; answerIndex: number; stillFuzzy?: boolean; artifactId?: string }): Promise<VerifyResult>;

  // concept linking / proof
  overrideConceptLink(input: OverrideConceptLinkInput): Promise<ConceptLink>;
  markArtifactAsRun(input: MarkArtifactAsRunInput): Promise<{ ok: boolean; artifactId: string }>;

  // ---- MCP ----------------------------------------------------------------
  callMcpTool(request: MCPRequest): Promise<MCPResponse>;
  listMcpTokens(): Promise<McpToken[]>;
  createMcpToken(input: { name?: string; scopes?: string[] }): Promise<CreatedMcpToken>;
  revokeMcpToken(id: string): Promise<{ ok: boolean; id: string }>;
  exportContextPack(input?: { day?: string; conceptSlug?: string }): Promise<ContextPack>;

  // ---- realtime -----------------------------------------------------------
  subscribeRealtime(cb: (payload: RealtimePayload) => void): RealtimeUnsubscribe;

  // ---- lifecycle ----------------------------------------------------------
  resetSandbox(): Promise<void>;
}

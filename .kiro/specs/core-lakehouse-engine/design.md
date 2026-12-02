# Design Document — core-lakehouse-engine

## Overview

This feature delivers the pure, zero-I/O TypeScript core of CORPUS: `@corpus/contracts` (strict Zod schemas with inferred types) and `@corpus/engine` (deterministic modules for redaction, hashing, lineage versioning, concept linking, the honesty state machine, biological freshness with SCD Type 2 replay, IST day bucketing / sessions / error signatures / sticky candidates, the two-tier day-wise mindmap projection, and the MCP safety envelope). The same code executes byte-identically in Supabase Edge Functions (Deno), the `corpus watch` CLI (Node ≥ 20), the browser `DemoPort`, and `vitest` + `fast-check`.

Three principal-engineering constraints govern every module and are non-negotiable:

1. **Pure config & syllabus injection.** The engine never touches the filesystem. Hosts read `config/decay.json` and `seed/syllabus.cdac-pgcp-bda.json` and inject raw parsed JSON into `parseDecayConfig(raw?: unknown)` and `validateSyllabus(raw: unknown)`, which return `{ config, warnings }` / typed syllabus or a descriptive error — never throw for malformed config.
2. **True cross-runtime SHA-256.** A compact, synchronous, pure FIPS 180-4 implementation at `packages/engine/src/sha256.ts` (no `node:crypto`, no Web Crypto, no async) so Node, Deno, and the browser produce byte-identical 64-char hex digests.
3. **Numerical stability under adversarial PBT inputs.** Freshness is clamped: `R(t) = max(1e-6, min(1, exp(-max(0, deltaDays) / S)))`, so fast-check timestamps can never underflow/overflow. Day bucketing uses `Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })` with zero external date libraries (DST-safe, works in every host runtime).

Non-goals (per requirements): no UI, no WASM, no Supabase client code, no database migrations/triggers, no LLM-backed linking or verification.

## Architecture

### Module Layout

```
packages/contracts/src/
  index.ts            # re-exports
  normalized-item.ts  # NormalizedItem schema + ArtifactKind/EventKind/Source enums
  event.ts            # BronzeEvent schema
  artifact.ts         # SilverArtifact schema
  concept.ts          # ConceptNode, ConceptLink, SyllabusModule schemas
  state.ts            # ConceptState (SCD-2), Status, Band enums
  sticky.ts           # StickyNote, StickyRule, DailySheet schemas
  mindmap.ts          # DayMindmapProjection schema
  mcp.ts              # MCPToolPayload schemas for the 6 tools + untrusted envelope

packages/engine/src/
  index.ts            # public API re-exports
  clock.ts            # Clock type + default systemClock
  date-bucket.ts      # dayKey(ts, tz) via Intl.DateTimeFormat — Wave-1 leaf, zero deps
  sha256.ts           # pure synchronous FIPS 180-4 SHA-256
  config.ts           # parseDecayConfig, validateSyllabus, DEFAULT_DECAY
  normalize.ts        # Redactor, ContentHasher, LineageResolver, path normalization
  linker.ts           # deterministic concept linking (rule weights)
  honesty.ts          # HonestyEngine: rules R1–R5, paste-burst detection
  mcp-safety.ts       # tool schema validation, write caps, untrusted envelope
  freshness.ts        # FreshnessEngine: R(t), bands, SCD-2, replay, projection
  rollup.ts           # sessions, error signatures, sticky candidates, DailySheet (imports dayKey from date-bucket; receives precomputed ConceptState[])
  mindmap.ts          # getDayMindmap two-tier projection (receives precomputed ConceptState[])
  pipeline.ts         # pure orchestrator: processIngest wiring validate → redact → hash → lineage → link → honesty → freshness
packages/engine/tests/
  engine.pbt.test.ts  # fast-check properties P1–P9
  unit/*.test.ts      # lean example/edge tests only (no duplication of P1–P9)
```

### Hosts and Data Flow

```mermaid
flowchart LR
  subgraph Hosts
    CLI["corpus watch (Node)"]
    EDGE["Supabase Edge Fn (Deno)"]
    DEMO["Browser DemoPort"]
    TEST["vitest + fast-check"]
  end
  subgraph Injection
    CFG["config/decay.json (raw JSON)"]
    SYL["seed/syllabus...json (raw JSON)"]
  end
  CLI & EDGE & DEMO & TEST --> ENGINE
  CFG -->|parseDecayConfig| ENGINE
  SYL -->|validateSyllabus| ENGINE
  subgraph ENGINE["packages/engine (pure)"]
    N["normalize"] --> L["linker"] --> H["honesty"] --> F["freshness"]
    N --> R["rollup"] --> M["mindmap"]
    F -->|precomputed ConceptState[]| R
    F -->|precomputed ConceptState[]| M
    DB["date-bucket (dayKey)"] --> R
    DB --> M
    P["pipeline (processIngest)"] --> N & L & H & F
    MC["mcp-safety"]
    S["sha256"] --> N
    C["clock (injectable)"] --> H & F & R & P
  end
  ENGINE -->|BronzeEvents / SilverArtifacts / ConceptState / DailySheet / Stickies / Projections| OUT["host persistence or in-memory"]
```

All host boundaries are identical: the host reads config/seed JSON, validates through the engine's pure parse functions, feeds `NormalizedItem`s in, and receives pure data results (artifacts, events, state rows, projections) that the host persists. The engine holds no state of its own — every function takes its inputs and a `Clock` and returns fresh values.

## Components and Interfaces

### Clock (clock.ts)

```ts
export type Clock = { now: () => Date };
export const systemClock: Clock = { now: () => new Date() };
```

Every engine function that reads time accepts `clock: Clock` (or an explicit `asOf: Date`) as its last parameter. Tests inject fixed clocks; hosts inject the system clock. No module calls `Date.now()` internally (requirements 1.2, 16.3).

### date-bucket.ts (Wave-1 leaf, zero dependencies)

`export function dayKey(ts: Date, tz = 'Asia/Kolkata'): string` — `Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })` → `YYYY-MM-DD`. Lives in its own Wave-1 module so `rollup.ts`, `mindmap.ts`, and `pipeline.ts` share one implementation with no Wave-3 cross-import (refinement 1); DST-safe for any tz override.

### sha256.ts

`export function sha256Hex(input: string): string` — pure synchronous FIPS 180-4. Operates on UTF-8 bytes. Returns a 64-char lowercase hex digest. No imports, no globals beyond `String`/`Uint8Array`/`DataView`-free arithmetic. Deterministic across Node/Deno/browser.

### config.ts — Pure Injection

```ts
export const DEFAULT_DECAY: Record<Status, number> = { ghost: 3, borrowed: 5, owned: 10 };
export function parseDecayConfig(raw?: unknown): { config: DecayConfig; warnings: string[] };
export function validateSyllabus(raw: unknown):
  | { ok: true; syllabus: Syllabus }
  | { ok: false; error: string };
```

- `parseDecayConfig` accepts anything. Missing/malformed values fall back to `DEFAULT_DECAY` with a human-readable warning string; never throws (requirement 16.2).
- `validateSyllabus` checks: unique module slugs, numeric `weight_hours`, keywords present, `sum(module.hours) === syllabus.total_hours` (no hardcoded 1200 lock-in — the C-DAC seed sets `total_hours: 1200`, but a swapped CS-degree syllabus with a different total must validate too), and each module's concept weights are positive and sum within ±1 of `module.hours` (rounding-tolerant); any violation returns `{ ok: false, error }` describing the offending module (requirement 6.6). The engine never reads `config/` or `seed/` from disk.

### normalize.ts — Redactor, ContentHasher, LineageResolver

**Redactor.** Ordered regex passes, each replacing matches with `[REDACTED:kind]`:

| kind | pattern (sketch) |
|---|---|
| `aws_key` | `AKIA[0-9A-Za-z]{16}` |
| `github` | `gh[pousr]_[0-9A-Za-z]{20,}` (prefix family `ghp_`/`gho_`/`ghu_`/`ghs_`/`ghr_`) OR `github_pat_[0-9A-Za-z_]{20,}` |
| `openai` | `sk-[A-Za-z0-9_-]{20,}` |
| `gemini` | `AIza[0-9A-Za-z_-]{30,}` |
| `bearer` | `Bearer\s+[0-9A-Za-z._-]+` |
| `env_assignment` | `(export\s+)?\$?[A-Z0-9_]*(PASSWORD|TOKEN|KEY|SECRET)[A-Z0-9_]*\s*=\s*["']?([^"'\n]+)["']?(?!\s*["']?\[REDACTED:)` — replaces the value only, preserving the key/assignment prefix via capture group: `$1[REDACTED:env_secret]` (handles `export X=`, `X=`, quoted/unquoted, `$NAME=` prefix variants — requirements 3.1, 3.6) |

Idempotence (3.5) is guaranteed by design for all passes: scalar-key placeholders `[REDACTED:kind]` match no pattern, and the `env_assignment` value group carries a negative lookahead `(?!\s*["']?\[REDACTED:)` so an already-redacted value is never re-matched or double-counted — `redact(redact(x)) === redact(x)` and `redactionsCount` is stable under a second call (P2). Matches use the `s`/`g` flags so newlines inside string literals don't break a match (3.4). Returns `{ text, redactionsCount }`.

**ContentHasher.** `contentHash(kind, redactedText) = sha256Hex(kind + "\n" + redactedText)` (requirement 4.1–4.2). Since secrets already collapse to identical placeholders, two items differing only in secret values hash identically (4.2).

**Path normalization + LineageResolver.** Before hashing and lineage resolution, `normalizePath(originPath)`: replace `\` with `/`, strip the leading drive letter (`C:`), remove the user-home prefix segment(s) (`/Users/<name>/`, `/home/<name>/`, `/C/Users/<name>/` variants), collapse duplicate slashes, trim (requirement 15.1). The same file referenced via Windows and POSIX paths yields the same `origin_path` and therefore the same `lineage_key`.

- `deriveLineageKey(kind, stableIdentifier)` = `${kind}:${normalizedStem}` where `normalizedStem` is the slugified normalized title or relative path with trailing version suffixes stripped via `/(?:[_\-\s]+(?:v\d+|final\d*|copy\d*|draft\d*|new|old))+$/i` — so `lab4.py` and `lab4_final2.py` (also `lab4 final`, `lab4-copy1`) resolve to the same human-readable `lineage_key` (e.g. `py:lab4`). The key is human-readable for desk display; renames that preserve the stem keep the key (5.4).
- `resolveLineage(artifact, incoming)`: equal latest hash → keep version, emit one touch `BronzeEvent` (4.3); new hash → `version = latest + 1`, prior versions preserved (5.1–5.3). Metadata-only traces (no text) create no version and emit `evidence: 'none'` touch events (15.2).
- Idempotent ingest: hosts dedupe on `idem_key`; engine's `ingest(existing[], item)` admits one artifact when `(userId, idemKey)` is duplicate and converts the rest to no-op touches (15.4).
### linker.ts — Deterministic Concept Linking

Input: `NormalizedItem` + approved `ConceptNode[]` (from injected syllabus). Output: `LinkResult[] | { unmapped: true }`.

1. If `manualConceptSlug` present → `{ conceptSlug, confidence: 1.0, method: 'user' }` (6.2). A subsequent rule run must not overwrite an existing `method: 'user'` link (6.3).
2. Otherwise score every `approved = true` concept: for each concept, sum keyword/alias hits — `title` weight 3, `imports`/headings weight 2, `text` weight 1 (6.1). Matching is case-insensitive whole-word/alias. Return top 2 concepts whose score clears the confidence threshold (normalized score ≥ `minConfidence`, default derived from a nonzero keyword hit).
3. No candidate above threshold → `{ unmapped: true }`, no concept records created (6.4).
4. `approved = false` concepts are excluded from scoring and blocked from new links (6.5).

### honesty.ts — HonestyEngine (rules R1–R5)

Evaluate per concept, events sorted by timestamp (stable secondary sort by event id). Status set `none → ghost → borrowed → owned` with lattice ordering; demotion only via R5.

| Rule | Condition | Status |
|---|---|---|
| R1 | only passive traces (`watch`, `read`, `touch`, output-less `file`) | `ghost` (7.1) |
| R2 | `ai` event OR paste-burst, no later unassisted proof/verify | `borrowed` (7.2) |
| R3 | unassisted `run` with `evidence = 'proof'` (executed `.ipynb` cells, `exitCode === 0`, or iterative multi-save fix chain without paste-burst) | `owned` (7.3) |
| R4 | `verify` event passing the 20s check | `owned` (7.4) |
| R5 | `verify` with `stillFuzzy: true` | `owned → borrowed` (7.5) |

**Paste-burst detection:** a save event with `meta.editDelta.linesAdded >= 60` where `version === 1` OR `secondsSincePrev < 10`, occurring within 20 minutes (inclusive) of an `ai` event on the same concept/artifact (definition + 15.6). When an `.ipynb` trace has executed cells but also a paste-burst delta, paste-burst wins: `borrowed` until later proof/verify (15.6).

**Transition table** (guard: `ghost → owned` requires `evidence === 'proof'` on an unassisted run or a passing `verify` — 7.7; time alone never mutates status — 7.8):

- R1 is "sticky down": passive traces never demote `borrowed`/`owned` (7.1).
- Non-zero `exitCode` runs are recorded with a normalized error signature and never promote to `owned` (15.3).
- Confluence (7.6): evaluation is a left-fold over the time-ordered stream with a pure merge (`evalBatch(events) = events.reduce(evalOne, initial)`), so batching order cannot change the outcome.

### freshness.ts — FreshnessEngine (SCD-2)

- `R(t) = max(1e-6, min(1, exp(-max(0, deltaDays) / S)))` with `S = S0[status] * (1 + 0.5 * min(reinforcements - 1, 6))`, `S0 = { ghost: 3, borrowed: 5, owned: 10 }` days from injected config (8.1). Clamp guarantees `0 < R <= 1` (8.3) and immunity to adversarial fast-check timestamps.
- Bands: `fresh` (R ≥ 0.70), `fading` (0.40 ≤ R < 0.70), `rotting` (R < 0.40) (8.2).
- Reinforcement: a status-promoting or verify event increments `reinforcements`, recomputes `stability_days = S`, and `last_reinforced_at = event.ts` (8.4).
- **SCD-2 transition:** stored rows track only *event-driven* state — `status`, `lastReinforcedAt`, `stabilityDays`, `reinforcements`, `validFrom`, `validTo`. `emitState(prev, next)` writes a new `ConceptState` row only when an event-driven field changes; the prior row's `valid_to` is closed to the new row's `valid_from` (8.5). `freshness` and `band` are **derived at read time**, never stored as event-driven transitions, so time-only decay never emits spurious SCD-2 rows.
- `getConceptStateAsOf(events, T, decayConfig)`: replay the Bronze sequence with `ts <= T` to obtain the active SCD-2 row at `T`, then compute `freshness = R(T - lastReinforcedAt, stabilityDays)` and the `band` at `T` — so P9 replay equivalence holds for any `T` while the SCD-2 ledger stays event-only (8.6, 8.8).
- `projectFreshness(state, offsetDays)`: pure future preview of R/band, no new row (8.7).

### rollup.ts — Day Bucketing, Sessions, Errors, Stickies

- **Day bucketing** (9.1, 9.2, 9.5): `rollup.ts` imports `dayKey` from `date-bucket.ts` (Wave-1 leaf) rather than owning it; every event lands in exactly one bucket; bucket counts sum to the total (DST-safe for any tz override).
- **Precomputed state injection:** `rollup.ts` and `mindmap.ts` accept precomputed `ConceptState[]` (produced by `freshness.ts`) instead of recomputing honesty/freshness internally — eliminating the Wave-3 hidden dependency.
- **Sessions** (9.3): sort events by ts; split on an inactivity gap > 25 minutes.
- **DailySheet** (9.4): per-day `activeMin` (session minutes), `watchMin` (sum of `watchMinutes`), `runs`, `touchedCoverage`, `verifiedCoverage` with `verifiedCoverage <= touchedCoverage`.
- **Error signature** (10.1–10.4): take the final error line; strip line numbers (`:\d+`), memory addresses (`0x[0-9a-f]+`), timestamps, absolute/relative file paths, and hex/uuid IDs; collapse whitespace → stable key. Same logical error with different numbers/paths → identical signature (10.2). Empty/unparseable final line → `sha256Hex(trimmedTail).slice(0, 32)` with `lowConfidence: true` (10.4). `REPEAT_ERROR` when a signature occurs ≥ 3 times within a rolling 7-day window (10.3).
- **Sticky candidates** (11.1): rules `WATCHED_NOT_RUN` (ghost, ≥ 30 watch minutes, 0 runs), `FADING_SOON` (owned entering fading within 48 h), `REPEAT_ERROR`, `UNFINISHED` (session ended on an error event), `BEHIND_PACE` (module verified coverage < plan − 10%), `FIRST_TRACE`, `GRAVEYARD` (artifact untouched ≥ 14 days on a rotting node). Dedup by `(ruleId, conceptId)` per day (11.2); cap 5 with deterministic priority order (fixed rule priority list, then lexicographic `conceptId` tiebreak) (11.3); rolling up the same day twice yields identical sticky sets (11.4).

### mindmap.ts — Day-Mindmap Projection

`getDayMindmap(events, artifacts, concepts, conceptStates, dayKey, tz)` (12.1–12.5): pure read-time function; `conceptStates` is the precomputed `ConceptState[]` injected by the caller (refinement 1). Filter events to `dayKey` (via `dayKey` from `date-bucket.ts`); group by concept; keep only concepts present in the approved concept tree with ≥ 1 non-system event on the day; for each, attach the parent module pillar and top linked artifacts (by link confidence, capped at 2) and the day's error signatures. Empty input → empty projection, never an error (12.4). `approved = false` concepts excluded (12.5). No persistence, no side effects (12.3).

### mcp-safety.ts — MCP Safety Envelope

- `MCP_TOOLS` = exactly `corpus_today`, `corpus_search`, `corpus_concept`, `corpus_stuck`, `corpus_log`, `corpus_sticky` (13.1). Unknown tool → descriptive rejection.
- Zero delete/update tool schemas exist (13.2, 13.6).
- Write handlers (`corpus_log`, `corpus_sticky`) append at most one `BronzeEvent` per invocation, enforced by returning a single-element event array from the pure executor (13.3).
- Read responses containing artifact text are wrapped `{ untrusted_user_content: true, data: ... }` (13.4). A response that omits the wrapper on user content is rejected before egress (13.5) — the egress guard is a pure `assertSafeResponse(tool, response)`.

### pipeline.ts — Pure Orchestrator (Wave 3B)

```ts
export function processIngest(
  snapshot: EngineSnapshot,
  rawItem: unknown,
  concepts: ConceptNode[],
  decayConfig: DecayConfig,
  clock: Clock
): { snapshot: EngineSnapshot; events: BronzeEvent[] };
```

`EngineSnapshot` bundles `{ artifacts: SilverArtifact[]; conceptStates: ConceptState[]; bronzeLog: BronzeEvent[] }`. `processIngest` wires: **validate** (Zod `NormalizedItemSchema.parse`) → **redact** → **hash** → **lineage** → **link** → **honesty** → **freshness** → snapshot update + emitted `BronzeEvent[]`. Supabase Edge Functions and the browser `DemoPort` both call this single entry point; the ingest pipeline can never drift between hosts (refinement 6, A4). Every step is a pure function call; no I/O, no globals.

## Data Models



All types are inferred from Zod schemas in `@corpus/contracts` (requirement 2.2). Sketch of the schemas' key fields (full definitions live in the requirements glossary and SYSTEM-DESIGN §4/§5.1):

| Schema | Key fields |
|---|---|
| `NormalizedItem` | `kind` (enum), `title`, `lineageKey?`, `originPath?`, `text`, `manualConceptSlug?`, `meta` (open object with documented optional keys `imports`, `errorSignature`, `exitCode`, `editDelta {linesAdded, linesRemoved: int ≥ 0, secondsSincePrev?}`, `executedCells`, `watchMinutes`, `redactionsCount`), `evidence` (`none|claimed|proof`), `events[]`, `source` (enum), `idemKey?` |
| `BronzeEvent` | `id`, `userId`, `ts`, `source`, `kind` (`touch|watch|read|run|note|file|ai|verify|sticky|capsule`), `artifactId?`, `conceptId?`, `evidence`, `payload`, `idemKey?` — append-only by contract |
| `SilverArtifact` | `id`, `userId`, `lineageKey`, `version (≥ 1)`, `contentHash`, `kind`, `title`, `originPath`, `excerpt (≤ 16k)`, `meta`, `firstSeen`, `lastTouched` |
| `ConceptNode` | `slug` (kebab), `title`, `module`, `parentId?`, `weightHours`, `keywords[]`, `seedQuestions[]`, `approved` (default true), `source` (`seed|user|ai`) |
| `ConceptLink` | `artifactId`, `conceptId`, `confidence (0..1)`, `method` (`rule|llm|user`) |
| `ConceptState` | `conceptId`, `status` (`none|ghost|borrowed|owned`), `band` (`fresh|fading|rotting`), `lastReinforcedAt`, `stabilityDays`, `reinforcements`, `validFrom`, `validTo?`, `causeEventId?` |
| `StickyNote` | `day`, `ruleId`, `conceptId?`, `artifactId?`, `body`, `priority` |
| `DailySheet` | `day`, `tz`, `stats { activeMin, watchMin, runs, touchedCoverage, verifiedCoverage }`, `sessions[]` |
| `DayMindmapProjection` | `dayKey`, `concepts[] (slug, module, artifacts[≤2], errorSignatures[])` |
| `MCPToolPayload` | per-tool argument schemas + `untrusted_user_content` envelope |

Schema validation (2.3) uses strict enums and typed error messages; parsing the same JSON twice yields identical results (2.4) because Zod parse is pure. These are in-memory types only in this feature — the Postgres DDL from SYSTEM-DESIGN §4 is a later feature.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees. Each property below is implemented as a single fast-check test (≥ 100 iterations, fixed seeds) in `packages/engine/tests/engine.pbt.test.ts`, tagged `Feature: core-lakehouse-engine, Property N: <text>`.*

### Property 1: Append-Only Ledger

*For any* operation sequence applied to a bronze event log, the event array only grows: prior event objects are never mutated or removed, and event identifiers never repeat. Ingesting duplicate `idem_key` content admits the first and converts the rest to no-op touches.

**Validates: Requirements 1.2, 1.3, 15.4, 16.3**

### Property 2: Idempotent Ingest & Normalization

*For any* `NormalizedItem` `x`: (a) ingesting identical normalized content twice yields exactly one Silver artifact and exactly one additional touch `BronzeEvent`; (b) `redact(redact(x)) === redact(x)` with `[REDACTED:kind]` placeholders intact and a stable `redactionsCount` under the second call (env_assignment's negative lookahead `(?!\s*["']?\[REDACTED:)` prevents re-matching already-redacted values); (c) `hash(norm(x)) === hash(norm(norm(x)))`; (d) two items differing only in secret values that redact to the same placeholder hash identically.

**Validates: Requirements 3.5, 4.2, 4.3, 4.4**

### Property 3: Monotonic Version Chain

*For any* `lineage_key` and sequence of ingests with distinct `content_hash` values, the resolver assigns contiguous versions `1..n` in arrival order, each new hash receiving `version = prev + 1`, all earlier versions remaining retrievable; an ingest whose hash equals the latest version's emits only a touch event.

**Validates: Requirements 5.1, 5.2, 5.3**

### Property 4: Freshness Monotonicity & Bounds

*For any* concept state and any valid timestamps `t2 >= t1` with no intervening reinforcement, `0 < R(t2) <= R(t1) <= 1` (strictly non-increasing, bounded, clamped `max(1e-6, min(1, exp(-max(0, deltaDays)/S)))`), and bands classify as `fresh` (R ≥ 0.70), `fading` (0.40 ≤ R < 0.70), `rotting` (R < 0.40).

**Validates: Requirements 8.1, 8.2, 8.3, 8.4**

### Property 5: Honesty Reachability

*For any* event sequence, a `ghost → owned` transition occurs only via an unassisted `run` with `evidence = 'proof'` or a passing `verify` event; a paste-burst never directly yields `owned`; passive traces never demote `borrowed`/`owned`; a `stillFuzzy` verify demotes `owned → borrowed`; and evaluating the same sequence in any batching yields the same status (confluence).

**Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 15.6**

### Property 6: Day-Wise Mindmap Integrity

*For any* event set, concept tree, and `dayKey`, every concept node returned by `getDayMindmap(events, artifacts, concepts, conceptStates, dayKey, tz)` exists in the approved (`approved = true`) concept tree and has at least one non-system event whose IST day key equals `dayKey`; a day with zero matching events returns an empty projection, never an error.

**Validates: Requirements 12.1, 12.2, 12.4, 12.5**

### Property 7: IST Day Bucketing Conservation

*For any* set of events with arbitrary timestamps, the sum of per-day-bucket counts equals the total event count, every event lands in exactly one bucket, and the boundary pair `18:29:59Z` (23:59:59 IST) and `18:30:00Z` (00:00:00 IST next day) lands in distinct consecutive buckets. Holds for any `tz` override including DST-shifted zones.

**Validates: Requirements 9.1, 9.2, 9.5, 15.1**

### Property 8: MCP Safety Invariant

*For any* tool invocation: the tool registry contains zero delete/update tools; write tools (`corpus_log`, `corpus_sticky`) append at most one `BronzeEvent` per invocation; every read response carrying artifact text is wrapped `{ untrusted_user_content: true, data: ... }`; unknown tools and malformed arguments are rejected with descriptive errors; delete/update attempts are rejected.

**Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5, 13.6**

### Property 9: Bronze-to-Gold Replay Equivalence

*For any* Bronze event history, injected decay config, and timestamp `T`: rebuilding Gold via `getConceptStateAsOf(events, T, decayConfig)` replays events with `ts <= T` and yields exactly the SCD-2 row (event-driven fields: status, lastReinforcedAt, stabilityDays, reinforcements, validFrom, validTo) whose interval contains `T`, with `freshness = R(T - lastReinforcedAt, stabilityDays)` and its band derived at read time. A new SCD-2 row is emitted only on an event-driven transition — time-only decay between events never emits a row — while the replayed row and its derived freshness/band are identical for any `T` between two consecutive events (freshness changes continuously with `T` but never writes history).

**Validates: Requirements 8.5, 8.6, 8.8, 16.3**

### Auxiliary Properties (non-PBT-mandated, same suite)

These cover remaining testable criteria without duplicating P1–P9:

### Property 10: Schema Rejection & Parse Idempotence

*For any* JSON payload, if it violates a schema constraint (bad enum, missing field, wrong type), parsing rejects with a Zod error identifying the offending field; if valid, parsing it twice yields identical results.

**Validates: Requirements 2.3, 2.4**

### Property 11: User-Link Precedence

*For any* artifact with an existing `method = 'user'` link and any subsequent rule-based linking run, the user link is never overwritten; unapproved concepts never receive new links; zero-threshold results are `unmapped` with no concept records created.

**Validates: Requirements 6.2, 6.3, 6.4, 6.5**

### Property 12: Rollup Determinism (Signatures, Stickies, Paths)

*For any* day's events: rolling up twice yields identical sticky sets, deduped by `(ruleId, conceptId)` and capped at 5; mutating only volatile error-line parts (line numbers, paths, addresses) yields identical error signatures; a Windows-origin path and its normalized POSIX equivalent yield the same `origin_path` and `lineage_key`.

**Validates: Requirements 10.2, 11.2, 11.3, 11.4, 15.1**

### Property 13: Full-Pipeline Determinism

*For any* inputs (events, artifacts, concepts, config, clock value), two `processIngest` invocations (or two full engine runs over the same snapshot) produce deeply-equal outputs across all modules.

**Validates: Requirements 1.2, 14.3, 16.3**

### Requirement Traceability Matrix

| Property | Validates (requirement IDs) |
|---|---|
| P1 Append-Only | 1.2, 1.3, 15.4, 16.3 |
| P2 Idempotent Ingest | 3.5, 4.2, 4.3, 4.4 |
| P3 Version Chain | 5.1, 5.2, 5.3 |
| P4 Freshness Bounds | 8.1–8.4 |
| P5 Honesty Reachability | 7.1–7.8, 15.6 |
| P6 Mindmap Integrity | 12.1, 12.2, 12.4, 12.5 |
| P7 Day-Bucket Conservation | 9.1, 9.2, 9.5 |
| P8 MCP Safety | 13.1–13.6 |
| P9 Replay Equivalence | 8.5, 8.6, 8.8, 16.3 |
| Property A1 (10) Schema Rejection | 2.3, 2.4 |
| Property A2 (11) User-Link Precedence | 6.2–6.5 |
| Property A3 (12) Rollup Determinism | 10.2, 11.2–11.4, 15.1 |
| Property A4 (13) Full Determinism | 1.2, 14.3, 16.3 |

## Error Handling

- **Validation errors**: every boundary validates with Zod; failures return/throw `ZodError` with the offending field path. Engine-internal calls never rely on `any`.
- **Config errors** (16.2): `parseDecayConfig` never throws — it falls back to defaults and returns warnings; callers surface them as they choose.
- **Syllabus errors** (6.6): `validateSyllabus` returns `{ ok: false, error }`; the host must abort loading rather than partially ingest.
- **Dangling concept references** (15.5): events referencing unknown concepts are retained in Bronze and flagged `unmapped` in rollup — never discarded.
- **Unparseable error lines** (10.4): hashed low-confidence signature, not a crash.
- **Empty day** (12.4): empty projection, not an error.
- **MCP misuse** (13.1, 13.5, 13.6): descriptive rejection objects `{ ok: false, error }` before any effect.
- No engine function throws for input-shape problems that Zod can describe; internal invariants (e.g., non-contiguous versions) throw `InvariantError` with the offending `lineage_key`, as those indicate a host bug.

## Testing Strategy

**Dual approach:** property-based tests (P1–P9, the backbone) + lean example/edge unit tests.

- **PBT**: `packages/engine/tests/engine.pbt.test.ts`, `vitest --run`, `fast-check`, ≥ 100 iterations per property, fixed seeds for reproducibility (14.3). Each test is tagged `Feature: core-lakehouse-engine, Property N: <text>`. Arbitraries: `arbNormalizedItem` (kind/source/evidence enums, random text with secret-planting, edit deltas, ts), `arbEventSeq` (timestamp-ordered event streams per concept with adversarial ts), `arbConceptTree` (approved/unapproved, random slugs/keywords), `arbTsPairs` (`t2 >= t1` with random deltas including 0 and huge values), `arbWindowsPaths` (backslashes, drive letters, spaces, non-ASCII, user-home prefixes). fast-check either satisfies every property or reports the minimal counterexample (14.2).
- **Unit tests** (lean, no duplication of P1–P9): concrete redaction fixtures (planted secrets per SYSTEM-DESIGN §10, incl. `gho_`/`github_pat_` tokens and `export`/`$NAME=` env variants), syllabus-seed validation (C-DAC 1200-hour seed plus a synthetic non-1200 CS-degree syllabus), lineage `_final2` chaining fixture (`lab4.py` vs `lab4_final2.py` → same `lineage_key` `py:lab4`), IST boundary example (18:29:59Z / 18:30:00Z), paste-burst + ipynb conflict example (15.6), metadata-only trace (15.2), sha256 known-answer vectors (FIPS 180-4 test vectors), and one `processIngest` end-to-end example.
- **Cross-runtime determinism** (1.3): verified by a unit test asserting sha256Hex and pipeline outputs match precomputed fixtures; hosts run the same functions so identical code implies identical outputs.
- **Purity guard** (1.5): a test/grep-style check (or `tsconfig` + lint rule) fails the build if `packages/engine/src` imports `node:*`, `fetch`, DOM globals, or Supabase.
- PBT is appropriate here: the engine is pure functions with large input spaces (Requirement 14 mandates it).

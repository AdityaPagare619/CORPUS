# Requirements Document

## Introduction

This feature delivers the foundational, zero-I/O TypeScript core of CORPUS: `packages/contracts` (strict Zod schemas + inferred types) and `packages/engine` (pure deterministic modules for redaction/hashing, concept linking, the honesty state machine, freshness decay with SCD Type 2 replay, IST day bucketing / sessions / error signatures / sticky candidates, the two-tier day-wise mindmap projection, and the MCP safety envelope). The same code must run identically inside Supabase Edge Functions, the local `corpus watch` CLI, the browser offline `DemoPort`, and `vitest` + `fast-check` tests. This feature contains no UI, no WASM, and no Supabase client code.

## Glossary

- **System**: The combined `@corpus/contracts` and `@corpus/engine` packages, plus their validation and test harnesses, delivered by this feature.
- **NormalizedItem**: The single unified capture contract every trace is normalized into before entering the pipeline, as defined in the CORPUS system design.
- **BronzeEvent**: One immutable row of the append-only `events` ledger.
- **SilverArtifact**: A content-addressed, versioned artifact entity keyed by `content_hash` and `lineage_key`.
- **ConceptNode**: One node of the fixed syllabus skeleton (module or concept), seeded from `seed/syllabus.cdac-pgcp-bda.json`.
- **ConceptLink**: An association between an artifact and a concept, carrying `confidence` and `method` (`rule` | `llm` | `user`).
- **ConceptState**: One SCD Type 2 row of per-concept mastery status, with `valid_from` / `valid_to` interval.
- **StickyNote**: A capped, deterministic daily signal card on the Living Desk.
- **DailySheet**: The per-day Gold rollup of activity statistics for a user.
- **DayMindmapProjection**: The pure read-time Tier-2 projection of concepts touched on a given day.
- **MCPToolPayload**: The request/response schema for the 6 MCP tools, wrapped in the untrusted-content envelope.
- **Redactor**: The pure secret-redaction component of `normalize.ts`.
- **ContentHasher**: The deterministic hashing component of `normalize.ts`, computing `sha256(kind + "\n" + redacted_normalized_text)`.
- **LineageResolver**: The component of `normalize.ts` that resolves `lineage_key` and increments artifact versions.
- **Linker**: The deterministic concept-linking module `linker.ts`.
- **HonestyEngine**: The edit-velocity status state machine `honesty.ts` producing `none|ghost|borrowed|owned`.
- **FreshnessEngine**: The biological decay + SCD-2 replay module `freshness.ts`.
- **RollupEngine**: The day-bucketing / session / error-signature / sticky module `rollup.ts`.
- **MindmapProjector**: The two-tier day-wise projection module `mindmap.ts`.
- **McpSafety**: The MCP safety envelope module `mcp-safety.ts`.
- **Clock**: An injectable time source `now: () => Date` used by all engine modules for determinism.
- **IST**: The `Asia/Kolkata` timezone, the default for all day bucketing.
- **Paste-burst**: A single save with `linesAdded >= 60` where `version === 1` or `secondsSincePrev < 10`, occurring within 20 minutes of an `ai` event.
- **ErrorSignature**: A stable normalized key derived from a stack trace (final error line with volatile noise stripped).
- **PBT**: Property-based testing with `fast-check`, executed under `packages/engine/tests/engine.pbt.test.ts` with `vitest --run`.

## Requirements

### Requirement 1: Package Purity and Host Portability

**User Story:** As a CORPUS engineer, I want the engine to be a pure deterministic TypeScript package with an injectable clock, so that the same code executes identically in Edge Functions, the CLI, the browser DemoPort, and tests.

#### Acceptance Criteria

1. THE System SHALL export `packages/engine` with zero imports of DOM APIs, `fetch`, `fs`, `node:*` builtins, or Supabase client libraries.
2. THE System SHALL accept an injectable clock `now: () => Date` in every engine module that reads time, and a caller-supplied current time SHALL produce identical outputs for identical inputs.
3. WHILE running under Node, Deno (Edge Function), and a browser bundle, THE System SHALL produce byte-identical outputs for identical inputs and identical injected clock values.
4. THE System SHALL declare `packages/contracts` with zero runtime dependencies beyond `zod`.
5. IF a source file under `packages/engine` contains a forbidden import (`fetch`, `fs`, DOM globals, Supabase), THEN the System build/typecheck SHALL fail.

### Requirement 2: Strict Contracts (Zod Schemas and Inferred Types)

**User Story:** As a boundary engineer, I want strict Zod schemas with inferred TypeScript types for all lakehouse entities, so that runtime validation and compile-time types cannot drift.

#### Acceptance Criteria

1. THE System SHALL define Zod schemas for `NormalizedItem`, `BronzeEvent`, `SilverArtifact`, `ConceptNode`, `ConceptLink`, `ConceptState`, `StickyNote`, `DailySheet`, `DayMindmapProjection`, and `MCPToolPayload` in `packages/contracts`.
2. THE System SHALL infer all TypeScript types from those Zod schemas rather than declaring them by hand.
3. WHEN a payload violates a schema constraint (invalid `kind`, `source`, `evidence`, `status`, or `band` enum value; missing required field; wrong type), THE System SHALL reject the payload with a descriptive Zod error identifying the offending field.
4. WHEN the same JSON payload is parsed twice, THE System SHALL yield identical results (parse idempotence).
5. THE System SHALL constrain `NormalizedItem.meta` to the documented keys (`imports`, `errorSignature`, `exitCode`, `editDelta`, `executedCells`, `watchMinutes`, `redactionsCount`) while permitting additional unknown keys, and `editDelta` SHALL validate `linesAdded`, `linesRemoved` as non-negative integers.

### Requirement 3: Secret Redaction Before Egress

**User Story:** As a student whose files may contain leaked credentials, I want all secrets redacted before any data leaves my machine, so that my API keys never reach storage.

#### Acceptance Criteria

1. WHEN text contains an AWS access key (`AKIA` followed by 16 base62 characters), a GitHub token (`ghp_...`), an OpenAI key (`sk-...`), a Gemini key (`AIza...`), a `Bearer` token, or a `.env`-style assignment to a name matching `PASSWORD`, `TOKEN`, `KEY`, or `SECRET`, THE Redactor SHALL replace each match with a placeholder of the form `[REDACTED:kind]` identifying the secret kind.
2. WHEN text contains no secret patterns, THE Redactor SHALL return the text unchanged and report `redactionsCount: 0`.
3. THE Redactor SHALL perform redaction in pure code with no network or filesystem access.
4. IF a secret pattern spans a newline or is embedded inside a longer string literal, THEN THE Redactor SHALL still replace the full matched token.
5. WHEN redaction is applied twice to already-redacted text, THE Redactor SHALL produce identical output (redaction idempotence) and SHALL leave `[REDACTED:kind]` placeholders intact.
6. WHEN a `.env` assignment uses `export` (bash) or plain `$NAME=` prefix variants, THE Redactor SHALL detect the secret value regardless of quoting style.

### Requirement 4: Deterministic Content Hashing and Idempotent Ingest

**User Story:** As a data engineer, I want deterministic content hashing so that saving the same file twice creates one artifact and one additional touch event, not duplicates.

#### Acceptance Criteria

1. THE ContentHasher SHALL compute `content_hash = sha256(kind + "\n" + redacted_normalized_text)` with a pure fallback implementation usable in environments without Web Crypto.
2. WHEN two `NormalizedItem`s differ only in secret values that redact to the same placeholder, THE ContentHasher SHALL produce identical hashes.
3. WHEN identical normalized content is ingested twice, THE System SHALL yield exactly one artifact and exactly one additional touch `BronzeEvent` (idempotent ingest).
4. WHEN the same content is normalized twice, THE ContentHasher SHALL satisfy `hash(norm(x)) === hash(norm(norm(x)))` (normalization idempotence).

### Requirement 5: Lineage Version-Chain Resolution

**User Story:** As a student whose `lab4.py` becomes `lab4_final2.py`, I want automatic version chaining, so that prior versions remain retrievable.

#### Acceptance Criteria

1. WHEN a `NormalizedItem` arrives with an existing `lineage_key` and a `content_hash` equal to the latest version's hash, THE LineageResolver SHALL keep the existing artifact version and emit only a touch event.
2. WHEN a `NormalizedItem` arrives with an existing `lineage_key` and a new `content_hash`, THE LineageResolver SHALL increment `version` by 1 and preserve all prior versions as retrievable entities.
3. WHEN the version chain for a `lineage_key` is queried at any historical point, THE LineageResolver SHALL expose a monotonically increasing contiguous version sequence starting at 1.
4. THE LineageResolver SHALL derive `lineage_key` from artifact kind plus a stable identifier derived from the normalized title/path, and SHALL derive the same `lineage_key` for the same logical file across renames that preserve the identifier.

### Requirement 6: Deterministic Concept Linking

**User Story:** As a learner, I want artifacts automatically linked to syllabus concepts, so that my work accumulates on the right knowledge nodes without manual tagging.

#### Acceptance Criteria

1. WHEN linking an artifact with no `manualConceptSlug`, THE Linker SHALL score every approved concept by keyword/alias hits in `title` (weight 3), `imports`/headings (weight 2), and `text` (weight 1), and SHALL return the top 2 concepts above the confidence threshold with `method: 'rule'`.
2. WHEN a `NormalizedItem` carries `manualConceptSlug`, THE Linker SHALL link that concept with `confidence = 1.0` and `method = 'user'`.
3. WHEN a `method = 'user'` link exists, THE Linker SHALL never overwrite that link with a rule-based link on subsequent runs.
4. WHEN no concept passes the threshold, THE Linker SHALL return an `unmapped` result that the caller can surface for one-click manual assignment, and THE Linker SHALL create no concept records.
5. WHEN a concept has `approved = false`, THE Linker SHALL exclude the concept from candidate scoring and SHALL block its use in new links.
6. WHEN the syllabus seed JSON is loaded, THE Linker SHALL validate that module slugs, weights, keywords, and hour totals (sum 1200) are internally consistent, and IF validation fails, THEN the Linker SHALL return a descriptive error instead of partially loading.

### Requirement 7: Honesty State Machine (Edit-Velocity Aware)

**User Story:** As an honest learner, I want concept status to distinguish what I watched, what I copied, and what I truly executed, so that I can see real competence instead of an illusion.

#### Acceptance Criteria

1. WHEN a concept has only passive traces (`watch`, `read`, `touch`, or output-less file events), THE HonestyEngine SHALL set status `ghost` and SHALL NOT demote a concept already in `borrowed` or `owned`.
2. WHEN a concept receives an explicit `ai` event OR a paste-burst (`linesAdded >= 60` with `version === 1` or `secondsSincePrev < 10` and an `ai` event within 20 minutes) and no later unassisted proof or verify exists, THE HonestyEngine SHALL set status `borrowed`.
3. WHEN a concept receives an unassisted `run` event with `evidence = 'proof'` (executed `.ipynb` outputs, shell `exitCode === 0`, or an iterative multi-save fix chain without paste-burst), THE HonestyEngine SHALL set status `owned`.
4. WHEN a `verify` event passes the 20-second conceptual check, THE HonestyEngine SHALL set status `owned`.
5. WHEN a `verify` event is marked `stillFuzzy: true`, THE HonestyEngine SHALL demote status from `owned` to `borrowed`.
6. THE HonestyEngine SHALL evaluate events in timestamp order per concept and SHALL evaluate the same event sequence to the same status regardless of evaluation batching (confluence).
7. IF a state transition from `ghost` to `owned` is attempted without `evidence = 'proof'` or a passing `verify` event, THEN THE HonestyEngine SHALL reject the transition (unreachable path).
8. THE HonestyEngine SHALL never mutate status as a function of elapsed time alone.

### Requirement 8: Biological Freshness and SCD Type 2 Replay

**User Story:** As a learner preparing for exams, I want a decay radar with full history, so that I can scrub backward through what I knew and forward through what will rot.

#### Acceptance Criteria

1. THE FreshnessEngine SHALL compute `R(t) = exp(-deltaDays / S)` where `S = S0[status] * (1 + 0.5 * min(reinforcements - 1, 6))` and `S0 = { ghost: 3, borrowed: 5, owned: 10 }` days, loaded from `config/decay.json` with those defaults.
2. THE FreshnessEngine SHALL classify bands as `fresh` when `R >= 0.70`, `fading` when `0.40 <= R < 0.70`, and `rotting` when `R < 0.40`.
3. THE FreshnessEngine SHALL bound `R(t)` to the open-closed range `0 < R(t) <= 1` and SHALL make `R` strictly non-increasing in the absence of reinforcement.
4. WHEN a reinforcement occurs, THE FreshnessEngine SHALL increase `stability_days` per the formula and recompute the band only from the transition rules.
5. THE FreshnessEngine SHALL emit a new `ConceptState` SCD-2 row only when `status` or `band` transitions, closing the prior row's `valid_to` and opening a new `valid_from`.
6. WHEN replaying the Bronze event sequence up to date `D` via `getConceptStateAsOf(events, D)`, THE FreshnessEngine SHALL return exactly the `ConceptState` row whose interval contains `D`.
7. WHEN `projectFreshness(state, offsetDays)` is invoked with a future offset, THE FreshnessEngine SHALL return the projected `R` and band without emitting any new SCD-2 row.
8. WHEN replaying the full Bronze ledger up to any time `t`, THE System SHALL reproduce exactly the SCD-2 `ConceptState` row valid at `t` (replay equivalence).

### Requirement 9: IST Day Bucketing, Sessions, and Coverage Rollup

**User Story:** As a student, I want accurate day-wise stats computed in my timezone, so that 1 AM work lands on the correct day.

#### Acceptance Criteria

1. THE RollupEngine SHALL bucket every event into a day key using `Asia/Kolkata` with an explicit configurable timezone override.
2. WHEN events occur at `23:59:59` and `00:00:00` Asia/Kolkata on consecutive days, THE RollupEngine SHALL assign them to distinct day buckets such that the sum of all day buckets equals the total event count (conservation).
3. THE RollupEngine SHALL segment activity into sessions split at a 25-minute inactivity gap.
4. THE RollupEngine SHALL compute per-day `activeMin`, `watchMin`, `runs`, `touchedCoverage`, and `verifiedCoverage` with `verifiedCoverage <= touchedCoverage`.
5. WHEN an event's timestamp is exactly on a day boundary in a DST-shifted timezone (e.g. a non-IST override), THE RollupEngine SHALL still assign the event to exactly one bucket.

### Requirement 10: Error Signatures and Repeat-Error Detection

**User Story:** As a learner stuck on a Hive error, I want a stable error signature, so that repeated failures are recognized across days and VM resets.

#### Acceptance Criteria

1. WHEN normalizing a stack trace, THE RollupEngine SHALL extract the final error line and strip line numbers, memory addresses, timestamps, file paths, and IDs to produce a stable signature (e.g. `AnalysisException: cannot resolve column`).
2. WHEN the same logical error recurs with different line numbers and paths, THE RollupEngine SHALL produce identical signatures.
3. WHEN a signature occurs at least 3 times within a rolling 7-day window, THE RollupEngine SHALL flag it as `REPEAT_ERROR`.
4. WHEN an error's final line is empty or unparseable, THE RollupEngine SHALL fall back to a hashed signature of the trimmed raw tail and SHALL label it low-confidence.

### Requirement 11: Deterministic Sticky Candidates

**User Story:** As a learner, I want a small set of honest daily nudges, so that my desk stays calm and scannable.

#### Acceptance Criteria

1. THE RollupEngine SHALL generate sticky candidates for rules `WATCHED_NOT_RUN` (ghost with `>= 30` minutes watch and 0 runs), `FADING_SOON` (owned entering fading within 48 hours), `REPEAT_ERROR`, `UNFINISHED` (session ended on an error), `BEHIND_PACE` (module verified coverage below plan minus 10%), `FIRST_TRACE` (first-ever trace for a concept), and `GRAVEYARD` (artifact untouched `>= 14` days on a rotting node).
2. THE RollupEngine SHALL deduplicate candidates by `(ruleId, conceptId)` per day.
3. THE RollupEngine SHALL cap emitted stickies at 5 per day with a deterministic priority order.
4. WHEN the same day's events are rolled up twice, THE RollupEngine SHALL produce identical sticky sets (rollup idempotence).

### Requirement 12: Two-Tier Day-Wise Mindmap Projection (Zero DB Bloat)

**User Story:** As a learner, I want a micro-map of exactly what I touched today, so that the mindmap stays readable at 8 AM revision.

#### Acceptance Criteria

1. WHEN `getDayMindmap(events, artifacts, concepts, dayKey, tz)` is invoked, THE MindmapProjector SHALL return only approved concepts having at least one event on `dayKey` (bounded 2 to 8 in normal usage), each with its parent module pillar and top linked artifacts and errors.
2. Every node in the projection SHALL correspond to a concept that exists in the approved concept tree and has at least one event on `dayKey` (day-wise integrity).
3. THE MindmapProjector SHALL implement the projection as a pure read-time function creating no persistent database tables or side effects.
4. WHEN the day has zero matching events, THE MindmapProjector SHALL return an empty projection rather than an error.
5. WHEN a concept touched on the day has `approved = false`, THE MindmapProjector SHALL exclude the concept from the Tier-2 projection.

### Requirement 13: MCP Safety Envelope

**User Story:** As an AI-agent user, I want a hard safety envelope on MCP tools, so that my personal AI can read my work but never destroy it.

#### Acceptance Criteria

1. THE McpSafety module SHALL validate request payloads against the 6 tool schemas (`corpus_today`, `corpus_search`, `corpus_concept`, `corpus_stuck`, `corpus_log`, `corpus_sticky`) and SHALL reject unknown tools and malformed arguments.
2. THE McpSafety module SHALL expose zero delete or update tool schemas.
3. WHEN a write tool (`corpus_log` or `corpus_sticky`) executes, THE McpSafety module SHALL permit at most one appended `BronzeEvent` per invocation.
4. WHEN any read tool returns artifact text, THE McpSafety module SHALL wrap the payload as `{ "untrusted_user_content": true, "data": ... }` so artifact content is neutralized against indirect prompt injection.
5. WHEN a tool response omits the untrusted-content wrapper on user content, THE McpSafety module SHALL reject the response before egress.
6. IF a tool payload attempts a delete or update operation, THEN THE McpSafety module SHALL reject the payload with a descriptive error.

### Requirement 14: Property-Based Test Suite

**User Story:** As the CORPUS engineer, I want fast-check properties P1–P9 codified as tests, so that correctness is continuously verified, not assumed.

#### Acceptance Criteria

1. THE System SHALL implement property-based tests P1–P9 (append-only, idempotent ingest, monotonic version chain, freshness bounds/monotonicity, honesty reachability, day-wise mindmap integrity, IST day-bucket conservation, MCP safety, bronze-to-gold replay equivalence) in `packages/engine/tests/engine.pbt.test.ts` runnable with `vitest --run`.
2. WHEN fast-check generates adversarial event sequences, THE System SHALL either satisfy every property or report the minimal failing counterexample.
3. WHEN the PBT suite runs twice with the same seeds, THE System SHALL produce identical results.

### Requirement 15: Windows / Real-World Edge Cases

**User Story:** As a C-DAC student on institute Windows and Linux VMs, I want the engine to handle messy real-world traces, so that nothing is lost or mis-bucketed.

#### Acceptance Criteria

1. WHEN a `NormalizedItem` carries a Windows origin path (backslashes, drive letters, spaces, non-ASCII characters), THE System SHALL normalize path separators and SHALL strip the user home segment, producing a portable relative `origin_path` and the same `lineage_key` as the POSIX equivalent of the same file.
2. WHEN a save produces a metadata-only trace (file locked or unreadable, no content), THE System SHALL accept the trace, SHALL NOT create an artifact version, and SHALL record a touch event with `evidence = 'none'`.
3. WHEN a shell event carries a non-zero `exitCode`, THE System SHALL record the run with a normalized error signature and SHALL NOT promote the concept to `owned`.
4. WHEN duplicate saves of identical content arrive concurrently (same `idem_key`), THE System SHALL admit exactly one ingest and treat the rest as no-op touches.
5. WHEN a concept referenced by an event no longer exists in the syllabus, THE System SHALL retain the event in Bronze with the dangling reference and SHALL flag the concept as `unmapped` in rollup rather than discarding the event.
6. WHEN a `.ipynb` trace has executed cells but also a paste-burst edit-delta, THE HonestyEngine SHALL prioritize the paste-burst rule and mark the concept `borrowed` until a later unassisted proof or verify.

### Requirement 16: Configuration and Determinism Defaults

**User Story:** As a tinkerer, I want decay and rule parameters in JSON config, so that heuristics are tunable without code changes.

#### Acceptance Criteria

1. THE System SHALL load decay parameters from `config/decay.json` with documented defaults `{ ghost: 3, borrowed: 5, owned: 10 }` days.
2. WHEN `config/decay.json` is absent or malformed, THE System SHALL fall back to the documented defaults and SHALL report a warning through a returned result field, without throwing.
3. WHEN two engine invocations receive the same events, artifacts, concepts, config, and clock value, THE System SHALL produce identical outputs (full determinism).

## Constraints

- TypeScript only; Node `>= 20`; npm workspaces; `zod` validation at every boundary; `vitest` + `fast-check` for tests.
- `packages/engine` MUST remain 100% pure: no DOM, no `fetch`, no `fs`, no Supabase imports.
- No UI components, no WASM runtimes, no Supabase client code in this feature.
- Day bucketing defaults to `Asia/Kolkata`.

## Non-Goals

- In-browser code execution runtimes (Pyodide, DuckDB-WASM, WebContainers, Sandpack).
- LLM-backed linking, verification, or synthesis (deterministic fallbacks only at this layer).
- Database migrations, triggers, and edge function deployment (covered by later features).
- Any UI surface from the ui-atelier steering (later layer).

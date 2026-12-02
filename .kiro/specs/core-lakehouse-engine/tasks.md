# Implementation Plan: core-lakehouse-engine

## Overview

Lean, dependency-ordered implementation of the pure TypeScript core (`@corpus/contracts` + `@corpus/engine`) in scaffold, contracts + pure utilities, normalize, domain modules (Wave 3A parallel, then Wave 3B state/pipeline), and the fast-check PBT suite waves. No UI, no WASM, no Supabase client code. Unit tests are lean examples/edge cases only — they must not duplicate P1–P9 coverage.

## Tasks

### Wave 0: Scaffolding

- [x] 0.1 Create `packages/contracts/package.json` and `packages/engine/package.json` as npm workspace packages (`@corpus/contracts`, `@corpus/engine`), with `type: module`, output entry points, `vitest` + `fast-check` dev deps on `packages/engine`, and root `typecheck` wiring. Contracts has zero runtime deps beyond `zod`.
- [x] 0.2 Add `config/decay.json` with `{ "ghost": 3, "borrowed": 5, "owned": 10 }` (host-side data; the engine never reads files from disk).

### Wave 1: Contracts + pure utilities (parallel)

- [x] 1.1 `packages/contracts/src/normalized-item.ts`: Zod schemas for `NormalizedItem` incl. `meta` open object with documented keys and `editDelta` non-negative int validation; `ArtifactKind`, `EventKind`, `Source`, `Evidence` enums. All types inferred (no hand-written entity types).
- [x] 1.2 `packages/contracts/src/{event,artifact,concept,state,sticky,mindmap,mcp}.ts`: schemas for `BronzeEvent`, `SilverArtifact`, `ConceptNode`/`ConceptLink`/`SyllabusModule`, `ConceptState` (SCD-2 fields), `StickyNote`/`DailySheet`, `DayMindmapProjection`, `MCPToolPayload` for the 6 tools + untrusted envelope. Re-export from `index.ts`.
- [x] 1.3 `packages/engine/src/sha256.ts`: pure synchronous FIPS 180-4 `sha256Hex(input: string): string` — zero `node:crypto`, zero async, byte-identical hex digest across Node/Deno/browser. Verify against FIPS known-answer vectors.
- [x] 1.4 `packages/engine/src/clock.ts` (`Clock`, `systemClock`) and `packages/engine/src/config.ts`: `parseDecayConfig(raw?: unknown): { config; warnings }` (never throws, `DEFAULT_DECAY` fallback) and `validateSyllabus(raw)` (unique slugs; `sum(module.hours) === syllabus.total_hours` — no hardcoded 1200; concept weights positive and within ±1 of `module.hours`; descriptive `{ ok: false, error }`).
- [x] 1.5 `packages/engine/src/date-bucket.ts`: `dayKey(ts, tz = 'Asia/Kolkata')` via `Intl.DateTimeFormat('en-CA', ...)` — zero-dependency Wave-1 leaf shared by rollup, mindmap, and pipeline (removes the Wave-3 hidden dependency).

### Wave 2: normalize (depends on 1.1, 1.3)

- [x] 2.1 `packages/engine/src/normalize.ts` — Redactor: ordered regex passes for AWS keys, GitHub tokens, OpenAI/Gemini keys, Bearer tokens, `.env` assignments (`export`/plain/`$NAME=` variants, any quoting); placeholders `[REDACTED:kind]`; idempotent by construction; returns `{ text, redactionsCount }`.
- [x] 2.2 Same file — `normalizePath`: backslash→slash, strip drive letters and user-home prefixes, collapse slashes; Windows and POSIX forms of the same file yield identical `origin_path` and `lineage_key`.
- [x] 2.3 Same file — ContentHasher `contentHash(kind, redactedText) = sha256Hex(kind + "\n" + text)` and LineageResolver: equal latest hash → touch event only; new hash → `version + 1` preserving prior versions; contiguous `1..n`; metadata-only traces emit `evidence: 'none'` touches and no version; duplicate `idem_key` ingests admitted once, rest no-op touches; human-readable `lineage_key = ${kind}:${normalizedStem}` with trailing version suffixes stripped via `/(?:[_\-\s]+(?:v\d+|final\d*|copy\d*|draft\d*|new|old))+$/i` so `lab4.py` and `lab4_final2.py` share `py:lab4`.

### Wave 3A: domain modules (parallel; depend on Wave 2 + contracts — no inter-module imports)

- [x] 3.1 `packages/engine/src/linker.ts`: keyword scoring (title ×3, imports/headings ×2, text ×1), top-2 above threshold `method: 'rule'`; `manualConceptSlug` → `confidence 1.0, method: 'user'`, never overwritten; unapproved excluded; `unmapped` result with no concept records.
- [x] 3.2 `packages/engine/src/honesty.ts`: rules R1–R5, paste-burst detection (`linesAdded >= 60` + `version === 1` or `secondsSincePrev < 10` + `ai` within 20 min), timestamp-ordered fold (confluence), unreachable `ghost → owned` without proof/verify, `stillFuzzy` demotion, `exitCode !== 0` never promotes.
- [x] 3.3 `packages/engine/src/mindmap.ts`: `getDayMindmap(events, artifacts, concepts, conceptStates, dayKey, tz)` — approved concepts only, ≥ 1 event that day, parent pillar + top-2 artifacts + day errors, empty projection on empty day, zero side effects; uses `dayKey` from `date-bucket.ts` and receives precomputed `ConceptState[]`.
- [x] 3.4 `packages/engine/src/mcp-safety.ts`: 6-tool registry, unknown-tool/malformed-arg rejection, zero delete/update schemas, write handlers emit at most one `BronzeEvent`, `assertSafeResponse` enforcing the `{ untrusted_user_content: true, data }` wrapper before egress.

### Wave 3B: state-dependent modules (parallel; run after all of Wave 3A)

- [x] 3.5 `packages/engine/src/freshness.ts`: clamped `R(t) = max(1e-6, min(1, exp(-max(0, deltaDays) / S)))`, `S = S0[status] * (1 + 0.5 * min(reinforcements - 1, 6))` from injected config; bands fresh/fading/rotting; SCD-2 rows store event-driven fields only (status, lastReinforcedAt, stabilityDays, reinforcements, validFrom, validTo) with `valid_from`/`valid_to` closing on event-driven transitions — freshness/band derived at read time so time-only decay emits no rows; `getConceptStateAsOf(events, T, decayConfig)`; `projectFreshness(state, offsetDays)`.
- [x] 3.6 `packages/engine/src/rollup.ts`: imports `dayKey` from `date-bucket.ts`; accepts precomputed `ConceptState[]`; 25-minute session split, DailySheet stats with `verifiedCoverage <= touchedCoverage`, error-signature normalization (final line, strip numbers/addresses/paths/timestamps, hashed low-confidence fallback, `REPEAT_ERROR` ≥ 3 in 7 days), sticky rules (7 rules, dedup `(ruleId, conceptId)`, cap 5, deterministic priority, idempotent per day).
- [x] 3.7 `packages/engine/src/pipeline.ts`: pure orchestrator `processIngest(snapshot, rawItem, concepts, decayConfig, clock)` wiring validate (Zod) → redact → hash → lineage → link → honesty → freshness → updated snapshot + emitted `BronzeEvent[]`; shared verbatim by Supabase Edge Functions and the browser DemoPort.
- [x] 3.8 `packages/engine/src/index.ts`: public API re-exports (incl. `dayKey`, `processIngest`); add a purity guard (lint/test) failing the build on `node:*` / `fetch` / DOM / Supabase imports under `packages/engine/src`.

### Wave 4: fast-check PBT suite (depends on Wave 3B completion)

- [x] 4.1 `packages/engine/tests/engine.pbt.test.ts`: arbitraries (`arbNormalizedItem` with secret planting incl. `gho_`/`github_pat_`/`export`/`$NAME=` variants, `arbEventSeq`, `arbConceptTree`, `arbTsPairs`, `arbWindowsPaths`) plus lean unit examples (redaction fixtures, seed validation for both the C-DAC 1200-hour seed and a synthetic non-1200 syllabus, lineage `_final2` fixture `lab4.py`/`lab4_final2.py` → `py:lab4`, IST boundary pair `18:29:59Z`/`18:30:00Z`, paste-burst/ipynb conflict, metadata-only trace, sha256 vectors, one `processIngest` end-to-end example) — no redundant unit tests duplicating P1–P9.
- [x] 4.2 Implement properties P1–P9 (append-only; idempotent ingest/normalization; monotonic version chain; freshness bounds; honesty reachability; day-mindmap integrity; IST bucket conservation; MCP safety; replay equivalence) and auxiliary properties A1–A4 (schema rejection/idempotence, user-link precedence, rollup determinism, full-pipeline determinism), each as a single fast-check test, ≥ 100 iterations, fixed seeds, tagged `Feature: core-lakehouse-engine, Property N: <text>`, runnable with `vitest --run`.
- [x] 4.3 Wire root `npm test` to run the suite once (no watch); confirm two consecutive runs with the same seed produce identical results.

### Wave 5: Acceptance

- [x] 5.1 Verify all requirements 1–16 acceptance criteria pass: full `typecheck`, `vitest --run` green, purity guard green, and `@corpus/contracts` dependency check (only `zod`).

## Task Dependency Graph

```mermaid
flowchart TD
  W0["Wave 0: scaffold packages + config"] --> C1["1.1-1.2 contracts schemas"]
  W0 --> SHA["1.3 sha256"]
  W0 --> CFG["1.4 clock + config"]
  W0 --> DB["1.5 date-bucket"]
  C1 --> NRM["Wave 2: normalize (redact, path, hash, lineage)"]
  SHA --> NRM
  NRM --> LN["3.1 linker"]
  NRM --> HON["3.2 honesty"]
  NRM --> MM["3.3 mindmap"]
  C1 --> MM
  DB --> MM
  C1 --> MCP["3.4 mcp-safety"]
  LN --> FR["3.5 freshness"]
  HON --> FR
  CFG --> FR
  FR --> RU["3.6 rollup"]
  DB --> RU
  LN --> PIP["3.7 pipeline"]
  HON --> PIP
  FR --> PIP
  NRM --> PIP
  PIP --> IDX["3.8 index + purity guard"]
  RU --> IDX
  MM --> IDX
  MCP --> IDX
  IDX --> PBT["Wave 4: engine.pbt.test.ts P1-P9 + A1-A4"]
  PBT --> ACC["Wave 5: acceptance run"]
```

```json
{
  "waves": [
    { "id": 0, "name": "wave-0-scaffold", "tasks": ["0.1", "0.2"], "dependsOn": [] },
    { "id": 1, "name": "wave-1-contracts-utils", "tasks": ["1.1", "1.2", "1.3", "1.4", "1.5"], "dependsOn": [0] },
    { "id": 2, "name": "wave-2-normalize", "tasks": ["2.1", "2.2", "2.3"], "dependsOn": [1] },
    { "id": 3, "name": "wave-3A-parallel-domain", "tasks": ["3.1", "3.2", "3.3", "3.4"], "dependsOn": [2] },
    { "id": 4, "name": "wave-3B-state-pipeline", "tasks": ["3.5", "3.6", "3.7", "3.8"], "dependsOn": [3] },
    { "id": 5, "name": "wave-4-pbt", "tasks": ["4.1", "4.2", "4.3"], "dependsOn": [4] },
    { "id": 6, "name": "wave-5-acceptance", "tasks": ["5.1"], "dependsOn": [5] }
  ]
}
```

## Notes

- Task granularity is one module or one test concern per task; everything inside a wave is parallelizable.
- Wave 3A (tasks 3.1–3.4) modules depend only on contracts types, sha256, and normalize outputs — never on each other — keeping them parallel without merge conflicts. Wave 3B (tasks 3.5–3.8) runs after 3A and consumes its outputs plus precomputed `ConceptState[]`; `dayKey` lives in Wave-1 `date-bucket.ts` so no Wave-3 module owns it.
- The PBT suite (Wave 4) is the primary verification surface; unit tests stay lean and example-based.
- Six refinements are traceable: (1) date-bucket extraction + Wave 3A/3B split (tasks 1.5, 3.1–3.8), (2) Redactor idempotence/coverage (task 2.1, design Redactor table, Property 2), (3) event-only SCD-2 rows with read-time freshness (task 3.5, design freshness.ts, Property 9), (4) syllabus `total_hours` validation (tasks 1.4, 4.1), (5) `_final2` lineage chaining (design LineageResolver, tasks 2.3/4.1 fixture), (6) `processIngest` orchestrator (task 3.7, design pipeline.ts, Properties 9/A4).

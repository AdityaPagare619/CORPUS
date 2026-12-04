# kiro-log.md — Living Kiro Log

Append **2 lines** whenever a Kiro hook blocks an error, a property-based test catches an edge case, or steering fixes Kiro's output. This log is the source of truth for the Kiroween Devpost write-up and the dev.to bonus blog.

## Entries

## 2026-12-02 — Milestone 1: Pure Core Lakehouse Engine (`core-lakehouse-engine`)

- **Spec Strategy (Requirements-First → Design → Parallel Waves):** Authored 16 EARS requirement groups covering `@corpus/contracts` and `@corpus/engine`, then formalized 9 core Correctness Properties (P1–P9) plus 4 auxiliary invariants (A1–A4) in `design.md`.

- **Six Principal Design Catches Resolved Before Code Generation:**

  1. Extracted `dayKey(ts, tz)` into a zero-dependency Wave-1 leaf (`date-bucket.ts`) and split Wave 3 into 3A (parallel domain) and 3B (state/pipeline) to eliminate hidden parallel merge conflicts.

  2. Tightened secret redaction with `gh[pousr]_` / `github_pat_` coverage and an `env_assignment` negative lookahead `(?!\s*["']?\[REDACTED:)` so `redact(redact(x)) === redact(x)` holds with stable `redactionsCount` (Property P2).

  3. Kept SCD Type 2 rows strictly event-driven while deriving `R(t)` and freshness bands at read time (`getConceptStateAsOf`), eliminating time-tick DB bloat while preserving Bronze-to-Gold replay equivalence (Property P9).

  4. Removed hardcoded `1200` syllabus lock-in in `validateSyllabus` in favour of `sum(module.hours) === total_hours` with `±1` concept-weight rounding tolerance so any global course JSON works.

  5. Added version-suffix stripping (`_final2`, `_v2`, `_copy`) in `deriveLineageKey` so `lab4.py` and `lab4_final2.py` chain into one human-readable lineage (`py:lab4`).

  6. Added pure orchestrator `processIngest` (`pipeline.ts`) so Supabase Edge Functions and browser `DemoPort` execute identical logic.

- **Verification Results:** `22/22` spec tasks complete · `npm run typecheck` clean · `301/301` Vitest tests green across two identical consecutive runs (`14` fast-check properties at ≥100 iterations each, fixed seeds; `92` mechanical purity assertions scanning `packages/engine/src/*.ts` for zero I/O, DOM, `fetch`, or Supabase imports; `@corpus/contracts` locked to `zod` only).

## Supabase Power Live Audit — Domain 2 (2026-12-03, project `mximtgfwtzfjpjkmvxtr`)

Verified via Management API (`sbp_` PAT) + live REST/Edge calls. No secrets recorded.

- **Migration idempotency:** full `001_corpus_lakehouse.sql` re-applied live 3× with no error. Realtime adds now use `EXCEPTION WHEN duplicate_object` guards.
- **Check 1 — 9 tables + RLS:** PASS. All 9 tables present with `relrowsecurity = true`.
- **Check 2 — Bronze policy lock:** PASS. `events` has only `events_select_own` (SELECT) and `events_insert_own` (INSERT).
- **Check 3 — Append-only trigger:** PASS. In a rolled-back DO block, `UPDATE events SET kind='note'` and `DELETE` both raised `events are append-only`; 0 test users left.
- **Check 4 — `mcp_tokens` hash exposure:** PASS. 0 SELECT/ALL policies; `authenticated` has no table or `token_hash` column SELECT; `list_my_mcp_tokens()` is SECURITY DEFINER returning 6 metadata columns only (verified from source, not invoked as a token owner).
- **Check 5 — Realtime publication:** PASS. `events` and `stickies` are in `supabase_realtime`.
- **Live smoke test found 2 bugs in `seed_user_workspace`:** (1) `42P01` illegal reference to `c` inside `JOIN … ON` in the `parent_id` update; (2) `42804` CASE mixing `time` and `interval` for `hourIST`. Both fixed in the migration and re-applied. The seed RPC had never succeeded live before this.
- **Deno bundle:** hosted bundler ignored `sloppy-imports`; relative imports in `contracts`, `engine`, `supabase/functions` rewritten to explicit `.ts` (21 files) with `allowImportingTsExtensions` (base keeps `noEmit: true`; CLI bundles via esbuild).
- **`ingest` deployed** (`verify_jwt=false`). `GET ?health=1` → HTTP 200 `{ok:true, service:"corpus-ingest"}`.
- **Authenticated smoke (temp confirmed user, then `purge_user()` + admin delete):** seed RPC 204 (77 concepts, 27 seed artifacts, 3466 ms client-measured); ingest 200 → 1 artifact `sql:smoke_window` v1, user link `dbms.sql.window` (conf 1.0), SCD-2 rebuilt, 2 rule stickies, `pipeline_runs` ok (5046 ms server); replay with same `idemKey` → no new artifact; no auth → 401; `mark_run` → 1 `run` event `evidence='claimed'` + concept_state rebuilt. Final live state: 0 users / 0 rows.
- **Open items:** Anonymous Sign-Ins are OFF (`external_anonymous_users_enabled=false`), so incognito judges currently get OFFLINE SANDBOX. Seed takes ~3.5 s and ingest ~4–5 s server-side, above the < 2 s target.
- **Gates:** `npm run typecheck` 0 · `npm test` 455/455 (incl. `purity.test.ts` 92, `adapter-boundary.test.ts` 8) · `npm run build --workspace=packages/cli` 0 · `npm run build --workspace=apps/web` 0 (JS 196.29 kB gz).

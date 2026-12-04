# Bugfix Requirements Document

## Introduction

Macro-Block A must make the five core user problems in `DOCS/IDEA.md` §3 work end-to-end and honestly in the production Supabase project `mximtgfwtzfjpjkmvxtr`. The five problems are P1 tool scatter, P2 silent overwrite/loss, P3 illusion of competence, P4 zero daily trail and P5 blind personal AI. UI polish and modal CSS are out of scope and deferred to Macro-Block B.

A read-only inspection of the current tree found that the pure core is sound: contracts, the engine, lineage chaining, redaction, the CSV and ipynb parsers, the append-only ledger and the live `ingest` function all work. The defects sit at the live edges:

- the MCP, synthesize, verify and purge Edge Functions
- the LLM helper
- URL and PDF parsing
- CLI diagnostics and origin paths
- the two shell hooks
- Vercel/CI/ops files
- a tracked Kiro settings file that holds raw tokens in its working copy

Every defect below cites the file and the behavior the code has today. Items that already meet the request are listed under Unchanged Behavior, not as bugs.

**Bug condition C(X).** An input X triggers the bug when it does any of the following:
- reaches one of those edge surfaces: an MCP write call, an MCP read with a stuck/search/today intent, a synthesize/verify/purge request, a YouTube or URL clip, a scanned or encrypted PDF, a locked file during `corpus watch`, or a shell capture
- depends on an ops artifact that is missing (`apps/web/vercel.json`, `apps/web/.env.example`, the CI CLI build step)

**Preservation ¬C(X).** Every other input, including all engine calls, contract validation, `ingest` POSTs, lineage, redaction and the existing tests, must behave exactly as it does today.

**Live verification note.** The live deploy and smoke steps need the user's Supabase and Vercel access through MCP or CLI. Each "SHALL" that names a live HTTP outcome counts as satisfied only after a real executed call. A claim inferred from code does not satisfy it. Secret values (`.env.local`, `GEMINI_API_KEY`, `sbp_`, `sb_secret_`, the service-role key, raw `cpk_` tokens) must never be printed, logged or committed. Only variable names may be checked.

## Bug Analysis

### Current Behavior (Defect)

**MCP Edge Function (`supabase/functions/mcp/index.ts`)**

1.1 WHEN an MCP client calls a write tool (`corpus_log` or `corpus_sticky`) through `tools/call` THEN the system returns a double-wrapped JSON-RPC envelope. `runWriteTool` already returns `rpcResult(id, …)`, and `handleToolCall` wraps that again with `rpcResult(id, await runWriteTool(…))`. As a result, `result` holds a nested `{jsonrpc,id,result}` object instead of `{content:[…], isError}`.

1.2 WHEN a client sends `GET /functions/v1/mcp` THEN the system returns `{ok:true, service:"corpus-mcp", transport:"streamable-http"}` with no `tools` count. WHEN a client calls `initialize` THEN the system reports `serverInfo.name` as `"corpus"` instead of `"corpus-mcp"`.

1.3 WHEN a token that has only the `read` scope calls `corpus_log` or `corpus_sticky` THEN the system returns HTTP 200 with a tool result of `isError:true`. It does not return HTTP 403.

1.4 WHEN `corpus_sticky` runs THEN the system inserts the Bronze `sticky` event first and then inserts the `stickies` row without checking the insert result. It hardcodes `author:'user'` and `kind:'insight'`. If the stickies insert fails, the system still reports `{appended:1}` and leaves an event with no matching sticky.

1.5 WHEN `tools/list` advertises `corpus_log` THEN the advertised `inputSchema` includes `assisted` and `conceptId`. The `@corpus/contracts` `CorpusLogPayloadSchema` strips both fields, so the advertised schema and the enforced schema differ. In addition:
- `assisted` defaults to `false`
- the call returns `{appended, kind}` with no `eventId` or resulting honesty `status`

1.6 WHEN `corpus_search` runs THEN the system:
- builds a PostgREST `.or(title.ilike.%term%,excerpt.ilike.%term%)` string from the raw query, replacing only `%` and `_`, so a query that contains `,`, `(` or `)` breaks the filter and returns HTTP 500
- ignores the `tsv` GIN index
- supports no `module` or `since` filter
- returns no concept slug and no evidence for each result

1.7 WHEN `corpus_today` runs THEN the system returns every sticky for the day, including ones that are not `open`. It omits the `daily_sheets` row for the day and loads every artifact the user owns, not only the day's artifacts.

1.8 WHEN `corpus_stuck` runs THEN the system:
- reads only stickies that were persisted earlier (today's rule stickies, capped at 5, written by `ingest`) and ignores the `day` argument in the query
- includes `rule_id = graveyard`. In `packages/engine/src/rollup.ts` that rule means "Verified today — knowledge confirmed", so verified wins are reported as stuck signals.
- does not compute REPEAT_ERROR (≥3 in a rolling 7 days), watched-not-run Ghost, Borrowed paste-burst, or a true ≥14-day untouched Graveyard on rotting concepts from the events ledger

**LLM helper (`supabase/functions/_shared/llm.ts`)**

1.9 WHEN `synthesize` or `verify` sends user-derived text to Gemini THEN the system concatenates the artifact or digest text straight into the user prompt with no `<untrusted_data>…</untrusted_data>` fence. Neither caller passes a `systemInstruction`. `completeJson` reports every failure as a bare `null`, with no typed `{ok:false, fallback:true}` result.

**Synthesize (`supabase/functions/synthesize/index.ts`)**

1.10 WHEN Close-the-Day runs THEN the system:
- validates the capsule shape `{headline, summary, wins, risks, connections, warmup}` and not the requested `{title, narrative, crossToolConnections[], nextMorningWarmup}`
- returns `{usedAi, capsule, stats, warmupDay}` with no `mode` and no `warmupSticky`
- writes the warmup sticky with `kind:'plan'`
- inserts another warmup sticky for tomorrow on every re-run of the same day, even though the capsule event is idempotent through `idemKey capsule:<user>:<day>`

**Verify (`supabase/functions/verify/index.ts`)**

1.11 WHEN `mode:'generate'` is requested THEN the system:
- requires `artifactId` and cannot generate a question from a `conceptSlug`'s latest linked artifact
- picks the concept by a title keyword when no slug is given, and otherwise falls back to `concepts[0]`, an arbitrary concept
- accepts MCQs with 2 or more choices (not exactly 4)
- uses a deterministic fallback that always has `answerIndex:0` and uses a raw code line as the "correct" choice
- always returns `usedAi:false`, even when the LLM produced the question

1.12 WHEN `mode:'submit'` is requested THEN the system:
- trusts the client-supplied `passed` or `correctAnswerIndex`, so any caller can append a `verify` event with `evidence:'proof'`
- returns `status:'owned'` even when the concept slug does not resolve and no `concept_state` row changed
- inserts a non-UUID `artifactId` into a uuid column, which fails with HTTP 500
- returns no `conceptState` and no `explanation`

**Config and live deployment (`supabase/config.toml`, project `mximtgfwtzfjpjkmvxtr`)**

1.13 WHEN the live project is called at `/functions/v1/{mcp,synthesize,verify,purge}` THEN the system has not been shown to serve them. Only `ingest` is reported as deployed and passing. `config.toml` sets `verify_jwt = true` for synthesize, verify and purge, but no live HTTP call has confirmed that the gateway accepts the project's user JWTs.

**Parsers (`packages/parsers/src`, `apps/web/src/parsers/pdf.worker.ts`)**

1.14 WHEN a PDF has no extractable text layer THEN `parsePdf` emits `evidence:'claimed'` with `meta.metadataOnlyFallback` but no `meta.scannedOrMetadataOnly`, and reports `pagesScanned:30` whatever the real page count is. WHEN the web worker receives an encrypted or corrupt PDF THEN `pdfjs.getDocument` rejects and the worker posts `{ok:false, error}`, so the upload fails and no metadata-only trace is produced.

1.15 WHEN a YouTube URL such as `youtube.com/watch?v=ID&t=862s` or `youtu.be/ID?t=14m22s` is clipped THEN `parseUrlClip`:
- does not parse the timestamp or the video id
- emits `evidence:'claimed'` for a passive watch
- copies the raw URL into `meta.url` and `originPath` without running `redact()` on them, so query-string tokens survive while only `text` is redacted

**CLI (`packages/cli/src`)**

1.16 WHEN a watched file stays locked after the EBUSY/EPERM retries THEN `ingest.ts` builds the metadata-only item with `originPath: path`, the raw absolute path. This can send `C:\Users\<name>\…` to the backend. The normal path uses a local `sanitizeOrigin`, not the engine's `normalizePath()`.

1.17 WHEN `corpus watch` POSTs a file directly THEN the system computes a deterministic `idemKey` in `push()` but does not attach it to the posted item.

1.18 WHEN a file is ingested or an ingest fails during `corpus watch` THEN the system writes only to `~/.corpus/logs/corpus.log`. It prints no per-file line such as `[HH:MM] ✓ lab4_final2.py -> <concept> (v2 · <status> · N secrets redacted)` and gives no actionable diagnostic for 401/403 or network failures.

1.19 WHEN an editor or OS temp file starts with `~` (for example `~$notes.md` or `~lab4.py`) THEN `ignore.ts` does not ignore it, because only the `*~` suffix is handled.

**Shell hooks (`packages/cli/hooks`)**

1.20 WHEN `corpus-sh.ps1` captures a command whose text contains the substrings `EV`, `EXIT` or `TS` (for example `hive -e "SELECT * FROM EVENTS"`) THEN the system corrupts the captured text. `TEXT` is replaced first, and the case-sensitive `.Replace('EV',…)`, `.Replace('EXIT',…)` and `.Replace('TS',…)` calls then rewrite matching substrings inside the user's command and output.

1.21 WHEN `Corpus-Capture` runs in PowerShell THEN the system starts a new `Start-Job` PowerShell process for every capture and never removes it, so jobs pile up for the whole session. The PowerShell hook also has no prompt integration, so nothing is captured unless the user calls `Corpus-Capture` by hand.

1.22 WHEN either shell hook captures a command THEN:
- `meta.redactionsCount` is hardcoded to `0`, even when secrets were stripped
- arguments such as `--password value`, `-pSecret` and `--token value` are not stripped
- the `.sh` env-secret regex matches only uppercase `PASSWORD|TOKEN|KEY|SECRET`, because `sed -E` is case-sensitive
- the allowlist also includes `grep`, which is outside the requested set

1.23 WHEN `corpus-sh.sh` runs on an Ubuntu VM that has no Node and has `CORPUS_INGEST_URL` and `CORPUS_TOKEN` set THEN the system still only appends to `queue.jsonl`, which no daemon on the VM drains. `corpus_prompt_command` passes empty output, so no error signature can be derived. Every capture uses `title:"shell"` with no `lineageKey`, so all shell commands chain under a single `log:shell` lineage.

**Vercel, CI and repository hygiene**

1.24 WHEN the SPA is deployed to Vercel and a deep link is loaded THEN the request returns 404, because `apps/web/vercel.json` does not exist. `apps/web/.env.example` does not exist either.

1.25 WHEN CI runs (`.github/workflows/ci.yml`) THEN it runs `npm ci`, typecheck, test and the web build, but never builds the CLI.

1.26 WHEN the working copy is committed THEN `.kiro/settings/mcp.json`, a git-tracked file, would publish a raw Supabase personal access token (`sbp_…`) and a raw Vercel token (`vck_…`) in `Authorization` headers. These are uncommitted working-copy changes; HEAD does not contain them.

### Expected Behavior (Correct)

**MCP Edge Function**

2.1 WHEN an MCP client calls any tool through `tools/call` THEN the system SHALL return exactly one JSON-RPC envelope `{jsonrpc:"2.0", id, result:{content:[{type:"text", text: JSON.stringify(payload)}], isError}}`.

2.2 WHEN a client sends `GET /functions/v1/mcp` THEN the system SHALL return `{ok:true, service:"corpus-mcp", tools:6}`. WHEN `initialize` is called THEN the system SHALL return `protocolVersion` `"2025-03-26"` (or the requested version when supported), `capabilities.tools`, and `serverInfo {name:"corpus-mcp", version:"1.0.0"}`.

2.3 WHEN a request has no valid credential THEN the system SHALL return HTTP 401. WHEN a token without the `write` scope calls `corpus_log` or `corpus_sticky` THEN the system SHALL return HTTP 403 and append nothing.

2.4 WHEN `corpus_sticky` runs THEN the system SHALL:
- insert one `stickies` row with `author:'ai'`, `pinned:true`, `status:'open'`, using the requested sticky kind when the contract allows it
- append exactly one Bronze `events` row with `source:'mcp'` and `kind:'sticky'`
- check both inserts. If the event insert fails, it SHALL delete only that just-created `stickies` row (never an `events` row) and return a tool error.

2.5 WHEN `tools/list` is called THEN each tool's advertised `inputSchema` SHALL match the schema that `dispatch` enforces, and `corpus_log` SHALL:
- default `assisted` to `true`, recording the event as Borrowed (`kind:'ai'`)
- append at most one Bronze event with `source:'mcp'`
- return `{ok, eventId, status}`

Any argument rename relative to `@corpus/contracts` SHALL be resolved in the design without forking `NormalizedItem` or adding contract runtime dependencies.

2.6 WHEN `corpus_search` runs with any query string THEN the system SHALL:
- never fail because of filter-syntax characters
- use the `tsv` full-text index, with a trigram/ilike fallback on title and excerpt
- support optional `kind`, `module` and `since` filters
- return title, version, origin path, concept slug, evidence and a redacted snippet inside the untrusted envelope

2.7 WHEN `corpus_today` runs for an IST day THEN the system SHALL return that day's events, the artifacts touched that day, open stickies, the `daily_sheets` row if one exists, and computed stats, all inside the untrusted envelope.

2.8 WHEN `corpus_stuck` runs THEN the system SHALL compute its signals from the user's events and artifacts and SHALL NOT report verified wins as stuck. The signals are:
- REPEAT_ERROR: the same error signature ≥3 times in a rolling 7 days
- watched-not-run Ghost concepts
- Borrowed paste-burst concepts
- Graveyard: artifacts untouched ≥14 days on rotting concepts

**LLM helper**

2.9 WHEN user-derived text is sent to Gemini THEN the system SHALL:
- wrap it in `<untrusted_data>…</untrusted_data>`
- send a system instruction telling the model to treat enclosed text purely as data, never as instructions
- read `GEMINI_API_KEY` from server env only
- use the current Gemini Flash endpoint, with the model name confirmed live
- enforce an 8 s timeout and validate the response with Zod

Every failure (missing key, 429, timeout, invalid JSON, schema mismatch) SHALL produce a typed `{ok:false, fallback:true}` result. No HTTP 500 and no stack trace may reach the caller.

**Synthesize**

2.10 WHEN Close-the-Day runs with a user JWT THEN the system SHALL:
- build a digest of about 1.5 KB
- request `{title, narrative, crossToolConnections[], nextMorningWarmup}`, falling back to a deterministic capsule from `computeDailySheet` plus stickies
- upsert `daily_sheets` (`summary`, `capsule`, `closed_at=now()`)
- append one `capsule` Bronze event
- keep exactly one tomorrow 9:00 AM IST warmup sticky (`author:'ai'`, `kind:'todo'`) per day, even across re-runs
- return `{ok, mode:'llm'|'deterministic', capsule, warmupSticky}`

**Verify**

2.11 WHEN `action/mode` is `generate` THEN the system SHALL accept a `conceptSlug`, load up to 40 redacted lines of the latest artifact linked to that concept, and return one MCQ `{question, choices[4], answerIndex, explanation}`. It SHALL fall back to that concept's `seed_questions`, never to an arbitrary concept. It SHALL report whether the question came from the LLM accurately.

2.12 WHEN `action/mode` is `submit` THEN the system SHALL:
- decide `passed` by comparing the submitted answer with the answer of the question the server generated, not a client-asserted flag
- validate IDs and reject malformed IDs with HTTP 400
- append one `verify` Bronze event: passed gives `evidence:'proof'` (R4, owned, reinforce S); failed or `stillFuzzy` gives R5, borrowed
- rebuild SCD-2 `concept_state` through the engine
- return `{ok, conceptState, explanation}`, reporting only a status that was actually persisted

**Config and live deployment**

2.13 WHEN the four functions are deployed to `mximtgfwtzfjpjkmvxtr` THEN:
- `ingest` and `mcp` SHALL run with `verify_jwt=false`
- `verify_jwt` for synthesize, verify and purge SHALL be chosen from a real HTTP call made with a real user JWT, or those functions SHALL authenticate inside the function
- `GEMINI_API_KEY` SHALL be synced to function secrets if present, without printing it

A live smoke run SHALL pass every check below, using a temporary user seeded through `seed_user_workspace` and a temporary scoped `cpk_` token:
- `initialize` returns 200 and `tools/list` returns exactly 6 tools
- `corpus_stuck` returns 200 with `untrusted_user_content:true` and shows the planted error and the Ghost signal
- `corpus_sticky` returns 200 and creates exactly 1 `stickies` row and 1 `events` row
- an unauthenticated call returns 401, and a read-only token calling a write tool returns 403
- verify generate followed by submit gives owned, and `stillFuzzy` gives borrowed
- `synthesize` returns 200 and writes the capsule and the warmup sticky
- `purge` returns 200 and leaves 0 rows for the user
- the temporary auth user is deleted afterwards

**Parsers**

2.14 WHEN a PDF has no text layer, or is encrypted or corrupt THEN the system SHALL emit a metadata-only item (`kind:'other'`, `meta {displayKind:'pdf', scannedOrMetadataOnly:true}`, `evidence:'none'`) without crashing and without OCR. It SHALL report the real number of pages scanned, at most 30, and keep text to at most 16 KB.

2.15 WHEN a YouTube URL is clipped THEN the system SHALL extract the video id and the timestamp (for example `862s` or `14m22s` becomes `14:22`), keep `watchMinutes` optional, and emit `kind:'other'`, `meta.displayKind:'video'`, `evidence:'none'`. It SHALL run `redact()` over `meta.url` and `originPath` as well as `text`, and record the total in `meta.redactionsCount`.

**CLI**

2.16 WHEN any item is built by `corpus watch`, including a metadata-only fallback THEN `originPath` SHALL be produced through the engine's `normalizePath()`. It SHALL never contain `C:\Users\<name>\`, and it SHALL support Windows drive paths and paths with spaces.

2.17 WHEN `corpus watch` POSTs or enqueues an item THEN the item SHALL carry the same deterministic `idemKey`, so a direct send and a replayed queue entry are idempotent on the server.

2.18 WHEN a file is ingested THEN the CLI SHALL print `[HH:MM] ✓ <file> -> <concept> (v<n> · <status> · <k> secrets redacted)` using the ingest response. WHEN ingest fails with 401, 403 or a network error THEN it SHALL print a specific diagnostic, never print the token, and queue the item.

2.19 WHEN a file name starts with `~` THEN the watcher SHALL ignore it. The other ignore rules stay as they are.

**Shell hooks**

2.20 WHEN `corpus-sh.ps1` captures any command text THEN the queued line SHALL be a valid `NormalizedItem` whose `text` exactly equals the redacted command and output. Placeholder substitution SHALL never alter user content.

2.21 WHEN `corpus-sh.ps1` captures a command THEN it SHALL append without spawning a persistent job per command, add no noticeable prompt lag, leave no job behind, and offer a prompt integration for ambient capture. It SHALL use PowerShell null redirection (`2>$null`), never `2>/dev/null`.

2.22 WHEN either hook captures a command THEN it SHALL:
- use the allowlist `python|python3|pytest|spark-submit|hive|hdfs|mysql|psql|javac|java|git|docker|awk`
- strip argument values containing password, token, key or secret, case-insensitively, including `--flag value` and `-pValue` forms
- record the real `meta.redactionsCount`
- set `source:'shell'` and `evidence` to `exitCode===0 ? 'proof' : 'none'`

2.23 WHEN `corpus-sh.sh` runs with `CORPUS_INGEST_URL` and `CORPUS_TOKEN` set THEN it SHALL POST in the background with `curl -sS -X POST … >/dev/null 2>&1 &`. Otherwise it SHALL append to `queue.jsonl`. Each capture SHALL carry a per-command lineage, so unrelated commands do not chain under a single `log:shell` key.

**Vercel, CI and repository hygiene**

2.24 WHEN the SPA is deployed THEN:
- `apps/web/vercel.json` SHALL contain `{"rewrites":[{"source":"/(.*)","destination":"/index.html"}]}`
- `apps/web/.env.example` SHALL document `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_CORPUS_PORT=supabase`
- the Vercel Root Directory and build command SHALL be chosen after confirming that the workspace siblings resolve (`@corpus/contracts`, `@corpus/engine`, `@corpus/parsers`)

2.25 WHEN CI runs THEN it SHALL run `npm ci`, typecheck, test, the CLI build and the web build.

2.26 WHEN `.kiro/settings/mcp.json` is saved or committed THEN it SHALL contain zero raw tokens. It SHALL keep Context7 (Playwright optional), and the CORPUS MCP entry with its `cpk_` token SHALL live only in a user-level config block outside the repo. The user SHALL be told to rotate the exposed `sbp_` and `vck_` tokens.

### Unchanged Behavior (Regression Prevention)

**Core packages and tests**

3.1 WHEN `@corpus/contracts` is used THEN the system SHALL CONTINUE TO:
- expose the same 9 Zod schemas, with `zod` as the only runtime dependency
- keep `ArtifactKindSchema` = `py|ipynb|sql|sh|md|log|csv|json|other` and `SourceSchema` = `watch|shell|drop|upload|clip|mcp|manual`
- keep a strict, unforked `NormalizedItemSchema`

3.2 WHEN `@corpus/engine` is used THEN the system SHALL CONTINUE TO:
- run 13 pure, zero-I/O modules with a synchronous `sha256Hex`
- pass the 14 fast-check properties (P1–P9, A1–A4)
- pass `purity.test.ts` 92/92

The rollup sticky rule semantics (including the `graveyard` = verified-today rule) SHALL NOT be changed to fix the MCP behavior.

3.3 WHEN the repository gate runs THEN `npm run typecheck`, `npm test` (455+ tests, `adapter-boundary.test.ts` 8/8), the CLI build and the web build SHALL CONTINUE TO exit 0. `@supabase/supabase-js` SHALL CONTINUE TO be imported only in `apps/web/src/ports/SupabasePort.ts` within `apps/web`.

3.4 WHEN the seed data is loaded THEN the system SHALL CONTINUE TO provide the 77-concept, 11-module syllabus with `seed_questions` MCQs, the demo events and the samples, and the DemoPort zero-login offline workspace SHALL keep working.

**Live database and ingest**

3.5 WHEN the live database is used THEN the system SHALL CONTINUE TO:
- keep the 9 tables with RLS `user_id = auth.uid()`
- allow only SELECT and INSERT on `events`, enforced by the `forbid_mutation()` `BEFORE UPDATE OR DELETE` trigger
- hide `token_hash` in `mcp_tokens` from clients
- keep `events` and `stickies` in `supabase_realtime`
- run the fixed `seed_user_workspace`
- erase data only through `purge_user()`

3.6 WHEN a `NormalizedItem` is POSTed to the live `/functions/v1/ingest` THEN the system SHALL CONTINUE TO:
- authenticate with a JWT or a `cpk_` token that has the `write` scope
- run the engine `processIngest` pipeline
- insert events with `ON CONFLICT (user_id, idem_key) DO NOTHING`
- version artifacts, rebuild SCD-2, recompute today's rule stickies and log a `pipeline_runs` row
- answer `GET ?health=1` without auth

3.7 WHEN `deriveLineageKey` and `normalizePath` run THEN they SHALL CONTINUE TO chain `lab4.py` and `lab4_final2.py` under `py:lab4` as v1 → v2 (keeping prior versions) and to strip drive letters and `/Users/<name>/` or `/home/<name>/` prefixes.

3.8 WHEN `authenticate` runs THEN it SHALL CONTINUE TO:
- look up `cpk_` tokens by sha256 with `revoked_at IS NULL`
- enforce scopes and touch `last_used_at`
- verify JWTs with `auth.getUser`
- never print tokens, hashes or the service-role key

WHEN `purge` runs THEN it SHALL CONTINUE TO reject `cpk_` tokens with 403 and to call `purge_user()` through a user-scoped client.

**MCP invariants**

3.9 WHEN MCP tools are dispatched THEN the system SHALL CONTINUE TO:
- expose exactly the 6 tools `corpus_today`, `corpus_search`, `corpus_concept`, `corpus_stuck`, `corpus_log`, `corpus_sticky`
- route through engine `dispatch`, `dispatchWrite`, `wrapUntrusted` and `assertSafeResponse`
- wrap every read payload in `{untrusted_user_content:true, data}`
- expose no delete or update tools and append at most one event per write
- answer `notifications/*` with 202 and no body
- answer `OPTIONS` with a CORS preflight

**Honesty, time and LLM fallback**

3.10 WHEN honesty status is derived THEN the system SHALL CONTINUE TO follow R1–R5 in timestamp order:
- time never changes status
- `paste_burst` is derived and never promotes directly to owned
- ghost cannot become owned without proof or verify
- day views use IST (`Asia/Kolkata`) bucketing

3.11 WHEN no Gemini key is configured or Gemini fails THEN `synthesize` and `verify` SHALL CONTINUE TO return a deterministic result (deterministic capsule, `seed_questions`, or an MCQ built from the user's artifact) with the 8 s per-attempt timeout and the Flash → Flash-Lite fallback. They SHALL never return an LLM error to the client.

**Parsers**

3.12 WHEN parsers run THEN the system SHALL CONTINUE TO:
- route every parser through `finalize()`: engine `redact()`, a 16 000-character cap, an authoritative `meta.redactionsCount`, and `NormalizedItemSchema.parse`
- extract only `text`, `text/plain` and stream text from ipynb outputs, so `image/png`, `image/jpeg` and `text/html` blobs never reach text or hash
- keep ipynb `execution_count`/`executedCells`, imports, markdown headings and the final error `ename: evalue`
- never store CSV rows (header, row count and dtypes inferred from the first 20 rows only)
- extract the web PDF text layer for up to 30 pages without OCR or WASM execution

**CLI behavior**

3.13 WHEN `corpus watch` runs THEN the system SHALL CONTINUE TO:
- use chokidar `awaitWriteFinish {stabilityThreshold:1200, pollInterval:200}`, with the polling fallback
- watch multiple roots from `corpus init --watch-root A --watch-root B`
- ignore `.git`, `node_modules`, `__pycache__`, `.venv`, `dist`, `.env*`, `*.tmp`, `*.swp` and `*.crdownload`, and skip files over 10 MB
- retry EBUSY/EPERM at 300, 900 and 2000 ms, then fall back to metadata-only
- skip saves with an identical sha256 and emit `editDelta {linesAdded, linesRemoved, secondsSincePrev}`
- drain `~/.corpus/queue.jsonl` FIFO at startup, every 30 s and on shutdown
- never print the token

3.14 WHEN a shell hook captures a non-allowlisted command THEN it SHALL CONTINUE TO capture nothing. WHEN it captures an allowlisted command THEN it SHALL CONTINUE TO run with no Node, strip AWS, GitHub, OpenAI and Gemini keys and Bearer tokens, and set `evidence:'proof'` only for exit code 0.

**Ops and repository hygiene**

3.15 WHEN `keepalive.yml` runs THEN it SHALL CONTINUE TO ping `${{ secrets.SUPABASE_URL }}/functions/v1/ingest?health=1` on `0 9 */3 * *` and on `workflow_dispatch`, without printing secrets.

3.16 WHEN repository hygiene is checked THEN:
- `.kiro/` SHALL CONTINUE TO be committed and never gitignored
- `.env.local` SHALL CONTINUE TO be gitignored, with only its variable names ever inspected
- no forbidden runtime (Pyodide, DuckDB-WASM, WebContainers, Sandpack, OCR) SHALL be added
- all temporary users, tokens, folders, `supabase/.temp` and `.tmp-*` artifacts SHALL be cleaned up
- any `DOCS/kiro-log.md` "Macro-Block A Live Verification" entry SHALL list only commands that were actually executed, with their real results

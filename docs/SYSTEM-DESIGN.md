# CORPUS — SYSTEM-DESIGN.md (v2 · Principal Engineering Spec)

Companion to `IDEA.md`. Engineered for a **solo build in ~72 hours** with strict separation of concerns, zero fragile browser execution runtimes, and deterministic fallback at every boundary.

---

## 1. Architectural Principles

1. **Unified Ingest Contract Across All 5 Surfaces.** Whether a trace originates from `corpus watch` (local daemon), `corpus-sh` (shell hook), **Web Drag-and-Drop / Manual Upload**, Chrome Clipper (P1), or MCP, it is normalized into the exact same `NormalizedItem` Zod schema before hitting `/functions/v1/ingest`.
2. **Append-Only Truth.** `events` (Bronze) is strictly immutable via a Postgres trigger. Every Silver and Gold table is deterministically rebuildable from Bronze.
3. **Parse at the Edge, Store Normalized.** Heavy parsing (`.ipynb`, `.pdf`, `.csv`) and secret redaction happen on the client (Browser Web Worker for uploads; local Node process for `corpus watch`). The server receives compact, validated, redacted JSON (<25 KB).
4. **One Pure Engine, Three Hosts.** `packages/engine` contains zero I/O, zero network calls, and zero DOM APIs. It executes identically inside Supabase Edge Functions, inside the browser `DemoPort` fallback, and inside `fast-check` property-based tests.
5. **Zero DB Bloat on Mindmaps.** Syllabus concepts are a bounded template (~75–90 nodes). Day-wise mindmaps are pure read-time Gold projections—zero extra graph tables.
6. **Graceful Degradation.** No LLM $\rightarrow$ deterministic templates & `seed_questions`. No backend $\rightarrow$ automatic `DemoPort` offline fallback. No CLI installed $\rightarrow$ permanent Drag-and-Drop / Manual Upload works 100% in the browser.

---

## 2. High-Level System Architecture

```
 CAPTURE SURFACES (5 CHANNELS)               INGEST                 LAKEHOUSE (Supabase Postgres)          SERVE
┌─────────────────────────────────┐         ┌─────────────────┐     ┌──────────────────────────────┐     ┌──────────────────────┐
│ 1. `corpus watch` (Node CLI)    │         │                 │     │ BRONZE  events (append-only) │     │ Web App (Vite/React) │
│    Ctrl+S in Spyder / VS Code   │────────▶│  Edge Fn        │────▶│  forbid_mutation() trigger   │────▶│  Desk / Calendar /   │
│ 2. `corpus-sh` (Bash / PS1)     │ Norm.   │  `ingest`       │     │ SILVER  artifacts (SHA-256), │     │  2-Tier Map / Vault  │
│    hdfs/hive/python exit codes  │ Item    │  zod validate   │────▶│  concepts, concept_links     │     └──────────────────────┘
│ 3. Web Drag-Drop & Upload Modal │────────▶│  secret redact  │     │ GOLD    concept_state (SCD2),│     ┌──────────────────────┐
│    (ALWAYS ON · Web Worker)     │         │  dedupe + link  │────▶│  daily_sheets, stickies      │────▶│ MCP Server (Edge Fn) │
│ 4. Chrome MV3 Clipper (P1)      │         └────────┬────────┘     └──────────────┬───────────────┘     │  6 Streamable Tools  │
│ 5. External AI via MCP          │────────▶         │                             │                     └──────────────────────┘
└─────────────────────────────────┘                  ▼                             ▼
                                        packages/engine (pure TS)       1x/Day AI Compiler (Edge Fn)
                                        linker · paste-burst · status   cross-tool synthesis · 20s check
                                        freshness · day-map · stickies  interview triage (template fallback)
```

**Hosting Stack:**
* **Frontend:** Static SPA on Cloudflare Pages / Vercel.
* **Backend:** Supabase (Postgres 15+, Auth with Anonymous Sign-in + GitHub/Google, Edge Functions on Deno, optional Storage for binary thumbnails).

---

## 3. Capture Surfaces (Ambient + Permanent Manual Upload)

### 3.1 First-Class Web Drag-and-Drop & Manual Upload (`apps/web`)
* **Global `DropOverlay`:** Active on every route. Dropping any file immediately opens a non-blocking **StitchStrip** (`Bronze -> Silver -> Gold`).
* **Explicit `+ Upload / Suture` Modal:** Supports multi-file selection, pasting raw SQL/Python/terminal logs, pasting URLs (Colab, YouTube, Kaggle, GitHub), and **manual concept override** (if auto-linking confidence is low or the user wants to pin a specific syllabus node).
* **Web Worker Pipeline:** Files up to 10 MB are parsed off the main thread via `packages/parsers`, secrets are redacted locally before upload, and binary files (`.xlsx`, `.pbix`, `.twbx`, `.png`) store metadata + optional user note/screenshot without bloating Postgres.

### 3.2 `packages/cli` — `corpus watch` (~150 LOC, <15 MB RAM)
* Watches user-configured directories (`corpus init ~/CDAC_Labs ~/Downloads/CDAC`) using `chokidar` with a `1500ms` stability debounce.
* Hard-ignores `.git`, `node_modules`, `__pycache__`, `.venv`, `.env*`, and files >10 MB.
* Runs `packages/parsers` + secret redaction locally in Node, computes SHA-256 and **edit-delta telemetry** (`linesAdded`, `linesRemoved`, `secondsSincePrevSave`), and POSTs `NormalizedItem` JSON to `/functions/v1/ingest`.
* **Offline Queue:** If lab Wi-Fi drops, payloads append to `~/.corpus/queue.jsonl` and flush automatically on reconnect (safe due to `idem_key` idempotency).

### 3.3 `packages/cli/hooks` — `corpus-sh` (10-Line Shell Hook)
* Bash/Zsh (`PROMPT_COMMAND`) and PowerShell (`prompt` wrapper) hook filtered strictly to an allowlist of dev/study binaries (`python`, `python3`, `pytest`, `spark-submit`, `hive`, `hdfs`, `mysql`, `psql`, `javac`, `java`, `git`, `docker`, `awk`).
* Strips any CLI arguments matching secret flags (`-p`, `--password`, `TOKEN=`, `KEY=`).
* Emits `{ cmdBase, cwdName, exitCode, durationMs, normalizedErrorLine? }`. Exit code `0` emits `kind='run', evidence='proof'`; non-zero exit codes feed normalized error signatures into `REPEAT_ERROR`.

---

## 4. Data Model (Postgres + Strict RLS)

### 4.1 Bronze: `events` (Immutable Ledger)
```sql
create table events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users on delete cascade,
  ts          timestamptz not null default now(),
  source      text not null check (source in ('watch','shell','drop','upload','clip','mcp','manual','system')),
  kind        text not null check (kind in
              ('touch','watch','read','run','note','file','ai','verify','sticky','capsule')),
  artifact_id uuid,
  concept_id  uuid,
  evidence    text not null default 'none' check (evidence in ('none','claimed','proof')),
  payload     jsonb not null default '{}',
  idem_key    text,
  unique (user_id, idem_key)
);

create function forbid_mutation() returns trigger language plpgsql as $$
begin
  if current_setting('corpus.purge', true) = 'on' then return old; end if;
  raise exception 'events are append-only';
end $$;

create trigger events_no_mutation before update or delete on events
  for each row execute function forbid_mutation();
```
*Engineering check:* Because `on delete cascade` from `auth.users` fires row triggers, user deletion goes exclusively through `purge_user()` (`SECURITY DEFINER`, sets `local corpus.purge = 'on'`), satisfying both immutability and right-to-erase.

### 4.2 Silver: `artifacts`, `concepts`, `concept_links`
```sql
create table artifacts (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users on delete cascade,
  lineage_key  text not null,           -- e.g. 'ipynb:lab4_window_functions'
  version      int  not null default 1,
  content_hash text not null,           -- sha256(normalized_content + kind)
  kind         text not null,           -- notebook|sql|py|java|pdf|video|page|csv|terminal|image|note|ai_chat
  title        text not null,
  origin_path  text,                    -- relative path or URL (never raw C:\Users\<name>\)
  excerpt      text,                    -- capped at 16k chars, secrets redacted
  meta         jsonb not null default '{}',
  tsv          tsvector generated always as
               (to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(excerpt,''))) stored,
  first_seen   timestamptz not null default now(),
  last_touched timestamptz not null default now(),
  unique (user_id, content_hash),
  unique (user_id, lineage_key, version)
);

create table concepts (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users on delete cascade,
  slug           text not null,
  title          text not null,
  module         text not null,
  parent_id      uuid references concepts(id),
  weight_hours   numeric not null default 0,
  keywords       text[] not null default '{}',
  seed_questions jsonb not null default '[]',
  approved       boolean not null default true, -- AI-proposed concepts start false
  source         text not null default 'seed' check (source in ('seed','user','ai')),
  unique (user_id, slug)
);

create table concept_links (
  artifact_id uuid references artifacts on delete cascade,
  concept_id  uuid references concepts  on delete cascade,
  confidence  real not null,
  method      text not null check (method in ('rule','llm','user')),
  primary key (artifact_id, concept_id)
);
```

### 4.3 Gold: `concept_state` (SCD Type 2), `daily_sheets`, `stickies`, `mcp_tokens`, `pipeline_runs`
```sql
create table concept_state (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users on delete cascade,
  concept_id         uuid not null references concepts on delete cascade,
  status             text not null check (status in ('none','ghost','borrowed','owned')),
  band               text not null check (band in ('fresh','fading','rotting')),
  last_reinforced_at timestamptz not null,
  stability_days     real not null,
  reinforcements     int  not null default 0,
  valid_from         timestamptz not null,
  valid_to           timestamptz,       -- NULL = current active row
  cause_event_id     uuid
);
create unique index one_current_state on concept_state(concept_id) where valid_to is null;

create table daily_sheets (
  user_id   uuid not null references auth.users on delete cascade,
  day       date not null,
  tz        text not null default 'Asia/Kolkata',
  stats     jsonb not null,
  summary   text,
  capsule   jsonb,
  closed_at timestamptz,
  primary key (user_id, day)
);

create table stickies (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users on delete cascade,
  day         date not null,
  kind        text not null check (kind in ('insight','todo','stuck','plan')),
  author      text not null check (author in ('ai','rule','user')),
  body        text not null,
  rule_id     text,
  artifact_id uuid,
  concept_id  uuid,
  status      text not null default 'open' check (status in ('open','done','snoozed')),
  pinned      boolean not null default false,
  created_at  timestamptz not null default now()
);

create table mcp_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users on delete cascade,
  name         text,
  token_hash   text not null unique,
  scopes       text[] not null default '{read}',
  created_at   timestamptz default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);

create table pipeline_runs (
  id      bigserial primary key,
  user_id uuid not null references auth.users on delete cascade,
  stage   text not null,
  ok      boolean not null,
  n_in    int,
  n_out   int,
  ms      int,
  error   text,
  ts      timestamptz default now()
);
```

**RLS & Indexes:** Every table enforces `using (user_id = auth.uid())`. `events` permits `SELECT` + `INSERT` only. `mcp_tokens` is accessed exclusively via Edge Functions (service role). Indexes: `events(user_id, ts desc)`, `events(user_id, concept_id, ts)`, `artifacts using gin(tsv)`, `artifacts using gin(title gin_trgm_ops)`.

---

## 5. Pure Engine Logic (`packages/engine`)

### 5.1 Shared `NormalizedItem` Contract (`packages/contracts`)
```ts
export type NormalizedItem = {
  kind: ArtifactKind;
  title: string;
  lineageKey: string;
  originPath?: string;
  text: string;
  manualConceptSlug?: string;         // User override from Upload Modal
  meta: {
    imports?: string[];
    errorSignature?: string;
    exitCode?: number;
    editDelta?: { linesAdded: number; linesRemoved: number; secondsSincePrev?: number };
    executedCells?: number;
    watchMinutes?: number;
    redactionsCount?: number;
    [k: string]: unknown;
  };
  evidence: 'none' | 'claimed' | 'proof';
  events: Array<{ kind: EventKind; ts?: string; payload?: unknown }>;
  source: 'watch' | 'shell' | 'drop' | 'upload' | 'clip' | 'mcp' | 'manual';
  idemKey?: string;
};
```

### 5.2 Deterministic Concept Linking
1. If `manualConceptSlug` is provided (e.g., from Upload Modal), link with `confidence = 1.0, method = 'user'`. User overrides are never overwritten.
2. Otherwise, score every approved concept by weighted keyword/alias hits in `title` ($3\times$), `imports`/headings ($2\times$), and `text` ($1\times$). Keep top 2 above threshold (`method = 'rule'`).
3. If zero concepts pass threshold, attach to `unmapped` inbox pill on Today's Desk so the user can assign it in 1 click.

### 5.3 Honesty State Machine (v2 — Edit-Velocity Aware)
Evaluated deterministically in timestamp order per concept:

| Rule | Condition | Resulting Status |
|---|---|---|
| **R1** | Passive traces only (`watch`, `read`, `touch`, output-less file) | `ghost` |
| **R2** | `ai` event on concept **OR** `paste_burst` (`linesAdded >= 60`, `secondsSincePrev < 10` or `version === 1`, with an `ai` event within 20 min) and no later unassisted proof/verify | `borrowed` |
| **R3** | Unassisted `run` with `evidence = 'proof'` (executed `.ipynb` output OR shell `exitCode === 0` OR iterative multi-version edit chain without paste-burst) | `owned` |
| **R4** | `verify` event (20-second conceptual check passed) | `owned` |
| **R5** | `verify` event marked `"still fuzzy"` | `owned -> borrowed` |
| — | Time alone **never** changes `status`; it only decays `freshness` | |

### 5.4 Biological Freshness & SCD-2 Time Travel
$$R(t) = \exp\!\left(-\frac{t - t_{\text{last}}}{S}\right), \qquad S = S_0[\text{status}] \cdot \left(1 + 0.5 \cdot \min(\text{reinforcements} - 1,\; 6)\right)$$
* $S_0 = \{\text{ghost}: 3\text{d},\; \text{borrowed}: 5\text{d},\; \text{owned}: 10\text{d}\}$ (loaded from `config/decay.json`).
* Bands: `fresh` ($R \ge 0.70$), `fading` ($0.40 \le R < 0.70$), `rotting` ($R < 0.40$).
* New SCD-2 row written only on `status` or `band` transition. Historical time-travel at date $D$ queries `valid_from <= D < valid_to`; forward decay preview computes $R(t + \Delta d)$ purely client-side.

### 5.5 Two-Tier Mindmap Projection (Zero DB Bloat)
* **Full Course Mode:** Deterministic 3-column layout (`Module Pillar -> Concept Nodes -> Top 2 Linked Artifacts`) using fixed coordinates derived from the syllabus template—zero force-layout jitter when scrubbing time.
* **Day-Wise Micro-Map (`getDayMindmap(day)`):** Pure read-time projection over `events` for `day`. Returns only the 2–8 concepts touched on `day` and their exact artifacts/errors. Zero extra database tables.

### 5.6 Error Signatures & Sticky Rules
* **Error Normalization:** Extract final traceback line, strip line numbers, memory addresses, timestamps, and file paths $\rightarrow$ stable key (e.g., `AnalysisException: cannot resolve column`).
* **Deterministic Sticky Rules (Cap 5/day, deduped on `(rule_id, concept)`):** `WATCHED_NOT_RUN` (ghost $\ge 30$m watch, 0 runs) · `FADING_SOON` (owned entering fading in 48h) · `REPEAT_ERROR` ($\ge 3\times$ in 7d) · `UNFINISHED` (session ended on error) · `BEHIND_PACE` (module verified coverage $<$ plan $- 10\%$) · `GRAVEYARD` (artifact untouched $\ge 14$d on rotting node).

---

## 6. High-Leverage AI Policy (4 Focused Roles)

| AI Role | Trigger | Budget / Input | Deterministic Fallback |
|---|---|---|---|
| **1. Evening Cognitive Compiler** | 1x/day on "Close the Day" | ~1.5 KB Silver digest $\rightarrow$ JSON Capsule | Rule-based stickies + template Capsule |
| **2. 20s Conceptual Verify (P1)** | User clicks "Verify" on `Borrowed` node | ~40 lines of user's own file $\rightarrow$ 1 question + check | Pre-authored `seed_questions` per concept |
| **3. Interview Triage Pack (P1)** | User clicks "Triage Module" | Rotting + Borrowed + Repeat Error summary | Deterministic sorted recovery list |
| **4. `Ask` with Citations (P1)** | `⌘K` $\rightarrow$ Ask | Hybrid FTS + cited response | Ranked Postgres `tsvector` results |

* Provider-agnostic `LLMPort` (Gemini Flash-class server-side only; keys never exposed to browser).
* Per-user daily call cap + global circuit breaker. Any LLM timeout or quota error silently falls back to deterministic templates—never surfaces a raw error to a judge.

---

## 7. MCP Server (`supabase/functions/mcp`)

Streamable-HTTP MCP endpoint authenticated via `Authorization: Bearer cpk_...` (`sha256` lookup in `mcp_tokens`).

| Tool | Scope | Purpose |
|---|---|---|
| `corpus_today` `{date?}` | read | Daily sheet, stickies, active errors, verified-vs-passive pulse |
| `corpus_search` `{query, module?, kind?, since?}` | read | Versioned artifacts with provenance and redacted excerpt |
| `corpus_concept` `{slug}` | read | Status, band, SCD-2 history, linked artifacts |
| `corpus_stuck` `{}` | read | Repeat error signatures, watched-not-run ghosts, graveyard |
| `corpus_log` `{text, kind?, concept?, url?, assisted?}` | **write** | Appends exactly 1 bronze event (`assisted=true` marks Borrowed) |
| `corpus_sticky` `{text, kind, concept?, day?}` | **write** | Pins a live sticky note onto Today's Desk |

**Security:** Zero delete/update tools. Every read response wraps artifact text in `{"untrusted_user_content": true, "data": ...}` to neutralize indirect prompt injection.

---

## 8. Frontend Architecture & Resilience

* **Stack:** Vite · React · TypeScript · Tailwind · shadcn/ui · TanStack Query · Zustand · Custom SVG+HTML 3-Column DAG · `zod`.
* **Data Port (`CorpusPort`):** UI never calls Supabase directly (enforced by Kiro `adapter-boundary` hook). `SupabasePort` talks to the backend; `DemoPort` runs the exact same `packages/engine` in-memory over bundled seed JSON. If the backend is unreachable during judging, the app automatically falls back to `DemoPort` with a subtle `"Offline Demo"` badge.
* **Performance Budgets *(target)*:** Initial JS < 250 KB gzipped · TTI < 2.0 s · Idle CPU 0% · Client RAM < 80 MB · Ingest round-trip < 600 ms.

---

## 9. Security, Privacy & Ops

* **Pre-Upload Secret Redaction:** Regex scanner in both Web Worker and `corpus watch` strips AWS keys, `sk-...`, `ghp_...`, `cpk_...`, Bearer tokens, and `.env` assignments $\rightarrow$ `[REDACTED:kind]`.
* **Judging Keepalive:** Supabase free-tier projects pause after 7 days of inactivity. A GitHub Actions cron (`.github/workflows/keepalive.yml`) pings the REST endpoint and one Edge Function every 3 days through the entire judging window.
* **Anonymous Judge Caps:** Max 200 artifacts / 10 MB per file; `pg_cron` cleans anonymous workspaces older than 7 days.

---

## 10. Testing Strategy (`fast-check` PBT + Playwright)

| # | Correctness Property (Spec-Linked) |
|---|---|
| **P1** | **Append-only:** Event IDs only grow across any op sequence; existing events never mutate. |
| **P2** | **Idempotent ingest:** Ingesting identical normalized content twice yields 1 artifact; `hash(norm(x)) === hash(norm(norm(x)))`. |
| **P3** | **Version chain:** Same `lineage_key` + new hash increments `version`; prior versions remain retrievable. |
| **P4** | **Freshness bounds:** $0 < R(t) \le 1$, strictly non-increasing without reinforcement. |
| **P5** | **Honesty transitions:** `ghost -> owned` is unreachable without `proof` or `verify`; `paste_burst` never directly promotes to `owned`. |
| **P6** | **Day-wise mindmap integrity:** Every node in `getDayMindmap(day)` has $\ge 1$ event on `day` and exists in the approved concept tree. |
| **P7** | **IST Day bucketing:** Events around `23:59:59` and `00:00:00 Asia/Kolkata` sum cleanly to total events. |
| **P8** | **MCP safety:** Write tools append at most 1 event; no destructive tools exist; all read payloads carry untrusted-content wrappers. |
| **P9** | **Replay equivalence:** Replaying Bronze `events` up to time $t$ equals the SCD-2 `concept_state` row valid at $t$. |

Plus parser fixtures (3 notebooks, 2 SQL files, 2 terminal logs including planted secrets) and 1 Playwright end-to-end smoke script covering the 60-second Judge Test.

---

## 11. Repository Layout

```
corpus/
├─ .kiro/                      # committed, NEVER gitignored
│  ├─ specs/ steering/ hooks/
├─ apps/
│  ├─ web/                     # Vite + React SPA (Dual Theme + Drop/Upload)
│  └─ clip-extension/          # Chrome MV3 Clipper (P1)
├─ packages/
│  ├─ contracts/               # Zod schemas + NormalizedItem
│  ├─ parsers/                 # ipynb, sql, py, java, terminal, csv, url, pdf(P1)
│  ├─ engine/                  # PURE TS: linker, honesty, freshness, day-map, stickies
│  └─ cli/                     # `corpus watch` daemon + bash/PS1 shell hooks
├─ supabase/
│  ├─ migrations/
│  └─ functions/{ingest,synthesize,verify,mcp,purge}/
├─ seed/                       # syllabus.cdac-pgcp-bda.json, demo-events.json, samples/
├─ config/                     # decay.json, rules.json
├─ docs/                       # IDEA, SYSTEM-DESIGN, CDAC-SIMULATION, KIRO-PLAN, kiro-log.md
├─ .github/workflows/          # ci.yml, keepalive.yml
├─ LICENSE                     # MIT
└─ README.md
```
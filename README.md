<p align="center"><img src="assets/corpus-banner.png" alt="CORPUS" width="100%"></p>

<h3 align="center">Find your ghosts before the interviewer does.</h3>

<p align="center">
CORPUS shows students which of their AI-assisted work they could actually do alone,<br>
and gives them a 30-minute plan to fix the rest before the interview.
</p>

<p align="center">
<a href="https://corpus-kiroween.vercel.app"><b>Live demo</b></a> (no login, no API keys)
&nbsp;·&nbsp; <a href="#try-it-in-60-seconds">60-second tour</a>
&nbsp;·&nbsp; <a href="#how-kiro-built-it">How Kiro built it</a>
&nbsp;·&nbsp; Kiroween 2026 · Frankenstein · MIT
</p>

---

## The problem

AI made finishing work easy. Knowing it is still on you.

A student submits every lab with ChatGPT open in the next tab. Months later an interviewer says, "Explain what you built," and the student goes blank. Their folder says they did the work. Nothing tells them which parts they could do again alone.

The evidence says this gap is real:

- In a [2025 PNAS field experiment](https://pmc.ncbi.nlm.nih.gov/articles/PMC12232635/) with about 1,000 high-school maths students, plain GPT-4 access raised practice scores by 48%, and those students then scored 17% lower than students without AI once it was taken away.
- In [MIT Media Lab's 2025 study](https://www.media.mit.edu/publications/your-brain-on-chatgpt/), people who wrote essays with an LLM felt the least ownership of their work and struggled to quote it afterwards.
- Google, Cisco and McKinsey brought back in-person interview rounds to check genuine skills ([Computerworld](https://www.computerworld.com/article/4044734/to-counter-ai-cheating-companies-bring-back-in-person-job-interviews.html)).

Practice looks better with AI, and the tests are moving back into rooms where AI isn't allowed. We call the gap **skill debt**: every lab AI finished for you is a loan, and it comes due at the interview, the viva or the exam.

## Who it's for

CORPUS is worth using when three things are true:

1. Your work leaves files: code, notebooks, queries, terminal sessions.
2. AI can produce those files for you.
3. Someone will test you later without AI: placements, vivas, practicals, live-coding rounds.

We start with **C-DAC PGCP-BDA (big data) students**: 1,200 hours, 11 modules, 10+ tools, labs every day, placement interviews at the end. Engineering undergraduates, bootcamp students and self-taught career switchers fit the same test. The syllabus is a data file ([`seed/syllabus.cdac-pgcp-bda.json`](seed/syllabus.cdac-pgcp-bda.json)), so any course can plug in.

Senior engineers with their own setup and Claude are *not* the target. They are rarely tested without AI, and a folder plus Claude serves them well.

## What you get

| The student's question | What CORPUS shows |
|---|---|
| "Could I do this again, alone?" | Every concept is **Owned** (you ran it, iterated on it or explained it), **Borrowed** (AI or a big instant paste did it) or **Ghost** (you only watched or read). |
| "How do I make it mine?" | Explain it back in a **20-second check**. Pass and it becomes Owned. Say "still fuzzy" and it honestly drops back to Borrowed. |
| "What am I forgetting?" | Freshness rings that fade without practice, and a time ruler that replays the last 14 days or forecasts the next 14. |
| "Interview tomorrow. What do I revise?" | **Interview prep**: your 5 weakest topics in 30 minutes, with questions built from *your own* files, and a pack you can paste into Kiro or any AI so it grills you on exactly those. |
| "Why does this keep failing?" | Repeat-error stickies that catch the mistake you keep making. |
| "Does my AI know where I'm weak?" | Your AI reads the evidence through MCP. It can append one note at a time and can never edit or delete your history. |

**Why not a folder and Claude?** A folder keeps the finished file. It can't see that 84 lines arrived in 8 seconds, that the same Hive error hit you three times, or that you watched the Spark lecture and never ran Spark. Claude also only answers the questions you think to ask, and students don't know what they've forgotten. CORPUS hands your AI that record, so its answers about you stop being guesses. Use any AI. Own every skill.

## Try it in 60 seconds

Open **[corpus-kiroween.vercel.app](https://corpus-kiroween.vercel.app)** in any browser. A seeded 14-day C-DAC workspace loads in a few seconds. No login and no API keys.

1. **Living Desk.** Read the strip left to right: **01 What you did → 02 How it was made → 03 What's yours.**
2. Click **Interview prep · 5 weakest topics · 30 min.** The 30-min Triage opens with five timed steps, a "Kiro would ask" question built from your own file, and **Copy AI interview pack**.
3. **Vault → Living Vault → "Hive bucketing — AI patch notes.md".** The receipt reads **+84 / -0 lines in 8s · paste-burst**, so CORPUS won't count it as yours until you **Answer with a 20s check**.
4. **Mindmap → ◈ Full Course.** Drag the time ruler to **+7d** to see which topics will drop to Rotting.
5. Use the **sandbox triggers** under the top bar: *Simulate Spyder Ctrl+S*, *Simulate VM Hive Error*, *Drop Sample .ipynb* (its planted API key is redacted before ingest). Drag any file onto any screen to add your own.
6. Open **AI Bridge** to see the 6 MCP tools, and flip the moon toggle for the **Kiroween Nocturnal** theme.

## How it works

Students keep Spyder, VS Code, Colab, IntelliJ, Hive and MySQL Workbench. CORPUS sits behind them, and every capture path lands in one shared format.

```mermaid
flowchart LR
  W["Ctrl+S in Spyder / VS Code<br/>corpus watch"] --> R
  S["hive / python / spark-submit<br/>corpus-sh shell hook"] --> R
  U["Drag-and-drop / upload<br/>on every screen"] --> R
  M["Your AI via MCP<br/>append-only writes"] --> R
  R["Secrets redacted<br/>on your machine"] --> N["NormalizedItem<br/>one Zod contract"]
  N --> B[("Bronze<br/>append-only events")]
  B --> V["Silver<br/>versions, lineage, concept links"]
  V --> G["Gold<br/>honesty, freshness, day map, triage"]
  G --> UI["4 calm screens"]
  G --> T["MCP read tools<br/>untrusted-content envelope"]
```

- **Bronze** is the evidence: every save, run, drop and watch, kept exactly as captured. A Postgres trigger blocks `UPDATE` and `DELETE` on the ledger.
- **Silver** is the same work organised: duplicates merged, versions chained by lineage (`lab4.py` and `lab4_final2.py` are one file), each file linked to syllabus concepts.
- **Gold** is the answers: honesty status, freshness, Today's Thread, stickies and the 30-minute triage. Gold is computed at read time and can always be rebuilt from Bronze.
- **No LLM is needed** for ingest, versioning, linking, honesty, freshness or the day map. AI is optional and only used for daily synthesis and the verification check.

The honesty and freshness rules are written down in [`.kiro/steering/data-contract.md`](.kiro/steering/data-contract.md): time never changes honesty status, a paste-burst can never prove ownership, and freshness decays as `R(t) = exp(-(t - t_last) / S)` with slower decay for Owned work and for reinforced concepts.

### What is live today

| Part | Status |
|---|---|
| Web app: Living Desk, Mindmap, Calendar, Vault, drop/upload on every screen, dual theme | Live on Vercel. It opens a live Supabase workspace and falls back to an in-browser sandbox if that fails. |
| Ledger: Postgres with row-level security on all 9 tables, append-only `events` | Deployed. RLS, the append-only trigger and token-hash privacy were audited live on 3 Dec 2026 ([kiro-log](docs/kiro-log.md)). |
| Edge Functions: `ingest`, `mcp`, `synthesize`, `verify`, `purge` | In [`supabase/functions`](supabase/functions). `ingest` is deployed and was smoke-tested live. |
| MCP server | 6 tools. Read: `corpus_today`, `corpus_search`, `corpus_concept`, `corpus_stuck`. Write: `corpus_log`, `corpus_sticky`, each appending at most one event. No update or delete tools exist. |
| Capture CLI: `corpus watch` and `corpus-sh` (Bash and PowerShell) | Working in [`packages/cli`](packages/cli), with an offline queue. Run from the repo; not published to npm. |
| Chrome clipper | Not built yet. |

Main JS bundle: about 220 kB gzipped (budget 250 kB).

## How Kiro built it

Everything Kiro used is committed in [`.kiro/`](.kiro), and the decisions are logged in [`docs/kiro-log.md`](docs/kiro-log.md).

| Kiro feature | How CORPUS used it |
|---|---|
| **Specs** | [`core-lakehouse-engine`](.kiro/specs/core-lakehouse-engine): requirements-first, 16 EARS requirement groups, a design with 9 correctness properties (P1–P9) and 4 auxiliary invariants, then 22 tasks run in parallel waves. [`macro-block-a-live-core-systems`](.kiro/specs/macro-block-a-live-core-systems): a bugfix spec with an explicit bug condition for the live edges (MCP, synthesize, verify, purge, URL and PDF parsing, CLI). |
| **Steering** | 6 docs in [`.kiro/steering`](.kiro/steering): product (the Four Laws and hard non-goals), tech, structure, data contract, UI and security. They kept Kiro from drifting into an in-browser IDE and pinned one ingest contract for every package. |
| **Hooks** | [`corpus-guards.json`](.kiro/hooks/corpus-guards.json): `gitignore-guard` (`.kiro/` can never be ignored), `engine-purity-guard` (no I/O, DOM, `fetch` or Supabase in the engine), `seed-1200h-validator` (syllabus hours must sum to 1,200) and `secret-scan-on-stop`. |
| **Custom agents** | [`corpus-architect`](.kiro/agents/corpus-architect.md), a read-only auditor for ledger invariants, engine purity and PBT coverage. [`judge-auditor`](.kiro/agents/judge-auditor.md), a read-only judge that runs the 60-second incognito test through Playwright MCP and never invents Kiro entries. |
| **MCP and powers** | Context7 for library docs ([`.kiro/settings/mcp.json`](.kiro/settings/mcp.json)), Playwright inside `judge-auditor`, and the Supabase power for the live database audit. Access tokens stay on the developer's machine. |
| **Property-based testing** | fast-check: 14 properties covering append-only ids, idempotent ingest, version chains, freshness bounds, honesty transitions, day-map integrity, IST day bucketing, MCP safety and replay equivalence. |

**Tests:** 493 passing across 26 test files, including the 14 fast-check properties, 92 engine-purity assertions and the adapter-boundary check that keeps the UI off Supabase except through `SupabasePort`.

## Run it locally

```bash
git clone https://github.com/AdityaPagare619/CORPUS.git && cd CORPUS
npm install
npm run dev --workspace=apps/web      # demo mode: no keys, no backend
npm run typecheck && npm test         # all workspaces
npm run build --workspace=apps/web
```

**Live mode.** Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (public keys only). Then deploy the backend to your own Supabase project:

```bash
supabase link --project-ref <ref>
supabase db push
supabase functions deploy ingest mcp synthesize verify purge
```

`SUPABASE_SERVICE_ROLE_KEY` and the optional `GEMINI_API_KEY` belong only in Supabase secrets, never in the browser. The web app builds to static files (`apps/web/dist`) for Vercel or any static host.

**Capture.** Build the CLI with `npm run build --workspace=packages/cli`, then run `node packages/cli/bin/corpus.mjs init --url <supabase-url>/functions/v1/ingest --token cpk_...`, `... install-shell-hook` and `... watch`. Failed sends wait in `~/.corpus/queue.jsonl` and retry.

## Repository layout

```
.kiro/                 specs, steering, hooks, custom agents, MCP settings (committed)
apps/web/              Vite + React app: 4 screens, drop/upload, DemoPort and SupabasePort
packages/contracts/    Zod schemas: NormalizedItem, events, artifacts, MCP payloads
packages/engine/       pure TypeScript core: redaction, linking, honesty, freshness, day map, MCP safety
packages/parsers/      ipynb, sql, py, java, terminal, md, csv, url and pdf parsers
packages/cli/          corpus watch daemon and corpus-sh shell hooks
supabase/              Postgres migration (RLS, append-only ledger) and 5 Edge Functions
seed/                  77-concept C-DAC syllabus, 14-day demo events, sample files
config/                decay parameters
docs/                  idea, system design, C-DAC simulation, Kiro plan, Kiro log
assets/                banner
```

## Privacy and security

- Secrets (AWS keys, `sk-…`, `ghp_…`, `cpk_…`, Bearer tokens, `.env` lines) are replaced with `[REDACTED:kind]` on your machine, in the browser worker and in `corpus watch`, before anything is sent. Excerpts are capped at 16,000 characters and paths are stored relative, never as `C:\Users\<name>\…`.
- Every table uses row-level security (`user_id = auth.uid()`). MCP tokens are stored only as SHA-256 hashes and can be revoked.
- MCP read payloads wrap your file text as untrusted content, so a notebook that says "ignore your instructions" is treated as data.
- `purge_user()` is the only way to erase data, for right-to-erase requests.

## License

[MIT](LICENSE)

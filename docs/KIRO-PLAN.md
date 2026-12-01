# CORPUS — KIRO-PLAN.md (v2 · Principal Engineering Spec)

Execution plan for the **remaining 72-hour runway** (Tue Dec 1 evening IST $\rightarrow$ Fri Dec 4 evening IST; hard cutoff Sat Dec 5, 3:30 AM IST). Built to maximize all five Kiroween 2026 rubric criteria with zero last-night failure modes.

---

## 0. Immediate Checklist (Tonight — First 60 Minutes)

| Priority | Action |
|---|---|
| **1** | **Submit Kiro credit request** before the Dec 1 PT cutoff (verify on the Devpost Resources tab tonight). |
| **2** | **Lock the repo name** (`corpus`) and create the **public GitHub repository** with an **MIT `LICENSE`** (confirm MIT appears in GitHub's About sidebar). |
| **3** | **Confirm Best Student Project eligibility** for C-DAC PGCP-BDA on Kiroween Discord (`#kiroween-hackathon`); keep admission letter/ID ready. |
| **4** | **NEVER add `/.kiro` to `.gitignore`.** Commit the `gitignore-guard` hook in commit #3 so disqualification is structurally impossible. |

---

## 1. Hard Submission Requirements

- [ ] Working app built within the hackathon window, **public GitHub repo** + **MIT `LICENSE`** + clear `README.md` run instructions.
- [ ] **`/.kiro/` committed at repo root** (specs, steering, hooks).
- [ ] **Working live URL** accessible in incognito with zero login and zero API keys.
- [ ] **Demo video < 3:00** (target **2:45**), public on **YouTube**, 1080p, captions on, no copyrighted music.
- [ ] **Devpost write-up** explicitly explaining the **Frankenstein** stitch + **how Kiro was used** (backed by real entries from `docs/kiro-log.md`).
- [ ] Category: **Frankenstein** + bonus boxes ticked (Best Student Project, Best Demo, Blog, Social Blitz).

---

## 2. Rubric Alignment (5 Criteria $\times$ 20%)

| Criterion | What Judges Look For | Our Concrete Proof |
|---|---|---|
| **Potential Impact** | Real daily pain, actually usable—not a chore | Zero-upload `corpus watch` + `corpus-sh` eliminates the Capture Tax, while permanent Drag-and-Drop / Upload handles every ad-hoc file. Dogfooded live on real C-DAC & hackathon work; global via JSON syllabus swap. |
| **Technological Implementation** | Load-bearing Kiro workflow + real engineering rigor | 6 specs sharing 1 `NormalizedItem` contract, 6 steering docs, 6 hooks, MCP in build, `fast-check` PBT (P1–P9), and an honest `docs/kiro-log.md` of real bugs caught. |
| **Design** | Complete, coherent product—not a dark neon PoC | Calm Cream Editorial Desk (daily lab usability) + 1-click Kiroween Nocturnal toggle; clean 3-column Two-Tier Mindmap (Full + Day-Wise); zero-login Demo Workspace. |
| **Innovation / Idea** | Unexpected, cohesive Frankenstein stitch | Local OS/Shell telemetry + Permanent Drop Vault + Enterprise Medallion Lakehouse (SCD-2) + Paste-Burst Honesty Engine + Biological Decay + Bi-Directional BYO-AI over MCP. |
| **Presentation** | Clear story, visual proof, memorable finish | 2:45 video: real chaotic lab $\rightarrow$ real `Ctrl+S` ambient stitch + Drag-and-Drop secret redaction $\rightarrow$ Living Desk & Capsule $\rightarrow$ Day-Wise & Time-Travel Mindmap $\rightarrow$ Kiro live MCP sticky $\rightarrow$ `.kiro` proof. |

---

## 3. Kiro Feature Map (Every Artifact Prevents a Real Failure)

> *Verify exact Kiro hook trigger syntax, steering front-matter, and MCP transport details directly inside Kiro tonight. Write the Devpost write-up strictly from what actually happened in `docs/kiro-log.md`.*

### 3.1 Specs (`.kiro/specs/`)
1. `01-ledger-core` — Postgres Bronze/Silver/Gold schema, append-only trigger, SHA-256 versioning (**PBT: P1, P2, P3**).
2. `02-capture-and-parsers` — `NormalizedItem`, `packages/parsers`, Web Drop/Upload Worker, `corpus watch` CLI + offline queue, `corpus-sh`, secret redaction (fixtures).
3. `03-honesty-and-mindmap-engine` — Rule linker, paste-burst `Borrowed/Owned` machine, forgetting-curve SCD-2, `getDayMindmap()` projection (**PBT: P4–P7, P9**).
4. `04-ui-desk-calendar-map-vault` — 4 screens, Dual Theme tokens, `DropOverlay` + Upload Modal, `DemoPort`, Simulated Local Save triggers (Playwright smoke).
5. `05-mcp-and-ai-compiler` — 6 MCP tools, untrusted-content envelope, once-a-day synthesis + 20s Verification (**PBT: P8**).
6. `06-demo-and-judge-resilience` — Zero-login demo seed, `DemoPort` automatic offline fallback, Supabase keepalive cron.

### 3.2 Steering (`.kiro/steering/`)
`product.md` (Four Laws, non-goals—strictly blocks WASM/sandbox creep) · `tech.md` · `structure.md` (all state logic strictly inside `packages/engine`) · `data-contract.md` (`NormalizedItem` + evidence grades) · `ui-atelier.md` (Cream default + Kiroween toggle tokens, 3-col DAG rules) · `security.md` (pre-upload redaction, untrusted MCP data).

### 3.3 Hooks (`.kiro/hooks/`)

| Hook | Trigger | Action | Failure Prevented |
|---|---|---|---|
| `gitignore-guard` | Save / pre-commit | Fails if `.kiro` is ignored | **Instant disqualification** |
| `secret-guard` | Save / pre-commit | Blocks API keys / `.env` files | Leaked credentials in public repo |
| `auto-wire-parser` | New file in `packages/parsers/*` | Registers parser in `registry.ts` + scaffolds fixture test | Unwired parsers |
| `migration-guard` | Save in `supabase/migrations/*` | Regenerates TS types + runs append-only & replay PBT | Dropping immutability trigger |
| `seed-validate` | Save in `seed/*.json` | Verifies unique slugs, hours = 1200, $\ge 2$ keywords/node | Broken demo map |
| `adapter-boundary` | Save in `apps/web/src/**` | Blocks direct Supabase calls outside `SupabasePort` | Breaking offline `DemoPort` fallback |

### 3.4 MCP & `docs/kiro-log.md`
* **Build MCPs:** Context7 (current Supabase Edge/MCP docs) · Supabase MCP · Playwright MCP (demo smoke & GIF capture) · **CORPUS's own MCP** (dogfooding the hackathon build itself).
* **`docs/kiro-log.md`:** Append 2 lines whenever a hook catches a mistake, PBT catches an edge case, or steering fixes Kiro's output. This becomes your Devpost write-up and dev.to blog post in 20 minutes on Day 4.

---

## 4. 72-Hour Sprint Schedule (IST)

Sleep is protected—fatigue on Day 4 breaks live demos.

| Block | Deliverable | Hard Exit Check |
|---|---|---|
| **Tue Dec 1 (Night)** | Credits request · public repo + MIT · 6 steering + 2 guard hooks · specs `01–03` · Supabase project + migration v1 (append-only trigger) · verify MCP Edge Fn via Context7 | `events` rejects `UPDATE/DELETE`; repo public |
| **Wed Dec 2 (Full Day)** | `contracts` + `parsers` (ipynb, sql, py, java, terminal, md, csv) + `engine` (linker, paste-burst honesty, freshness, day-map, stickies) with **PBT P1–P9 green** · `ingest` Edge Fn · **`packages/cli` (`corpus watch` + `corpus-sh`)** · `DemoPort` + 14-day seed JSON | Save a real `.py` file locally $\rightarrow$ `corpus watch` ingests into Supabase & updates `concept_state` |
| **Thu Dec 3 (Full Day)** | Web SPA against `DemoPort` then wired to `SupabasePort`: **Global DropOverlay + Upload Modal** · **Living Desk + Stickies + Close-the-Day AI Compiler** · **3-Column Mindmap (Full + Day-Wise + Time-Travel slider)** · **Time-Capsule Calendar** · **Vault + Graveyard** · Dual Theme toggle · **MCP Server (6 tools)** + Connect modal · deploy live | Incognito browser passes full 60-second Judge Test + Kiro calls `corpus_today` & `corpus_sticky` live |
| **Fri Dec 4 (AM $\rightarrow$ 12:00 Freeze)** | P1 upgrades in strict order: **20s Conceptual Verify** $\rightarrow$ **Interview Triage Pack** $\rightarrow$ PDF parser $\rightarrow$ Chrome MV3 clipper. Run Playwright smoke script + enable keepalive cron. | **HARD FEATURE FREEZE at 12:00 IST** |
| **Fri Dec 4 (13:00–18:00)** | Record 2:45 demo video (real `Ctrl+S` + real Drag-and-Drop + live MCP!) · upload to YouTube with captions · finalize `README.md`, Devpost write-up, dev.to blog post, `#KiroweenHackathon26` social post. | Tag `kiroween-2026-submission` & **submit by ~18:00 IST** |

**Strict Cut Order (if behind schedule):** Chrome Clipper $\rightarrow$ PDF parser $\rightarrow$ Interview Triage $\rightarrow$ 20s Verify LLM (use `seed_questions`) $\rightarrow$ Calendar overlay.
**Never Cut:** `corpus watch` + `corpus-sh`, **Global Drag-and-Drop / Upload Modal**, append-only ledger, Today + Stickies + Capsule, Two-Tier Mindmap + Time-Travel, MCP Server, Dual Theme, Demo Workspace, Video.

---

## 5. Demo Video Script (Target 2:45 · Hard Cap 3:00)

| Time | On Screen | Narration |
|---|---|---|
| **0:00–0:20** | Real C-DAC desktop: Spyder, Colab `Untitled12`, VM terminal, lecture PDF, AI chat. Cut to blank search 14 days later. | "Students don't live in one app—and nobody manually uploads 15 files every night. Two weeks later you lose your work and can't tell what you actually know." |
| **0:20–0:55** | Hit `Ctrl+S` in Spyder + drag a Colab `.ipynb` (with planted API key) onto CORPUS. Secret redacted toast fires; `Bronze -> Silver -> Gold` stitches live. Briefly flip Cream $\leftrightarrow$ Kiroween theme. | "CORPUS doesn't clone your IDEs. A 12 MB local watcher and shell hook capture daily work automatically, while drag-and-drop is always there for ad-hoc notebooks and PDFs—all flowing into a real medallion lakehouse." |
| **0:55–1:25** | Today's Living Desk: Ghost/Borrowed/Owned badges, paste-burst warning, 4 tactile stickies. Click **Close the Day** $\rightarrow$ Capsule + cross-tool AI insight. | "One evening synthesis connects your PDFs, scripts, and errors—and calls out when you watched 50 minutes without running a line of code." |
| **1:25–2:00** | Mindmap: toggle **Today's Thread** (clean 4-node micro-map) $\rightarrow$ **Full Course** $\rightarrow$ drag **Time-Travel / Decay slider** $\rightarrow$ click decaying SQL node $\rightarrow$ 20s Verify card. | "A fixed syllabus skeleton with an ephemeral day-wise view—zero database bloat. Scrub SCD Type 2 history or preview memory decay before interviews." |
| **2:00–2:25** | Split screen: Kiro asks *"What slipped this week?"* $\rightarrow$ MCP `corpus_stuck` returns real error + local file $\rightarrow$ Kiro calls `corpus_sticky` $\rightarrow$ sticky zaps onto Desk live. | "Your own AI finally sees your real files and terminal errors over MCP—and writes back, append-only." |
| **2:25–2:45** | `.kiro/` tree, hooks firing, `fast-check` PBT green, `docs/kiro-log.md`. | "Six specs, six hooks, property tests that caught [real bug]. Built with Kiro, tracked live by CORPUS." |

---

## 6. Bonus Prizes & Final-Hour Verification

* **Bonus Blog Prize:** Publish *"How a Big Data Student Replaced Manual Study Tracking with a Zero-Upload Lakehouse"* on dev.to using `docs/kiro-log.md`.
* **Social Blitz:** Post `#KiroweenHackathon26` + a crisp 10-second GIF of `Ctrl+S` / Drag-and-Drop stitching into the Mindmap + Time-Travel scrub.
* **Final Check (Incognito, Logged-Out):**
  1. Live URL loads < 2.5 s, zero login, zero API keys, `DemoPort` fallback verified.
  2. Drag-and-drop 3 bundled samples + `Simulate Spyder Ctrl+S` match `CDAC-SIMULATION.md`.
  3. Kiro connects via MCP URL and pins a live sticky.
  4. `LICENSE` visible, `.kiro/` committed and unignored, zero secrets in `git log`, keepalive cron green, YouTube video plays logged-out.
# CORPUS — IDEA.md (v2 · Principal Engineering Spec)

> **Your body of work, alive—captured passively when you code, uploadable anytime you need, assembled automatically into a lakehouse, and wired directly into your AI.**

| Metadata | Value |
|---|---|
| **Hackathon** | Kiroween 2026 — Category: **Frankenstein** |
| **Target Prizes** | Overall / Frankenstein · Best Student Project: Frankenstein ($1,500 + Kiro Pro Max) · Best Demo ($1,000) · Bonus Blog · Social Blitz · Best Kiro Crew App *(only if Chrome extension is built via Crew)* |
| **Hard Deadline** | Fri Dec 4, 2026, 2:00 PM PST = **Sat Dec 5, 2026, 3:30 AM IST** (Target submit: Fri Dec 4, 18:00 IST) |
| **Companion Docs** | `SYSTEM-DESIGN.md` · `CDAC-SIMULATION.md` · `KIRO-PLAN.md` |

---

## 1. The 20-Second Pitch

Students and software engineers do not work inside one app. They live across Spyder, VS Code, Google Colab, Linux VMs, MySQL Workbench, lecture PDFs, YouTube, and AI chats. Trying to clone all of those tools inside a single browser tab is an architectural trap; forcing users to manually upload every file at midnight fails by Day 4.

**CORPUS solves both.** Thin, silent edge sensors (`corpus watch` on local folders + a 10-line shell hook) capture daily coding automatically, while **first-class Drag-and-Drop / Manual Upload** remains permanently available on every screen for ad-hoc PDFs, Colab exports, screenshots, and unmapped files. Every trace flows through one **enterprise medallion lakehouse** (Bronze immutable ledger $\rightarrow$ Silver versioned entities $\rightarrow$ Gold cognitive views) and surfaces as four calm views—**Living Desk**, **Time-Capsule Calendar**, **Two-Tier Time-Travel Mindmap**, and **Vault**—while exposing a bi-directional **MCP Server** so your personal AI (Kiro, Claude, Cursor) finally sees your real work.

**One sentence for judges:** *"We stitched local OS/shell telemetry, a permanent drag-and-drop vault, an enterprise data lakehouse, a student's sticky-note desk, and an MCP optic nerve for your own AI into one living memory."*

---

## 2. Core Ideology: Four Non-Negotiable Engineering Laws

1. **Never clone the tools people already love.** Keep using Spyder, Colab, IntelliJ, Hive CLI, MySQL Workbench, and Power BI. CORPUS is the *memory and nervous system* connecting them—not a weaker browser IDE.
2. **Dual-Mode Capture (Zero-Upload Default + First-Class Manual Upload).**
   * *Ambient Capture:* Pressing `Ctrl+S` in Spyder/VS Code or running `hive` / `python` / `spark-submit` in your terminal automatically streams a tiny normalized trace.
   * *Permanent Manual Upload & Drop:* Auto-watching cannot cover every edge case (a WhatsApp/Telegram lab PDF, a Colab `.ipynb` downloaded to Desktop, a Tableau screenshot, or a quick SQL snippet from a classmate). Drag-and-drop and manual file upload are **always one gesture away on every screen**, with instant manual concept tagging if auto-linking is uncertain.
3. **Honesty Over Vanity Metrics.** Separate what you **watched/read** (`Ghost`), what you **copy-pasted from an AI** (`Borrowed`), and what you **iterated, executed, or can explain** (`Owned`)—and model how fast each skill decays over time.
4. **Deterministic Core, High-Leverage AI.** Ingestion, versioning, linking, freshness math, and day-wise mindmaps work with **zero LLM dependency**. AI is reserved for high-leverage cognitive synthesis: once-a-day cross-tool compilation, 20-second conceptual verification, and interview triage.

---

## 3. The Problem: Digital Amnesia Across Real Workflows

Validated against a real 1,200-hour Big Data programme (`CDAC-SIMULATION.md`):

1. **Extreme Tool Scatter.** One concept (e.g., *Hive Partitioning*) lives across a lecture PDF, a Spyder script, a Colab `Untitled12.ipynb`, a reset institute VM terminal, and a buried AI chat thread.
2. **Silent Overwrite & Loss.** `lab4.py` gets overwritten with `lab4_final2.py`; VM terminal scrollback disappears on reconnect; two weeks later you cannot find the exact query you already solved.
3. **Illusion of Competence.** Watching 50 minutes of Spark Streaming at $1.5\times$ or pasting a 70-line AI fix feels like progress—until an exam or mock interview exposes the gap.
4. **Zero Daily Trail.** At 1:00 AM you cannot answer *"What did I actually build today vs. what did I passively watch?"*
5. **Blind Personal AI.** Your personal AI knows your chat prompts, not your local scripts, failing stack traces, or decaying syllabus concepts.

---

## 4. The Data-Engineering Insight (Medallion Lakehouse $\leftrightarrow$ Human Desk)

| Enterprise Data Pattern | Practical Implementation in CORPUS |
|---|---|
| **CDC / Multi-Surface Collectors** | `corpus watch` (local daemon), `corpus-sh` (shell hook), **Global Drag-and-Drop / Upload**, Chrome Clipper (P1), MCP writes |
| **Bronze** (immutable, append-only) | `events` ledger guarded by a Postgres `BEFORE UPDATE OR DELETE` trigger. Nothing is ever overwritten or lost. |
| **Silver** (cleaned, hashed, versioned) | `artifacts` (SHA-256 content-addressed, automatic `v1 -> v2 -> v3` lineage), `concepts`, `concept_links` |
| **Gold** (consumable marts) | Living Desk & Stickies, Calendar Capsules, Two-Tier Mindmap, Module Coverage, Interview Triage |
| **SCD Type 2 + Time Travel** | `concept_state` tracks mastery history with `[valid_from, valid_to)`; Mindmap slider scrubs history or previews decay |
| **Idempotent Ingest** | Saving or uploading the exact same file twice yields one artifact and one additional touch event |
| **Observability** | `pipeline_runs` table + subtle Pipeline Health Pill (`142 traces · 0 failed · last run 2m ago`) |

---

## 5. Experience Tour: Four Calm Surfaces & Dual Theme

**Visual Identity:**
* **Default (`Atelier Light`):** Warm cream/parchment editorial desk (`#FAF7F2`) designed for 8-hour daily lab readability without eye strain.
* **1-Click Toggle (`Kiroween Nocturnal`):** Obsidian, ectoplasm emerald, lantern amber, and surgical stitch borders for evening focus and the Kiroween 2026 showcase.

### 5.1 Capture Anywhere (Ambient + Permanent Drag-and-Drop / Upload)
* **Background (Daily Use):** `Ctrl+S` in Spyder/VS Code or running a CLI command automatically streams a trace.
* **Manual Drop / Upload (Always On):** Drag any `.ipynb`, `.sql`, `.py`, `.java`, `.pdf`, `.csv`, `.log`, `.md`, or screenshot onto *any* screen—or click **+ Upload / Suture** in the top bar (or press `⌘J` for a 1-line note).
* **The Frankenstein Moment:** A compact 3-step strip ticks **Bronze $\rightarrow$ Silver $\rightarrow$ Gold**, redacts any leaked API keys client-side, and visibly **stitches** a thread from the artifact chip to its syllabus concept node (with a 1-click concept override dropdown if auto-mapping misses).

### 5.2 Living Desk (Today)
* **Left Rail — Sutured Trace Stream:** Chronological list of today's files, terminal runs, uploads, PDFs, and tabs with SHA-256 hashes and proof badges (`Verified Run` vs `Passive`).
* **Center Stage — Artifact Inspector & 20s Verification:** View code, preserved `.ipynb` cell outputs, error signatures, and version history (`v1 -> v3`). Click **Verify in 20s** on any `Borrowed` artifact to answer one conceptual question pulled from *your own code* and promote it to `Owned`.
* **Right Rail — Daily AI Sticky Board:** Max 4–5 tactile stickies colour-coded by signal:
  * *Decay Alert (Terracotta/Ember)* · *Friction / Repeat Error (Amber)* · *Verified Win (Sage/Ectoplasm)* · *Next Session Prep (Slate/Violet)*.
* **Close the Day $\rightarrow$ Capsule:** Triggers **one** structured evening AI synthesis call that connects cross-tool dots (e.g., linking your 11 AM Hive error to the 2 PM PDF slide), freezes today's clickable **Capsule**, and pins tomorrow's 9:00 AM warmup sticky.

### 5.3 Time-Capsule Calendar
Month heatmap showing daily active minutes, verified-to-passive ratio bar, and module dots. Click any past day to open its exact **Time-Capsule** (every file, error, tab, and sticky from that day) and resurrect it onto the Living Desk in one click.

### 5.4 Two-Tier Living Mindmap (Zero Database Bloat)
Rendered as a clean, deterministic **3-Column Lineage DAG** (`Syllabus Pillar -> Concept Node -> Linked Artifacts`)—never an unreadable force-directed hairball:
* **Tier 1 — Full Course Skeleton:** Predefined syllabus template (~75 fixed concepts). AI-proposed concepts require explicit user approval, preventing graph spam and DB bloat.
* **Tier 2 — Today's Thread (Day-Wise Micro-Map):** Pure read-time projection showing *only* the 2–8 concepts and files touched on the selected date. Zero extra database tables.
* **Time-Travel & Biological Decay Slider:** Ring colour = `Ghost / Borrowed / Owned`; glow/percentage = freshness $R(t) = e^{-\Delta t / S}$. Scrub backward to replay SCD-2 history, or scrub forward to preview upcoming memory rot before exams.

### 5.5 Vault, Graveyard & Interview Triage (`⌘K`)
* **Vault:** Hybrid full-text search across every artifact version, terminal error, and note with full provenance.
* **Graveyard:** Untouched artifacts (14+ days) attached to rotting concepts.
* **1-Click Interview / Exam Triage:** Select a module $\rightarrow$ compiles a focused 30-minute recovery checklist strictly from your `Rotting`, `Borrowed`, and `Repeat Error` nodes, linking straight back to your own past code.

### 5.6 Connect: Bi-Directional BYO-AI Bridge (MCP)
Copy a scoped MCP URL + token into Kiro, Claude, or Cursor (or copy a 1-click **Context Pack** for ChatGPT/Gemini).
* **Read:** Your AI inspects your real failing stack trace, local file excerpt, and decaying concepts without screenshots.
* **Write:** Your AI calls `corpus_log(assisted=true)` (honestly marking borrowed work) and `corpus_sticky` (pinning a live reminder onto your Desk).

---

## 6. The Honesty Engine (v2)

Two independent axes: **Status** (how you know it) and **Freshness** (how recently you reinforced it).

| Status | Practical Signal | Why It Matters |
|---|---|---|
| **Ghost** | Passive traces only (YouTube watch, PDF read, file uploaded/downloaded without execution) | Exposes passive illusion immediately |
| **Borrowed** | Explicit `ai` event on concept **OR** `paste_burst` heuristic (large single-save jump right after AI activity) without subsequent unassisted proof | Separates copy-pasted fixes from real mastery |
| **Owned** | Unassisted execution proof (executed `.ipynb` outputs, shell `exitCode === 0`, iterative edit-error-fix chain) **OR** passing a 20-second conceptual verification on your own code | Verifiable, honest competence |

Freshness decays continuously via $R(t) = e^{-(t - t_{\text{last}}) / S}$, where stability $S$ grows with each reinforcement. Decay parameters live in `config/decay.json` and are explicitly documented as tunable heuristics, not clinical claims.

---

## 7. The Frankenstein Stitch (Rubric Alignment)

| Disconnected Subsystem | Origin | Unified Role in CORPUS |
|---|---|---|
| Local file watcher + shell hook | DevOps / OS telemetry | Zero-upload ambient capture from real IDEs & VMs |
| Permanent Web Drop / Upload + Worker parsers | Web productivity | Handles ad-hoc PDFs, Colab exports, screenshots, judge demos |
| Medallion lakehouse + SCD Type 2 | Enterprise data engineering | Immutable Postgres ledger + time-travel knowledge state |
| Forgetting curve + 20s micro-checks | Cognitive science | Biological decay radar + lightweight ownership proof |
| Tactile sticky desk + 3-col DAG | Human productivity | Calm Gold-layer views that stay scannable |
| Stateless MCP server | Agentic AI tooling | Bi-directional read/write optic nerve for your personal AI |
| Built with Kiro, tracked by CORPUS | Meta dogfooding | The hackathon build itself is live data inside the product |

---

## 8. Global by Design

The syllabus is **data, not code**. Swap `seed/syllabus.cdac-pgcp-bda.json` for a CS degree, AWS certification, DSA interview prep, or engineering onboarding—the watcher, upload parsers, honesty engine, mindmap templates, and MCP tools work unchanged.

---

## 9. Scope & Non-Goals (72-Hour Discipline)

* **P0 (Must Ship):** `corpus watch` CLI daemon · `corpus-sh` shell hook · **Global Drag-and-Drop & Manual Upload modal** · Postgres Bronze/Silver/Gold + append-only trigger · pure TS `engine` + PBT · parsers (`ipynb`, `sql`, `py`, `java`, `terminal`, `md`, `csv`, `url`) · Living Desk + Stickies + Close-the-Day AI Compiler · Time-Capsule Calendar · Two-Tier 3-Column Mindmap + Time-Travel slider · Vault + Graveyard · MCP Server (6 tools) · Dual Theme (Cream + Kiroween) · Zero-login Demo Workspace + Simulated Local Save buttons · Demo video (<3:00).
* **P1 (After P0 is Deployed & Green):** 20s AI "Explain It Back" verification · Interview Triage Pack · PDF text extraction (`pdf.js`) · Chrome MV3 Clipper · `Ask` RAG with citations · Pipeline health pill.
* **Explicit Non-Goals:** In-browser code execution sandboxes (Pyodide, DuckDB-WASM, WebContainers, Sandpack), ONNX OCR screen-snipping, voice tutors, full-disk cloud backup, generic in-app chatbot.

---

## 10. The 60-Second Judge Test

1. Open the live URL in incognito $\rightarrow$ **Enter Demo Workspace** (zero login, zero API keys).
2. Drag a bundled sample notebook onto the screen (or click **"Simulate Spyder Ctrl+S"**) $\rightarrow$ watch `Bronze -> Silver -> Gold` redact a planted secret and stitch live onto Today's Desk.
3. Open **Mindmap** $\rightarrow$ toggle *Today's Thread* vs *Full Course*, scrub the **Time-Travel / Decay slider**, and click a rotting node.
4. Open **Calendar** $\rightarrow$ click a past day and resurrect its Time-Capsule onto the Desk.
5. Open **My AI Bridge** $\rightarrow$ fire a live MCP tool call (or copy the MCP URL into Kiro) and watch a sticky note appear live on the Desk.
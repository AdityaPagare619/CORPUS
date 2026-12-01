# CORPUS — CDAC-SIMULATION.md (v2 · Principal Engineering Spec)

This document strictly separates two distinct modes so real daily usage never blurs into synthetic demo data:
* **Part A — Real Daily Workflow (Dogfooding):** How a PGCP-BDA student runs CORPUS all day in C-DAC Noida labs using **both** zero-upload ambient capture (`corpus watch` + `corpus-sh`) and **permanent Drag-and-Drop / Manual Upload** for ad-hoc files.
* **Part B — Judge Sandbox Seed:** The anonymized 14-day dataset bundled for zero-login judging on the live URL.

**Verified Programme Baseline** (C-DAC PGCP-BDA e-brochure):
* **1,200 hours · ~24 weeks · 40 credits** (900 contact hours + **300 hours self-study = 12.5 h/week**).
* Noida Centre: B-30, Sector 62, Institutional Area · Intakes: Feb & Aug.

---

## PART A: REAL DAILY WORKFLOW (ZERO-UPLOAD + AD-HOC UPLOAD)

### 1. One-Time Setup (60 Seconds per Semester)
```bash
npx corpus-cli init --watch ~/CDAC_Labs --watch ~/Downloads/CDAC_Notes --token cpk_...
corpus-cli install-shell-hook
```
Run `corpus watch` silently in the background (<15 MB RAM). Keep CORPUS open in one pinned browser tab (or closed—it syncs in the background).

### 2. A Real C-DAC Day — Ambient Capture + Manual Upload Working Together

| Time | What Actually Happens in Lab / Hostel | Capture Channel | What CORPUS Does Automatically |
|---|---|---|---|
| **9:30 AM** | Instructor shares `Hive_Partitioning.pdf` on Telegram/portal. You drop it into CORPUS (or save to watched folder). | **Manual Drag-and-Drop** or `corpus watch` | Extracts title/headings, links to `bigdata.hive.part` (`Ghost`). If auto-link is unsure, 1-click dropdown lets you pick the concept. |
| **11:15 AM** | Lab on institute Linux VM: run `hdfs dfs -put` and `hive -f part.hql`. Query fails with 90-line `AnalysisException`. | `corpus-sh` (shell hook) | Logs command, exit code `1`, and normalized error signature. Survives VM disconnect/reset. |
| **2:00 PM** | Write `window_lab.py` in **Spyder** across 4 iterative saves and run it. | `corpus watch` + `corpus-sh` | Versions `v1 -> v4` automatically, sees iterative edits (not paste-burst), exit code `0` upgrades concept to **`Owned`**. |
| **4:30 PM** | Practice Spark in **Google Colab** (`lab4_spark.ipynb`), download `.ipynb` and drag it onto CORPUS. | **Manual Drag-and-Drop** | Web Worker parses code + executed outputs, redacts a planted API key locally, upgrades `bigdata.spark.win` to **`Owned`**. |
| **6:00 PM** | Take a screenshot of a Power BI / Tableau dashboard you built. | **Manual Upload Modal** | Stores metadata + screenshot + 1-line note (`Claimed` evidence, honestly labelled). |
| **8:30 PM** | Watch 50 min YouTube on Spark Streaming at $1.5\times$, run zero code. | Browser clip or `⌘J` note | Logs `50m watch`, `0 runs` $\rightarrow$ stays **`Ghost`** + sticky flags *"Watched 50m, ran nothing."* |
| **11:15 PM** | Paste error into Kiro/Claude/ChatGPT; paste 75-line fix into Spyder in 1 save. | Paste-burst detector + MCP `corpus_log(assisted=true)` | Flags concept **`Borrowed`** and saves root-cause summary so the fix never vanishes in chat history. |
| **12:45 AM** | Click **Close the Day** (1 click). | 1x/Day AI Compiler | Connects today's PDF + Hive error + Spyder fix, freezes Today's **Capsule**, projects Today's 5-node **Day-Wise Micro-Map**, and pins tomorrow's 9:00 AM warmup sticky. |

### 3. Complete Module $\rightarrow$ Tool $\rightarrow$ Capture Map (11 Modules = 1,200 Hours)

| # | Module | Hours | Real Tools Used | Primary Capture Path | Honest Evidence Ceiling |
|---|---|---|---|---|---|
| 1 | Linux Programming & Cloud | 60 | Ubuntu VM, Bash, Git, AWS | `corpus-sh` + `corpus watch` (`.sh`) | **Proof** (exit code `0`) |
| 2 | Data Collection & DBMS | 120 | MySQL Workbench, MongoDB, SQL | `corpus watch` (`.sql`) + Upload + `corpus-sh` | **Proof** (CLI run) / Claimed |
| 3 | Python & R Programming | 120 | **Spyder**, Colab, RStudio | `corpus watch` (`.py`, `.ipynb`, `.R`) + Upload | **Proof** (executed cells / exit `0`) |
| 4 | Java Programming | 90 | IntelliJ / Eclipse, `javac` | `corpus watch` (`.java`) + `corpus-sh` | **Proof** (compile/run exit `0`) |
| 5 | Big Data Technologies | **180** | HDFS, Hive, PySpark, Kafka, Airflow | `corpus-sh` + `corpus watch` + Upload (`.hql`, `.ipynb`) | **Proof** (job logs / executed cells) |
| 6 | Advanced Analytics (Stats) | 90 | Spyder, Colab, Pandas/SciPy | `corpus watch` + Upload (`.ipynb`, `.py`) | **Proof** (executed outputs) |
| 7 | Practical ML / DL / GenAI | 150 | Colab (T4), Kaggle, sklearn/PyTorch | Upload (`.ipynb`) + URL clip | **Proof** (executed metrics) |
| 8 | Data Viz & Reporting | 90 | Excel, Tableau, Power BI | **Manual Upload** (metadata + screenshot + note) | **Claimed** (honestly shown) |
| 9 | Aptitude | 60 | Practice sheets, mocks | `⌘J` 1-line score trace | **Claimed** |
| 10 | Effective Communication | 60 | Presentations, GD notes | `⌘J` / `.md` upload or watch | Activity only |
| 11 | Project (Capstone) | 180 | GitHub repo, design docs, code | `corpus watch` + `git` shell hook | **Proof** (commits + demos) |
| | **Total** | **1,200** | | | |

*Arithmetic check:* $60+120+120+90+180+90+150+90+60+60+180 = 1{,}200$ hours (enforced automatically by the Kiro `seed-validate` hook).

---

## PART B: JUDGE SANDBOX SEED (`seed/syllabus.cdac-pgcp-bda.json` & `seed/demo-events.json`)

When a judge opens the live URL in incognito, `DemoPort` (or anonymous Supabase sign-in) clones a **14-day anonymized sprint** materialized relative to *today* using `daysAgo` offsets so the demo is always fresh.

### 4. Predefined Syllabus Skeleton (~75 Fixed Concepts — Zero DB Bloat)
Module slugs: `linux`, `dbms`, `python`, `java`, `bigdata`, `stats`, `ml`, `viz`, `aptitude`, `comm`, `project`.
* Every concept has unique `slug`, valid `module`, `weight_hours`, $\ge 2$ `keywords[]`, and `seed_questions[]` (2 conceptual checks per demo node so **20s Verification & Revive work with zero LLM keys**).

### 5. Seven Planted Stories in the Judge Sandbox

| # | Story | Seeded Telemetry | What the Judge Immediately Sees |
|---|---|---|---|
| 1 | **Ghost** | Spark Streaming: 52 min watched across 2 days, 0 runs | Violet dashed node + sticky *"Watched 52m, ran nothing"* |
| 2 | **Borrowed (Paste-Burst)** | Hive Bucketing: +84 lines in 1 save right after AI assist | Amber node + **"Verify in 20s"** prompt |
| 3 | **Owned, Decaying** | SQL Window Functions (`NULLS LAST`): verified 12 days ago | Pulsing amber node (`38%`); Time-Travel slider shows it was bright green 2 weeks ago |
| 4 | **Owned, Fresh** | Spark Broadcast Joins: iterative `.ipynb` `v1 -> v3` + executed output today | Crisp green node (`96%`) + preserved cell outputs |
| 5 | **Repeat Error** | `AnalysisException: cannot resolve column` $\times 4$ via `corpus-sh` in 6 days | Terracotta `stuck` sticky + `corpus_stuck` MCP output |
| 6 | **Graveyard** | `Untitled12.ipynb`, `final2.sql`, `log_parser_awk.py`: untouched 16+ days | Vault $\rightarrow$ Graveyard tab |
| 7 | **Day-Wise Micro-Map** | Today touches exactly 4 concepts across 6 artifacts | Toggling *Today's Thread* renders a crystal-clear 4-node DAG instead of 75 nodes |

### 6. Bundled Sample Files & Simulated Ambient Triggers (Live Demo)
* **3 Bundled Drag-and-Drop / Upload Samples (Deterministic):**
  1. `lab4_window_functions.ipynb` (executed cells + 1 planted fake API key) $\rightarrow$ redacts secret, links to `bigdata.spark.win`, upgrades node to **`Owned`**.
  2. `hive_partitioning.hql` (raw SQL) $\rightarrow$ links to `bigdata.hive.part`, evidence `none` $\rightarrow$ offers *"Mark as run"* or manual concept override.
  3. `hdfs_session.txt` (terminal log) $\rightarrow$ links to `bigdata.hdfs`, proof from exit code `0`.
* **2 Browser-Simulated Ambient Triggers (for zero-install judges):**
  1. **"Simulate Spyder Ctrl+S"** $\rightarrow$ injects a live `source='watch'` event with edit-delta telemetry.
  2. **"Simulate VM Hive Error"** $\rightarrow$ injects a live `source='shell'` event with exit code `1` and normalized error signature.
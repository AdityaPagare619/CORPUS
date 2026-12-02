# Steering — Product

**CORPUS** — *your body of work, alive.* A memory & nervous system, **not** a weaker in-browser IDE. Capture what you actually do; keep everything; make honesty visible; let your own AI read and append.

## The Four Non-Negotiable Engineering Laws

1. **Never clone the tools people already love.** Keep Spyder, Colab, IntelliJ, Hive CLI, MySQL Workbench, Power BI. CORPUS connects them; it does not replace them.
2. **Dual-Mode Capture.** *Ambient* (Ctrl+S in Spyder/VS Code, or `hive` / `python` / `spark-submit` in a terminal) **and** permanent **manual drop / upload on every screen** for ad-hoc PDFs, Colab exports, screenshots, unmapped files. One gesture away, always.
3. **Honesty Over Vanity Metrics.** Separate what you **watched** (`Ghost`), what you **copy-pasted from AI** (`Borrowed`), and what you **iterated, executed, or can explain** (`Owned`); model skill **decay** over time. No fake progress.
4. **Deterministic Core, High-Leverage AI.** Ingestion, versioning, linking, freshness math, day-wise mindmaps work with **zero LLM dependency**. AI only for once-a-day synthesis, 20s conceptual verification, interview triage.

## Non-Goals (hard block — do NOT build these)

- In-browser execution sandboxes: **Pyodide, DuckDB-WASM, WebContainers, Sandpack**.
- ONNX OCR screen-snipping, voice tutors, full-disk cloud backup, generic in-app chatbot.
- Cloning Spyder/Colab/IntelliJ/Hive/MySQL/Tableau.
- Anything not in the current sprint layer. Stay strictly scoped.

## Priorities (Kiroween 2026 · Frankenstein)

P0 must ship before polish; P1 only after P0 is green. **Never cut** honesty, append-only ledger, capture, mindmap time-travel, MCP, dual theme, demo workspace, video. See `docs/KIRO-PLAN.md`.

## Scope discipline

Build exactly what the current task asks. No "while I'm here" refactors, no speculative features, no scaffolding for layers that aren't requested yet.

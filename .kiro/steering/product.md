---
inclusion: always
---
# CORPUS — Product Steering

CORPUS is a zero-upload-first personal knowledge lakehouse for students and engineers.
Core thesis: Never clone existing IDEs (Spyder, Colab, IntelliJ, Hive). Never force manual end-of-day uploads. Capture passively via `corpus watch` + `corpus-sh`, while preserving Drag-and-Drop / Upload as a permanent first-class capture surface.

## Strict Non-Goals (Reject If Proposed)
- NO in-browser execution runtimes (no Pyodide, DuckDB-WASM, WebContainers, Sandpack).
- NO client-side OCR or voice tutors.
- NO generic in-app chatbot (personal AIs connect over MCP).
- NO runaway AI-generated mindmap nodes (syllabus skeleton is fixed; AI concepts require `approved=false` until user accepts).

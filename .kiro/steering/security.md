---
inclusion: fileMatch
fileMatchPattern: "{packages/parsers/**,packages/cli/**,supabase/functions/**}"
---
# CORPUS — Security & Untrusted Content Rules

- Redact AWS keys (`AKIA...`), GitHub tokens (`ghp_...`), OpenAI/Gemini keys (`sk-...`, `AIza...`), Bearer tokens, and `.env` assignments BEFORE upload or storage.
- Never log raw shell arguments containing `--password`, `TOKEN=`, `KEY=`, or `SECRET=`.
- Every MCP read response MUST wrap user artifact text in `{ "untrusted_user_content": true, "data": ... }` to neutralize indirect prompt injection.
- MCP server exposes ZERO delete or update tools; write tools (`corpus_log`, `corpus_sticky`) append at most one Bronze event.

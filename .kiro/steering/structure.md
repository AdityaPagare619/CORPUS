---
inclusion: always
---
# CORPUS — Architectural Boundaries

- `packages/contracts`: Zod schemas (`NormalizedItem`, `Event`, `Artifact`, `ConceptState`, `MCPToolSchemas`). Zero runtime dependencies beyond `zod`.
- `packages/engine`: **100% PURE TypeScript.** Zero DOM, zero `fetch`, zero Supabase imports, zero `fs`. Must run identically in Supabase Edge Functions, browser `DemoPort`, and `vitest` + `fast-check`.
- `packages/parsers`: Shared between browser Web Worker and Node `packages/cli`. Must redact secrets *before* returning `NormalizedItem`.
- `packages/cli`: Local `corpus watch` daemon (chokidar + offline `~/.corpus/queue.jsonl` spool) and zero-dependency `corpus-sh` bash/PowerShell hook.
- `apps/web`: Vite + React SPA. **UI components MUST NEVER import Supabase directly**—all data access flows through `CorpusPort` (`SupabasePort` or `DemoPort`).

# Steering — Tech

## Languages & stack

- **TypeScript** everywhere. Pure-TS core; no DOM/network imports inside `packages/engine`.
- **Runtime:** Node `>= 20` (built/tested on Node 24). npm **workspaces** monorepo (`packages/*`, `apps/*`).
- **Validation:** `zod`. Runtime validation at every boundary; types inferred from schemas so runtime & compile time can't drift.
- **Frontend (when built):** Vite · React · TypeScript · Tailwind · shadcn/ui · TanStack Query · Zustand · custom SVG+HTML 3-col DAG.
- **Backend (when built):** Supabase Postgres + Edge Functions. Strict RLS. Append-only `events` ledger (`BEFORE UPDATE OR DELETE` trigger).
- **Testing:** `fast-check` property-based tests (P1–P9) + Playwright smoke.
- **Package manager:** `npm`. Commit lockfiles; never hand-edit `node_modules` or lockfiles.

## Naming & style

- Monorepo packages: `@corpus/<name>`. `packages/contracts` = `@corpus/contracts`.
- `camelCase` functions/vars, `PascalCase` types, `SCREAMING_SNAKE` consts.
- `snake_case` for Postgres identifiers; `kebab-case` for concept `slug`s.
- **IST (`Asia/Kolkata`) day bucketing** for day-wise views (property P7).
- Match the surrounding code's existing conventions; keep changes minimal.

## Time & money discipline (Kiro)

- **Cheap first.** Paste specs/steering manually; spend Kiro credits on Specs, Steering, Hooks, Custom Agents, Powers, Crew, PBT — not routine boilerplate. Stay `< ~40–50 credits` total.
- Never burn a credit to re-derive something already in `docs/`.

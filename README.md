# CORPUS

**Your body of work, alive — captured passively when you code, uploadable anytime you need, assembled automatically into a lakehouse, and wired directly into your AI.**

Kiroween 2026 · Category **Frankenstein** · built with Kiro.

## What this is

CORPUS is a *memory and nervous system* for real work. Thin local sensors capture what you actually do across Spyder, VS Code, Colab, terminals and VMs; permanent drag-and-drop / upload covers ad-hoc files; everything flows into one append-only medallion lakehouse (Bronze → Silver → Gold); an honesty engine separates **Ghost** vs **Borrowed** vs **Owned**; and a bi-directional MCP server lets your own AI see (and append to) your real work.

See the full engineering blueprint in `docs/`:

- `docs/IDEA.md` — product vision & core ideology (Four Laws)
- `docs/SYSTEM-DESIGN.md` — technical architecture & data model
- `docs/CDAC-SIMULATION.md` — real C-DAC PGCP-BDA workflow + judge sandbox seed
- `docs/KIRO-PLAN.md` — Kiroween 2026 execution rubric & 72-hour sprint

## Repository status

This repository is **scaffolded** (layer 1): npm-workspaces monorepo, `packages/contracts`, `seed/`, `docs/`, and committed `.kiro/steering/`. No application code has been generated yet — see `docs/KIRO-PLAN.md` for the sprint schedule. This is honest: nothing here claims a working app yet.

## Layout

```
corpus/
├─ .kiro/                 # committed, NEVER gitignored
│  └─ steering/           # product · tech · structure · data-contract · ui-atelier · security
├─ packages/
│  └─ contracts/          # shared Zod schemas + NormalizedItem (scaffold)
├─ seed/
│  └─ syllabus.cdac-pgcp-bda.json   # real C-DAC PGCP-BDA syllabus skeleton
├─ docs/                  # 4 v2 specs + kiro-log
├─ LICENSE                # MIT
└─ package.json           # npm workspaces root
```

## Run / build

```bash
npm install        # install workspace dependencies
npm run build      # build all workspaces that have a build script
npm test           # run all workspace tests (none yet in this scaffold)
```

## Secrets

No secrets are committed. `.env*` is gitignored; secrets must be supplied via environment. Pre-upload redaction strips API keys/tokens before any artifact is stored.

## License

MIT — see `LICENSE`.

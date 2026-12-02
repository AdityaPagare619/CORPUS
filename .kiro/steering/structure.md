# Steering — Structure

## Repository layout

```
corpus/
├─ .kiro/                      # committed, NEVER gitignored
│  ├─ specs/ steering/ hooks/  # (specs/hooks filled in later layers; steering committed now)
├─ apps/
│  ├─ web/                     # Vite + React SPA (Dual Theme + Drop/Upload)   [later]
│  └─ clip-extension/          # Chrome MV3 Clipper (P1)                        [later]
├─ packages/
│  ├─ contracts/               # Zod schemas + NormalizedItem                  [scaffold now]
│  ├─ parsers/                 # ipynb, sql, py, java, terminal, md, csv, url, pdf(P1) [later]
│  ├─ engine/                  # PURE TS: linker, honesty, freshness, day-map, stickies [later]
│  └─ cli/                     # `corpus watch` daemon + bash/PS1 shell hooks  [later]
├─ supabase/{migrations,functions}/                                            [later]
├─ seed/                       # syllabus.cdac-pgcp-bda.json, demo-events.json, samples/
├─ config/                     # decay.json, rules.json                         [later]
├─ docs/                       # IDEA · SYSTEM-DESIGN · CDAC-SIMULATION · KIRO-PLAN · kiro-log.md
├─ .github/workflows/          # ci.yml, keepalive.yml                          [later]
├─ LICENSE                     # MIT
└─ README.md
```

## Hard structural rules

- **All state logic strictly inside `packages/engine`.** UI never calls Supabase directly; it goes through a `CorpusPort` (`SupabasePort` / `DemoPort`) — `adapter-boundary`.
- `packages/engine` is **pure TypeScript**: no DOM, no network, no Node-only IO. Deterministic outputs.
- **Shared contract** lives in `packages/contracts`; every package depends on it; nobody forks the `NormalizedItem` shape.
- Parsers are pure `(bytes|string, ctx) -> NormalizedItem`; register in `packages/parsers/registry.ts`; every parser ships a fixture test.
- `seed/` is data, not code. `.kiro/` is committed and **never** in `.gitignore`. No secrets anywhere in the tree or git history.
- `docs/kiro-log.md` gets 2 lines appended per Kiro hook/PBT catch/steering fix.

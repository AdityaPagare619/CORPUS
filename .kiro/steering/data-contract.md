# Steering — Data Contract

## The one shared ingest contract: `NormalizedItem`

Every surface (`corpus watch`, `corpus-sh`, web drop/upload, Chrome clipper, MCP, manual) normalizes to this **exact** Zod shape before `/functions/v1/ingest`. Source of truth: `docs/SYSTEM-DESIGN.md` §4 + §5.1; runtime validator in `@corpus/contracts`.

```ts
type NormalizedItem = {
  kind: ArtifactKind;                 // see below
  title: string;
  lineageKey: string;                 // e.g. 'ipynb:lab4_window_functions'
  originPath?: string;                // relative path or URL; never raw C:\Users\<name>\
  text: string;                       // secrets already redacted -> [REDACTED:kind]
  manualConceptSlug?: string;         // user override; confidence 1.0, method 'user', never overwritten
  meta: {
    imports?: string[];
    errorSignature?: string;          // stable key; strip line no./addr/timestamps/paths
    exitCode?: number;
    editDelta?: { linesAdded: number; linesRemoved: number; secondsSincePrev?: number };
    executedCells?: number;
    watchMinutes?: number;
    redactionsCount?: number;
    [k: string]: unknown;
  };
  evidence: 'none' | 'claimed' | 'proof';
  events: Array<{ kind: EventKind; ts?: string; payload?: unknown }>;
  source: 'watch'|'shell'|'drop'|'upload'|'clip'|'mcp'|'manual';
  idemKey?: string;                   // idempotent ingest
};
```

**ArtifactKind:** `notebook|sql|py|java|pdf|video|page|csv|terminal|image|note|ai_chat`.
**EventKind** (events ledger): `touch|watch|read|run|note|file|ai|verify|sticky|capsule`.
**Evidence grades:** `none` (passive) < `claimed` < `proof` (executed output, exit `0`, iterative chain, 20s verify).

## Honesty State Machine (deterministic, timestamp order; TIME NEVER CHANGES STATUS)

| Rule | Condition | Status |
|---|---|---|
| R1 | passive traces only (`watch`, `read`, `touch`, output-less) | `ghost` |
| R2 | `ai` event OR `paste_burst` (`linesAdded >= 60` & `secondsSincePrev < 10` or `version==1`, `ai` within 20m), no later unassisted proof/verify | `borrowed` |
| R3 | unassisted `run` + `evidence='proof'` (executed ipynb output, shell `exitCode===0`, iterative multi-version w/o paste-burst) | `owned` |
| R4 | `verify` passed | `owned` |
| R5 | `verify` marked "still fuzzy" | `owned -> borrowed` |

- `paste_burst` is **derived**, not a stored event kind. **Never directly promotes to `owned`** (P5). `ghost -> owned` unreachable without `proof` or `verify` (P5).

## Concept linking (deterministic; no LLM needed)

1. `manualConceptSlug` -> `confidence=1.0, method='user'`.
2. Else weighted keyword/alias score: title `3x`, imports/headings `2x`, text `1x`; keep top-2 above threshold, `method='rule'`.
3. Zero hits -> `unmapped` inbox; 1-click assign. AI-proposed concepts start `approved=false`.

## Freshness (SCD-2 time travel)

`R(t) = exp(-(t - t_last)/S)`, `S = S0[status] * (1 + 0.5 * min(reinforcements-1, 6))`, `S0 = {ghost:3d, borrowed:5d, owned:10d}`. Bands: `fresh` (`R>=0.70`), `fading`, `rotting` (`R<0.40`). `0 < R <= 1`, non-increasing without reinforcement (P4). Params in `config/decay.json` (tunable heuristics, **not** clinical claims).

## Ledger invariants (P1–P9)

P1 append-only (ids only grow; nothing mutates) · P2 idempotent ingest (`hash(norm(x))===hash(norm(norm(x)))`; same content twice -> 1 artifact + 1 extra touch) · P3 version chain (same `lineage_key` + new hash -> `version++`, prior kept) · P4 freshness bounds · P5 honesty transitions · P6 day-map integrity · P7 IST bucketing · P8 MCP safety · P9 replay equivalence (replay Bronze to `t` == SCD-2 row valid at `t`).

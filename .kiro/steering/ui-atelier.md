# Steering — UI Atelier

## Visual identity & Dual Theme

- **Default `Atelier Light`:** warm cream/parchment editorial desk, base `#FAF7F2`, built for 8-hour daily lab readability without eye strain. Calm, complete, coherent product — **not** a dark-neon PoC.
- **1-click `Kiroween Nocturnal` toggle:** obsidian, ectoplasm emerald, lantern amber, surgical stitch borders for evening focus + the Kiroween showcase. Same tokens, swapped; no logic change.
- UI may only render; **all state logic lives in `packages/engine`**.

## Layout — Two-Tier Living Mindmap (zero DB bloat)

- Clean deterministic **3-Column Lineage DAG**: `Module Pillar -> Concept Node -> Top-2 Linked Artifacts`. Never a force-directed hairball. Fixed coordinates from the syllabus template; zero jitter while scrubbing.
- **Tier 1 Full Course:** ~75 fixed concepts on the syllabus skeleton.
- **Tier 2 Today's Thread (`getDayMindmap(day)`):** pure read-time projection; only 2–8 concepts + exact artifacts/errors touched on `day`. No extra tables.
- **Time-Travel / Decay slider:** ring colour = `ghost/borrowed/owned`; glow % = freshness `R(t)`; scrub SCD-2 history or preview decay.

## Surfaces (4 calm screens, later layer)

Living Desk (trace stream · artifact inspector + 20s verify · sticky board, cap 4–5, one colour per signal) · Time-Capsule Calendar · Two-Tier Mindmap · Vault + Graveyard. **Global DropOverlay + Upload modal on every screen.** Zero-login Demo Workspace. **Performance:** initial JS < 250 KB gz, TTI < 2.0s, idle CPU 0%, RAM < 80 MB.

## Honesty colours

`Ghost` violet/dashed · `Borrowed` amber · `Owned` sage/emerald. Sticky signals: decay `terracotta`, repeat-error `amber`, verified `sage/emerald`, next-prep `slate/violet`.

# seed/

The syllabus is **data, not code**. `syllabus.cdac-pgcp-bda.json` is a real, working C-DAC PGCP-BDA syllabus skeleton; swapping it for a CS degree, AWS cert, DSA prep, or onboarding map leaves the engine unchanged.

- `syllabus.cdac-pgcp-bda.json` — 11 modules, `totalHours = 1200`, module slugs from `docs/CDAC-SIMULATION.md`, every module carries `>= 2` keywords.
- Fixed concept nodes (`slug`, `title`, `module`, `weight_hours`, `keywords[]`, `seed_questions[]`, `approved`, `source`) are layered onto each module in a later step; the `seed-validate` Kiro hook (a later layer) enforces unique slugs, `hours = 1200`, `>= 2` keywords per node.
- `demo-events.json` + bundled `samples/` (the 7 planted judge-sandbox stories and 3 drag-and-drop samples) are added in a later layer — not part of this scaffold.

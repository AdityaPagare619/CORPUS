---
inclusion: always
---
# CORPUS — Medallion Data Contract & Invariants

1. **Bronze (`events`) is strictly append-only.** Database trigger forbids UPDATE/DELETE unless `corpus.purge = 'on'`. Every write is idempotent via `unique(user_id, idem_key)`.
2. **Silver (`artifacts`) is content-addressed.** `content_hash = sha256(kind + "\n" + redacted_normalized_text)`. Same hash = touch event only (no duplicate artifact). Same `lineage_key` + new hash = `version + 1`.
3. **Gold (`concept_state`) uses SCD Type 2.** New row written only on `status` (`none|ghost|borrowed|owned`) or `band` (`fresh|fading|rotting`) transitions.
4. **Honesty Rules:**
   - `ghost`: passive traces only (`watch`, `read`, `touch`, output-less file).
   - `borrowed`: explicit `ai` event OR paste-burst (`linesAdded >= 60` in 1 save within 20m of AI assist) with no later unassisted proof/verify.
   - `owned`: unassisted execution proof (executed `.ipynb` output, shell `exitCode === 0`, iterative multi-save fix) OR passing a 20s conceptual `verify` check.
5. **Freshness:** $R(t) = \exp(-\Delta t / S)$ with $S_0 = \{\text{ghost}: 3, \text{borrowed}: 5, \text{owned}: 10\}$ days; bands: `fresh >= 0.70`, `fading >= 0.40`, `rotting < 0.40`.
6. **Timezone:** All day bucketing defaults to `Asia/Kolkata` (IST).

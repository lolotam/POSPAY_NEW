# 6.3 design decisions

Reviewed 2026-12-19 against the baseline and the current 018 and 025 working files in [the feature specification](spec.md#dependencies). The baseline contains the old batch routes, not evidence that the planned 6.1 and 6.2 helpers have shipped. These are technical choices. The owner decisions are recorded separately in the spec.

| Decision | Rationale | Alternative considered |
|---|---|---|
| Reuse `item_batches` per warehouse, preserve unresolved rows outside operational sums | Existing rows have nullable warehouse and optional dates. A scoped position can be transferred with provenance. | Treating every legacy row as a receipt would multiply stock or invent provenance. |
| Attach signed child allocations to a single 6.2 movement | 6.1 prices the line once. 6.2 advances position once and owns the Q7 residual. | One movement per lot would change the rounding basis and posting sequence. |
| Record an activation watermark and opening composition under the warehouse lock | Audit can distinguish old evidence from a missed new allocation even after a sale and return restore the same quantity. | Replaying undated history cannot recover prior lots. |
| Keep the 6.1 namespace, mapping and serial order. Insert the candidate lock pass between warehouse and serial rows | A parent key guards even absent lots. Every writer already needs the 6.2 stock lock. | Locking in FEFO order risks opposite orders when lots or dates differ. Skip-locked allocation could skip the earliest stock. |
| Persist a valid printed date or the reliable calculation allowed by Q2 option A | A real Gregorian date is required. Existing shelf life can supply one only with valid manufacture evidence. | A creation timestamp would change the last selling day. |
| Compute eligibility at reads and locked posting, using the tenant clock | Midnight can pass while a cashier holds a bill or waits for a row. | Batch status alone can remain stale overnight. |
| Give explicit sale picks a separate permission and audit mode | Existing document grants allow automatic checkout. Inventory administration would expose excessive detail. | Reusing negative authority would couple two separate owner decisions. |
| Use unknown last with an inline warning and durable actual result | Q3 covers legacy balances indefinitely, including mixed allocations. | Time limits and confirmation dialogs would interfere with ordinary sales. |
| Use application-role PGlite tests and separate local race tests | The constitution requires actual RLS, transaction and lock behaviour. | Mocked persistence cannot establish isolation, rollback or contention. |

At integration, inspect the merged helper signatures, canonical serial order, migration tail and every writer again. Resolve path drift with the PM before coding. No additional product choice is needed.

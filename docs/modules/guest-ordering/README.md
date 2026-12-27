# Guest table orders

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Bind a revocable table identity to guest submissions and one staff-approved kitchen handoff.

Restaurant

Integration boundary — Public browser, table publication and kitchen intake

Upstream modules — kitchen, restaurant. Consumers — restaurant.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Target: publish a revocable per-table identity; guest browser submits menu requests; staff admits/reviews/requotes; exactly one staff-approved handoff into kitchen intake. Nothing of this lifecycle exists on main.

Risks — Not started (B2): public unauthenticated ordering surface absent; must not be improvised without revocation design.

Selected traces — src/app/api/restaurant-tables/route.ts:17

Proposed boundary check — An authenticated table list cannot establish guest eligibility. Prove table binding and revocation without granting tenant session access.

[Unit index](TASKS.md)



## QR



Admit guest table requests under a revocable publication and accept each one into the kitchen once.

**NOT-STARTED** · core or shared dependency · medium confidence. No guest publication or table request lifecycle

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'dedicated test association missing', 'linked tests are adjacent only']

Remaining — Reserve fresh migration, build revocable table identity, guest menu, admission, review, requote and single handoff No verified end-to-end suite for new capability. Existing links concern legacy or adjacent paths.

Integration inputs — REST, STATION, KDS. Coordinate — DDL and journal, Kitchen, Presentation.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Migration sequence. Check issues — SPEC-002. Gates — B2.

Reservations and holds — Draft 0189 occupied. PM assigns only after checking latest journal and kitchen handoff.

Contract sources — [024](../../../specs/024-qr-menu-table-ordering/spec.md)

Registry workPackages.QR — 127 requirements, 127 original tasks and 120 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/restaurant/tables/page.tsx`, `src/app/api/restaurant-tables/route.ts`, `src/app/api/restaurant-tables/[id]/route.ts`, `src/app/api/restaurant-tables/merge/route.ts`, `src/app/api/restaurant-tables/groups/route.ts`

Tables — restaurant_orders, restaurant_tables. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, PG concurrency and idempotency. Missing direct suite. Check candidate-only leads and design coverage.

**Proposed verification** — Rotate the table generation while two guests submit the first request. Check privacy and expiry after lock wait, price-increase reconfirmation, one bill and one dispatch.

**Acceptance** — Reserve fresh migration, build revocable table identity, guest menu, admission, review, requote and single handoff. Reserve fresh migration, build revocable table identity, guest menu, admission, review, requote and single handoff

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

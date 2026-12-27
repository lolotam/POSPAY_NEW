# Kitchen workflow

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Preserve preparation state, routing, claim ownership and corrections while station activation is held.

Restaurant

Integration boundary — Kitchen display, cashier and physical print devices

Upstream modules — offline, restaurant. Consumers — guest-ordering, printing, restaurant.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Cashier submits saved bill into kitchen_orders(+items); single board claims tickets with claim ownership; corrections preserved; station routing/progress/station receipts exist in code but configuration cannot enable station mode (B10), so activation stays refused until claims/device reservation/settlement proofs pass.

Risks — B10: station activation is dead-ended by configuration; shipping partially routed stations risks split tickets. Repeat print + interrupted dialog on real hardware unproven both locales (B8).

Selected traces — src/app/api/kitchen-orders/route.ts:17

Proposed boundary check — Compare branch projections and station access for duplicate orders. No guard activation based on read visibility.

[Unit index](TASKS.md)



## KDS



Preserve preparation state, routing, claim ownership and corrections while station activation is held.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Single kitchen board and ticket claims

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions', 'external acceptance pending', 'historical issue, inspect the linked disposition']

Remaining — Test repeat printing and interrupted dialog on hardware in both locales Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — REST. Coordinate — POS shell, Kitchen.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, GUARD_034, Lock order, Pickup access. Check issues — UX-001. Gates — B8.

Reservations and holds — None recorded

Contract sources — [004](../../../specs/004-kitchen-ticket-printing/spec.md)

Registry workPackages.KDS — 34 requirements, 104 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/restaurant/kitchen/page.tsx`, `src/app/api/kitchen-orders/route.ts`, `src/app/api/kitchen-orders/[id]/route.ts`, `src/app/api/kitchen-orders/stations/route.ts`, `src/app/api/kitchen-orders/[id]/print/route.ts`

Tables — kitchen_order_items, kitchen_orders. SQL history — 0166_restaurant_kitchen_integrity, 0168_branch_kitchen_output, 0191_kitchen_stations.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, PG concurrency and idempotency, manual hardware. src/app/api/__tests__/kitchen-orders-permission.pglite.test.ts, src/lib/print/__tests__/kitchen-ticket.test.ts, src/app/api/__tests__/kitchen-output-options.pglite.test.ts

**Proposed verification** — Interrupt a print dialog after submission and reconnect. No automatic replay of uncertain output. Confirm explicit COPY on paper in both languages.

**Acceptance** — Test repeat printing and interrupted dialog on hardware in both locales. Test repeat printing and interrupted dialog on hardware in both locales

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## STATION



Preserve preparation state, routing, claim ownership and corrections while station activation is held.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Routing, progress and station receipts behind enable refusal

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Finish original station claims, device reservations, print UI, race and settlement proof before authorized activation Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — KDS, OFF. Coordinate — Sales commit, Kitchen, Offline commit.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, GUARD_034, Lock order. Check issues — SPEC-005. Gates — B10.

Reservations and holds — 022-5A, GUARD_034 — no activation. Require settlement, correction, print and device evidence., Activation guard and original print proof

Contract sources — [022](../../../specs/022-kitchen-stations/spec.md)

Registry workPackages.STATION — 127 requirements, 123 original tasks and 120 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/restaurant/kitchen-stations/page.tsx`, `src/app/api/branches/[id]/kitchen-stations/route.ts`, `src/app/api/branches/kitchen-stations/route.ts`, `src/lib/pos/kitchen-stations.ts`, `src/lib/validation/schemas/kitchen-stations.ts`

Tables — branches, kitchen_order_items, kitchen_orders, kitchen_station_assignments, kitchen_station_portions, kitchen_stations. SQL history — 0191_kitchen_stations.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, offline recovery, PG concurrency and idempotency, manual hardware. src/app/api/__tests__/kitchen-stations-bulk.pglite.test.ts, src/app/api/__tests__/kitchen-stations-board.pglite.test.ts, src/app/api/__tests__/kitchen-stations-money.pglite.test.ts

**Proposed verification** — Exercise direct PUT and the settings UI with the activation guard on. Check default-off behavior and legacy flow. Require signed 022 T040 and T075–T084 before any authorized release.

**Acceptance** — Finish original station claims, device reservations, print UI, race and settlement proof before authorized activation. Finish original station claims, device reservations, print UI, race and settlement proof before authorized activation

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

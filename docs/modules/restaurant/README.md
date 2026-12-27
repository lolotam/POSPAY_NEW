# Table and bill service

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Keep the saved bill consistent through seating, service charge, split, kitchen edits and settlement.

Restaurant

Integration boundary — Kitchen, customer display, offline and shift close

Upstream modules — accounting, customer-display, delivery, guest-ordering, kitchen, offline, payments, register, sales. Consumers — customer-display, delivery, guest-ordering, kitchen, units.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Seating opens restaurant_tables/reservations into a saved bill (restaurant_orders(+items)) with voids recorded (restaurant_order_item_voids); table moves and late edits keep the bill consistent; kitchen submission feeds kitchen_orders; service charge (FEE) adds charged lines per policy with part entitlement; SPLIT divides into restaurant_bill_parts(+lines) by item or equal parts; settlement closes through sales with drawer reconciliation; last-part/void/collection races need real PostgreSQL proof; RESTQA supervises integrated journeys.

Risks — B8 closure gates the whole restaurant family; split/settlement races on real PostgreSQL unproven. Service-charge duplication risk across split+refund+accounting paths.

Selected traces — src/app/api/restaurant-orders/route.ts:38

Proposed boundary check — Exercise two branch sessions against the same order identifier. Preserve kitchen and tender effects across retries.

[Unit index](TASKS.md)



## REST



Keep the saved bill consistent through seating, service charge, split, kitchen edits and settlement.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Saved bills, table moves and kitchen submission

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions']

Remaining — Exercise occupied table, withdrawal, late edit, retry and drawer reconciliation Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — POS, SALE. Coordinate — Kitchen.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Pickup access. Check issues — None recorded. Gates — B8.

Reservations and holds — 023-1

Contract sources — [002](../../../specs/002-order-to-kitchen-integrity/spec.md)

Registry workPackages.REST — 76 requirements, 176 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/restaurant/orders/page.tsx`, `src/app/c/[slug]/restaurant/reservations/page.tsx`, `src/app/api/restaurant-orders/[id]/send/route.ts`, `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/app/api/restaurant-orders/[id]/items/route.ts`

Tables — cancellation_reasons, reservations, restaurant_order_item_voids, restaurant_order_items, restaurant_orders, restaurant_tables, table_group_members, table_groups. SQL history — 0166_restaurant_kitchen_integrity, 0181_restaurant_drive_through.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. src/lib/billing/__tests__/wallet-reservations.pglite.test.ts, src/lib/uom/__tests__/work-order-reservations.pglite.test.ts, src/lib/uom/__tests__/sales-order-reservations.pglite.test.ts

**Proposed verification** — Have two operators claim the same table, withdraw a sent portion and retry settlement. Check one live bill, correct kitchen state and drawer movements.

**Acceptance** — Exercise occupied table, withdrawal, late edit, retry and drawer reconciliation. Exercise occupied table, withdrawal, late edit, retry and drawer reconciliation

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## SPLIT



Keep the saved bill consistent through seating, service charge, split, kitchen edits and settlement.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Item and equal bill parts

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions']

Remaining — Reconcile last part, void and collection races on real PostgreSQL Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — REST, PAY. Coordinate — Sales commit, POS shell.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B8.

Reservations and holds — None recorded

Contract sources — [009](../../../specs/009-bill-split/spec.md)

Registry workPackages.SPLIT — 89 requirements, 104 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/pos/page.tsx`, `src/app/api/restaurant-orders/[id]/split/route.ts`, `src/lib/pos/restaurant-bill-split.ts`, `src/lib/pos/restaurant-bill-split-id.ts`, `src/lib/pos/restaurant-bill-split-apply.ts`, `src/lib/db/test-support/restaurant-bill-split-fixture.ts`

Tables — restaurant_bill_part_lines, restaurant_bill_parts. SQL history — 0175_restaurant_bill_split, 0179_restaurant_delivery_split.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, PG concurrency and idempotency. src/lib/pos/__tests__/restaurant-bill-split.test.ts, e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts, src/app/api/__tests__/restaurant-bill-split.pglite.test.ts

**Proposed verification** — Collect the final share and attempt a simultaneous void. Reconcile tip, tender and bill state on independent database connections before retrying.

**Acceptance** — Reconcile last part, void and collection races on real PostgreSQL. Reconcile last part, void and collection races on real PostgreSQL

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## FEE



Keep the saved bill consistent through seating, service charge, split, kitchen edits and settlement.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Service policy and charged lines

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Verify removal, part entitlement, refunds and accounting without duplication Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — REST, GL. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B8.

Reservations and holds — None recorded

Contract sources — [019](../../../specs/019-service-charge/spec.md)

Registry workPackages.FEE — 63 requirements, 85 original tasks and 90 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/accounting/reports/service-charge-exceptions/page.tsx`, `src/app/api/tenant/service-charge/route.ts`, `src/app/api/accounting/service-charge-exceptions/route.ts`, `src/app/api/restaurant-orders/[id]/service-charge/remove/route.ts`, `src/lib/sales/service-charge-line.ts`, `src/lib/sales/service-charge-return.ts`, `src/lib/pos/restaurant-service-charge.ts`

Tables — gl_entries, restaurant_orders, sale_items. SQL history — 0185_restaurant_service_charge.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting. e2e/tests/restaurant-service-charge.spec.ts, src/lib/pos/__tests__/offline-service-charge.test.ts, src/lib/sales/__tests__/service-charge-return.test.ts

**Proposed verification** — Exercise charge removal then a linked partial return with missing historic posting. Require the refund from stored evidence and one durable exception marker.

**Acceptance** — Verify removal, part entitlement, refunds and accounting without duplication. Verify removal, part entitlement, refunds and accounting without duplication

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## RESTQA



Close a restaurant shift with all ordering channels and verify print and settlement evidence.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Supervision harness and prior journeys

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions', 'external acceptance pending']

Remaining — Complete missing fixtures and integrated journeys after platform, menu and activation delivery Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — PLAT, QR, STATION, DISPLAY, HAND, PRINT, DEL. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, GUARD_034, Lock order. Check issues — TEST-003. Gates — B8.

Reservations and holds — Final run needs integrated channels and approved device availability., Missing 023/024 integration and 022 activation

Contract sources — [034](../../../specs/034-restaurant-phase5-e2e-closure/spec.md)

Registry workPackages.RESTQA — 57 requirements, 164 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/pos/page.tsx`, `src/app/api/restaurant-orders/route.ts`, `scripts/qa/restaurant-pg18-cli.ts`, `src/lib/db/test-support/restaurant-pg18-supervised-runtime.ts`

Tables — kitchen_order_items, kitchen_orders, kitchen_station_assignments, kitchen_station_portions, kitchen_stations, restaurant_bill_part_lines, restaurant_bill_parts, restaurant_customer_collection_items, restaurant_customer_collections, restaurant_customer_display_policies, restaurant_customer_display_readiness, restaurant_customer_displays, restaurant_delivery_areas, restaurant_delivery_calendar_exceptions, restaurant_delivery_policies, restaurant_order_item_voids, restaurant_order_items, restaurant_orders, restaurant_tables. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, offline recovery, manual hardware, end-to-end and operator acceptance. src/lib/db/__tests__/restaurant-pg18-cli.test.ts, src/lib/db/__tests__/restaurant-pg18-allowlist.test.ts, src/app/api/__tests__/kitchen-stations-print.pglite.test.ts

**Proposed verification** — Approve a guest request and a manual platform order during an active service. Trace distinct tenders, kitchen dispatch, restricted display and close under the guard.

**Acceptance** — Complete missing fixtures and integrated journeys after platform, menu and activation delivery. Complete missing fixtures and integrated journeys after platform, menu and activation delivery

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

# Restaurant delivery

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Quote delivery by branch, time and area while keeping ordinary and external settlement distinct.

Restaurant

Integration boundary — Cashier, delivery dispatch and platform clearing

Upstream modules — accounting, restaurant. Consumers — restaurant.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Delivery quotes by branch hours + restaurant_delivery_areas into restaurant_orders with delivery policies/fees; orders stay distinct from external-platform settlement; history and fee reporting per time zone; platform intake (aggregator orders) is not built and waits on 023/0192 (B1).

Risks — PLAT not started (B1): no immutable platform order intake; aggregator settlement cannot be reconciled. Two-time-zone + order race cases unproven (B8).

Selected traces — src/lib/pos/delivery/calc.ts:108

Proposed boundary check — Challenge a stale delivery quote with a changed fee. Verify the normalized payable and reason returned to cashier.

[Unit index](TASKS.md)



## DEL



Quote delivery by branch, time and area while keeping ordinary and external settlement distinct.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Area quotes, hours, fees and order history

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions']

Remaining — Repeat both time zones, real independent order races, fee reporting and cashier walk Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — REST, FEE. Coordinate — POS shell, Kitchen.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B8.

Reservations and holds — None recorded

Contract sources — [020](../../../specs/020-delivery-zones-hours/spec.md)

Registry workPackages.DEL — 58 requirements, 98 original tasks and 110 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/restaurant/deliveries/page.tsx`, `src/app/c/[slug]/restaurant/delivery-settings/page.tsx`, `src/app/api/restaurant-orders/delivery-quote/route.ts`, `src/lib/pos/delivery/calc.ts`, `src/lib/pos/delivery/audit.ts`, `src/lib/pos/delivery/hours.ts`, `src/lib/pos/delivery/locks.ts`

Tables — restaurant_delivery_areas, restaurant_delivery_calendar_exceptions, restaurant_delivery_policies, restaurant_orders. SQL history — 0177_sales_delivery_fee_charged, 0187_restaurant_delivery_zones_hours, 0042_restaurant_delivery, 0179_restaurant_delivery_split.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. src/app/api/__tests__/restaurant-delivery-concurrency.pglite.test.ts, src/app/api/__tests__/restaurant-delivery-isolation.pglite.test.ts, src/components/restaurant/__tests__/delivery-responsive.test.tsx

**Proposed verification** — Compare quotes across two time zones at a band boundary. Race approval against a fee edit, preserving manual destination rules and server-calculated fees.

**Acceptance** — Repeat both time zones, real independent order races, fee reporting and cashier walk. Repeat both time zones, real independent order races, fee reporting and cashier walk

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## PLAT



Identify each external order permanently and settle the branch-specific commission exactly once.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. 0192 foundation and 023-S2 settings, branch permissions and clearing configuration. Manual order workflow incomplete.

Evidence status — ['foundation only', 'no current package acceptance', 'manual integration pending']

Remaining — Verify foundation first. Finish branch settings, manual intake, permanent duplicate prevention, pricing snapshot, commission clearing, cancellation, kitchen and GL proof. No live connector. Focused platform migration, validation and tenant isolation suites only. End-to-end acceptance missing.

Integration inputs — DEL, GL, REST. Coordinate — Sales commit, DDL and journal, Kitchen.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Migration sequence. Check issues — SPEC-001, DB-001. Gates — B1.

Reservations and holds — 023-1, Manual only. 0192 committed. Preserve handoff gate for 023-S2 and existing rounds., Verify foundation first. Finish branch settings, manual intake, permanent duplicate prevention, pricing snapshot, commission clearing, cancellation, kitchen and GL proof. No live connector.

Contract sources — [023](../../../specs/023-delivery-platforms-p1/spec.md)

Registry workPackages.PLAT — 127 requirements, 112 original tasks and 110 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/restaurant/deliveries/page.tsx`, `src/app/api/restaurant-orders/route.ts`, `src/app/api/accounting/settings/route.ts`, `src/app/api/activity-logs/route.ts`

Tables — restaurant_orders, sales, restaurant_delivery_platforms, restaurant_delivery_platform_branches, restaurant_platform_financials, restaurant_platform_financial_lines. SQL history — 0192_restaurant_delivery_platforms.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, PG concurrency and idempotency. src/lib/db/__tests__/delivery-platform-isolation.pglite.test.ts, src/lib/db/__tests__/delivery-platform-migration.pglite.test.ts, src/lib/validation/schemas/__tests__/delivery-platforms.test.ts

**Proposed verification** — Enter the same external reference from two clients manually. Verify one entitlement, no cash fallback, commercial redaction and explicit refund refusal. No live adapter.

**Acceptance** — Verify foundation first. Finish branch settings, manual intake, permanent duplicate prevention, pricing snapshot, commission clearing, cancellation, kitchen and GL proof. No live connector.. Verify foundation first. Finish branch settings, manual intake, permanent duplicate prevention, pricing snapshot, commission clearing, cancellation, kitchen and GL proof. No live connector.

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

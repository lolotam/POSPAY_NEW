# Sales and refunds

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Commit invoice lines and tender effects once, then respect original limits on later collection or refund.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — GL, cash shift, customer balance and stock

Upstream modules — money, payments, register. Consumers — credit, offline, orders, restaurant, units.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (reviewed-source) — Cart commits once via POST /api/sales under idempotency_keys + document_counters (keyed retries return the same posted invoice; unkeyed compatibility documented as open); totals derive from sale_items with uom/sale.ts snapshot inputs; effects post to GL (auto-post), cash shift, customer balance and warehouse_stock; collection adds tenders under original limits; returns authorize replay via return-replay.ts (ReturnReplayRefusalCode verified :22), compute partial amounts via return-amount.ts + uom/returns.ts allocation, write refunds/core_returns and reverse stock; held_sales cleanup runs as cron timer.

Risks — One-posted-invoice guarantee on keyed retries unproven on pin (FIN-001, ARCH-001, B6); replay duplicates are money-grade defects. Partial returns + cumulative tender cap + final residual under concurrency open (RET).

Selected traces — src/lib/sales/return-replay.ts:22 ReturnReplayRefusalCode, src/lib/uom/sale.ts:94-138 SaleModifierInput/AcceptedSaleSnapshotInput/SaleLineInput, src/lib/accounting/auto-post.ts:437 postSaleToGL, src/app/api/cron/cleanup-held-sales/route.ts timer signal



## SALE



Commit invoice lines and tender effects once, then respect original limits on later collection or refund.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Ordinary invoice and keyed replay

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Prove one posted invoice on keyed retries and document unkeyed compatibility Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — POS, MONEY. Coordinate — Sales commit, Customer exposure.

Decisions — Returns, Existing customer credit, 031:D1, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Request identity. Check issues — FIN-001, ARCH-001. Gates — B6.

Reservations and holds — 023-1

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.SALE — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/sales/page.tsx`, `src/app/(dashboard)/sales/[id]/page.tsx`, `src/app/api/sales/route.ts`, `src/app/api/held-sales/route.ts`, `src/app/api/vehicle-sales/route.ts`, `src/app/api/reports/daily-sales/route.ts`

Tables — document_counters, gl_entries, held_sales, idempotency_keys, payments, sale_item_performers, sale_items, sales, stock_movements, warehouse_stock. SQL history — 0164_sales_tip_amount, 0183_units_of_measure, 0184_uom_legacy_lines_unguarded, 0185_restaurant_service_charge, 0140_sale_idempotency_and_document_counters.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, stock reconciliation, PG concurrency and idempotency. src/app/api/__tests__/sale-idempotency.pglite.test.ts, src/app/api/__tests__/sale-idempotency-rollback.pglite.test.ts, src/lib/pos/__tests__/checkout-intent.test.ts

**Proposed verification** — Lose the response after posting, then retry with the same key and again with changed lines. Require one invoice, matching tenders and no duplicate ledger or stock effects.

**Acceptance** — Prove one posted invoice on keyed retries and document unkeyed compatibility. Prove one posted invoice on keyed retries and document unkeyed compatibility

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## RET



Commit invoice lines and tender effects once, then respect original limits on later collection or refund.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Ordinary refund and later collection

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Verify partial returns, cumulative tender cap and final residual under concurrency Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — SALE, PAY. Coordinate — Sales commit, Finance.

Decisions — Returns, 029:Q8, 030:C14, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Request identity. Check issues — None recorded. Gates — B6.

Reservations and holds — None recorded

Contract sources — [014](../../../specs/014-payments-r1-r3/spec.md)

Registry workPackages.RET — 2 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/sales/[id]/page.tsx`, `src/app/api/sales/[id]/payments/route.ts`, `src/app/api/refunds/route.ts`, `src/app/api/service-appointments/deposit-refunds/route.ts`, `src/lib/sales/return-amount.ts`, `src/lib/sales/return-replay.ts`, `src/lib/uom/returns.ts`

Tables — core_returns, payments, refunds, sale_items, sales. SQL history — 0032_stock_reservation_refunds_timezone.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, PG concurrency and idempotency. src/lib/uom/__tests__/returns.test.ts, src/app/api/__tests__/pos-returns.pglite.test.ts, src/app/api/__tests__/money-returns.pglite.test.ts

**Proposed verification** — Refund a partial line, retry it, then return the remainder. Prove total refund by original tender, restored quantity and final residual.

**Acceptance** — Verify partial returns, cumulative tender cap and final residual under concurrency. Verify partial returns, cumulative tender cap and final residual under concurrency

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| PM-ARCH-001 | SALE | PM | triage | P1 | BACKLOG | None recorded | source fact or deliberate limit — **Concentrated writers.** sales/route.ts:980–end, company POS page and uom/returns.ts combine many branches of sensi |
| PM-FIN-001 | SALE | PM | triage | P1 | BACKLOG | None recorded | source fact or deliberate limit — **Ordinary retry boundary.** src/app/api/sales/route.ts:980,1027,1194–1199 and station-1.10 C4. Eligible unkeyed ord |
| REQ-RET-014-R1 | RET | PM | evidence | P1 | BACKLOG | None recorded | Resolve 014:R1, 014:R3 |
| SALE-ACCEPT | SALE | T2 | acceptance | P1 | BACKLOG | MONEY-ACCEPT, POS-ACCEPT | Prove one posted invoice on keyed retries and document unkeyed compatibility |
| RET-ACCEPT | RET | T2 | acceptance | P2 | BACKLOG | PAY-ACCEPT, REQ-RET-014-R1 +1 | Verify partial returns, cumulative tender cap and final residual under concurrency |

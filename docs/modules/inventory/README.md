# Stock operations and reconciliation

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Reconcile physical balances with transfers, counts, batch allocations, waste and opening cutover.

Retail, supermarket and stock-consuming service or restaurant workflows

Integration boundary — Warehouse writers, ledger cutover and inventory closure

Upstream modules — catalog, credit, production, purchasing, reporting, units, warehouses. Consumers — catalog, costing, production, units.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (reviewed-source) — Sales/purchases/waste write stock_movements against warehouse_stock; transfers move quantities with received-items reconciliation (src/lib/stock/received-items.ts buildReceivedItems verified); stock_takes count physical balances with cancellation; item_batches + serial numbers carry scoped allocation and expiry; waste must deduct atomically with duplicate protection; no append-only ledger unifies writers yet (LEDGER not started), so replay parity is unprovable.

Risks — B4 core stock acceptance open across all five packages; LEDGER absent means multiple writers can diverge from physical balance. BATCH/WASTE atomicity and race-safe reversals partial.

Selected traces — src/lib/stock/received-items.ts:20 buildReceivedItems

[Unit index](TASKS.md)



## STOCK



Reconcile physical balances with transfers, counts, batch allocations, waste and opening cutover.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Existing movements, counts, serials and transfers

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Reconcile physical balances before and after transfer and count cancellation Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — WH. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Physical demand. Check issues — None recorded. Gates — B4.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.STOCK — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/stock-transfers/page.tsx`, `src/app/c/[slug]/stock-takes/page.tsx`, `src/app/api/stock-transfers/route.ts`, `src/app/api/stock-adjustments/bulk/route.ts`, `src/app/api/stock-adjustments/bulk/preview/route.ts`, `src/app/api/stock-takes/route.ts`, `src/app/api/stock-takes/[id]/route.ts`

Tables — item_serial_numbers, serial_number_movements, stock_movements, stock_take_items, stock_takes, stock_transfer_items, stock_transfers, warehouse_stock. SQL history — 0079_stock_takes_and_batches.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, stock reconciliation. src/app/c/[slug]/stock-takes/__tests__/formatting.test.tsx, src/app/c/[slug]/stock-takes/__tests__/formatting.money.pglite.test.ts, src/app/c/[slug]/stock-movements/__tests__/movement-notes.test.ts

**Proposed verification** — Race a transfer against a stale count. Reconcile both locations, physical movement history and rejected count without a partial write.

**Acceptance** — Reconcile physical balances before and after transfer and count cancellation. Reconcile physical balances before and after transfer and count cancellation

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## LEDGER



Reconcile each physical stock position to immutable opening and subsequent movements.

**NOT-STARTED** · core or shared dependency · medium confidence. No authoritative append-only position chain across writers

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'linked tests are adjacent only']

Remaining — Build cutover, opening balances, revision locks, unified posting and reversal, then prove replay parity No verified end-to-end suite for new capability. Existing links concern legacy or adjacent paths.

Integration inputs — STOCK, CHECK. Coordinate — DDL and journal, Stock and holds.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Migration sequence. Check issues — SPEC-004. Gates — B4.

Reservations and holds — None recorded

Contract sources — [025](../../../specs/025-stock-ledger/spec.md)

Registry workPackages.LEDGER — 103 requirements, 97 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/stock-movements/page.tsx`, `src/app/(dashboard)/stock-movements/page.tsx`, `src/app/api/stock-movements/route.ts`, `src/app/c/[slug]/stock-movements/loading.tsx`

Tables — stock_movements, warehouse_stock. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, stock reconciliation, PG concurrency and idempotency. src/app/c/[slug]/stock-movements/__tests__/movement-notes.test.ts

**Proposed verification** — Seed 025 FR-001 across two warehouses and two tenants. Sell two from T1/A, verify 8.000 there and unchanged T1/B and T2. Tie the position to immutable history.

**Acceptance** — Build cutover, opening balances, revision locks, unified posting and reversal, then prove replay parity. Build cutover, opening balances, revision locks, unified posting and reversal, then prove replay parity

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## BATCH



Allocate only eligible stock lots and preserve expiry and reversal lineage.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Legacy batch rows and item batch endpoints

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'dedicated test association missing']

Remaining — Finish scoped allocations, expiry checks, cutover and race-safe reversals No direct test assigned. Locate alternate coverage or author a focused suite.

Integration inputs — LEDGER. Coordinate — DDL and journal, Stock and holds.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Migration sequence. Check issues — None recorded. Gates — B4.

Reservations and holds — None recorded

Contract sources — [026](../../../specs/026-batches-expiry/spec.md)

Registry workPackages.BATCH — 70 requirements, 71 original tasks and 254 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/api/item-batches/route.ts`, `src/app/api/item-batches/[id]/route.ts`

Tables — item_batches, warehouse_stock. SQL history — 0183_units_of_measure.

Checks — regression, negative cases, API, permissions, tenant isolation, database integration, rollback, unit, stock reconciliation. Missing direct suite. Check candidate-only leads and design coverage.

**Proposed verification** — Receive dated lots plus a legacy unknown lot, sell over a tenant-local expiry boundary and then reverse. Check FEFO, authorized overrides and original lot restoration.

**Acceptance** — Finish scoped allocations, expiry checks, cutover and race-safe reversals. Finish scoped allocations, expiry checks, cutover and race-safe reversals

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## WASTE



Link a recorded loss to one deduction and one authorized unwind.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Waste logging and conversion exist

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'dedicated test association missing']

Remaining — Bind stock deduction and reversal atomically to waste events with duplicate protection No direct test assigned. Locate alternate coverage or author a focused suite.

Integration inputs — LEDGER, BATCH. Coordinate — Stock and holds.

Decisions — 029:Salon Interruption, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B4.

Reservations and holds — None recorded

Contract sources — [027](../../../specs/027-waste-stock/spec.md)

Registry workPackages.WASTE — 80 requirements, 57 original tasks and 226 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/restaurant/waste-log/page.tsx`, `src/app/api/waste-log/route.ts`, `src/app/api/waste-log/summary/route.ts`, `src/lib/validation/schemas/waste-log.ts`

Tables — stock_movements, waste_log. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, stock reconciliation, PG concurrency and idempotency. Missing direct suite. Check candidate-only leads and design coverage.

**Proposed verification** — Record loss twice under one request key, then reverse. Reconcile inventory, original disposal evidence and account 5500 without duplicating the deduction.

**Acceptance** — Bind stock deduction and reversal atomically to waste events with duplicate protection. Bind stock deduction and reversal atomically to waste events with duplicate protection

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## STOREQA



Prove opening through sale, refund and close against both inventory and the books.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Recovery scope and customer foundation

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions']

Remaining — Finish remaining integration fixtures and end-to-end stock to book reconciliation across all adopted decisions Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — CREDIT, VAR, PROD, WASTE, REV, UOFF, BUY, REPORT, HOLD, LEDGER, FIFO, BATCH. Coordinate — None recorded.

Decisions — 031:D2, 029:Q7, 029:Q8, 029:Salon Interruption, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, G3, Lock order, 035:refresh, Phase 6 prerequisites. Check issues — None recorded. Gates — B4.

Reservations and holds — Final stock-to-book comparison requires source writers and cutover evidence., Missing stock and UOM chains

Contract sources — [035](../../../specs/035-inventory-phase6-e2e-closure/spec.md)

Registry workPackages.STOREQA — 42 requirements, 238 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/stock/page.tsx`, `src/app/api/stock-movements/route.ts`, `src/lib/customers/credit-limit.ts`

Tables — stock_movements, warehouse_stock. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, stock reconciliation, end-to-end and operator acceptance. src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts, src/app/api/__tests__/sales-credit-limit.pglite.test.ts

**Proposed verification** — Take a measured product from opening stock through receipt, sale, refund and period close. Tie source lines to all postings and verify integrated browser discovery is nonzero.

**Acceptance** — Finish remaining integration fixtures and end-to-end stock to book reconciliation across all adopted decisions. Finish remaining integration fixtures and end-to-end stock to book reconciliation across all adopted decisions

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

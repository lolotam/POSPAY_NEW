# Commercial and physical units

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Maintain the captured factor through checkout, holds, cost, returns, reporting and offline replay.

Retail, supermarket and stock-consuming service or restaurant workflows

Integration boundary — Scanners, sales, purchasing and physical stock

Upstream modules — catalog, commissions, inventory, loyalty, money, offline, restaurant, sales. Consumers — inventory, purchasing, reporting.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (reviewed-source) — units_of_measure define conversion factors captured at checkout into sale line snapshots (src/lib/uom/sale.ts verified); CHECK proved online ordinary unit sale pricing/COGS in slice 2R (historical run); holds parse structured + legacy payloads for resume (src/lib/pos holds path) but G3 freeze needs recorded authority (B3); returns allocate source-line UOM quantities (uom/returns.ts allocateLineReturnComponents) with serial restoration; offline commercial-unit replay contract absent (UOFF).

Risks — UOFF not started: offline replay cannot preserve versioned commercial quantities — allocation races possible. G3 hold freeze (B3) unresolved with recorded authority; CHECK evidence is historical only.

Selected traces — src/lib/uom/sale.ts:94-138 snapshot interfaces, src/lib/uom/returns.ts allocateLineReturnComponents (doc claim, file exists)

[Unit index](TASKS.md)



## UNIT



Maintain the captured factor through checkout, holds, cost, returns, reporting and offline replay.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Conversion, factors, mappings and legacy normalization

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions']

Remaining — Finish editor, scanner selection, accessible quantity controls and print/report projections Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — CAT, MONEY. Coordinate — POS shell, Stock and holds, Presentation.

Decisions — 030:C12, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, G3, Lock order, Physical demand. Check issues — None recorded. Gates — B4.

Reservations and holds — None recorded

Contract sources — [018](../../../specs/018-units-of-measure/spec.md)

Registry workPackages.UNIT — 86 requirements, 75 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/items/page.tsx`, `src/app/api/units-of-measure/route.ts`, `src/app/api/units-of-measure/[id]/route.ts`, `src/lib/uom/catalogue.ts`, `src/lib/uom/resolve.ts`, `src/lib/uom/quantity.ts`

Tables — item_units, items, units_of_measure. SQL history — 0183_units_of_measure, 0184_uom_legacy_lines_unguarded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, stock reconciliation. src/lib/db/__tests__/units-of-measure-rls.pglite.test.ts, src/lib/db/__tests__/units-of-measure-migration.pglite.test.ts, src/lib/db/__tests__/units-of-measure-constraints.pglite.test.ts

**Proposed verification** — Enter ten 0.100 kg quantities on the documented fixture. Expect 1.000 kg and 1.200 KWD. Change a factor and prove historical evidence stays fixed.

**Acceptance** — Finish editor, scanner selection, accessible quantity controls and print/report projections. Finish editor, scanner selection, accessible quantity controls and print/report projections

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## CHECK



At ordinary online checkout, retain the accepted commercial unit, price, physical quantity and financial effects.

**DONE-TESTED** · core or shared dependency · high confidence. Online ordinary unit sale, line snapshots, pricing and COGS in 2R

Evidence status — ['historical run only', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'bounded historical success', 'partial verification with explicit exclusions']

Remaining — Re-run exact candidate SQL order, weighed totals and physical serial cases excluding returns and races 550e66c3aed977323f4f04e2deaa5d4848052a07 → b4dd35bf. QA JOB 68b, 15 suites, 255/255 including 15/15 financial effects. External container disappearance flagged teardownOk=false. Assertions passed, environment closure must be repeated.

Integration inputs — SALE, STOCK. Coordinate — Sales commit, Stock and holds.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, G3, Lock order. Check issues — None recorded. Gates — B4.

Reservations and holds — 018-2S

Contract sources — [018](../../../specs/018-units-of-measure/spec.md)

Registry workPackages.CHECK — 8 requirements, 15 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/pos/page.tsx`, `src/app/api/sales/route.ts`, `src/app/api/held-sales/route.ts`, `src/app/api/vehicle-sales/route.ts`, `src/lib/uom/sale.ts`, `src/lib/uom/sales-order-reservations.ts`

Tables — gl_entries, item_serial_numbers, item_units, sale_items, sales, stock_movements, warehouse_stock. SQL history — 0183_units_of_measure, 0184_uom_legacy_lines_unguarded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, stock reconciliation, PG concurrency and idempotency. src/lib/uom/__tests__/checkout.pglite.test.ts, src/lib/uom/__tests__/financial-effects.pglite.test.ts, src/lib/uom/__tests__/serials.pglite.test.ts

**Proposed verification** — Submit a weighed item with repeated pack lines. Compare accepted conversion, discount residual, movement, drawer and printed units against the captured factor.

**Acceptance** — Re-run exact candidate SQL order, weighed totals and physical serial cases excluding returns and races. Re-run exact candidate SQL order, weighed totals and physical serial cases excluding returns and races

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## HOLD



Keep structured and legacy cart data recoverable while preserving the documented freeze.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Structured and legacy hold parsing and resume hooks

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Resolve G3 freeze with recorded authority and reconcile enabled readers, UI and release state Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — CHECK. Coordinate — Stock and holds.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, G3, Lock order. Check issues — SPEC-003. Gates — B3.

Reservations and holds — G3 — preserve T067/T069 freeze, reconcile 035:T030 before any writer., G3 disposition

Contract sources — [018](../../../specs/018-units-of-measure/spec.md)

Registry workPackages.HOLD — 6 requirements, 14 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/pos/page.tsx`, `src/app/api/held-sales/route.ts`, `src/app/api/held-sales/[id]/route.ts`, `src/app/api/cron/cleanup-held-sales/route.ts`, `src/lib/uom/holds.ts`, `src/lib/held-sales/revision.ts`, `src/lib/held-sales/references.ts`

Tables — held_sales, layaways, sales_orders. SQL history — 0183_units_of_measure, 0184_uom_legacy_lines_unguarded, 0033_held_sales_expiration.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, stock reconciliation, PG concurrency and idempotency. src/lib/validation/schemas/__tests__/held-sales.test.ts, src/app/api/__tests__/held-sale-consumption.pglite.test.ts

**Proposed verification** — Preserve G3. Read legacy held carts after a factor change and attempt an unauthorized structured write. Check storage remains unchanged and no feature is enabled.

**Acceptance** — Resolve G3 freeze with recorded authority and reconcile enabled readers, UI and release state. Resolve G3 freeze with recorded authority and reconcile enabled readers, UI and release state

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## REV



Restore the original quantity, earned loyalty and commission fractions within source limits.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Sale snapshots and ordinary returns exist

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Finish source-line UOM return, void, allowance race, loyalty and commission fractions including serial restoration Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — CHECK, LOY, COMM. Coordinate — Sales commit, Finance.

Decisions — Returns, 030:C14, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, G3, Lock order, Request identity. Check issues — None recorded. Gates — B4.

Reservations and holds — 018-2S, 018-2S — reconcile return ownership and commission-only part of T100.

Contract sources — [018](../../../specs/018-units-of-measure/spec.md)

Registry workPackages.REV — 12 requirements, 20 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/sales/page.tsx`, `src/app/api/sales/route.ts`, `src/lib/uom/sale.ts`, `src/lib/uom/sales-order-reservations.ts`, `src/lib/sales/loyalty-return.ts`, `src/lib/commissions/posting.ts`

Tables — commissions, item_serial_numbers, loyalty_programs, loyalty_tiers, loyalty_transactions, sale_items, sales, stock_movements. SQL history — 0183_units_of_measure, 0184_uom_legacy_lines_unguarded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, stock reconciliation, offline recovery, PG concurrency and idempotency. e2e/tests/salon-commission-statements.spec.ts, src/app/api/__tests__/commission-plans.pglite.test.ts, src/app/api/__tests__/commission-rates-money-guard.pglite.test.ts

**Proposed verification** — Partially return the same measured sale from two clients after an item edit. Reconcile the original factor, serial ownership, allowance, loyalty and GL reversal.

**Acceptance** — Finish source-line UOM return, void, allowance race, loyalty and commission fractions including serial restoration. Finish source-line UOM return, void, allowance race, loyalty and commission fractions including serial restoration

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## UOFF



Retain the sold unit through disconnection and allocate physical quantities only once.

**NOT-STARTED** · core or shared dependency · medium confidence. No full commercial unit replay and split allocation contract

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'linked tests are adjacent only']

Remaining — Persist versioned quantities, replay against original evidence and allocate each physical quantity once No verified end-to-end suite for new capability. Existing links concern legacy or adjacent paths.

Integration inputs — CHECK, OFF, SPLIT, UNIT. Coordinate — Offline commit.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B4.

Reservations and holds — None recorded

Contract sources — [018](../../../specs/018-units-of-measure/spec.md)

Registry workPackages.UOFF — 1 requirements, 7 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/pos/page.tsx`, `src/app/api/pos/offline/sync/route.ts`, `src/lib/pos/offline/replay.ts`, `src/lib/pos/offline/documents.ts`, `src/lib/pos/restaurant-bill-split.ts`, `src/lib/pos/restaurant-bill-split-id.ts`

Tables — item_units, pos_offline_action_events, pos_offline_actions, pos_offline_challenges, pos_offline_credentials, pos_offline_credit_allocations, pos_offline_credit_decisions, pos_offline_devices, pos_offline_grants, pos_offline_policy_receipts, pos_offline_reviews, restaurant_bill_part_lines, restaurant_bill_parts. SQL history — 0183_units_of_measure, 0184_uom_legacy_lines_unguarded, 0175_restaurant_bill_split.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, stock reconciliation, offline recovery. src/lib/pos/__tests__/restaurant-bill-split.test.ts, e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts, src/app/api/__tests__/restaurant-bill-split.pglite.test.ts

**Proposed verification** — Queue a versioned unit sale and linked return offline, edit the factor online and reconnect twice. Require original conversion or explicit controlled refusal, never a silent fallback.

**Acceptance** — Persist versioned quantities, replay against original evidence and allocate each physical quantity once. Persist versioned quantities, replay against original evidence and allocate each physical quantity once

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

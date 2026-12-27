# Procurement and receiving

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Preserve ordered, received and invoiced units and reconcile supplier returns at source cost.

Retail, supermarket and stock-consuming service or restaurant workflows

Integration boundary — Warehouse receipts, supplier ledger and unit conversion

Upstream modules — suppliers, units. Consumers — inventory.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — purchase_requisitions → purchase_orders → purchase_receipts(+items) receive ordered units with conversion back to base (item_units); purchases + purchase_items invoice with item_supplier_costs updating item_cost_history; purchase_payments settle; supplier reversal returns at source cost; carton remainder and unit-aware dialogs unfinished.

Risks — Carton remainder + reversal at source cost unverified; unit conversion errors propagate to stock and COGS (B4).

Selected traces — src/lib/purchases/balance.ts:20

Proposed boundary check — Cross the balance-due boundary by one minor unit and compare overpayment and supplier balance.

[Unit index](TASKS.md)



## BUY



Preserve ordered, received and invoiced units and reconcile supplier returns at source cost.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Purchase and receipt unit services exist

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions']

Remaining — Finish unit-aware receiving and invoice dialogs, then verify carton remainder and supplier reversal Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — SUP, UNIT. Coordinate — Stock and holds.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B4.

Reservations and holds — None recorded

Contract sources — [018](../../../specs/018-units-of-measure/spec.md)

Registry workPackages.BUY — 14 requirements, 17 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/purchases/page.tsx`, `src/app/(dashboard)/purchases/page.tsx`, `src/app/api/purchases/route.ts`, `src/app/api/purchases/[id]/route.ts`, `src/app/api/purchases/[id]/items/route.ts`, `src/lib/purchases/balance.ts`, `src/lib/purchases/line-names.ts`

Tables — item_cost_history, item_supplier_costs, purchase_items, purchase_order_items, purchase_orders, purchase_payments, purchase_receipt_items, purchase_receipts, purchase_requisition_items, purchase_requisitions, purchases. SQL history — 0183_units_of_measure, 0184_uom_legacy_lines_unguarded, 0078_purchase_receipts.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, stock reconciliation. e2e/tests/critical/purchases.spec.ts, src/lib/purchases/__tests__/balance.test.ts, src/app/c/[slug]/purchases/__tests__/formatting.test.tsx

**Proposed verification** — Race final receipt with invoice conversion on separate approved PostgreSQL connections. Observe lock wait directly, verify 24/144/240 pieces and both excess refusals.

**Acceptance** — Finish unit-aware receiving and invoice dialogs, then verify carton remainder and supplier reversal. Finish unit-aware receiving and invoice dialogs, then verify carton remainder and supplier reversal

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

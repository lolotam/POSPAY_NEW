# STOCK · حركة المخزون

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/inventory/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Reconcile physical balances with transfers, counts, batch allocations, waste and opening cutover.

Existing movements, counts, serials and transfers

Stock-take completion now uses the locked variance. Test intervening sale, refusal and all rows rolled back.

Historical evidence only · No scoped pass credited here.

Original source · No direct file. Resolve at the cited unit before changes.

Input packages · [WH](../WH/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Physical demand · Issues — · Gates B4

## Work contract

Reconcile physical balances before and after transfer and count cancellation



Read before proposing writes · [src/app/api/stock-takes/(id)/complete/route.ts](../../../../src/app/api/stock-takes/%5Bid%5D/complete/route.ts) · [drizzle/0079_stock_takes_and_batches.sql](../../../../drizzle/0079_stock_takes_and_batches.sql) · [src/app/(dashboard)/stock-movements/page.tsx](../../../../src/app/%28dashboard%29/stock-movements/page.tsx) · [src/app/(dashboard)/stock-transfers/(id)/page.tsx](../../../../src/app/%28dashboard%29/stock-transfers/%5Bid%5D/page.tsx) · [src/app/(dashboard)/stock-transfers/new/page.tsx](../../../../src/app/%28dashboard%29/stock-transfers/new/page.tsx) · [src/app/(dashboard)/stock-transfers/page.tsx](../../../../src/app/%28dashboard%29/stock-transfers/page.tsx) · [src/app/api/items/(id)/serial-numbers/route.ts](../../../../src/app/api/items/%5Bid%5D/serial-numbers/route.ts) · [src/app/api/serial-numbers/(id)/movements/route.ts](../../../../src/app/api/serial-numbers/%5Bid%5D/movements/route.ts) · [src/app/api/serial-numbers/(id)/route.ts](../../../../src/app/api/serial-numbers/%5Bid%5D/route.ts) · [src/app/api/serial-numbers/by-ids/route.ts](../../../../src/app/api/serial-numbers/by-ids/route.ts) · [src/app/api/serial-numbers/route.ts](../../../../src/app/api/serial-numbers/route.ts) · [src/app/api/serial-numbers/search/route.ts](../../../../src/app/api/serial-numbers/search/route.ts) · [src/app/api/stock-adjustments/bulk/preview/route.ts](../../../../src/app/api/stock-adjustments/bulk/preview/route.ts) · [src/app/api/stock-adjustments/bulk/route.ts](../../../../src/app/api/stock-adjustments/bulk/route.ts) · [src/app/api/stock-movements/route.ts](../../../../src/app/api/stock-movements/route.ts) · [src/app/api/stock-takes/(id)/items/route.ts](../../../../src/app/api/stock-takes/%5Bid%5D/items/route.ts) · [src/app/api/stock-takes/(id)/route.ts](../../../../src/app/api/stock-takes/%5Bid%5D/route.ts) · [src/app/api/stock-takes/route.ts](../../../../src/app/api/stock-takes/route.ts) · [src/app/api/stock-transfers/(id)/route.ts](../../../../src/app/api/stock-transfers/%5Bid%5D/route.ts) · [src/app/api/stock-transfers/route.ts](../../../../src/app/api/stock-transfers/route.ts) · [src/app/c/(slug)/items/serial-numbers/(itemId)/page.tsx](../../../../src/app/c/%5Bslug%5D/items/serial-numbers/%5BitemId%5D/page.tsx) · [src/app/c/(slug)/serial-numbers/loading.tsx](../../../../src/app/c/%5Bslug%5D/serial-numbers/loading.tsx) · [src/app/c/(slug)/serial-numbers/page.tsx](../../../../src/app/c/%5Bslug%5D/serial-numbers/page.tsx) · [src/app/c/(slug)/stock-movements/loading.tsx](../../../../src/app/c/%5Bslug%5D/stock-movements/loading.tsx) · [src/app/c/(slug)/stock-movements/movement-notes.ts](../../../../src/app/c/%5Bslug%5D/stock-movements/movement-notes.ts) · [src/app/c/(slug)/stock-movements/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-movements/page.tsx) · [src/app/c/(slug)/stock-takes/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-takes/%5Bid%5D/page.tsx) · [src/app/c/(slug)/stock-takes/loading.tsx](../../../../src/app/c/%5Bslug%5D/stock-takes/loading.tsx) · [src/app/c/(slug)/stock-takes/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-takes/page.tsx) · [src/app/c/(slug)/stock-transfers/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-transfers/%5Bid%5D/page.tsx) · [src/app/c/(slug)/stock-transfers/loading.tsx](../../../../src/app/c/%5Bslug%5D/stock-transfers/loading.tsx) · [src/app/c/(slug)/stock-transfers/new/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-transfers/new/page.tsx) · [src/app/c/(slug)/stock-transfers/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-transfers/page.tsx) · [src/app/c/(slug)/stock/bulk-adjustment/page.tsx](../../../../src/app/c/%5Bslug%5D/stock/bulk-adjustment/page.tsx) · [src/app/c/(slug)/stock/departments/page.tsx](../../../../src/app/c/%5Bslug%5D/stock/departments/page.tsx) · [src/app/c/(slug)/stock/page.tsx](../../../../src/app/c/%5Bslug%5D/stock/page.tsx) · [src/app/c/(slug)/stock/reorder-dashboard/page.tsx](../../../../src/app/c/%5Bslug%5D/stock/reorder-dashboard/page.tsx) · [src/app/c/(slug)/stock/temperature-zones/page.tsx](../../../../src/app/c/%5Bslug%5D/stock/temperature-zones/page.tsx) · [src/lib/inventory/serial-numbers.ts](../../../../src/lib/inventory/serial-numbers.ts)

UI · [src/app/c/(slug)/stock-transfers/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-transfers/page.tsx) · [src/app/c/(slug)/stock-takes/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-takes/page.tsx) · [src/app/c/(slug)/stock-takes/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-takes/%5Bid%5D/page.tsx) · [src/app/(dashboard)/stock-transfers/page.tsx](../../../../src/app/%28dashboard%29/stock-transfers/page.tsx) · [src/app/c/(slug)/stock-transfers/new/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-transfers/new/page.tsx) · [src/app/c/(slug)/stock-transfers/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-transfers/%5Bid%5D/page.tsx) · [src/app/(dashboard)/stock-transfers/new/page.tsx](../../../../src/app/%28dashboard%29/stock-transfers/new/page.tsx) · [src/app/(dashboard)/stock-transfers/(id)/page.tsx](../../../../src/app/%28dashboard%29/stock-transfers/%5Bid%5D/page.tsx) · [src/app/c/(slug)/stock-movements/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-movements/page.tsx) · [src/app/(dashboard)/stock-movements/page.tsx](../../../../src/app/%28dashboard%29/stock-movements/page.tsx) · [src/app/c/(slug)/serial-numbers/page.tsx](../../../../src/app/c/%5Bslug%5D/serial-numbers/page.tsx) · [src/app/c/(slug)/items/serial-numbers/(itemId)/page.tsx](../../../../src/app/c/%5Bslug%5D/items/serial-numbers/%5BitemId%5D/page.tsx) · [src/app/c/(slug)/stock/bulk-adjustment/page.tsx](../../../../src/app/c/%5Bslug%5D/stock/bulk-adjustment/page.tsx) · [src/app/c/(slug)/stock/departments/page.tsx](../../../../src/app/c/%5Bslug%5D/stock/departments/page.tsx) · [src/app/c/(slug)/stock/page.tsx](../../../../src/app/c/%5Bslug%5D/stock/page.tsx) · [src/app/c/(slug)/stock/reorder-dashboard/page.tsx](../../../../src/app/c/%5Bslug%5D/stock/reorder-dashboard/page.tsx) · [src/app/c/(slug)/stock/temperature-zones/page.tsx](../../../../src/app/c/%5Bslug%5D/stock/temperature-zones/page.tsx)

API · [src/app/api/stock-transfers/route.ts](../../../../src/app/api/stock-transfers/route.ts) · [src/app/api/stock-adjustments/bulk/route.ts](../../../../src/app/api/stock-adjustments/bulk/route.ts) · [src/app/api/stock-adjustments/bulk/preview/route.ts](../../../../src/app/api/stock-adjustments/bulk/preview/route.ts) · [src/app/api/stock-takes/route.ts](../../../../src/app/api/stock-takes/route.ts) · [src/app/api/stock-takes/(id)/route.ts](../../../../src/app/api/stock-takes/%5Bid%5D/route.ts) · [src/app/api/stock-takes/(id)/items/route.ts](../../../../src/app/api/stock-takes/%5Bid%5D/items/route.ts) · [src/app/api/stock-takes/(id)/complete/route.ts](../../../../src/app/api/stock-takes/%5Bid%5D/complete/route.ts) · [src/app/api/stock-transfers/(id)/route.ts](../../../../src/app/api/stock-transfers/%5Bid%5D/route.ts) · [src/app/api/stock-movements/route.ts](../../../../src/app/api/stock-movements/route.ts) · [src/app/api/serial-numbers/route.ts](../../../../src/app/api/serial-numbers/route.ts) · [src/app/api/serial-numbers/(id)/route.ts](../../../../src/app/api/serial-numbers/%5Bid%5D/route.ts) · [src/app/api/serial-numbers/by-ids/route.ts](../../../../src/app/api/serial-numbers/by-ids/route.ts) · [src/app/api/serial-numbers/search/route.ts](../../../../src/app/api/serial-numbers/search/route.ts) · [src/app/api/items/(id)/serial-numbers/route.ts](../../../../src/app/api/items/%5Bid%5D/serial-numbers/route.ts) · [src/app/api/serial-numbers/(id)/movements/route.ts](../../../../src/app/api/serial-numbers/%5Bid%5D/movements/route.ts)

Data · item_serial_numbers, serial_number_movements, stock_movements, stock_take_items, stock_takes, stock_transfer_items, stock_transfers, warehouse_stock · history 0079_stock_takes_and_batches. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · —. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/app/c/(slug)/stock-takes/__tests__/formatting.test.tsx](../../../../src/app/c/%5Bslug%5D/stock-takes/__tests__/formatting.test.tsx) · [src/app/c/(slug)/stock-takes/__tests__/formatting.money.pglite.test.ts](../../../../src/app/c/%5Bslug%5D/stock-takes/__tests__/formatting.money.pglite.test.ts) · [src/app/c/(slug)/stock-movements/__tests__/movement-notes.test.ts](../../../../src/app/c/%5Bslug%5D/stock-movements/__tests__/movement-notes.test.ts) · [src/lib/inventory/__tests__/serial-numbers.test.ts](../../../../src/lib/inventory/__tests__/serial-numbers.test.ts) · [src/app/c/(slug)/serial-numbers/__tests__/formatting.test.tsx](../../../../src/app/c/%5Bslug%5D/serial-numbers/__tests__/formatting.test.tsx) · [e2e/tests/ui-workflows/07-inventory.spec.ts](../../../../e2e/tests/ui-workflows/07-inventory.spec.ts) · [e2e/tests/workflows/07-inventory.spec.ts](../../../../e2e/tests/workflows/07-inventory.spec.ts) · [src/components/modals/__tests__/StockAdjustmentModal.test.tsx](../../../../src/components/modals/__tests__/StockAdjustmentModal.test.tsx) · [src/components/modals/__tests__/StockTransferFormModal.test.tsx](../../../../src/components/modals/__tests__/StockTransferFormModal.test.tsx) · [src/components/print/__tests__/templates.test.tsx](../../../../src/components/print/__tests__/templates.test.tsx) · [src/lib/inventory/__tests__/available-serial-stock.test.ts](../../../../src/lib/inventory/__tests__/available-serial-stock.test.ts) · [src/lib/pos/__tests__/hold-stock.test.ts](../../../../src/lib/pos/__tests__/hold-stock.test.ts) · [src/lib/sales/__tests__/checkout-stock-message.test.tsx](../../../../src/lib/sales/__tests__/checkout-stock-message.test.tsx) · [src/lib/validation/__tests__/receive-precision.test.ts](../../../../src/lib/validation/__tests__/receive-precision.test.ts) · [e2e/tests/ui-workflows/03-purchasing.spec.ts](../../../../e2e/tests/ui-workflows/03-purchasing.spec.ts) · [e2e/tests/workflows/02-purchasing.spec.ts](../../../../e2e/tests/workflows/02-purchasing.spec.ts) · [e2e/tests/workflows/04-auto-service.spec.ts](../../../../e2e/tests/workflows/04-auto-service.spec.ts) · [src/components/modals/__tests__/cancellation-reason-sets.test.tsx](../../../../src/components/modals/__tests__/cancellation-reason-sets.test.tsx) · [src/components/modals/__tests__/cancellation-reasons.test.ts](../../../../src/components/modals/__tests__/cancellation-reasons.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Race a transfer against a stale count. Reconcile both locations, physical movement history and rejected count without a partial write.
- [ ] Integration · Reconcile physical balances before and after transfer and count cancellation Check inputs WH against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.

Observed result · unaccepted. Capture actual values, environment, revision, fixture and redacted receipt separately. Preserve a failing reproduction in the linked PM issue or submit a bounded defect to the owning developer. Retest a new head independently.

## Definition of done

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

DoD · Reconcile physical balances before and after transfer and count cancellation All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 1 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `STOCK-ACCEPT` | P1 · T2 | HELD | WH-ACCEPT | Reconcile physical balances before and after transfer and count cancellation |

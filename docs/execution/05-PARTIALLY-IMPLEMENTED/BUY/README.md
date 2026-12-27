# BUY · المشتريات

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/purchasing/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6613847dab4890613798e88b46a9987d183c8380` · original 03 → Complete existing work · D1, T3 · milestone A · acceptance pending. No admission.

## Boundary

Preserve ordered, received and invoiced units and reconcile supplier returns at source cost.

Purchase and receipt unit services exist

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/018-units-of-measure/spec.md](../../../../specs/018-units-of-measure/spec.md) · [specs/018-units-of-measure/plan.md](../../../../specs/018-units-of-measure/plan.md) · [specs/018-units-of-measure/tasks.md](../../../../specs/018-units-of-measure/tasks.md)

Input packages · [SUP](../../04-DONE-UNTESTED/SUP/README.md) · [UNIT](../UNIT/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B4

## Work contract

Finish unit-aware receiving and invoice dialogs, then verify carton remainder and supplier reversal

- ربط واجهة الاستلام بالفاتورة والتحويل داخل نفس النطاق
- استلام أخير بالتزامن مع التحويل. طابق 24 و144 و240 قطعة وارفض الزيادة

Read before proposing writes · [drizzle/0078_purchase_receipts.sql](../../../../drizzle/0078_purchase_receipts.sql) · [drizzle/0183_units_of_measure.sql](../../../../drizzle/0183_units_of_measure.sql) · [drizzle/0184_uom_legacy_lines_unguarded.sql](../../../../drizzle/0184_uom_legacy_lines_unguarded.sql) · [src/app/(dashboard)/purchase-orders/(id)/page.tsx](../../../../src/app/%28dashboard%29/purchase-orders/%5Bid%5D/page.tsx) · [src/app/(dashboard)/purchase-orders/page.tsx](../../../../src/app/%28dashboard%29/purchase-orders/page.tsx) · [src/app/(dashboard)/purchases/(id)/page.tsx](../../../../src/app/%28dashboard%29/purchases/%5Bid%5D/page.tsx) · [src/app/(dashboard)/purchases/page.tsx](../../../../src/app/%28dashboard%29/purchases/page.tsx) · [src/app/api/purchase-orders/(id)/attachments/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/attachments/route.ts) · [src/app/api/purchase-orders/(id)/create-invoice/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/create-invoice/route.ts) · [src/app/api/purchase-orders/(id)/items/(itemId)/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/items/%5BitemId%5D/route.ts) · [src/app/api/purchase-orders/(id)/items/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/items/route.ts) · [src/app/api/purchase-orders/(id)/receipts/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/receipts/route.ts) · [src/app/api/purchase-orders/(id)/receive/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/receive/route.ts) · [src/app/api/purchase-orders/(id)/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/route.ts) · [src/app/api/purchase-orders/bulk-action/route.ts](../../../../src/app/api/purchase-orders/bulk-action/route.ts) · [src/app/api/purchase-orders/route.ts](../../../../src/app/api/purchase-orders/route.ts) · [src/app/api/purchase-receipts/(id)/route.ts](../../../../src/app/api/purchase-receipts/%5Bid%5D/route.ts) · [src/app/api/purchase-receipts/route.ts](../../../../src/app/api/purchase-receipts/route.ts) · [src/app/api/purchases/(id)/attachments/route.ts](../../../../src/app/api/purchases/%5Bid%5D/attachments/route.ts) · [src/app/api/purchases/(id)/items/(itemId)/route.ts](../../../../src/app/api/purchases/%5Bid%5D/items/%5BitemId%5D/route.ts) · [src/app/api/purchases/(id)/items/route.ts](../../../../src/app/api/purchases/%5Bid%5D/items/route.ts) · [src/app/api/purchases/(id)/payments/route.ts](../../../../src/app/api/purchases/%5Bid%5D/payments/route.ts) · [src/app/api/purchases/(id)/return-preview/route.ts](../../../../src/app/api/purchases/%5Bid%5D/return-preview/route.ts) · [src/app/api/purchases/(id)/return/route.ts](../../../../src/app/api/purchases/%5Bid%5D/return/route.ts) · [src/app/api/purchases/(id)/route.ts](../../../../src/app/api/purchases/%5Bid%5D/route.ts) · [src/app/api/purchases/route.ts](../../../../src/app/api/purchases/route.ts) · [src/app/c/(slug)/buying/page.tsx](../../../../src/app/c/%5Bslug%5D/buying/page.tsx) · [src/app/c/(slug)/purchase-orders/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/purchase-orders/%5Bid%5D/page.tsx) · [src/app/c/(slug)/purchase-orders/loading.tsx](../../../../src/app/c/%5Bslug%5D/purchase-orders/loading.tsx) · [src/app/c/(slug)/purchase-orders/page.tsx](../../../../src/app/c/%5Bslug%5D/purchase-orders/page.tsx) · [src/app/c/(slug)/purchases/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/purchases/%5Bid%5D/page.tsx) · [src/app/c/(slug)/purchases/loading.tsx](../../../../src/app/c/%5Bslug%5D/purchases/loading.tsx) · [src/app/c/(slug)/purchases/page.tsx](../../../../src/app/c/%5Bslug%5D/purchases/page.tsx) · [src/lib/ai/anomaly-detector.ts](../../../../src/lib/ai/anomaly-detector.ts) · [src/lib/audit/realtime-hooks.ts](../../../../src/lib/audit/realtime-hooks.ts) · [src/lib/purchases/balance.ts](../../../../src/lib/purchases/balance.ts) · [src/lib/purchases/line-names.ts](../../../../src/lib/purchases/line-names.ts) · [src/lib/uom/purchase-invoice.ts](../../../../src/lib/uom/purchase-invoice.ts) · [src/lib/uom/purchase-stock.ts](../../../../src/lib/uom/purchase-stock.ts) · [src/lib/uom/purchase.ts](../../../../src/lib/uom/purchase.ts) · [src/lib/uom/receiving.ts](../../../../src/lib/uom/receiving.ts) · [src/lib/validation/schemas/purchases.ts](../../../../src/lib/validation/schemas/purchases.ts)

UI · [src/app/c/(slug)/purchases/page.tsx](../../../../src/app/c/%5Bslug%5D/purchases/page.tsx) · [src/app/(dashboard)/purchases/page.tsx](../../../../src/app/%28dashboard%29/purchases/page.tsx) · [src/app/c/(slug)/purchases/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/purchases/%5Bid%5D/page.tsx) · [src/app/(dashboard)/purchases/(id)/page.tsx](../../../../src/app/%28dashboard%29/purchases/%5Bid%5D/page.tsx) · [src/app/c/(slug)/purchase-orders/page.tsx](../../../../src/app/c/%5Bslug%5D/purchase-orders/page.tsx) · [src/app/(dashboard)/purchase-orders/page.tsx](../../../../src/app/%28dashboard%29/purchase-orders/page.tsx) · [src/app/c/(slug)/purchase-orders/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/purchase-orders/%5Bid%5D/page.tsx) · [src/app/(dashboard)/purchase-orders/(id)/page.tsx](../../../../src/app/%28dashboard%29/purchase-orders/%5Bid%5D/page.tsx) · [src/app/c/(slug)/buying/page.tsx](../../../../src/app/c/%5Bslug%5D/buying/page.tsx)

API · [src/app/api/purchases/route.ts](../../../../src/app/api/purchases/route.ts) · [src/app/api/purchases/(id)/route.ts](../../../../src/app/api/purchases/%5Bid%5D/route.ts) · [src/app/api/purchases/(id)/items/route.ts](../../../../src/app/api/purchases/%5Bid%5D/items/route.ts) · [src/app/api/purchases/(id)/return/route.ts](../../../../src/app/api/purchases/%5Bid%5D/return/route.ts) · [src/app/api/purchases/(id)/payments/route.ts](../../../../src/app/api/purchases/%5Bid%5D/payments/route.ts) · [src/app/api/purchases/(id)/attachments/route.ts](../../../../src/app/api/purchases/%5Bid%5D/attachments/route.ts) · [src/app/api/purchases/(id)/items/(itemId)/route.ts](../../../../src/app/api/purchases/%5Bid%5D/items/%5BitemId%5D/route.ts) · [src/app/api/purchases/(id)/return-preview/route.ts](../../../../src/app/api/purchases/%5Bid%5D/return-preview/route.ts) · [src/app/api/purchase-orders/route.ts](../../../../src/app/api/purchase-orders/route.ts) · [src/app/api/purchase-orders/(id)/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/route.ts) · [src/app/api/purchase-orders/(id)/items/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/items/route.ts) · [src/app/api/purchase-orders/bulk-action/route.ts](../../../../src/app/api/purchase-orders/bulk-action/route.ts) · [src/app/api/purchase-orders/(id)/receive/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/receive/route.ts) · [src/app/api/purchase-orders/(id)/receipts/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/receipts/route.ts) · [src/app/api/purchase-orders/(id)/attachments/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/attachments/route.ts) · [src/app/api/purchase-orders/(id)/create-invoice/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/create-invoice/route.ts) · [src/app/api/purchase-orders/(id)/items/(itemId)/route.ts](../../../../src/app/api/purchase-orders/%5Bid%5D/items/%5BitemId%5D/route.ts) · [src/app/api/purchase-receipts/route.ts](../../../../src/app/api/purchase-receipts/route.ts) · [src/app/api/purchase-receipts/(id)/route.ts](../../../../src/app/api/purchase-receipts/%5Bid%5D/route.ts)

Data · item_cost_history, item_supplier_costs, purchase_items, purchase_order_items, purchase_orders, purchase_payments, purchase_receipt_items, purchase_receipts, purchase_requisition_items, purchase_requisitions, purchases · history 0183_units_of_measure, 0184_uom_legacy_lines_unguarded, 0078_purchase_receipts. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Stock and holds. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Pin order, received quantity, accepted quantity, bill and supplier identity. Show remaining quantities from original and base snapshots. Reject excess or stale requests at the writer, reconcile invoice versus stock and payable. Hold T051 evidence for its separate approval.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Confirm source scope.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Finish unit-aware receiving and invoice dialogs, then verify carton remainder and supplier reversal
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [e2e/tests/critical/purchases.spec.ts](../../../../e2e/tests/critical/purchases.spec.ts) · [src/lib/purchases/__tests__/balance.test.ts](../../../../src/lib/purchases/__tests__/balance.test.ts) · [src/app/c/(slug)/purchases/__tests__/formatting.test.tsx](../../../../src/app/c/%5Bslug%5D/purchases/__tests__/formatting.test.tsx) · [src/app/c/(slug)/purchases/__tests__/formatting.money.pglite.test.ts](../../../../src/app/c/%5Bslug%5D/purchases/__tests__/formatting.money.pglite.test.ts) · [src/lib/purchases/__tests__/purchase-balance-accounting.pglite.test.ts](../../../../src/lib/purchases/__tests__/purchase-balance-accounting.pglite.test.ts) · [src/app/(dashboard)/purchases/(id)/__tests__/po-linked-draft-save.test.tsx](../../../../src/app/%28dashboard%29/purchases/%5Bid%5D/__tests__/po-linked-draft-save.test.tsx) · [src/app/(dashboard)/purchases/(id)/__tests__/partial-payment-labels.test.tsx](../../../../src/app/%28dashboard%29/purchases/%5Bid%5D/__tests__/partial-payment-labels.test.tsx) · [e2e/tests/functional/create-purchase-order.spec.ts](../../../../e2e/tests/functional/create-purchase-order.spec.ts) · [src/components/modals/__tests__/CreatePurchaseInvoiceModal.test.tsx](../../../../src/components/modals/__tests__/CreatePurchaseInvoiceModal.test.tsx) · [e2e/tests/ui-workflows/03-purchasing.spec.ts](../../../../e2e/tests/ui-workflows/03-purchasing.spec.ts) · [e2e/tests/workflows/02-purchasing.spec.ts](../../../../e2e/tests/workflows/02-purchasing.spec.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Race final receipt with invoice conversion on separate approved PostgreSQL connections. Observe lock wait directly, verify 24/144/240 pieces and both excess refusals.
- [ ] Integration · Finish unit-aware receiving and invoice dialogs, then verify carton remainder and supplier reversal Check inputs SUP, UNIT against the same revision.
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

DoD · Finish unit-aware receiving and invoice dialogs, then verify carton remainder and supplier reversal All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 14 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-BUY-018-T047` | P2 · T3 | BACKLOG | — | test-design · Tests first · 018:T047, 018:T048, 018:T049, 018:T050 |
| `X-BUY-018-T051` | P2 · T3 | BACKLOG | — | test-design · Tests first · 018:T051 |
| `X-BUY-018-T052` | P2 · T3 | BACKLOG | — | verify · Implementation · 018:T052 |
| `BUY-018-T062` | P2 · T3 | BACKLOG | — | test-design · Implementation · 018:T062 |
| `X-BUY-018-T054` | P2 · T3 | BACKLOG | — | verify · Implementation · 018:T054, 018:T055, 018:T056, 018:T057 |
| `X-BUY-018-T058` | P2 · T3 | BACKLOG | — | verify · Implementation · 018:T058, 018:T059, 018:T060 |
| `REQ-BUY-018-FR-003` | P1 · PM | BACKLOG | — | Resolve 018:FR-003, 018:FR-022, 018:FR-024, 018:FR-026, 018:FR-027, 018:FR-031 |
| `REQ-BUY-018-FR-059` | P1 · PM | BACKLOG | — | Resolve 018:FR-059, 018:FR-062, 018:FR-063, 018:FR-064, 018:FR-076, 018:SC-001 |
| `REQ-BUY-018-SC-003` | P1 · PM | BACKLOG | — | Resolve 018:SC-003 |
| `X-BUY-018-T053` | P2 · D1 | BACKLOG | BUY-018-T062, X-BUY-018-T047, X-BUY-018-T051 | build · Implementation · 018:T053 |
| `X-BUY-018-T061` | P2 · D1 | BACKLOG | BUY-018-T062, X-BUY-018-T047, X-BUY-018-T051 | gap-review · Implementation · 018:T061 |
| `X-BUY-018-T136` | P2 · D1 | BACKLOG | X-BUY-018-T053, X-BUY-018-T061 | build · US2 — Purchasing and receiving · 018:T136 |
| `BUY-DELIVER` | P2 · D1 | HELD | BUY-018-T062, REQ-BUY-018-FR-003, REQ-BUY-018-FR-059, REQ-BUY-018-SC-003, SUP-ACCEPT, UNIT-ACCEPT, X-BUY-018-T047, X-BUY-018-T051, X-BUY-018-T052, X-BUY-018-T053, X-BUY-018-T054, X-BUY-018-T058, X-BUY-018-T061, X-BUY-018-T136 | Finish unit-aware receiving and invoice dialogs, then verify carton remainder and supplier reversal |
| `BUY-ACCEPT` | P2 · T3 | HELD | BUY-DELIVER, SUP-ACCEPT, UNIT-ACCEPT | Finish unit-aware receiving and invoice dialogs, then verify carton remainder and supplier reversal |

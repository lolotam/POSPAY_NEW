# SALE · الفواتير

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/sales/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6613847dab4890613798e88b46a9987d183c8380` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Commit invoice lines and tender effects once, then respect original limits on later collection or refund.

Ordinary invoice and keyed replay

Reconcile the imported write boundary with the sale, loyalty, commissions and reversal transaction. No credit for competing writers without a race receipt.

Historical evidence only · No scoped pass credited here.

Original source · No direct file. Resolve at the cited unit before changes.

Input packages · [POS](../POS/README.md) · [MONEY](../MONEY/README.md)

Decision IDs · Returns, Existing customer credit, 031:D1, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Request identity · Issues FIN-001, ARCH-001 · Gates B6

## Work contract

Prove one posted invoice on keyed retries and document unkeyed compatibility



Read before proposing writes · [src/app/api/sales/(id)/route.ts](../../../../src/app/api/sales/%5Bid%5D/route.ts) · [drizzle/0140_sale_idempotency_and_document_counters.sql](../../../../drizzle/0140_sale_idempotency_and_document_counters.sql) · [drizzle/0164_sales_tip_amount.sql](../../../../drizzle/0164_sales_tip_amount.sql) · [drizzle/0183_units_of_measure.sql](../../../../drizzle/0183_units_of_measure.sql) · [drizzle/0184_uom_legacy_lines_unguarded.sql](../../../../drizzle/0184_uom_legacy_lines_unguarded.sql) · [drizzle/0185_restaurant_service_charge.sql](../../../../drizzle/0185_restaurant_service_charge.sql) · [src/app/(dashboard)/sales/(id)/page.tsx](../../../../src/app/%28dashboard%29/sales/%5Bid%5D/page.tsx) · [src/app/(dashboard)/sales/page.tsx](../../../../src/app/%28dashboard%29/sales/page.tsx) · [src/app/api/cron/cleanup-held-sales/route.ts](../../../../src/app/api/cron/cleanup-held-sales/route.ts) · [src/app/api/held-sales/route.ts](../../../../src/app/api/held-sales/route.ts) · [src/app/api/reports/category-sales/route.ts](../../../../src/app/api/reports/category-sales/route.ts) · [src/app/api/reports/daily-sales/route.ts](../../../../src/app/api/reports/daily-sales/route.ts) · [src/app/api/sales/(id)/payment-link/check/route.ts](../../../../src/app/api/sales/%5Bid%5D/payment-link/check/route.ts) · [src/app/api/sales/(id)/payment-link/route.ts](../../../../src/app/api/sales/%5Bid%5D/payment-link/route.ts) · [src/app/api/sales/(id)/return-preview/route.ts](../../../../src/app/api/sales/%5Bid%5D/return-preview/route.ts) · [src/app/api/sales/dashboard-stats/route.ts](../../../../src/app/api/sales/dashboard-stats/route.ts) · [src/app/api/sales/route.ts](../../../../src/app/api/sales/route.ts) · [src/app/api/sales/tax-context/route.ts](../../../../src/app/api/sales/tax-context/route.ts) · [src/app/api/vehicle-sales/route.ts](../../../../src/app/api/vehicle-sales/route.ts) · [src/app/c/(slug)/sales/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/sales/%5Bid%5D/page.tsx) · [src/app/c/(slug)/sales/page.tsx](../../../../src/app/c/%5Bslug%5D/sales/page.tsx) · [src/app/c/(slug)/selling/page.tsx](../../../../src/app/c/%5Bslug%5D/selling/page.tsx) · [src/lib/accounting/auto-post.ts](../../../../src/lib/accounting/auto-post.ts) · [src/lib/ai/anomaly-detector.ts](../../../../src/lib/ai/anomaly-detector.ts) · [src/lib/pos/checkout-intent.ts](../../../../src/lib/pos/checkout-intent.ts)

UI · [src/app/c/(slug)/sales/page.tsx](../../../../src/app/c/%5Bslug%5D/sales/page.tsx) · [src/app/(dashboard)/sales/(id)/page.tsx](../../../../src/app/%28dashboard%29/sales/%5Bid%5D/page.tsx) · [src/app/(dashboard)/sales/page.tsx](../../../../src/app/%28dashboard%29/sales/page.tsx) · [src/app/c/(slug)/sales/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/sales/%5Bid%5D/page.tsx) · [src/app/c/(slug)/selling/page.tsx](../../../../src/app/c/%5Bslug%5D/selling/page.tsx)

API · [src/app/api/sales/route.ts](../../../../src/app/api/sales/route.ts) · [src/app/api/held-sales/route.ts](../../../../src/app/api/held-sales/route.ts) · [src/app/api/vehicle-sales/route.ts](../../../../src/app/api/vehicle-sales/route.ts) · [src/app/api/reports/daily-sales/route.ts](../../../../src/app/api/reports/daily-sales/route.ts) · [src/app/api/reports/category-sales/route.ts](../../../../src/app/api/reports/category-sales/route.ts) · [src/app/api/cron/cleanup-held-sales/route.ts](../../../../src/app/api/cron/cleanup-held-sales/route.ts) · [src/app/api/sales/(id)/payment-link/check/route.ts](../../../../src/app/api/sales/%5Bid%5D/payment-link/check/route.ts) · [src/app/api/sales/(id)/payment-link/route.ts](../../../../src/app/api/sales/%5Bid%5D/payment-link/route.ts) · [src/app/api/sales/(id)/return-preview/route.ts](../../../../src/app/api/sales/%5Bid%5D/return-preview/route.ts) · [src/app/api/sales/(id)/route.ts](../../../../src/app/api/sales/%5Bid%5D/route.ts) · [src/app/api/sales/dashboard-stats/route.ts](../../../../src/app/api/sales/dashboard-stats/route.ts) · [src/app/api/sales/tax-context/route.ts](../../../../src/app/api/sales/tax-context/route.ts)

Data · document_counters, gl_entries, held_sales, idempotency_keys, payments, sale_item_performers, sale_items, sales, stock_movements, warehouse_stock · history 0164_sales_tip_amount, 0183_units_of_measure, 0184_uom_legacy_lines_unguarded, 0185_restaurant_service_charge, 0140_sale_idempotency_and_document_counters. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Sales commit, Customer exposure. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/app/api/__tests__/sale-idempotency.pglite.test.ts](../../../../src/app/api/__tests__/sale-idempotency.pglite.test.ts) · [src/app/api/__tests__/sale-idempotency-rollback.pglite.test.ts](../../../../src/app/api/__tests__/sale-idempotency-rollback.pglite.test.ts) · [src/lib/pos/__tests__/checkout-intent.test.ts](../../../../src/lib/pos/__tests__/checkout-intent.test.ts) · [e2e/tests/functional/create-sales-order.spec.ts](../../../../e2e/tests/functional/create-sales-order.spec.ts) · [e2e/tests/functional/pos-complete-sale.spec.ts](../../../../e2e/tests/functional/pos-complete-sale.spec.ts) · [e2e/tests/smoke/sales.spec.ts](../../../../e2e/tests/smoke/sales.spec.ts) · [e2e/tests/ui-workflows/04-pos-sales.spec.ts](../../../../e2e/tests/ui-workflows/04-pos-sales.spec.ts) · [e2e/tests/workflows/03-sales.spec.ts](../../../../e2e/tests/workflows/03-sales.spec.ts) · [src/__tests__/invoice-writers-ratchet.test.ts](../../../../src/__tests__/invoice-writers-ratchet.test.ts) · [src/app/(dashboard)/sales/__tests__/collection-modal-labels.test.tsx](../../../../src/app/%28dashboard%29/sales/__tests__/collection-modal-labels.test.tsx) · [src/app/c/(slug)/sales/__tests__/touch-targets.test.tsx](../../../../src/app/c/%5Bslug%5D/sales/__tests__/touch-targets.test.tsx) · [src/lib/db/__tests__/idempotency-migration.pglite.test.ts](../../../../src/lib/db/__tests__/idempotency-migration.pglite.test.ts) · [src/lib/db/__tests__/sales-delivery-fee-migration.pglite.test.ts](../../../../src/lib/db/__tests__/sales-delivery-fee-migration.pglite.test.ts) · [src/lib/sales/__tests__/included-delivery-fee.test.ts](../../../../src/lib/sales/__tests__/included-delivery-fee.test.ts) · [src/lib/sales/__tests__/invoice-tip.test.ts](../../../../src/lib/sales/__tests__/invoice-tip.test.ts) · [src/lib/sales/__tests__/performer-error.test.ts](../../../../src/lib/sales/__tests__/performer-error.test.ts) · [src/lib/sales/__tests__/performers.test.ts](../../../../src/lib/sales/__tests__/performers.test.ts) · [src/lib/sales/__tests__/presentation-total.test.ts](../../../../src/lib/sales/__tests__/presentation-total.test.ts) · [e2e/tests/smoke/navigation.spec.ts](../../../../e2e/tests/smoke/navigation.spec.ts) · [e2e/tests/ui-workflows/08-advanced.spec.ts](../../../../e2e/tests/ui-workflows/08-advanced.spec.ts) · [e2e/tests/workflows/04-auto-service.spec.ts](../../../../e2e/tests/workflows/04-auto-service.spec.ts) · [e2e/tests/workflows/08-advanced.spec.ts](../../../../e2e/tests/workflows/08-advanced.spec.ts) · [src/lib/utils/__tests__/tax-exact.test.ts](../../../../src/lib/utils/__tests__/tax-exact.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Lose the response after posting, then retry with the same key and again with changed lines. Require one invoice, matching tenders and no duplicate ledger or stock effects.
- [ ] Integration · Prove one posted invoice on keyed retries and document unkeyed compatibility Check inputs POS, MONEY against the same revision.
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

DoD · Prove one posted invoice on keyed retries and document unkeyed compatibility All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 3 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `PM-FIN-001` | P1 · PM | BACKLOG | — | Boundary unchanged at 5db1a9a1: sales/route.ts derives idempotencyKey at :1027, reserves only when a key exists (:1303), and branches on !idempotencyKey at :1194; unkeyed ordinary sales have no rese |
| `PM-ARCH-001` | P1 · PM | BACKLOG | — | Sales, POS and returns share transaction ownership. Concentration does not establish a runtime failure. |
| `SALE-ACCEPT` | P1 · T2 | HELD | MONEY-ACCEPT, POS-ACCEPT | Prove one posted invoice on keyed retries and document unkeyed compatibility |

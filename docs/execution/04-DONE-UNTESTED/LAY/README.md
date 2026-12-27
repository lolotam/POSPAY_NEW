# LAY · حجز البضاعة

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/orders/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Reconcile deferred quantities and customer payments through fulfilment, cancellation or forfeiture.

Layaway and deferred fulfilment

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · No direct file. Resolve at the cited unit before changes.

Input packages · [SALE](../SALE/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Physical demand · Issues — · Gates B4

## Work contract

Exercise partial payment, cancellation, deposit forfeiture and allocation restoration



Read before proposing writes · [drizzle/0036_sales_orders.sql](../../../../drizzle/0036_sales_orders.sql) · [src/app/(dashboard)/layaways/(id)/page.tsx](../../../../src/app/%28dashboard%29/layaways/%5Bid%5D/page.tsx) · [src/app/(dashboard)/layaways/page.tsx](../../../../src/app/%28dashboard%29/layaways/page.tsx) · [src/app/(dashboard)/sales-orders/(id)/page.tsx](../../../../src/app/%28dashboard%29/sales-orders/%5Bid%5D/page.tsx) · [src/app/(dashboard)/sales-orders/page.tsx](../../../../src/app/%28dashboard%29/sales-orders/page.tsx) · [src/app/api/layaways/(id)/complete/route.ts](../../../../src/app/api/layaways/%5Bid%5D/complete/route.ts) · [src/app/api/layaways/(id)/forfeit/route.ts](../../../../src/app/api/layaways/%5Bid%5D/forfeit/route.ts) · [src/app/api/layaways/(id)/payments/route.ts](../../../../src/app/api/layaways/%5Bid%5D/payments/route.ts) · [src/app/api/layaways/(id)/route.ts](../../../../src/app/api/layaways/%5Bid%5D/route.ts) · [src/app/api/layaways/route.ts](../../../../src/app/api/layaways/route.ts) · [src/app/api/sales-orders/(id)/create-invoice/route.ts](../../../../src/app/api/sales-orders/%5Bid%5D/create-invoice/route.ts) · [src/app/api/sales-orders/(id)/route.ts](../../../../src/app/api/sales-orders/%5Bid%5D/route.ts) · [src/app/api/sales-orders/route.ts](../../../../src/app/api/sales-orders/route.ts) · [src/app/c/(slug)/layaways/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/layaways/%5Bid%5D/page.tsx) · [src/app/c/(slug)/layaways/loading.tsx](../../../../src/app/c/%5Bslug%5D/layaways/loading.tsx) · [src/app/c/(slug)/layaways/page.tsx](../../../../src/app/c/%5Bslug%5D/layaways/page.tsx) · [src/app/c/(slug)/sales-orders/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/sales-orders/%5Bid%5D/page.tsx) · [src/app/c/(slug)/sales-orders/loading.tsx](../../../../src/app/c/%5Bslug%5D/sales-orders/loading.tsx) · [src/app/c/(slug)/sales-orders/page.tsx](../../../../src/app/c/%5Bslug%5D/sales-orders/page.tsx) · [src/lib/layaways/paid-in-full.ts](../../../../src/lib/layaways/paid-in-full.ts) · [src/lib/layaways/payout.ts](../../../../src/lib/layaways/payout.ts) · [src/lib/layaways/receipt-accounts.ts](../../../../src/lib/layaways/receipt-accounts.ts) · [src/lib/layaways/summary-payment.ts](../../../../src/lib/layaways/summary-payment.ts) · [src/lib/layaways/summary-reference.ts](../../../../src/lib/layaways/summary-reference.ts) · [src/lib/layaways/tax-split.ts](../../../../src/lib/layaways/tax-split.ts) · [src/lib/validation/schemas/layaways.ts](../../../../src/lib/validation/schemas/layaways.ts)

UI · [src/app/c/(slug)/layaways/page.tsx](../../../../src/app/c/%5Bslug%5D/layaways/page.tsx) · [src/app/(dashboard)/layaways/page.tsx](../../../../src/app/%28dashboard%29/layaways/page.tsx) · [src/app/c/(slug)/layaways/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/layaways/%5Bid%5D/page.tsx) · [src/app/(dashboard)/layaways/(id)/page.tsx](../../../../src/app/%28dashboard%29/layaways/%5Bid%5D/page.tsx) · [src/app/c/(slug)/sales-orders/page.tsx](../../../../src/app/c/%5Bslug%5D/sales-orders/page.tsx) · [src/app/(dashboard)/sales-orders/page.tsx](../../../../src/app/%28dashboard%29/sales-orders/page.tsx) · [src/app/c/(slug)/sales-orders/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/sales-orders/%5Bid%5D/page.tsx) · [src/app/(dashboard)/sales-orders/(id)/page.tsx](../../../../src/app/%28dashboard%29/sales-orders/%5Bid%5D/page.tsx)

API · [src/app/api/layaways/route.ts](../../../../src/app/api/layaways/route.ts) · [src/app/api/layaways/(id)/route.ts](../../../../src/app/api/layaways/%5Bid%5D/route.ts) · [src/app/api/layaways/(id)/forfeit/route.ts](../../../../src/app/api/layaways/%5Bid%5D/forfeit/route.ts) · [src/app/api/layaways/(id)/complete/route.ts](../../../../src/app/api/layaways/%5Bid%5D/complete/route.ts) · [src/app/api/layaways/(id)/payments/route.ts](../../../../src/app/api/layaways/%5Bid%5D/payments/route.ts) · [src/app/api/sales-orders/route.ts](../../../../src/app/api/sales-orders/route.ts) · [src/app/api/sales-orders/(id)/route.ts](../../../../src/app/api/sales-orders/%5Bid%5D/route.ts) · [src/app/api/sales-orders/(id)/create-invoice/route.ts](../../../../src/app/api/sales-orders/%5Bid%5D/create-invoice/route.ts)

Data · layaway_items, layaway_payments, layaways, sales_order_items, sales_orders · history 0036_sales_orders. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · —. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/uom/__tests__/layaways.pglite.test.ts](../../../../src/lib/uom/__tests__/layaways.pglite.test.ts) · [src/lib/layaways/__tests__/summary-reference.test.ts](../../../../src/lib/layaways/__tests__/summary-reference.test.ts) · [src/app/c/(slug)/layaways/__tests__/row-links.test.tsx](../../../../src/app/c/%5Bslug%5D/layaways/__tests__/row-links.test.tsx) · [src/app/c/(slug)/layaways/__tests__/sales-i18n.test.tsx](../../../../src/app/c/%5Bslug%5D/layaways/__tests__/sales-i18n.test.tsx) · [src/lib/layaways/__tests__/tax-split-header-proof.test.ts](../../../../src/lib/layaways/__tests__/tax-split-header-proof.test.ts) · [src/app/c/(slug)/layaways/(id)/__tests__/forfeit-refund.test.tsx](../../../../src/app/c/%5Bslug%5D/layaways/%5Bid%5D/__tests__/forfeit-refund.test.tsx) · [src/app/c/(slug)/layaways/(id)/__tests__/fully-paid-actions.test.tsx](../../../../src/app/c/%5Bslug%5D/layaways/%5Bid%5D/__tests__/fully-paid-actions.test.tsx) · [src/app/(dashboard)/sales-orders/(id)/__tests__/line-totals.test.tsx](../../../../src/app/%28dashboard%29/sales-orders/%5Bid%5D/__tests__/line-totals.test.tsx) · [src/__tests__/deadlock/f1-invoice-customer-order.pg.test.ts](../../../../src/__tests__/deadlock/f1-invoice-customer-order.pg.test.ts) · [src/app/api/__tests__/layaway-completion-contract.pglite.test.ts](../../../../src/app/api/__tests__/layaway-completion-contract.pglite.test.ts) · [src/app/api/__tests__/layaway-fix-round3.pglite.test.ts](../../../../src/app/api/__tests__/layaway-fix-round3.pglite.test.ts) · [src/app/api/__tests__/layaway-fix-round4.pglite.test.ts](../../../../src/app/api/__tests__/layaway-fix-round4.pglite.test.ts) · [src/app/api/__tests__/layaway-forfeit-gl.pglite.test.ts](../../../../src/app/api/__tests__/layaway-forfeit-gl.pglite.test.ts) · [src/app/api/__tests__/layaway-fully-paid.pglite.test.ts](../../../../src/app/api/__tests__/layaway-fully-paid.pglite.test.ts) · [src/app/api/__tests__/layaway-gl-settlement.pglite.test.ts](../../../../src/app/api/__tests__/layaway-gl-settlement.pglite.test.ts) · [src/app/api/__tests__/layaway-instalment-gl-failclosed.pglite.test.ts](../../../../src/app/api/__tests__/layaway-instalment-gl-failclosed.pglite.test.ts) · [src/app/api/__tests__/layaway-payout-and-marker.pglite.test.ts](../../../../src/app/api/__tests__/layaway-payout-and-marker.pglite.test.ts) · [src/app/api/__tests__/layaway-tender-readers.pglite.test.ts](../../../../src/app/api/__tests__/layaway-tender-readers.pglite.test.ts) · [src/components/modals/__tests__/CreateLayawayModal.new-customer.test.tsx](../../../../src/components/modals/__tests__/CreateLayawayModal.new-customer.test.tsx) · [src/lib/workspace/__tests__/payment-methods-layaway.pglite.test.ts](../../../../src/lib/workspace/__tests__/payment-methods-layaway.pglite.test.ts) · [e2e/tests/ui-workflows/08-advanced.spec.ts](../../../../e2e/tests/ui-workflows/08-advanced.spec.ts) · [e2e/tests/workflows/08-advanced.spec.ts](../../../../e2e/tests/workflows/08-advanced.spec.ts) · [src/lib/errors/__tests__/adapter-lay-cash-params.test.tsx](../../../../src/lib/errors/__tests__/adapter-lay-cash-params.test.tsx)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Take a partial payment, cancel and retry. Reconcile reserved units, deposit disposition and customer balance without releasing stock twice.
- [ ] Integration · Exercise partial payment, cancellation, deposit forfeiture and allocation restoration Check inputs SALE against the same revision.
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

DoD · Exercise partial payment, cancellation, deposit forfeiture and allocation restoration All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 1 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `LAY-ACCEPT` | P2 · T2 | HELD | SALE-ACCEPT | Exercise partial payment, cancellation, deposit forfeiture and allocation restoration |

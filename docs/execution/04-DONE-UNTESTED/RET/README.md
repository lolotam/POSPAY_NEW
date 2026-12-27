# RET · المرتجعات والتحصيل

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/sales/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6613847dab4890613798e88b46a9987d183c8380` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Commit invoice lines and tender effects once, then respect original limits on later collection or refund.

Ordinary refund and later collection

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/014-payments-r1-r3/spec.md](../../../../specs/014-payments-r1-r3/spec.md) · [specs/014-payments-r1-r3/plan.md](../../../../specs/014-payments-r1-r3/plan.md)

Input packages · [SALE](../SALE/README.md) · [PAY](../PAY/README.md)

Decision IDs · Returns, 029:Q8, 030:C14, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Request identity · Issues — · Gates B6

## Work contract

Verify partial returns, cumulative tender cap and final residual under concurrency



Read before proposing writes · [drizzle/0032_stock_reservation_refunds_timezone.sql](../../../../drizzle/0032_stock_reservation_refunds_timezone.sql) · [src/app/api/refunds/route.ts](../../../../src/app/api/refunds/route.ts) · [src/app/api/sales/(id)/payments/route.ts](../../../../src/app/api/sales/%5Bid%5D/payments/route.ts) · [src/app/api/service-appointments/(id)/deposit/refunds/(refundId)/confirm/route.ts](../../../../src/app/api/service-appointments/%5Bid%5D/deposit/refunds/%5BrefundId%5D/confirm/route.ts) · [src/app/api/service-appointments/(id)/deposit/refunds/(refundId)/reconcile/route.ts](../../../../src/app/api/service-appointments/%5Bid%5D/deposit/refunds/%5BrefundId%5D/reconcile/route.ts) · [src/app/api/service-appointments/(id)/deposit/refunds/(refundId)/select/route.ts](../../../../src/app/api/service-appointments/%5Bid%5D/deposit/refunds/%5BrefundId%5D/select/route.ts) · [src/app/api/service-appointments/deposit-refunds/route.ts](../../../../src/app/api/service-appointments/deposit-refunds/route.ts) · [src/app/c/(slug)/sales/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/sales/%5Bid%5D/page.tsx) · [src/lib/appointments/deposits/refunds.ts](../../../../src/lib/appointments/deposits/refunds.ts) · [src/lib/sales/return-amount.ts](../../../../src/lib/sales/return-amount.ts) · [src/lib/sales/return-replay.ts](../../../../src/lib/sales/return-replay.ts) · [src/lib/uom/returns.ts](../../../../src/lib/uom/returns.ts)

UI · [src/app/c/(slug)/sales/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/sales/%5Bid%5D/page.tsx)

API · [src/app/api/sales/(id)/payments/route.ts](../../../../src/app/api/sales/%5Bid%5D/payments/route.ts) · [src/app/api/refunds/route.ts](../../../../src/app/api/refunds/route.ts) · [src/app/api/service-appointments/deposit-refunds/route.ts](../../../../src/app/api/service-appointments/deposit-refunds/route.ts) · [src/app/api/service-appointments/(id)/deposit/refunds/(refundId)/select/route.ts](../../../../src/app/api/service-appointments/%5Bid%5D/deposit/refunds/%5BrefundId%5D/select/route.ts) · [src/app/api/service-appointments/(id)/deposit/refunds/(refundId)/confirm/route.ts](../../../../src/app/api/service-appointments/%5Bid%5D/deposit/refunds/%5BrefundId%5D/confirm/route.ts) · [src/app/api/service-appointments/(id)/deposit/refunds/(refundId)/reconcile/route.ts](../../../../src/app/api/service-appointments/%5Bid%5D/deposit/refunds/%5BrefundId%5D/reconcile/route.ts)

Data · core_returns, payments, refunds, sale_items, sales · history 0032_stock_reservation_refunds_timezone. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Sales commit, Finance. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/uom/__tests__/returns.test.ts](../../../../src/lib/uom/__tests__/returns.test.ts) · [src/app/api/__tests__/pos-returns.pglite.test.ts](../../../../src/app/api/__tests__/pos-returns.pglite.test.ts) · [src/app/api/__tests__/money-returns.pglite.test.ts](../../../../src/app/api/__tests__/money-returns.pglite.test.ts) · [src/app/api/__tests__/qa-shift-no-cash-returns.pglite.test.ts](../../../../src/app/api/__tests__/qa-shift-no-cash-returns.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-returns.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-returns.pglite.test.ts) · [src/lib/sales/__tests__/outstanding-deposit-returns.pglite.test.ts](../../../../src/lib/sales/__tests__/outstanding-deposit-returns.pglite.test.ts) · [src/lib/restaurant/customer-display/__tests__/returns.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/returns.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-returns.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-returns.pglite.test.ts) · [src/app/api/__tests__/sales-company-linked-returns-order.pglite.test.ts](../../../../src/app/api/__tests__/sales-company-linked-returns-order.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-returns-posting-matrix.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-returns-posting-matrix.pglite.test.ts) · [src/lib/sales/__tests__/return-amount-quantity.test.ts](../../../../src/lib/sales/__tests__/return-amount-quantity.test.ts) · [src/app/c/(slug)/pos/__tests__/loyalty-return-amount.test.tsx](../../../../src/app/c/%5Bslug%5D/pos/__tests__/loyalty-return-amount.test.tsx) · [src/lib/errors/__tests__/return-error-messages.test.ts](../../../../src/lib/errors/__tests__/return-error-messages.test.ts) · [src/lib/navigation/__tests__/safe-return-path.test.ts](../../../../src/lib/navigation/__tests__/safe-return-path.test.ts) · [src/lib/sales/__tests__/return-quantities.test.ts](../../../../src/lib/sales/__tests__/return-quantities.test.ts) · [src/lib/sales/__tests__/split-return.test.ts](../../../../src/lib/sales/__tests__/split-return.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Refund a partial line, retry it, then return the remainder. Prove total refund by original tender, restored quantity and final residual.
- [ ] Integration · Verify partial returns, cumulative tender cap and final residual under concurrency Check inputs SALE, PAY against the same revision.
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

DoD · Verify partial returns, cumulative tender cap and final residual under concurrency All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 2 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `REQ-RET-014-R1` | P1 · PM | BACKLOG | — | Resolve 014:R1, 014:R3 |
| `RET-ACCEPT` | P2 · T2 | HELD | PAY-ACCEPT, REQ-RET-014-R1, SALE-ACCEPT | Verify partial returns, cumulative tender cap and final residual under concurrency |

# SAL-P05-HOLD · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

05.01–05.04 in the [field guide](../../SALON-TESTING-AND-FIXING.md). 42 non-native suites selected for deposits and adjacent paths. First pass 301/303 including two restaurant fixture failures shared with phase 12. After the fixture correction the affected file passed all nine cases in each timezone. The combined batch has not been rerun. On 666ec242 the isolated T032 matrix passed in 2.6 min for the three simulators, and CASE-01 through CASE-17 passed in the separate deposit run. The grouped run passed 3/3 in 5.8 min, including CASE-18 in both locales across four widths and the repeat T032. Independent native PG deposit and waitlist tests returned 27/27 plus 11/11 in two clusters. See `executionEvidence.phases.SAL-P05-HOLD` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 49/50 (98.0%) across earlier runs. Unmatched in the original 41 receipts — ‘e2e/tests/salon/deposits.spec.ts’. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Repeat promotion, cancellation, payout method, excess and no-show in the controlled operator matrix, including 1024 px.

Deposit PG · 47 pass / 0 fail / 0 skipped. JOB #37c did not waive T033.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/lib/appointments/deposits/transaction.ts`.

1. Promote once, collect cash and mock link separately, move East to West, preserve original collection branch and settle, refund or forfeit once.
2. Duplicate webhook, cancelled link, stale quote, close-shift race or two no-show writers must not duplicate liability.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `e2e/tests/salon/deposits.spec.ts`
- `src/app/api/__tests__/deposit-provider-daily.pglite.test.ts`
- `src/app/api/__tests__/gl-cash-change.pglite.test.ts`
- `src/app/api/__tests__/payment-deposit-bounds.pglite.test.ts`
- `src/app/c/[slug]/pos/__tests__/cancel-return-deposit.test.ts`
- `src/app/c/[slug]/pos/__tests__/deposit-draft-reload.test.tsx`
- `src/app/c/[slug]/pos/__tests__/held-sale-recall-deposit.test.tsx`
- `src/app/pay/[orderRef]/__tests__/public-payment-page.test.tsx`
- `src/components/appointments/__tests__/BookingActions.deposit.test.tsx`
- `src/components/appointments/__tests__/DepositCollection.test.tsx`
- `src/components/appointments/__tests__/DepositLink.test.tsx`
- `src/components/appointments/__tests__/DepositRefund.test.tsx`
- `src/components/appointments/__tests__/NoShowAttention.test.tsx`
- `src/components/appointments/__tests__/ServiceDepositJourneys.test.tsx`
- `src/components/appointments/__tests__/ServiceWaitlist.test.tsx`
- `src/components/pos/__tests__/DepositExcess.test.tsx`
- `src/components/pos/__tests__/POSPaymentModal.deposit.test.tsx`
- `src/lib/appointments/__tests__/service-deposit-access.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-cap.pg.test.ts`
- `src/lib/appointments/__tests__/service-deposit-carbon-r4-booking.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-carbon-r4-unit.test.ts`
- `src/lib/appointments/__tests__/service-deposit-carbon-r5-unit.test.ts`
- `src/lib/appointments/__tests__/service-deposit-carbon-r5.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-carbon-r6-lock-order.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-carbon-r6.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-checkout.pg.test.ts`
- `src/lib/appointments/__tests__/service-deposit-collect.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-core.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-gl.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-guard.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-leftovers-unit.test.ts`
- `src/lib/appointments/__tests__/service-deposit-lock-order.test.ts`
- `src/lib/appointments/__tests__/service-deposit-lock.pg.test.ts`
- `src/lib/appointments/__tests__/service-deposit-noshow-lock-order.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-noshow.pg.test.ts`
- `src/lib/appointments/__tests__/service-deposit-noshow.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-pg-target.test.ts`
- `src/lib/appointments/__tests__/service-deposit-refund.pg.test.ts`
- `src/lib/appointments/__tests__/service-deposit-refund.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-return-property.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-return-share.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-round2.pglite.test.ts`
- `src/lib/appointments/__tests__/service-deposit-route-error.test.ts`
- `src/lib/appointments/__tests__/service-deposit-shift.pg.test.ts`
- `src/lib/appointments/__tests__/service-deposit-work.pglite.test.ts`
- `src/lib/appointments/__tests__/service-waitlist.pg.test.ts`
- `src/lib/appointments/__tests__/service-waitlist.pglite.test.ts`
- `src/lib/db/__tests__/service-deposit-migration.pglite.test.ts`
- `src/lib/db/__tests__/service-deposit-regression.pglite.test.ts`
- `src/lib/validation/schemas/__tests__/payment-deposit-schema.test.ts`

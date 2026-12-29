# SAL-P12-BOOKS · TESTING

## 2026-12-29 - Main 6b789bd3

On 7dff8a54 the final 0.001 KWD purchase allocation succeeded. Its exact exhausted payment-entry repeat without an idempotency key returned 400 AMOUNT_OVER_OUTSTANDING instead of 200 with zero reconciliations. No second posting. This ordering also exists on the former main. PM reproduced it after discarding an invalid harness result. Moving the purchase amount check behind exact replay recognition passed 46/46 in the local PGlite probe suite. On 6bbe384f the exact exhausted 0.001 KWD payment-entry and journal-entry replays returned 200 with zero new allocations and stable balances. Changed amounts and duplicate lines rolled back. The isolated 51/51 purchase result overlaps the combined 272/272. See the [test ledger](../../SALON-TESTING.md).

## 2026-12-28 - Cancellation versus terminal protection

A separate real PostgreSQL 18.7 test held the payment protection while the second connection waited. The protection committed (200). The cancellation returned 409 SPLIT_DELIVERY_VOID_PENDING and retained partial status and 0.250 KWD paid. One initial probe missed the NO KEY UPDATE lock, a corrected probe met the assertions but timed out in teardown, and the unchanged rerun passed with clean teardown. Synthetic terminal state only, no charge or provider test.

## 2026-12-28 - Settlement and void concurrency evidence

Real PostgreSQL 18.7, isolated overlay of 6f1acb37, 1aefc42f and 38ffde28. Original suite 19/20. The existing direct SQL test still fails with 40P01. A separate diagnostic on new 2.500 KWD delivery invoices with 0.250 paid reproduced the cycle for two updates in one transaction when the parent was updated or locked FOR UPDATE. All three single-update probes and the two-update FOR NO KEY UPDATE probe succeeded (4/6). The trace shows the deferred restaurant_orders FOR KEY SHARE wait. The tenant gateway writes sales once. This is evidence of a distinction between the synthetic sequence and that handler, not permission to discard the failed test.

Separate real route race: settlement committed, the waiting cancellation returned 409 SALE_HAS_ACCOUNTING_ALLOCATIONS. The sale remained completed at 2.500 paid. Two submitted allocations retained 2.250, with 0.000 journal imbalance. Reversing the order and the terminal protection path require their own evidence.

The PE and JE overage controls failed before correction. On the corrected candidate, 166/166 tests passed in 10 suites. ESLint and TypeScript passed after the final React dependency change. Do not sum overlapping runs.

## 2026-12-28 - R2 evidence and void negative control

At c104075cce9a8e57dbab1537150071dc253734e5 scoped ESLint and TypeScript noEmit passed. Serial Jest passed 162/162 across 10 suites (176.618 seconds), including 11 reconciliation cases. The customer proposal after the return was 5.000 KWD, with 3.000 KWD left on the receipt after allocation. The mixed payment and journal overage of one fils rolled back, then the exact retry succeeded. These reruns overlap the earlier suite.

A separate local PostgreSQL 18.7 negative control on the combined accounting and split sources observed void waiting for the receipt transaction and then succeeding (200 instead of 409). Two active references remained for 2.250 KWD against the 2.500 void invoice. This is a reproduced failure, not a pass.

## 2026-12-28 - Advisory failures reproduced

On the first accounting revision, nine tests passed including the new same-sale mixed-source case and two failed. For an invoice of 10.000 KWD with 2.000 previously paid and 3.000 reduced by a return, GET proposed 8.000 instead of 5.000. GET also proposed an invoice under terminal protection. The fix uses a tenant-scoped batch read, keeps negative credit notes and checks the matching split marker. Recheck FIFO execution and reload with 8.000 available. No browser sign-off inferred from route calls.

## 2026-12-28 - Atomic rollback and replay

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564), 4abbca20d7356777df06ff81ab76a5887ac5165b. PM native PostgreSQL 18.7 rerun on the finalized route passed all five selected cases (18 unrelated cases filtered). Cash first and a 0.001 KWD excess returned 400 AMOUNT_OVER_OUTSTANDING. A pre-existing marker and a protection-first race returned 409 PAYMENT_VERIFICATION_PENDING. In each refusal, settled values, source balances and GL snapshot matched their pre-request values, with zero new references or vouchers. Retrying the good receipt pair succeeded and exact replay reconciled zero. With an aborted protection, a 2.250 KWD receipt pair brought 0.250 to 2.500 once with two vouchers. Independent PGlite assertions extended to 8/8 for void, return and legacy money. The legacy test still needs a successful two-source allocation to the same sale. See [two additional interleavings](../06-pos-sales-payments/TESTING.md).

## 2026-12-28 - Payment-entry and journal controls

The independently written six-case PGlite suite exposed four failures on 0bd64eea before the accounting change. Two positive controls passed. With the first correction the six cases and adjacent branch, purchase, offline and accounting controls passed 157/157 in ten suites. The [native PostgreSQL checks](../06-pos-sales-payments/TESTING.md) are distinct. Do not add overlapping reruns or credit provider, operator or release acceptance.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

12.01–12.03 in the [field guide](../../SALON-TESTING-AND-FIXING.md). Two restaurant controls reproduced 409 at Asia/Kuwait. Raw PGlite parsed an unzoned version differently from the UTC adapter. The fixture now returns an explicitly zoned instant. See also the phase 11 combined payroll and ledger results. PG-C/s46 covers the GL interleaving and statement payment path. See `executionEvidence.phases.SAL-P12-BOOKS` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 2/2 (100.0%) across earlier runs. Every phase path has at least one historical pass. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Check exact debit/credit, reversal once, missing configuration, closed year and reports on the integrated revision.

On 56d90481 gl12gift56 passed 15 native PG checks and staff03gl12 passed 17 report and GL checks. Migrated SALON46 is prior evidence.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/lib/accounting/auto-post.ts`.

1. Tie cash, card, deposit, wallet, commission, payroll and returns to reports. Check debit equals credit by voucher, currency and branch.
2. Closed year, missing account, competing cancel or unbalanced voucher must roll back the entire transaction.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `src/app/api/__tests__/gl-cash-change.pglite.test.ts`
- `src/lib/accounting/__tests__/salon-payroll.pglite.test.ts`

[Scoped receipt](../../SALON-TESTING.md#2026-12-28-scoped-rechecks) — gl12gift56, staff03gl12. Count only applicable cases. Browser and phase acceptance remain open.

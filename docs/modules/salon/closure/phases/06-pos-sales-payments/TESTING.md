# SAL-P06-GIFT · TESTING

## 2026-12-28 - Separate collection control

With cash collection in place of protection, the two-receipt run returned 200/409 twice but parked on pos_opening_entries rather than the expected sale. The blocker predicate failed. Do not count these probes as green or extrapolate a route change from the protection finding. The first independent test draft also failed fixture setup with 14 values for eight placeholders. After the binding fix, the second draft failed with 401 and never reached the barrier. Neither draft is the real red control. Keep them separate from the two real handler deadlocks.

## 2026-12-28 - 06.07 parent lock challenge

Scratch adapter controls against 4a701e2c on PostgreSQL 18.7. Order lock substitution alone returned one pass and one SQLSTATE 40P01. Server CONTEXT named the second FK lookup FOR KEY SHARE on restaurant_bill_parts. Substituting NO KEY UPDATE for both parent selects yielded 2/2 (one and two receipts). Adapter probes instrumented selects broadly for diagnosis. They are not candidate passes. Retest the actual narrow production predicate and independent assertions.

## 2026-12-28 - 06.07 application reproduction

Peer reproduction on isolated PostgreSQL 18.7, tree `eb767504edd7a38ef3aa2d347605723f7811428b`. The 2.500 KWD invoice has 0.250 cash paid. One 2.250 receipt returned reconciliation 200 and protection 409. With 1.000 + 1.250 the second sale update reached the pre-COMMIT barrier. Protection 242 waited for sale lock held by 243. COMMIT 243 waited on 242. Protection raised SQLSTATE 40P01. Both references totaled 2.250, paid 2.500, 12 journal rows before and after, imbalance 0.000. This proves the cycle, not the precise parent lock at COMMIT. Parent and lock mode confirmed in the separate run below. Wallet, replay and no duplicate voucher checks remain required.

Independent diagnostic on unmodified application 4a701e2c, native PostgreSQL 18.7. Setting only the reconciliation session deadlock timeout to 150 ms at the commit barrier exposed the opposite victim. PostgreSQL reported 47864 waiting on 60620 in SELECT ... FROM ONLY restaurant_orders WHERE tenant_id = $1 AND id = $2 FOR KEY SHARE, with 60620 waiting on the sale held by 47864. The single receipt still returned 200/409. With two receipts reconciliation raised 40P01, protection succeeded, paid stayed at 0.250, zero references persisted and GL remained balanced and unchanged. The scratch cluster was destroyed after capture. Neither victim is an acceptable outcome.

Private source SHA-256 in order for `reconcile-repro.test.ts`, `receipts4.log`, `pg-receipts4.log`

- `589b68e48ef71f0c4eb63793774e26f9c5606e7650aa8b0c6fa29db5977badb3`
- `d1ad7a80b81e0b4d896991ad9a5708e12daa2ebdde2c292bac884c8d7dbf706d`
- `3ae5f9cab85d0eac449a4fb3bf83ddbc1597174e321cc6943cf352f2fd64b3c9`


[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

06.01–06.07 in the [field guide](../../SALON-TESTING-AND-FIXING.md). The split gateway interleaving deadlocked on main and on the gift branch. The direct SQL case does not establish a Salon checkout deadlock. Native probes show deferred RI waiting for KEY SHARE after two writes to the same sale. A single update completed under both lock holders. The actual payment helper returned duplicate on the already-paid fixture. Successful real helper probe p21 used 0.250 cash + 2.250 gateway on 2.500. Exactly one application, Dr Bank and Cr Accounts Receivable each 2.250, replay already_final. No real provider. PG-C/book returned 2/2 for void and commission order. See `executionEvidence.phases.SAL-P06-GIFT` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 6/6 (100.0%) across earlier runs. Every phase path has at least one historical pass. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Repeat two-connection settlement, GL, retries, gift-only refusal, mixed tax, returns, void and browser checkout on the same candidate.

On 56d90481 UTC 40/40, adjacent 181/181 and PG checkout 6/6 passed. Later two-connection PG 18.7 retained bank regression failed on that revision. Local locked-row correction passed this pair. See the test ledger.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/app/api/sales/route.ts`.

1. Keep gift face 10.999 KWD separate from credited cash excess 0.236. Sum 11.235, no duplicate revenue, balance wallet and advances exactly once.
2. Replay, insufficient advance configuration, foreign customer, ordinary change, disabled auto-post and void. Test mixed sale separately.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `src/app/api/__tests__/credit-overpay-receivable.pglite.test.ts`
- `src/app/api/__tests__/salon-4-5-sale-posting.pglite.test.ts`
- `src/app/c/[slug]/sales/__tests__/salon-labels.test.tsx`
- `src/lib/commissions/__tests__/salon-4-5-step7-first-sale.pglite.test.ts`
- `src/lib/commissions/engine/__tests__/invoice-discount.test.ts`
- `src/app/api/__tests__/salon-void-usage-commission-order.pg.test.ts`

[Scoped receipt](../../SALON-TESTING.md#2026-12-28-scoped-rechecks) — salesR4, r4-finalUTC, giftPgCheckoutR4. Count only applicable cases. Browser and phase acceptance remain open.

[R4 bank reclassification](../../SALON-TESTING.md#r4-bank-reclassification) and [post-fix checks](../../SALON-TESTING.md#local-r4-correction) remain separate from the published head.

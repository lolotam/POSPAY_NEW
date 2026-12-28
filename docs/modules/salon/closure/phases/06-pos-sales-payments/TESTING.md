# SAL-P06-GIFT · TESTING

## 2026-12-28 - Direct cash on a second opening

PM scratch case with a second actor and an existing distinct opening in the same branch, real PostgreSQL 18.7. On c6406ce4 the collection waited on the sale. Accounting aborted with 40P01 at the deferred KEY SHARE check of restaurant_orders. Cash succeeded and no receipt references remained. On 4a701e2c the same 40P01 appeared in the server log and handler result, although the polling window missed the blocked writer. Both cases are red. This supersedes the earlier uncertainty for cash, not void. Keep the first same-opening probes for comparison.

## 2026-12-28 - 06.07 revised test and reverse schedules

On [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at `c6406ce4626f8ccb1c377dc86ca8442a2d0b6eba` only the regression harness changed from ce1cbb70. After both R1 notes the finalized test bounded PID sampling and released hooks on failure. regGreen3 on real PostgreSQL 18.7 passed 17/18, including both new cases. The old raw SQL case still produced a deadlock. Earlier intermediate red5 and regGreen2 counts were 16/18 and 17/18 and are not additional coverage. The same application on ce1cbb70 passed 187/187 in 16 separate Jest suites including branch, credit, split payments and collection guards.

Isolated reverse-order diagnostics compare the original 4a701e2c application with ce1cbb70. Protection held the sale, accounting was a confirmed lock waiter, then the protection committed. For both one and two receipts the invoice reached 2.500, the entire batch reconciled, and one pending terminal marker survived. This is an unsafe observation even though the characterization assertions passed. The initial rollback control released its lock before sampling and missed the wait. The corrected control observed the wait before abort, zero pending markers and successful allocation. The corrected base control passed 3/3. On the candidate the first run passed 2/3, then the corrected rollback alone passed 1/1. No real terminal or payment provider was used.

Separate cash-first controls cashBase1 and cashfirst1 failed 2/2 each. On both revisions a fully collected 2.500 KWD invoice rose to 4.750 after a further 2.250 was allocated in either one or two receipts. Ledger balance alone cannot detect this error. These observations concern synthetic records only. No historical balance correction is authorized.

## 2026-12-28 - 06.07 split protection candidate

[PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563), `ce1cbb709a3d345e7221dee0e6b77c455f956a6e` against `4a701e2c2acf4fe57953a9cdb2b7e7fad9e70672`. This is separate from gift issuance. Isolated PostgreSQL 18.7 with the same augmented restaurant-bill-split-concurrency.pg.test.ts on both application revisions.

| Receipt | Result | Interpretation |
| --- | --- | --- |
| red4 | 16/18 | Original application. The two-receipt handler race yielded 40P01. Raw settlement SQL also deadlocked. |
| regGreen1 | 17/18 | Narrowed order and part locks. Both new cases passed. The unchanged raw SQL gateway vs settlement case still deadlocked at Promise.all. |
| actualLocks | 2/2 | Separate one- and two-receipt controls, real candidate SQL. Across both schedules and both parents, KEY SHARE succeeded while SHARE, NO KEY UPDATE and UPDATE returned 55P03 with NOWAIT. 16/16 observations within these controls. |
| neighbor1 | 222/222 | Seven adjacent Jest suites covering bill, split, residual, service charge, terminal and app-role lock guards. |

The accounting batch returned 200, stale protection returned 409 SPLIT_CHANGED and no pending key remained. Allocations 1.000 and 1.250 plus the 0.250 cash tender settled 2.500 KWD. Two payment ledger vouchers, customer balance 0.000 and unchanged balanced GL counts were checked. The separate replay reconciled zero additional receipts and left balances unchanged. No UI or live provider involved. TypeScript noEmit, scoped ESLint and migration numbering (193 files) passed. Do not add overlapping observations or credit the raw SQL case.

## 2026-12-28 - Independent lock compatibility control

A disposable PostgreSQL 18.7 diagnostic held later collection behind each of the single- and double-receipt batches. The query adapter substituted both parent locks on 4a701e2c. A separate connection probed both tables with NOWAIT before releasing the commit barrier. On each schedule and each parent, KEY SHARE succeeded, while SHARE, NO KEY UPDATE and UPDATE each returned 55P03. All 16 matrix observations matched. Both diagnostic cases passed. This is mechanism evidence only. Repeat against the real candidate without SQL substitution. Private diagWriters.json SHA-256: da1d7786c7e31f7dab5a77fbd98b2654387a2b7a77c49b330e5b5e7ae5675fbd.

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

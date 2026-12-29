# SAL-P06-GIFT · TESTING

## 2026-12-29 - Main 3d4c1239

Both sales lists failed on a missing creator at 3d4c1239. On 1863c9a5 the identical regression passed 4/4 within 40/40 across eight suites. See the [defect and payment controls](../../SALON-DEFECTS.md).

## 2026-12-29 - Main 6b789bd3

The first local recipe correction passed 45/45 in Orders and Split Kitchen. Two additional return cases then exposed over-restoration. A single 0.005 kg outbound movement was applied twice on a full return (100.005 instead of 100.000 kg) and fully consumed on a single-line return. On 49e5c059 the full return restored one 0.005 kg movement to the original warehouse. Replay added none. A single returned line could no longer claim the full group. The independent rerun passed 47/47. A separate six selected B9 controls passed, with 53 outside that filter. On projection 00a442132e68afa915e34272776749d80c8bf335 with the financial chain, the native PostgreSQL 18.7 split suite passed 24/24. These results overlap earlier checks. Equal-face gift identity and the discount remainder still block acceptance. See the [test ledger](../../SALON-TESTING.md).

On 4b7290bc eight independent regression cases failed and two controls passed. An equal-face service was refused as a gift. UUID ordering shifted a 0.001 KWD invoice discount between returned lines. Orders and POS split deducted 250.000 instead of 0.250 kg. Invalid base precision was accepted and Orders could post without consuming stock. Return SQL acquired ingredient locks after the tracked sale insert. This is ordering evidence from PGlite, not a measured PostgreSQL deadlock. Preserve ambiguous legacy protection, immutable issue identity, accepted line allocations, aggregate base precision, original warehouse locks and atomic rollback. See the [test ledger](../../SALON-TESTING.md).

## 2026-12-29 - PG 18.7 21/21 zero-40P01 pass and joint overlay verification

- **PR #563 (`ab3cd164`):** real PostgreSQL 18.7 passed **21/21 (exit 0, zero `40P01`, `disposed True`)** on `restaurant-bill-split-concurrency.pg.test.ts` (including updated production lock-order sequence and new provider-vs-void concurrency race); 61/61 aligned SQL-log checks (`void.pglite.test.ts` 10/10, `b9-drawer-sale-finalisation.pglite.test.ts` 51/51); 91/91 adjacent checks; CI **22/22 passed**.
- **Joint overlay (`#564 5ac68119 + #563 ab3cd164 + #565 38d5bd13` on `340ab11a`):** zero patch conflicts; **75/75** across 5 PGlite+UI suites; real PostgreSQL 18.7 (`sysid 7724493064149399772`) **21/21 passed (exit 0, zero `40P01`, `disposed True`)**.
- **PR #553 (`64df9d69`):** **405/405** across 13 suites + **101/101** GL suites + **51/51** `b9-drawer-sale-finalisation.pglite.test.ts` (pinning exact `Dr COGS 3.000 / Cr Inventory 3.000` on zero-total tracked-stock bills) + `tsc --noEmit` 0.

## 2026-12-28 - Cancellation versus terminal protection

A separate real PostgreSQL 18.7 test held the payment protection while the second connection waited. The protection committed (200). The cancellation returned 409 SPLIT_DELIVERY_VOID_PENDING and retained partial status and 0.250 KWD paid. One initial probe missed the NO KEY UPDATE lock, a corrected probe met the assertions but timed out in teardown, and the unchanged rerun passed with clean teardown. Synthetic terminal state only, no charge or provider test.

## 2026-12-28 - Settlement and void concurrency evidence

Real PostgreSQL 18.7, isolated overlay of 6f1acb37, 1aefc42f and 38ffde28. Original suite 19/20. The existing direct SQL test still fails with 40P01. A separate diagnostic on new 2.500 KWD delivery invoices with 0.250 paid reproduced the cycle for two updates in one transaction when the parent was updated or locked FOR UPDATE. All three single-update probes and the two-update FOR NO KEY UPDATE probe succeeded (4/6). The trace shows the deferred restaurant_orders FOR KEY SHARE wait. The tenant gateway writes sales once. This is evidence of a distinction between the synthetic sequence and that handler, not permission to discard the failed test.

Separate real route race: settlement committed, the waiting cancellation returned 409 SALE_HAS_ACCOUNTING_ALLOCATIONS. The sale remained completed at 2.500 paid. Two submitted allocations retained 2.250, with 0.000 journal imbalance. Reversing the order and the terminal protection path require their own evidence.

The PE and JE overage controls failed before correction. On the corrected candidate, 166/166 tests passed in 10 suites. ESLint and TypeScript passed after the final React dependency change. Do not sum overlapping runs.

## 2026-12-28 - Combined PostgreSQL check

PostgreSQL 18.7 tested the combined sources of [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb37 and the accounting correction including its proposal changes. 19 of 20 passed with zero skips. The direct SQL settlement versus gateway case still raised 40P01. This is a source overlay, not a merge or a replacement for exact integration CI. Do not add this run to the earlier split suite.

## 2026-12-28 - Full fixture return control

With both customer identity and Customer Advances mapping present, the same 1.250 KWD split return and two outstanding receipts reproduced the 500 / PostgreSQL deadlock on 4a701e2c and 0bd64eea. Combined application with 4abbca20 returned 200 for both requests, with one return, two payment references and a balanced journal. This confirms the earlier failure without relying on an incomplete request. These isolated probes used an instrumented scratch test and are separate from the main 20-case suite.

## 2026-12-28 - 06.07 direct return and eligible delivery void

Private route probes on PostgreSQL 18.7. A second-shift split return with incomplete customer input collided with the two-receipt batch on main and 0bd64eea, yielding 500 and a deadlock in the database log. The joined code reached customer validation. After the correct customer and a synthetic Customer Advances GL account were supplied, the parked return and the receipt transaction both succeeded. One return, two references and a balanced journal were asserted. Keep the invalid-input and missing-account results separate. Delivery void then exposed the [surviving allocations](../../SALON-DEFECTS.md) on main sequentially and under joint contention. Do not mark either release gate green.

## 2026-12-28 - 06.07 actual writer probe and return ordering

[PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb3724bca2931e0e3933e162d0bc94166231. After capturing the PID from the order query and draining both writers after gate release on monitor errors, the unchanged 20-case suite gave 19 passes. Only the direct SQL case failed. Do not count repeated observations as extra coverage.

Separate private PostgreSQL 18.7 diagnostic. A synthetic 0.250 return row against a split with 2.250 outstanding left 2.000 due. Two 0.125 allocations targeted that return. With protection paused before updating the order, settlement waited on UPDATE sales and aborted with 40P01 on both 4a701e2c and the 0bd64eea application. With protection paused at precommit the latter incorrectly accepted both allocations. With the same application plus the accounting fix on 4abbca20 both schedules instead returned 400 SALE_NOT_PAYABLE, zero references, protection 200. A prior full-value return prevented protection itself (409 SPLIT_CHANGED), so that fixture was not contention evidence. This is a targeted route and synthetic return-row check, not the POS return creation workflow.

## 2026-12-28 - 06.07 second opening and void verification

For [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) on 0bd64eeaf6dd55a0d56d3380af32f3834cdf5fbc the real PostgreSQL 18.7 suite passed 19/20. With the new tests, before the respective fixes cashRegRed1 passed 17/19 and voidRegRed1 passed 18/20. Both application races now settle the two receipts and reject the stale action. The original settlement vs gateway SQL case still deadlocks. Recheck the actual PID for void after R3. TypeScript noEmit passed on rerun. The earlier transient TS2554 was in a separate uncommitted test under construction. Nine adjacent suites passed 74/74 including the permitted delivery void. The isolated mixed-source check with accounting route SHA-256 4609ba3cefdc7a549831577c65c65f303c45991692f122700c7b637e5b19be79 passed 19/20 with the same raw SQL failure. Its first incomplete fixture lacked locale assets and executed zero tests.

## 2026-12-28 - 06.07 owner-rule red control

On archived 4a701e2c sources, real PostgreSQL 18.7 and synthetic customers, four of five focused cases failed before the fix. A mixed request persisted four references and four vouchers even when the second invoice was already paid, protected or over by 0.001 KWD. The protected-first race returned success with the pending marker still present. With an intentionally aborted protection, the batch correctly proceeded. Verify again after the fix, including retry of the unaffected receipt and duplicate replay.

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

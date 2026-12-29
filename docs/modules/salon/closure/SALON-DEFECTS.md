# Finding register

## 2026-12-29 - Missing sale creator in both lists

SAL-P06-GIFT / 06.01, defect `sale-creator-null` (P1, inherited, not a change to payment policy). A synthetic pending invoice with a null created_by is permitted by the sales schema. The API includes the nullable user relation. Both sales pages read sale.user.fullName without a presence check. On projected tree d252a779 the real list API returned 200, a client error followed and users could not access collection in either language. The same expression exists on main 3d4c1239. External independent controls at a28b5de3 failed on both lists with user null and passed on both lists with the cashier present and payment method null. Expected behavior is to retain the invoice and permitted action without fabricating a cashier. Keep historical records intact.

On the same projection, adding the creator alone restored the dialog. Without an open shift the server returned OPEN_SHIFT_REQUIRED and recorded no payment. With a synthetic open shift on PostgreSQL 18.7, each language used a separate 30.000 invoice. A single cash collection of 10.000 succeeded. After an injected list GET 500 the submit path stayed blocked until refresh, then showed 20.000 outstanding. SQL verified one payment row per invoice totaling 10.000. Both runs reported an injected resource error and one unclassified console entry. No live payment or financial acceptance.

[PR #576 (SAL-P06-GIFT / 06.01)](https://github.com/lolotam/POSPAY_NEW/pull/576) fixes rendering only. At 3d4c1239 the permanent regression failed both missing-creator cases and passed both controls. DeepSeek made the relation nullable on both pages and renders the separator with the name only when present. Sol independently verified the unchanged test at 1863c9a5. Both R1 reviewers approved. See [joint verification](WORK-LOG.md#sales-list-and-collection-recovery). No merge or phase acceptance inferred.

## 2026-12-29 - Main 6b789bd3

SAL-P06-GIFT follow-up on 49e5c059. The two aggregate recipe restoration failures are corrected in independent local regression. The two independent gift return cases remain red on 4b7290bc. Do not treat the stock change as gift acceptance.

[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) P1. On 4b7290bc eight independent regression cases failed and two controls passed. An equal-face service was refused as a gift. UUID ordering shifted a 0.001 KWD invoice discount between returned lines. Orders and POS split deducted 250.000 instead of 0.250 kg. Invalid base precision was accepted and Orders could post without consuming stock. Return SQL acquired ingredient locks after the tracked sale insert. This is ordering evidence from PGlite, not a measured PostgreSQL deadlock. Preserve ambiguous legacy protection, immutable issue identity, accepted line allocations, aggregate base precision, original warehouse locks and atomic rollback. The POS fallback policy also needs parity verification.

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) P2. On 7dff8a54 the final 0.001 KWD purchase allocation succeeded. Its exact exhausted payment-entry repeat without an idempotency key returned 400 AMOUNT_OVER_OUTSTANDING instead of 200 with zero reconciliations. No second posting. This ordering also exists on the former main. PM reproduced it after discarding an invalid harness result. Moving the purchase amount check behind exact replay recognition passed 46/46 in the local PGlite probe suite. On 6bbe384f the exact exhausted 0.001 KWD payment-entry and journal-entry replays returned 200 with zero new allocations and stable balances. Changed amounts and duplicate lines rolled back. The isolated 51/51 purchase result overlaps the combined 272/272.

[PR #567 (SAL-P01-ACCESS / SAL-P02-CAT)](https://github.com/lolotam/POSPAY_NEW/pull/567) P2. On 91979775, a successful payment followed by exhausted refresh attempts left old rows actionable. A poll 500 ms later removed the timeout before fresh data. One hanging customer fetch or JSON body hid three completed sections. Independent probes failed 4/6 with two controls. On the files committed as 93dd8a3c, unchanged probes passed 6/6 and permanent suites passed 41/41. Counts overlap. Retry issued a GET only, with one synthetic payment POST. These are local Jest checks.

## 2026-12-29 - Dashboard read lifecycle

SAL-P01-ACCESS / SAL-P13-VIEW | 033:T110 partial | P2 | [PR #573 (SAL-P01-ACCESS / SAL-P13-VIEW)](https://github.com/lolotam/POSPAY_NEW/pull/573). A slow response overwrote newer metrics and quick lists after manual refresh. Page hide preceded React cleanup, so chart, list and metric requests logged spurious errors on reload. Windows of stale writes included JSON parsing. The fix cancels superseded reads, guards state and resumes on persisted page show. Active HTTP 503 and transport diagnostics must remain visible. Native disabled state also dropped focus after Enter. SDK focusable disabled state kept keyboard focus, but the pending opacity faded the indicator to 2.07:1 light and 2.29:1 dark under the active theme. The final scoped outline uses the existing pp-ring token at full opacity. Independently verified in Jest on the branch. Keep open through post-merge retest.

## 2026-12-29 - Review findings on the [published heads](SALON-STATUS.md)

- SAL-P01-ACCESS / SAL-P02-CAT R6 P2. With 15-second polling, successful 20-second reads were repeatedly aborted and an awaiting caller stayed pending at 60 seconds. Never-ending reads still blocked at 90 seconds. In eight more cases a malformed response or rejected fetch in any one customer section discarded all three successful siblings. The two late-error controls passed. Require bounded recovery, a visible genuine failure on exhaustion, retry and isolated section results.
- SAL-P12-BOOKS R6 P1. The synthetic POST accepted an unsupported reference alongside a valid allocation and returned two reconciliations. Also check an untagged submitted journal debit against the eligible customer source rules. Reject invalid batches without effects. Preserve valid exact replay.
- 06.07 R7. Synthetic negative controls on ee7e768d showed that a repeated posting in the original direction could pass the voucher check (P1) and a commit between locks and the guard could pass on one backend (P2). These are gaps in the assertions. They do not establish that the production writers performed either action.
- SAL-P06-GIFT. CI on 99ad7afa reported 400 instead of 200 in two shortage scenarios (cash and KNET), and 500 instead of the expected 400 for a missing return source and a cross-company refusal. Keep both the stock and non-disclosure requirements active during investigation.

## 2026-12-29 - Delivery checkpoint

[Candidate dispositions](SALON-STATUS.md) supersede prior readiness labels. R7 gift findings to reproduce on 9f3512be: conflicting issuance markers for equal-value lines, restaurant rounding order, and multi-line partial-return preview drift. R5 accounting P1 findings concern unposted or missing journals, amount mismatches and repeated partial-source requests. R5 request findings concern early resolution and previous-customer data on partial failure. R6 split findings concern test coverage. The transient English announcer in the Arabic test is not a confirmed product regression. See [retests](SALON-TESTING.md).

## 2026-12-29 - Resolved defect candidates and remaining holds

- **SAL-P13-VIEW (tenant `/privacy` 404):** fixed on [PR #566](https://github.com/lolotam/POSPAY_NEW/pull/566) (`f6c58b8b`), R2/3 dual approved (Sol + Neon), 68/68 local, CI 22/22 passed; awaits scoped G8. Separate selected-language `AnalyticsConsent` href follow-up stays with the UI owner.
- **SAL-P01/P02 (`TrialBanner` 404 console error and `clients` navigation aborts):** triaged on `340ab11a` (zero API/correctness blockers) and fixed on [PR #567](https://github.com/lolotam/POSPAY_NEW/pull/567) (`4a0120be`, 23/23 local); awaits owner R4 authorization after R3 split.
- **06.07 PG 18.7 `40P01` deadlock:** root-caused to PG 18.7 generated-column `platform_source` + `0192` `BEFORE UPDATE` deferred-FK `KEY SHARE` lock upgrade; fixed on [PR #563](https://github.com/lolotam/POSPAY_NEW/pull/563) (`ab3cd164`) via generalized `FOR NO KEY UPDATE` and order-update-after-sale-lock (without touching applied migration `0192` or violating `LOCK_ORDER.md`). Standalone and joint real PG 18.7 each passed **21/21 (exit 0, zero `40P01`)**, CI 22/22 passed; awaits owner R5 authorization.
- **SAL-P12-BOOKS / 06.07 reconciliation and cancellation allocations:** [PR #564](https://github.com/lolotam/POSPAY_NEW/pull/564) (`5ac68119`, CI 22/22, awaits R4 authorization) + [PR #565](https://github.com/lolotam/POSPAY_NEW/pull/565) (`38d5bd13`, R3/3 dual approved, CI 22/22) verified jointly with PR #563 on `340ab11a` (75/75 PGlite+UI + 21/21 real PG 18.7).
- **SAL-P06-GIFT R5 findings:** fixed on [PR #553](https://github.com/lolotam/POSPAY_NEW/pull/553) (`64df9d69`, including negative debit/credit GL guard in `gl.ts` and perpetual-inventory COGS alignment on zero-total tracked-stock bills); awaits owner R6 authorization.
- **Unchanged external holds:** Phase A staging parity for [PR #555](https://github.com/lolotam/POSPAY_NEW/pull/555) (`d23c3d33`), physical-device T100 (Phase 15), live payment providers, and full post-merge Salon operating-day journey (Phase 14).

## 2026-12-28 - Open review findings and observed host behavior

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at 1aefc42f enters R3 after correction of duplicate-source overage, credit selection and snapshot consistency. Pair with [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb37, then validate [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) at 38ffde28. R1 for cancellation requested a translated work-order refusal and more independent boundary coverage. No finance integration until the joint check, reviews, CI and scoped G8.

[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 59ea6a43 received two R5 change requests. Address mixed tender tax, partial returns, issuance identity, locked funding type, cost of goods and rounding. A sixth review is not authorized.

Authorized interactive login validated required fields and the disabled submit state, then reached the Arabic RTL dashboard. No tenant data was modified. One navigation showed seven HTTP 502 responses, including customers and subscription followed by successful retries, with 13 console errors. A separate owner-role read returned 200 for staff documents and subscription. The tenant privacy link returned 404 in both sessions. The host revision and database isolation were not established. Neither successful retries nor these observations certify the integrated build. Reproduce with isolated data before assigning a cause.

## 2026-12-28 - Owner disposition on delivery void

No automatic release of accounting allocations on cancellation. Require the accountant to remove all active allocations first. Direct payments alone do not trigger this refusal. The original failure was observed on main and in combined QA. The [phase 12 gate](phases/12-accounting-reports/ACCEPTANCE.md) remains open. No historical data touched.

## 2026-12-28 - Proposal and submission scope

The pre-existing GET proposal ignored returns and pending terminal markers. See the [reproduction](phases/12-accounting-reports/TESTING.md). The separate payment-entry submit path checks outstanding but the R1 reviewer flagged missing pending protection. Verify that independent path before treating receipt writers as equivalent. A direct submit was not tested by the batch probes.

## 2026-12-28 - 06.07 split delivery conflict

Isolated main 4a701e2c, sequential reconciliation then eligible delivery split void: both returned 200. Invoice became void with 2.500 KWD still on its paid header. Two references for 1.000 and 1.250 and both negative payment-ledger lines survived. Both submitted receipts had 0.000 unallocated. Same result with the combined 0bd64eea lock and 4abbca20 accounting routes when the void was parked behind reconciliation. The journal imbalance was 0.000. Balance alone does not prove allocations are usable. Hold this path pending disposition. No changes to historical data.

## 2026-12-28 - 06.07 owner decision and void reproduction

Owner decision, 2026-12-28. Reject the entire reconciliation request when a sale allocation exceeds the locked amount due or consumes a pending protected payment. Roll back earlier valid rows. Leave unapplied receipts available for retry. Do not auto-credit a wallet or repair historical amounts. Apply to payment-entry and journal-backed allocations. Preserve a no-effect replay of a previously consumed source.

The void hypothesis is confirmed on 4a701e2c. In an isolated two-receipt run the attempted void of a dine-in split waited for sales. PostgreSQL aborted reconciliation with 40P01 at the restaurant_orders FK. The void itself returned 409. The original 0.250 remained paid and no references survived. A scratch adapter changing order and part lock strength returned 200/409 with both allocations. No product pass from that control.

## 2026-12-28 - Direct cash P1 confirmed

06.07 now includes a confirmed second-opening cash cycle against receipt reconciliation. [Phase 06 tests](phases/06-pos-sales-payments/TESTING.md) distinguish this schedule from the same-opening control. Void remains unconfirmed. No operator, device or gift-card attribution.

## 2026-12-28 - 06.07 reconciliation follow-up

P1 open on both baseline and correction. A submitted receipt can over-allocate a paid sale. A competing reconciliation also consumes the balance of a pending protected terminal collection. Hold the accounting and payment boundary. Require no excess allocation, no loss of protection and no partial accounting side effects contrary to the agreed batch disposition. [Isolated comparisons](phases/06-pos-sales-payments/TESTING.md). Direct collection and void lock cycles remain hypotheses. Cash waited on the opening in the prior probe.

## 2026-12-28 - 06.07 P1 remains open

[PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) has a passing application regression for later protection on ce1cbb70. The historic settlement status UPDATE vs gateway SQL remains red on both revisions. Keep these results distinct. See [the evidence](phases/06-pos-sales-payments/TESTING.md).

## 2026-12-28 - 06.07 application reproduction

**P1 - 06.07 - open, reachable through product handlers.** A second investigation on isolated combined tree `eb767504edd7a38ef3aa2d347605723f7811428b` exercised reconciliation POST against `protect_payment / later_collection`. This supersedes the previous uncertainty about the second sale write. One receipt returned 200/409. Two receipts returned 200/40P01. This is a shared restaurant split and receivables path. No attribution to gift issuance, no evidence of a Salon till failure, and no correction of historical balances. Hold the affected integration. See [the phase evidence](phases/06-pos-sales-payments/TESTING.md).


## 2026-12-28 · Isolated candidate

| Scope | Observation | Disposition |
|---|---|---|
| 06.07 split | PostgreSQL 18.7, identical unchanged split test at line 297. Main and gift each reproduced SQLSTATE 40P01 twice, 15/16 per run. Settlement waits on sales. At COMMIT the gateway waits for KEY SHARE on restaurant_orders. | P1 hold. Two updates on one sale in the test. Do not infer a Salon checkout failure or assign causality to the gift patch. An eight-cell isolated control reproduced the conflicting key lock with the stored generated key and BEFORE UPDATE trigger together even without the partial index. The actual single-write p21 probe passed. The failing two-write schedule remains open. |
| 12.01 cash | Restaurant exact payment and change returned 409 in Asia/Kuwait. The raw PGlite parser interpreted the order timestamp as local time. | Test fixture only. Return a UTC instant. Original 7/9 Kuwait and 9/9 UTC. After correction 9/9 each, assertions unchanged. |
| 13.02 browser | Seven account font requests were missing in the offline allowlist. | QA-only fixture. 1/8 families supported before, 8/8 after, all eight malformed variants rejected. The offline build reached Next type validation. The separate API signature blocks the original tree. |
| 01 setup and 02 customer | The fresh company redirected to setup. The generic customer test searched for New Customer or Add Customer on a Salon, which uses New Client. | The dedicated four-case client regression passed after reload. Generic create remains unsuitable as Salon evidence. Settings passed by checking the visible slug and pathname. Investigate clients5 fetch errors separately. |
| 13.02 diagnostics | Browser requests to /api/company/subscription returned 404 on the synthetic companies. TrialBanner rejects non-OK responses and logs via console.error. | Separate expected unprovisioned subscription behavior from accidental errors. Confirm against a subscribed tenant and a no-subscription tenant before UI clearance. No global API contract changed. |
| 04.02 harness | Mixed case disposable database name did not match the created database. | Lowercase scratch identifier and fresh cluster, 37/37. No product fix. |
| 07.01 posting | The 5000 ms setup hook expired under concurrent load. | Isolated rerun 11/11 in Asia/Kuwait at the same timeout. Preserve the original failure and monitor the next batch. |

Development mode T097 first attempt stopped on a 15 s API timeout and SERVICE_UNAVAILABLE. Browser captured EvalError. Retest using start mode. Neither attempt proves a business defect. OQ-12 on d75db948 only. MyFatoorah, Tap and UPayments mock health checks passed over loopback. T032 first hit HTTP 500. After correcting the synthetic tenant role the next dev run timed out on PUT /api/tenant. Warming that route moved the 15 s timeout to POST /api/service-appointments/preview. Two EvalErrors and one intentional egress denial in that run. No provider acceptance. A further warmup on d75db948 reached the deposit GET timeout. On the separate isolated candidate 666ec242 (build 676OUwx7MMjDW8BDiHTgF), webpack, Next type checking, 481 static pages and postbuild passed. Original heads did not receive this build result. The owner separately approved loopback T032 and deposit simulation only on this second build. No T110, external payment, staging or production. On this build each of the three mock endpoints responded HTTP 200 before Playwright. T032 passed once standalone in 2.6 minutes. The scheduled deposit group includes T032 again, because the group title also contains CASE-. Do not sum the two observations. The full deposits.spec.ts run passed all three tests (5.8 min), covering CASE-01–18 and T032. Remaining tenants in that database: zero. Mock processes stopped. The 169 browser error events include 89 failed-resource messages and 80 unclassified. Network included 80 subscription 404s, eight deposit 422s, two blocked requests, 69 aborts and one transport failure. Invalid webhook and unknown order controls were exercised. No clean console claim.

## Reconciliation · 2026-12-28

The pricing decision is settled. Reject issuance-line discounts, exclude issuance from invoice discount allocation and allow discounts only on ordinary items. The inherited 1.000 KWD liability discrepancy and 0.524 KWD VAT omission have local regression evidence. Retain the 0.001 KWD rounding boundary. Recheck ordinary-only, mixed and free-line cases, returns, void and commission before acceptance.

The retained bank-type regression was introduced on the gift branch. Its correction is local. The split-payment deadlock predates those local edits, with no proof here that it affects the deployed revision. Reproduce the opposing sale/order locks in the isolated two-session fixture, then require both successful settlement and unchanged ledger totals. Keep the integration hold until independently green.

R4 found stale T068 supervision evidence on the shared fixture branch. The local correction records the 52 checks without clearing T069. Revalidate the mirrors and seek new review authority. Reproduce the historical booking 503 notification issue separately. No fresh booking product failure is inferred from cleanup errors.

## Evidence by finding

| ID | Evidence and impact | Owner and disposition |
| --- | --- | --- |
| SAL-P04-CLEAN | Two booking suites failed 29 checks in teardown after 0183 seeded UOM rows. Tenant deletion violated the units FK. | D1 removed fixture rows in dependency order inside tenant scope. PM observed 37/37, then 1 negative and 8 normal. R4 split on the documentation. T068 corrected locally. No new approval. |
| SAL-P10-RACE | Seven payroll barriers failed because mocks lacked withTenant and the shared logging pool. This obscured actual lock behavior. | D1 linked real tenant helpers to disposable pools. PM observed 85/85. R4 split on the documentation. T068 corrected locally. No new approval. |
| SAL-P06-GIFT | Cash 10.999 instead of 11.235 with wallet +0.236 in a gift-only case. A second test shows void lacked both vouchers. Confirmed financial blocker outside mixed sale. | Original excess and free-line VAT cases passed on 56d90481. R4 split. Hold for bank, discount and concurrency findings below. No historical mutation. |
| SAL-P06-GIFT / bank type | P1 regression on 56d90481. After a bank becomes a current asset the retained sale still posts to it. [Reproduction](SALON-TESTING.md#r4-bank-reclassification). | D1 revalidated the original ID on the locked row locally. T2 authored controls. PM observed rejection, rollback and stable success. No remapping. Hold for new review authorization. |
| SAL-P06-GIFT / line discount | Inherited. Issued 10.999 but only 9.999 credited to gift liability when the line discount is 1.000 KWD. | Owner forbids gift issuance line discounts. Local rejection and no-write assertions passed. [Receipts](SALON-TESTING.md#issuance-discount-exclusion). Hold for delivery. |
| SAL-P06-GIFT / invoice VAT | Inherited. Sale records 0.524 VAT but no corresponding VAT credit. | Owner excludes gift issuance from invoice discounts. Local refusal and mixed tax, free line and delivery checks passed. Keep acceptance open pending critical gates. No historical adjustment authorized. |
| 033 F5 | The advance cancellation handler catches a reversal failure and continues to cancellation. Confirmed ledger risk. | Phase B at d23c3d33 rolls back and defers events until commit. Dual review passed. Phase A staging and T069 still open. |
| SAL-P06-GIFT / split concurrency | PostgreSQL 18.7 deadlock during split gateway settlement, on 56d90481 and the local changes. [Evidence](SALON-TESTING.md#split-payment-concurrency). | P1 hold. Restaurant and payments owners with DB lead must reproduce, review lock order and preserve both order and invoice integrity. Independent two-connection retest required. No change to migrations or lock protections here. |
| SAL-P16-JOURNAL | Drizzle warns on pre-existing non-increasing migration times. Clean generation alone cannot prove safe upgrades. | PM and DB owner compare the actual target migration ledger under separate authorization. Never rewrite applied history. |
| SAL-P08-ENV | All ten cases initially hit missing tenants on an empty database. | Setup error resolved by migrated fixture. No product defect inferred. |

Historical P2/P3 and station decisions remain in [baseline](../../../pospay/user-journeys/salon/baseline.md). An unsupported association, unavailable device or old checkbox is an investigation, not a confirmed bug.

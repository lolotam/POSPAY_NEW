# Finding register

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

# Finding register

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

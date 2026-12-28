# Finding register

| ID | Evidence and impact | Owner and disposition |
| --- | --- | --- |
| SAL-P04-CLEAN | Two booking suites failed 29 checks in teardown after 0183 seeded UOM rows. Tenant deletion violated the units FK. | D1 removed fixture rows in dependency order inside tenant scope. PM observed 37/37, then 1 negative and 8 normal. Review pending. |
| SAL-P10-RACE | Seven payroll barriers failed because mocks lacked withTenant and the shared logging pool. This obscured actual lock behavior. | D1 linked real tenant helpers to disposable pools. PM observed 85/85. Review pending. |
| SAL-P06-GIFT | Cash 10.999 instead of 11.235 with wallet +0.236 in a gift-only case. A second test shows void lacked both vouchers. Confirmed financial blocker outside mixed sale. | Independent tests, separate Heavy fix, independent review, current CI and reconciliation required. No historical mutation. |
| 033 F5 | The advance cancellation handler catches a reversal failure and continues to cancellation. Confirmed ledger risk. | Separate Heavy Phase B per payroll-corrections.md §6.3. Require full rollback, typed refusal and staging evidence for Phase A. |
| SAL-P16-JOURNAL | Drizzle warns on pre-existing non-increasing migration times. Clean generation alone cannot prove safe upgrades. | PM and DB owner compare the actual target migration ledger under separate authorization. Never rewrite applied history. |
| SAL-P08-ENV | All ten cases initially hit missing tenants on an empty database. | Setup error resolved by migrated fixture. No product defect inferred. |

Historical P2/P3 and station decisions remain in [baseline](../../../pospay/user-journeys/salon/baseline.md). An unsupported association, unavailable device or old checkbox is an investigation, not a confirmed bug.

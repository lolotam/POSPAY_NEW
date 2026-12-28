# SAL-P12-BOOKS · README

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Journal, settlement reports, drawer and period boundaries

Packages COMM PAYROLL DEP. Start at `src/lib/accounting/auto-post.ts`. Contract anchors `003:SC-001`, `033:T110`. Follow package paths and cross-module effects in [discovery](../../SALON-DISCOVERY.md). Use the original acceptance text where an excerpt is abbreviated.

Inputs — 05, 06, 08, 11, GL.

Tie cash, card, deposit, wallet, commission, payroll and returns to reports. Check debit equals credit by voucher, currency and branch.

Closed year, missing account, competing cancel or unbalanced voucher must roll back the entire transaction.

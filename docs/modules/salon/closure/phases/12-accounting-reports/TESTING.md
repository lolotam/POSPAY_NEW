# SAL-P12-BOOKS · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Initial empty database failed. Migrated · 10 pass / 0 fail / 0 skipped. See P06.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/lib/accounting/auto-post.ts`.

1. Tie cash, card, deposit, wallet, commission, payroll and returns to reports. Check debit equals credit by voucher, currency and branch.
2. Closed year, missing account, competing cancel or unbalanced voucher must roll back the entire transaction.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `src/app/api/__tests__/gl-cash-change.pglite.test.ts`
- `src/lib/accounting/__tests__/salon-payroll.pglite.test.ts`

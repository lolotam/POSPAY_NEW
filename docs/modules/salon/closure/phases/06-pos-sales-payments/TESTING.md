# SAL-P06-GIFT · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Independent PGlite reproduction · 26 pass / 1 fail / 0 skipped. Separate candidate af00b109 passed 110 focused tests and six PG checkout races. Review corrections pending.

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

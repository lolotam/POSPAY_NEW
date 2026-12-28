# SAL-P06-GIFT · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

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

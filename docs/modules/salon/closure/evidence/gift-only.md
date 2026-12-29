# SAL-P06-GIFT • gift-only credited cash excess

Heavy follow-up to docs/pospay/handoff/04-SALON.md. Distinct from the mixed invoice in 033 FR-013. No station completion is implied.

## Specify and clarify

For a new gift-card-only invoice retaining excess cash as customer credit, keep the face on gift_card_sale and only the retained difference on sale. On KWD 10.999 paid with 11.235, cash rises by 11.235, gift liability by 10.999 and Customer Advances by 0.236. No revenue, AR or additional card. Ordinary change, existing split restrictions, return prohibition, tenant controls and disabled auto-post remain effective. Repeat the idempotency key without financial changes. Void restores the wallet and reverses both unspent vouchers. Missing configured Advances under active posting must abort atomically.

## Plan and analysis

An independent PGlite test at 4a701e2c saw cash 10.999 instead of 11.235 (26 pass, one red). The wallet write precedes the sales guard which mistakes zero regular value for no posting. Use the retained amount and currency helpers to open the existing transaction path. No floating-point subtraction, new settlement, schema or API.

The cross-family plan challenge identified three hazards. Keep the early gift funding check for discounts and non-money sources. Verify deposit funding cannot leave less real tender after face value than the credited excess, refusing unsafe funding under the existing liability rule. Fail closed inside enabled posting on missing Advances. Declare both voucher account sets before writing, with one consistent config, fiscal year and existing account lock order. Confirm no split, ordinary return or disabled posting path is newly enabled.

## Tasks and rollout

1. Independent test author owns credit-overpay-receivable.pglite.test.ts. Verify replay, separate balances, failure rollback, change and void.
2. D1 owns the sales handler and bounded posting helpers. Recheck tenant, locks, exact arithmetic and existing mixed sale behavior.
3. PM collects full affected accounting and sales checks, build, CI, independent dual reviews and exact-head evidence before merge. Never post live transactions for QA.
4. Roll back via reviewed revert if reconciliation fails. Retain records and audit affected historic invoices separately. No automatic backfill or deployment. Production requires G8.

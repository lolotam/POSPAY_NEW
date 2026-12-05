-- D6 PR 1: platform billing moves from LKR to KWD (owner decision D6-1, 2026-12-05).
--
-- Rate: LKR_TO_KWD = 0.00093113337554 KWD per LKR (1 KWD = 1,073.96 LKR), mid-market,
-- dated 2026-12-03, from public converters (Wise, XE, currencyrate.today). The owner
-- signs off on this value in the PR before the migration runs on any shared database.
--
-- There are no paying subscribers yet (owner, 2026-12-05): this only has to leave dev and
-- test data consistent. Every amount on the account-level billing tables is converted with
-- PostgreSQL round(numeric, 3) (half away from zero; every converted amount is >= 0).
-- Every row is converted whatever its currency label says: before 0130 the ledger was written
-- under a 'USD' default while the platform only ever billed in LKR (owner decision 1.1).
-- Balances are converted directly, not rebuilt from the ledger, so the wallet balance and
-- the latest balance_after stay equal.

-- 1. PayHere cannot charge KWD. Open card checkouts are cancelled so they stop holding
--    wallet reservations; a late PayHere callback for one of them no longer matches the
--    converted amount and is refused by the notify route's amount check.
UPDATE "payhere_transactions"
SET "status" = 'cancelled',
    "status_message" = 'Cancelled by migration 0134: platform billing moved to KWD',
    "updated_at" = now()
WHERE "status" = 'pending';--> statement-breakpoint

UPDATE "pricing_tiers"
SET "price_monthly" = round("price_monthly" * 0.00093113337554, 3),
    "price_yearly" = round("price_yearly" * 0.00093113337554, 3),
    "currency" = 'KWD';--> statement-breakpoint

UPDATE "subscriptions"
SET "subscribed_price_monthly" = round("subscribed_price_monthly" * 0.00093113337554, 3),
    "subscribed_price_yearly" = round("subscribed_price_yearly" * 0.00093113337554, 3);--> statement-breakpoint

UPDATE "payment_deposits"
SET "amount" = round("amount" * 0.00093113337554, 3),
    "currency" = 'KWD';--> statement-breakpoint

UPDATE "credit_transactions"
SET "amount" = round("amount" * 0.00093113337554, 3),
    "balance_after" = round("balance_after" * 0.00093113337554, 3),
    "currency" = 'KWD';--> statement-breakpoint

UPDATE "payhere_transactions"
SET "amount" = round("amount" * 0.00093113337554, 3),
    "wallet_credit_applied" = round("wallet_credit_applied" * 0.00093113337554, 3),
    "currency" = 'KWD';--> statement-breakpoint

UPDATE "accounts"
SET "wallet_balance" = round("wallet_balance" * 0.00093113337554, 3);--> statement-breakpoint

-- The total is derived from the converted parts, so total = subtotal - volume_discount still holds.
UPDATE "billing_invoices"
SET "subtotal" = round("subtotal" * 0.00093113337554, 3),
    "volume_discount" = round("volume_discount" * 0.00093113337554, 3),
    "total" = greatest(round("subtotal" * 0.00093113337554, 3) - round("volume_discount" * 0.00093113337554, 3), 0);--> statement-breakpoint

-- line_items is jsonb and may hold JSON null or a non-array; only arrays are rewritten.
UPDATE "billing_invoices"
SET "line_items" = (
  SELECT coalesce(jsonb_agg(
    CASE WHEN jsonb_typeof(item -> 'amount') = 'number'
      THEN jsonb_set(item, '{amount}', to_jsonb(round((item ->> 'amount')::numeric * 0.00093113337554, 3)))
      ELSE item
    END
    ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements("line_items") WITH ORDINALITY AS e(item, ord)
)
WHERE jsonb_typeof("line_items") = 'array';--> statement-breakpoint

-- Where the line items carry amounts, the subtotal is their converted sum, so the invoice
-- still adds up after per-line rounding; the total follows the subtotal. Rounding the lines
-- and the discount separately can leave a fully discounted invoice a fils below zero, so the
-- total is floored at zero.
UPDATE "billing_invoices" AS bi
SET "subtotal" = sums.line_total,
    "total" = greatest(sums.line_total - bi."volume_discount", 0)
FROM (
  SELECT b."id", sum((item ->> 'amount')::numeric) AS line_total
  FROM "billing_invoices" b, jsonb_array_elements(b."line_items") AS item
  WHERE jsonb_typeof(b."line_items") = 'array' AND jsonb_typeof(item -> 'amount') = 'number'
  GROUP BY b."id"
) AS sums
WHERE bi."id" = sums."id";--> statement-breakpoint

ALTER TABLE "credit_transactions" ALTER COLUMN "currency" SET DEFAULT 'KWD';--> statement-breakpoint
ALTER TABLE "payhere_transactions" ALTER COLUMN "currency" SET DEFAULT 'KWD';--> statement-breakpoint
ALTER TABLE "payment_deposits" ALTER COLUMN "currency" SET DEFAULT 'KWD';--> statement-breakpoint
ALTER TABLE "pricing_tiers" ALTER COLUMN "currency" SET DEFAULT 'KWD';

-- D6 PR 2b: remove pricing tiers (one yearly plan; spec section 5.4).
-- The tier_id columns are dropped with their foreign keys; the one kept column's FK is found in the
-- catalog. The table then drops without CASCADE, so any other reference makes it fail loudly.
-- payhere_transactions.new_tier_id stays as a plain uuid (history of old checkouts).
-- Every subscription gets the standard plan before plan_id becomes NOT NULL; cycles become yearly.
-- The data-gap statements (yearly snapshot, storage override, credit cycle) run BEFORE the columns
-- they read are dropped. The coupon columns go with the tiers (PM decision).
DO $$
DECLARE c record;
BEGIN
  -- payhere_transactions.new_tier_id is kept as history; drop whatever FK points it at pricing_tiers
  -- (its name differs between databases).
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.payhere_transactions'::regclass AND contype = 'f'
             AND confrelid = 'public.pricing_tiers'::regclass LOOP
    EXECUTE format('ALTER TABLE "payhere_transactions" DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
--> statement-breakpoint
UPDATE "subscriptions" SET "plan_id" = (SELECT "id" FROM "subscription_plans" WHERE "code" = 'standard') WHERE "plan_id" IS NULL;
--> statement-breakpoint
-- The price that was paid for the period is kept BEFORE the cycle changes, because the old
-- cycle says which period the money bought: a monthly subscription was charged for one month,
-- so its yearly snapshot carries the monthly amount, even when a yearly amount was stored
-- next to it (that one was never charged for this subscription).
UPDATE "subscriptions" SET "subscribed_price_yearly" = "subscribed_price_monthly"
WHERE "billing_cycle" = 'monthly' AND "subscribed_price_monthly" > 0;
--> statement-breakpoint
-- A row that carries only a monthly price (no cycle of its own, or a cycle that is not monthly)
-- still gets the yearly snapshot derived from it.
UPDATE "subscriptions" SET "subscribed_price_yearly" = "subscribed_price_monthly"
WHERE "subscribed_price_yearly" IS NULL AND "subscribed_price_monthly" > 0;
--> statement-breakpoint
-- Only now does the cycle become yearly: the copy above had to read the old one.
UPDATE "subscriptions" SET "billing_cycle" = 'yearly' WHERE "billing_cycle" IS DISTINCT FROM 'yearly';
--> statement-breakpoint
UPDATE "pending_companies" SET "billing_cycle" = 'yearly' WHERE "billing_cycle" <> 'yearly';
--> statement-breakpoint
UPDATE "account_subscription_credits" SET "billing_cycle" = 'yearly' WHERE "billing_cycle" IS DISTINCT FROM 'yearly';
--> statement-breakpoint
-- is_paid says whether the subscription was paid for. It is the flag the billing totals and the
-- deletion credit read, because the paid snapshot alone cannot tell: a paid year can carry no
-- snapshot at all (an old credit that does not know the amount), and a free company can carry one.
ALTER TABLE "subscriptions" ADD COLUMN "is_paid" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
-- The backfill runs after the price copy above, but a price alone does not say that anything
-- was paid for: an admin-reactivated trial keeps the price the trial carried, and a company
-- built from an old paid credit carries no price at all. So the flag is set from the payment
-- evidence instead:
--   - a successful card payment for the subscription,
--   - an approved subscription deposit (a wallet top-up is not a subscription payment),
--   - a paid credit that was consumed by the company,
--   - or a yearly price that a payment locked (a payment always locks the price it paid).
-- The price branch reads a nullable column, so it can be NULL on its own; the whole
-- expression is wrapped in COALESCE, because is_paid is NOT NULL.
UPDATE "subscriptions" s SET "is_paid" = COALESCE(
  s."status" <> 'trial'
  AND (
    EXISTS (
      SELECT 1 FROM "payhere_transactions" p
      WHERE p."status" = 'success' AND p."subscription_id" = s."id"
    )
    OR EXISTS (
      SELECT 1 FROM "payment_deposits" d
      WHERE d."status" = 'approved' AND d."is_wallet_deposit" = false AND d."subscription_id" = s."id"
    )
    OR EXISTS (
      SELECT 1 FROM "account_subscription_credits" c
      WHERE c."type" = 'paid' AND c."used_at" IS NOT NULL AND c."used_tenant_id" = s."tenant_id"
    )
    OR (s."subscribed_price_yearly" IS NOT NULL AND s."subscribed_price_yearly" > 0 AND s."price_locked_at" IS NOT NULL)
  ),
  false
);
--> statement-breakpoint
-- The deposit match is stored with the deposit, so the admin list keeps showing what was
-- accepted at submission even after the 14-day price window has passed. A row without them
-- (written before this migration) falls back to the price history of its creation time.
ALTER TABLE "payment_deposits" ADD COLUMN "expected_amount" numeric(14,3);
--> statement-breakpoint
ALTER TABLE "payment_deposits" ADD COLUMN "amount_matched" boolean;
--> statement-breakpoint
-- Re-copy the per-subscription storage override onto the tenant before the column goes
-- (same statement as 0137, so a subscription created after 0137 is not left behind).
UPDATE "tenants" t SET "file_storage_cap_override_bytes" = s."override_file_storage_bytes" FROM "subscriptions" s WHERE s."tenant_id" = t."id" AND s."override_file_storage_bytes" IS NOT NULL AND s."override_file_storage_bytes" >= 0 AND t."file_storage_cap_override_bytes" IS NULL;
--> statement-breakpoint
ALTER TABLE "subscriptions" ALTER COLUMN "plan_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "account_subscription_credits" ALTER COLUMN "billing_cycle" SET DEFAULT 'yearly';
--> statement-breakpoint
ALTER TABLE "payhere_transactions" ALTER COLUMN "billing_cycle" SET DEFAULT 'yearly';
--> statement-breakpoint
ALTER TABLE "pending_companies" ALTER COLUMN "billing_cycle" SET DEFAULT 'yearly';
--> statement-breakpoint
ALTER TABLE "subscriptions" ALTER COLUMN "billing_cycle" SET DEFAULT 'yearly';
--> statement-breakpoint
-- The price that was paid for the deleted company is kept on the credit, so a company
-- rebuilt from it snapshots that price instead of the plan price of the day.
ALTER TABLE "account_subscription_credits" ADD COLUMN "paid_price_yearly" numeric(14,3);
--> statement-breakpoint
ALTER TABLE "account_subscription_credits" DROP COLUMN "tier_id";
--> statement-breakpoint
ALTER TABLE "pending_companies" DROP COLUMN "tier_id";
--> statement-breakpoint
ALTER TABLE "subscriptions" DROP COLUMN "tier_id";
--> statement-breakpoint
ALTER TABLE "subscriptions" DROP COLUMN "override_database_bytes";
--> statement-breakpoint
ALTER TABLE "subscriptions" DROP COLUMN "override_file_storage_bytes";
--> statement-breakpoint
ALTER TABLE "subscriptions" DROP COLUMN "pending_billing_cycle";
--> statement-breakpoint
ALTER TABLE "subscriptions" DROP COLUMN "subscribed_price_monthly";
--> statement-breakpoint
ALTER TABLE "coupon_codes" DROP COLUMN "applicable_tiers";
--> statement-breakpoint
ALTER TABLE "coupon_codes" DROP COLUMN "min_billing_cycle";
--> statement-breakpoint
DROP TABLE "pricing_tiers";

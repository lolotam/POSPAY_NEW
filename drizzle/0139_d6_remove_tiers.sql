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
UPDATE "subscriptions" SET "billing_cycle" = 'yearly' WHERE "billing_cycle" IS DISTINCT FROM 'yearly';
--> statement-breakpoint
UPDATE "pending_companies" SET "billing_cycle" = 'yearly' WHERE "billing_cycle" <> 'yearly';
--> statement-breakpoint
UPDATE "account_subscription_credits" SET "billing_cycle" = 'yearly' WHERE "billing_cycle" IS DISTINCT FROM 'yearly';
--> statement-breakpoint
-- Copy the monthly price as it is before the monthly column goes: it is what was paid for
-- that period, so the yearly snapshot must not invent a price that was never charged.
-- The subscription stays classified as paid because the snapshot is not null.
UPDATE "subscriptions" SET "subscribed_price_yearly" = "subscribed_price_monthly" WHERE "subscribed_price_yearly" IS NULL AND "subscribed_price_monthly" > 0;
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

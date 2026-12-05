-- D6 PR 2a: one yearly plan (owner decisions 2026-12-05).
-- 1. Drop the unused upstream subscription_plans / subscription_payments pair, refusing if
--    either still holds rows. 2. Create the single yearly plan, its change history, the
--    per-company file storage override and subscriptions.plan_id. 3. Seed the standard plan
--    (the only place the 50.000 KWD default and the 5 GB cap are written) and backfill plan_id.
DO $$
BEGIN
  -- Lock first so no row can commit between the emptiness check and the drop.
  LOCK TABLE "subscription_payments", "subscription_plans" IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM "subscription_payments") OR EXISTS (SELECT 1 FROM "subscription_plans") THEN
    RAISE EXCEPTION 'D6 PR 2a: subscription_plans or subscription_payments is not empty; refusing to drop it';
  END IF;
END $$;--> statement-breakpoint
DROP TABLE "subscription_payments";--> statement-breakpoint
DROP TABLE "subscription_plans";--> statement-breakpoint
CREATE TABLE "plan_price_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" uuid NOT NULL,
	"field" varchar(30) NOT NULL,
	"old_value" text,
	"new_value" text NOT NULL,
	"changed_by" uuid,
	"changed_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscription_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(30) NOT NULL,
	"price_yearly" numeric(14, 3) DEFAULT '50.000' NOT NULL,
	"currency" varchar(3) DEFAULT 'KWD' NOT NULL,
	"file_storage_cap_bytes" bigint DEFAULT 5368709120 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_plans_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "plan_id" uuid;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "file_storage_cap_override_bytes" bigint;--> statement-breakpoint
ALTER TABLE "plan_price_history" ADD CONSTRAINT "plan_price_history_plan_id_subscription_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."subscription_plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_plan_price_history_plan_changed" ON "plan_price_history" USING btree ("plan_id","changed_at");--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_subscription_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."subscription_plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
INSERT INTO "subscription_plans" ("code") VALUES ('standard');--> statement-breakpoint
UPDATE "subscriptions" SET "plan_id" = (SELECT "id" FROM "subscription_plans" WHERE "code" = 'standard') WHERE "plan_id" IS NULL;--> statement-breakpoint
UPDATE "tenants" t SET "file_storage_cap_override_bytes" = s."override_file_storage_bytes" FROM "subscriptions" s WHERE s."tenant_id" = t."id" AND s."override_file_storage_bytes" IS NOT NULL AND t."file_storage_cap_override_bytes" IS NULL;--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_price_yearly_positive" CHECK ("price_yearly" > 0);--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_file_storage_cap_bytes_non_negative" CHECK ("file_storage_cap_bytes" >= 0);--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_file_storage_cap_override_bytes_non_negative" CHECK ("file_storage_cap_override_bytes" >= 0);--> statement-breakpoint
REVOKE ALL ON TABLE "plan_price_history" FROM app_user;--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "subscription_plans" FROM app_user;

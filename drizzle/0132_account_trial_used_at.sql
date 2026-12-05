-- One free trial per account (owner decision of 2026-12-05).
--
-- A new account's first company gets a one-month free trial. trial_used_at records
-- when that trial started; once it is set, the account cannot start a second free
-- trial (for example by deleting the locked company and creating a new one).
ALTER TABLE "accounts" ADD COLUMN "trial_used_at" timestamp;--> statement-breakpoint

-- Backfill: every account that owns, or is the primary owner of, a company has
-- already had its free first company, so it may not claim a new trial.
UPDATE "accounts" a
SET "trial_used_at" = NOW()
WHERE a."trial_used_at" IS NULL
  AND (
    EXISTS (SELECT 1 FROM "tenants" t WHERE t."primary_owner_id" = a."id")
    OR EXISTS (SELECT 1 FROM "account_tenants" at WHERE at."account_id" = a."id" AND at."is_owner" = true)
  );

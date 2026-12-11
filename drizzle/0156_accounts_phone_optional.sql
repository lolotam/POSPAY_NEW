-- Migration: make the phone number of an account optional (owner decision).
--
-- A Google account has no phone number, so the column may no longer be NOT NULL,
-- and its unique constraint becomes a partial unique index: two accounts may
-- have no phone number, but two accounts with the same non-empty phone number
-- are still refused.
--
-- The accounts that carry an empty phone number ('') are converted to NULL
-- first, so an account without a phone number is stored as NULL and not as an
-- empty string.

ALTER TABLE "accounts" DROP CONSTRAINT "accounts_phone_unique";--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "phone" DROP NOT NULL;--> statement-breakpoint
UPDATE accounts SET phone = NULL WHERE phone = '';--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_phone_unique_idx" ON "accounts" USING btree ("phone") WHERE "accounts"."phone" IS NOT NULL AND "accounts"."phone" <> '';

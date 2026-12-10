-- Station 3.4 (docs/pospay/specs/station-3.4-split-payment.md): split payment at
-- the POS.
--
-- The migration adds the payment method of a KNET tender, the two columns
-- that keep the cash the cashier handed over and the change given back
-- (decision D2), and the order of the tenders inside a sale. The cash
-- columns are nullable: a sale that is not a POS sale, and a sale that was
-- paid exactly, carries neither. Every tender of a sale is written in one
-- transaction and shares one created_at, so payments.sort_order keeps the
-- order the cashier gave them in; the sale screen and the return read them
-- in that order, so a refund's rounding remainder lands on the same tender.
--
-- The new enum value is not used by this migration: PostgreSQL needs the
-- value committed before use. The KNET mode-of-payment row is added by the
-- company setup and its backfill, not here.
ALTER TYPE "public"."payment_method" ADD VALUE 'knet';--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "sort_order" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "cash_tendered" numeric(14, 3);--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "change_amount" numeric(14, 3);

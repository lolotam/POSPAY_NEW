-- subscriptions.pending_billing_cycle: a billing-cycle switch scheduled for the next renewal (finding AC2).
-- A paid yearly subscription asking for the same tier on monthly used to go through the downgrade path,
-- which credited the unused yearly fraction to the wallet and switched the cycle immediately. The owner
-- decision is "switch at renewal": the request is stored here, nothing is credited or refunded, and the
-- renewal (PayHere checkout/notify or a manual renewal) applies it and clears the column.
ALTER TABLE "subscriptions" ADD COLUMN "pending_billing_cycle" varchar(20);
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_pending_billing_cycle_check" CHECK ("pending_billing_cycle" IS NULL OR "pending_billing_cycle" IN ('monthly', 'yearly'));

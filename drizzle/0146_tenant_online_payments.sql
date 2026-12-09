-- D6 PR 3c-ii: the online payments of a company.
--
-- A company takes the money of a sale through its own payment provider: the
-- customer pays on the hosted page of the provider, and the signed webhook of
-- the provider applies the payment to the sale.
--
-- The table serves two owners, and the shape of a row says which one it is:
--   platform: it pays for an account and for a period, and never for a sale;
--   tenant:   it pays for a sale, and never for an account.
-- The CHECK at the end of this migration holds that shape, so a row of one
-- owner can never be read as a row of the other one.
--
-- The sale is named with ON DELETE RESTRICT: the money of a sale is settled
-- against that sale, so the sale cannot disappear while its payment rows are
-- still there. The payment is named with ON DELETE SET NULL: a payment that
-- is voided does not take the row of the link with it.
--
-- One open link per sale is held by a partial unique index, and one payment
-- belongs to one row by another unique index. Both are guarantees of the
-- database, not checks of a request that may lose a race.
--
-- RLS: the table stays enabled and not forced, so the privileged pool (the
-- owner of the table) reads and writes the platform rows. The policy of
-- app_user is now scoped to the rows of a company: a tenant session sees its
-- own rows and never a platform row, and it may write its own rows, because
-- the link of a payment is written by the company itself.
ALTER TABLE "gateway_transactions" ALTER COLUMN "account_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ALTER COLUMN "period_months" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD COLUMN "sale_id" uuid;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD COLUMN "payment_id" uuid;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD COLUMN "payment_url" text;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_tenant_id_sale_id_fkey" FOREIGN KEY ("tenant_id","sale_id") REFERENCES "public"."sales"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_gateway_transactions_tenant_sale_status" ON "gateway_transactions" USING btree ("tenant_id","sale_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "gateway_transactions_open_link_per_sale_key" ON "gateway_transactions" USING btree ("sale_id") WHERE "gateway_transactions"."status" = 'pending'::gateway_transaction_status;--> statement-breakpoint
CREATE UNIQUE INDEX "gateway_transactions_payment_id_key" ON "gateway_transactions" USING btree ("payment_id");--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_scope_shape_check" CHECK ((
      ("gateway_transactions"."owner_scope" = 'platform' AND "gateway_transactions"."account_id" IS NOT NULL AND "gateway_transactions"."period_months" IS NOT NULL AND "gateway_transactions"."sale_id" IS NULL AND "gateway_transactions"."payment_id" IS NULL)
      OR
      ("gateway_transactions"."owner_scope" = 'tenant' AND "gateway_transactions"."sale_id" IS NOT NULL AND "gateway_transactions"."account_id" IS NULL AND "gateway_transactions"."subscription_id" IS NULL AND "gateway_transactions"."pending_company_id" IS NULL)
    ));--> statement-breakpoint
-- The policy of 0141 was open to every role and hid the platform rows from
-- every tenant session. The policy of a company is now explicit: app_user sees
-- and writes the rows of its own company and nothing else.
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "gateway_transactions";--> statement-breakpoint
CREATE POLICY "gateway_transactions_tenant_policy" ON "gateway_transactions" FOR ALL TO app_user
  USING ("owner_scope" = 'tenant' AND "tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("owner_scope" = 'tenant' AND "tenant_id" = current_setting('app.tenant_id', true)::uuid);--> statement-breakpoint
-- A company writes the link of its own payment and the state of that link.
-- It may not delete a row: the trail of the money stays with the privileged
-- path of the server.
GRANT INSERT, UPDATE ON TABLE "gateway_transactions" TO app_user;

-- D6 PR 3a: the payment gateway transactions table.
--
-- One table serves the platform (it bills the yearly plan) and, later, the tenants
-- (a company pays its own gateway bill). owner_scope says who owns the money of a
-- row and the CHECK ties it to tenant_id: a platform row carries no tenant, a
-- tenant row always carries one.
--
-- RLS is enabled with the usual tenant isolation policy. It is deliberately not
-- FORCEd: the privileged pool connects as the table owner (src/lib/db/pool.ts) and
-- has to read and write the platform rows (tenant_id IS NULL), which the tenant
-- isolation policy hides from every other role. A tenant session runs as
-- pospay_tenant (a member of app_user) and never as the owner, so the isolation
-- still holds there: a tenant sees its own rows and nothing else, and the platform
-- rows are out of reach for it.
--
-- Every write goes through the privileged server path: app_user keeps the read
-- privilege and loses the write privileges, so a tenant session can never write a
-- row of this table at all. The same holds for payhere_transactions, which is kept
-- as a read-only history of the payments PayHere took.
CREATE TYPE "public"."gateway_owner_scope" AS ENUM('platform', 'tenant');--> statement-breakpoint
CREATE TYPE "public"."gateway_provider" AS ENUM('tap', 'myfatoorah', 'upayments');--> statement-breakpoint
CREATE TYPE "public"."gateway_transaction_status" AS ENUM('pending', 'success', 'failed', 'cancelled', 'duplicate', 'refunded', 'charged_back', 'needs_review');--> statement-breakpoint
CREATE TABLE "gateway_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" "gateway_provider" NOT NULL,
	"owner_scope" "gateway_owner_scope" DEFAULT 'platform' NOT NULL,
	"tenant_id" uuid,
	"connection_id" varchar(100) NOT NULL,
	-- The account and the months stay NOT NULL: a card payment of the platform
	-- always pays for an account and for a period. The sales of the tenants
	-- (PR 3c) need a row without them, and that change comes with its own
	-- migration.
	"account_id" uuid NOT NULL,
	"subscription_id" uuid,
	"pending_company_id" uuid,
	"order_ref" varchar(100) NOT NULL,
	"provider_ref" varchar(100),
	"amount" numeric(14, 3) NOT NULL,
	-- The money that came back, added up over every refund of this payment.
	-- The provider refunds in parts, so the parts are added up here and the
	-- payment is refunded when they reach the amount of the order.
	"refunded_amount" numeric(14, 3) DEFAULT '0' NOT NULL,
	"currency" varchar(3) DEFAULT 'KWD' NOT NULL,
	"period_months" integer DEFAULT 12 NOT NULL,
	"status" "gateway_transaction_status" DEFAULT 'pending' NOT NULL,
	"last_event" jsonb,
	"events" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	-- The last time the provider was asked about this row. The return of the
	-- customer re-checks the provider at most once every 30 seconds, so a
	-- repeated visit cannot spend the query quota of the provider.
	"last_checked_at" timestamp,
	-- The status the row was in when the provider was asked the last time. The
	-- throttle of the return only holds a repeat check when the last check
	-- answered with the same status, and never a status that is settled.
	"last_checked_status" varchar(32),
	-- The moment the payment became a success. The crossing window of the card
	-- and the bank deposit counts from this moment, not from the creation of
	-- the row.
	"succeeded_at" timestamp,
	CONSTRAINT "gateway_transactions_order_ref_key" UNIQUE("order_ref"),
	CONSTRAINT "gateway_transactions_owner_scope_tenant_check" CHECK (("gateway_transactions"."owner_scope" = 'platform' AND "gateway_transactions"."tenant_id" IS NULL) OR ("gateway_transactions"."owner_scope" = 'tenant' AND "gateway_transactions"."tenant_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_pending_company_id_pending_companies_id_fk" FOREIGN KEY ("pending_company_id") REFERENCES "public"."pending_companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_gateway_transactions_account" ON "gateway_transactions" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "idx_gateway_transactions_order_ref" ON "gateway_transactions" USING btree ("order_ref");--> statement-breakpoint
CREATE INDEX "idx_gateway_transactions_status" ON "gateway_transactions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_gateway_transactions_subscription" ON "gateway_transactions" USING btree ("subscription_id");--> statement-breakpoint
CREATE INDEX "idx_gateway_transactions_tenant" ON "gateway_transactions" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "gateway_transactions_provider_ref_key" ON "gateway_transactions" USING btree ("connection_id","provider_ref");--> statement-breakpoint
ALTER TABLE "gateway_transactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "gateway_transactions"
  FOR ALL USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
-- The gateway transactions are written by the privileged server path only. A tenant
-- session keeps the read privilege (and the row level security hides every row of
-- another tenant), but it may not write one: a tenant row must never decide a
-- platform payment.
REVOKE INSERT, UPDATE, DELETE ON TABLE "gateway_transactions" FROM app_user;--> statement-breakpoint
GRANT SELECT ON TABLE "gateway_transactions" TO app_user;--> statement-breakpoint
-- The PayHere transactions are history now that PayHere is gone: they are read, never
-- written.
REVOKE INSERT, UPDATE, DELETE ON TABLE "payhere_transactions" FROM app_user;--> statement-breakpoint
GRANT SELECT ON TABLE "payhere_transactions" TO app_user;

-- D6 PR 3c-i: the payment connections of a company.
--
-- A company enters its own credentials for a payment provider. The table holds
-- one row per provider and per company, the encrypted credential set of the
-- sandbox and of the live mode, and the result of the last read-only test.
--
-- The secrets are never in clear text in the row: the blob of a mode holds the
-- whole credential set of that mode, encrypted with AES-256-GCM and bound to
-- the tenant, the row, the provider and the mode (the AAD). The row is never
-- deleted: disconnecting clears the secrets (an update), so the audit trail
-- of the company stays complete.
--
-- The row is read by two paths with two different logins:
-- - the tenant path (app_user under RLS) reads and writes the rows of its own
--   company only;
-- - the privileged path (withoutTenant, the login of DATABASE_PRIVILEGED_URL)
--   reads the row of a connection when a webhook has to be verified with its
--   secrets. That login has to be a superuser or to have BYPASSRLS: the table
--   is FORCEd, so a login that is neither would read no rows at all without
--   ever saying so.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
CREATE TYPE "public"."gateway_mode" AS ENUM('sandbox', 'live');
--> statement-breakpoint
CREATE TABLE "payment_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider" "gateway_provider" NOT NULL,
	"mode" "gateway_mode" DEFAULT 'sandbox' NOT NULL,
	"label" varchar(100),
	"sandbox_secret_enc" text,
	"sandbox_secret_last4" varchar(4),
	"live_secret_enc" text,
	"live_secret_last4" varchar(4),
	"base_currency" varchar(3) NOT NULL,
	"last_tested_at" timestamp with time zone,
	"last_test_ok" boolean,
	"last_test_mode" "gateway_mode",
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payment_connections" ADD CONSTRAINT "payment_connections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_connections" ADD CONSTRAINT "payment_connections_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_connections_tenant_provider_key" ON "payment_connections" USING btree ("tenant_id","provider");--> statement-breakpoint
CREATE INDEX "idx_payment_connections_tenant" ON "payment_connections" USING btree ("tenant_id");
--> statement-breakpoint
-- The credentials of a company are the data of that company: the tenant
-- session reads and writes its own rows only (same shape as 0142).
ALTER TABLE "payment_connections" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "payment_connections" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "payment_connections" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
-- 0073 grants the default SELECT/INSERT/UPDATE/DELETE on every future table,
-- so the writes are spelled out here and DELETE is taken back: a company
-- disconnects by clearing its secrets, it never removes a row.
GRANT SELECT, INSERT, UPDATE ON "payment_connections" TO app_user;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON "payment_connections" FROM app_user;

-- WSR-004 and WSR-005 (docs/pospay/CODE_STATUS_REVIEW.md).
--
-- WSR-004: tenant queries ran on the privileged login with SET LOCAL ROLE app_user, so an
-- injected RESET ROLE left RLS. Tenant queries now use their own login. This migration only
-- defines that role, NOLOGIN and without a password; the deploy turns on LOGIN with a password
-- (ALTER ROLE pospay_tenant LOGIN PASSWORD ...) and points DATABASE_URL at it. The owner login
-- moves to DATABASE_PRIVILEGED_URL. See .env.example and README "Production deployment".
--
-- WSR-005: 0073 granted app_user INSERT/UPDATE/DELETE on every table. Platform tables (no
-- tenant_id) and the five tenant tables exempt from RLS (0099) are written by the privileged
-- login or by SECURITY DEFINER functions (tenant_usage). app_user keeps only the writes that
-- routes inside withTenant make: tenants UPDATE, collection_files INSERT/DELETE,
-- account_tenants UPDATE. SELECT is unchanged. Default privileges from 0073 are unchanged; the
-- test app-user-grants.pglite.test.ts fails when a new table needs a decision here.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pospay_tenant') THEN
    CREATE ROLE pospay_tenant NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE INHERIT;
  END IF;
END $$;
--> statement-breakpoint
GRANT app_user TO pospay_tenant;
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON TABLE
  "account_notifications",
  "account_sessions",
  "account_subscription_credits",
  "accounts",
  "admin_audit_logs",
  "admin_rate_limits",
  "admin_sessions",
  "billing_invoices",
  "conversations",
  "coupon_codes",
  "credit_transactions",
  "email_verification_otps",
  "exchange_rate_cache",
  "messages",
  "payhere_transactions",
  "payment_deposits",
  "pending_companies",
  "pricing_tiers",
  "rate_limit_attempts",
  "staff_invites",
  "subscription_payments",
  "subscription_plans",
  "subscriptions",
  "super_admins",
  "system_settings",
  "tenant_usage",
  "vehicle_makes",
  "vehicle_models"
FROM app_user;
--> statement-breakpoint
REVOKE INSERT, DELETE ON TABLE "tenants", "account_tenants" FROM app_user;
--> statement-breakpoint
REVOKE UPDATE ON TABLE "collection_files" FROM app_user;

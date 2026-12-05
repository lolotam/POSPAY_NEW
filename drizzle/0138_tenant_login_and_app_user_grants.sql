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
  "plan_price_history",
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
--> statement-breakpoint
-- SECURITY DEFINER functions (0096-0098) run as the owner. EXECUTE defaulted to PUBLIC, so a
-- tenant connection could call update_all_tenant_storage() and rewrite every tenant's usage row.
-- Only the privileged login calls them directly (api/cron/calculate-storage); trigger functions
-- need no EXECUTE privilege to fire. search_path is pinned so an object in another schema cannot
-- stand in for the tables these functions name.
REVOKE EXECUTE ON FUNCTION public.calculate_tenant_storage_bytes(uuid) FROM PUBLIC, app_user;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.create_tenant_usage_on_insert() FROM PUBLIC, app_user;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.track_storage_bytes() FROM PUBLIC, app_user;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.update_all_tenant_storage() FROM PUBLIC, app_user;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.update_file_storage_bytes() FROM PUBLIC, app_user;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.update_tenant_storage(uuid) FROM PUBLIC, app_user;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.update_tenant_usage_accounting() FROM PUBLIC, app_user;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.update_tenant_usage_count() FROM PUBLIC, app_user;
--> statement-breakpoint
ALTER FUNCTION public.calculate_tenant_storage_bytes(uuid) SET search_path = public, pg_temp;
--> statement-breakpoint
ALTER FUNCTION public.create_tenant_usage_on_insert() SET search_path = public, pg_temp;
--> statement-breakpoint
ALTER FUNCTION public.track_storage_bytes() SET search_path = public, pg_temp;
--> statement-breakpoint
ALTER FUNCTION public.update_all_tenant_storage() SET search_path = public, pg_temp;
--> statement-breakpoint
ALTER FUNCTION public.update_file_storage_bytes() SET search_path = public, pg_temp;
--> statement-breakpoint
ALTER FUNCTION public.update_tenant_storage(uuid) SET search_path = public, pg_temp;
--> statement-breakpoint
ALTER FUNCTION public.update_tenant_usage_accounting() SET search_path = public, pg_temp;
--> statement-breakpoint
ALTER FUNCTION public.update_tenant_usage_count() SET search_path = public, pg_temp;
--> statement-breakpoint
-- Earlier GRANT ALL statements (0032, 0034, 0046) also gave app_user TRUNCATE, TRIGGER and
-- REFERENCES. TRUNCATE ignores RLS, even FORCE ROW LEVEL SECURITY, so a tenant session could
-- empty another tenant's rows. No app path needs these on any table.
REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM app_user;
--> statement-breakpoint
-- Databases upgraded from PostgreSQL 14 or older can still let PUBLIC create objects in
-- schema public, which would defeat the pinned search_path of the SECURITY DEFINER functions.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
-- The REVOKE above only warns when the migrating login does not own schema public, so PUBLIC can
-- keep CREATE and the pinned search_path of the SECURITY DEFINER functions stops protecting them.
-- Read the real ACL and fail the migration instead of continuing with a weak schema.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
    WHERE n.nspname = 'public' AND a.grantee = 0 AND a.privilege_type = 'CREATE'
  ) THEN
    RAISE EXCEPTION 'PUBLIC still has CREATE on schema public, so the pinned search_path of the SECURITY DEFINER functions can be defeated. Run "REVOKE CREATE ON SCHEMA public FROM PUBLIC;" as the owner of schema public (or a superuser) and re-run the migrations.';
  END IF;
END $$;

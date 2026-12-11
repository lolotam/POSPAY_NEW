-- Station 4.4 (docs/pospay/specs/salon.md, section 4.4): the commission rules of the staff.
--
-- DRAFT: the migration number is assigned by the PM later, so this file lives
-- outside drizzle/ and the journal is not touched. It is written in the shape
-- of drizzle/0152_salon_sale_item_performers.sql so the generated migration
-- and this draft say the same thing.
--
-- Three tables, one decision of the owner (2026-12-10, choice S4, option 2):
-- the old commission_rates, commissions and commission_payouts stay exactly as
-- they are for the auto service, and the salon gets its own rules.
--
--   - commission_plans: the named rule set a manager writes (the editable
--     body of the plan).
--   - commission_plan_versions: the assignment of a plan to a staff member
--     from a date, with the body frozen at the moment of the assignment.
--   - commission_service_overrides: the exception of one service for one
--     staff member; it beats the plan of the staff member.
--
-- The order matters: the key of items comes first, then the plans, then the
-- versions and the overrides that reference them, and the trigger comes last.
--
-- The lock timeout comes first: a busy table must fail fast instead of blocking
-- the whole migration. drizzle-kit runs the whole file in one transaction, so an
-- aborted statement leaves nothing half applied. Every statement is rerun-safe.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
-- The target of the composite foreign key of commission_service_overrides: an
-- override and the service it names are always of the same tenant. The id is
-- the primary key, so (tenant_id, id) is unique and the key can never fail.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'items_tenant_id_id_key' AND conrelid = 'public.items'::regclass
  ) THEN
    ALTER TABLE "items" ADD CONSTRAINT "items_tenant_id_id_key" UNIQUE("tenant_id","id");
  END IF;
END $$;
--> statement-breakpoint
-- The plans of the staff.
--
-- The body of the plan is the shape the engine validates: a base component, the
-- tiers and the package sale. The thresholds and the fixed amounts are text, so
-- a thousandth of a currency unit is never lost in the jsonb.
CREATE TABLE IF NOT EXISTS "commission_plans" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "name" varchar(255) NOT NULL,
  "description" text,
  "plan" jsonb NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "commission_plans_plan_object_check" CHECK (jsonb_typeof("commission_plans"."plan") = 'object'),
  CONSTRAINT "commission_plans_plan_parts_check" CHECK ("commission_plans"."plan" ? 'base' AND "commission_plans"."plan" ? 'tiers' AND "commission_plans"."plan" ? 'package_sale' AND jsonb_typeof("commission_plans"."plan"->'base') = 'object' AND jsonb_typeof("commission_plans"."plan"->'tiers') = 'object' AND jsonb_typeof("commission_plans"."plan"->'package_sale') = 'object'),
  CONSTRAINT "commission_plans_tiers_shape_check" CHECK (COALESCE(
    ("commission_plans"."plan"->'tiers'->>'enabled') IS DISTINCT FROM 'true'
    OR (
      ("commission_plans"."plan"->'tiers'->>'mode') IN ('MARGINAL','WHOLE')
      AND ("commission_plans"."plan"->'tiers'->>'accumulator') IN ('AMOUNT','SESSIONS')
      AND jsonb_typeof("commission_plans"."plan"->'tiers'->'steps') = 'array'
      AND jsonb_array_length(CASE WHEN jsonb_typeof("commission_plans"."plan"->'tiers'->'steps') = 'array' THEN "commission_plans"."plan"->'tiers'->'steps' ELSE '[]'::jsonb END) > 0
    ),
    false
  )),
  CONSTRAINT "commission_plans_whole_shape_check" CHECK (COALESCE(
    ("commission_plans"."plan"->'tiers'->>'enabled') IS DISTINCT FROM 'true'
    OR (
      ("commission_plans"."plan"->'tiers'->>'mode') IS DISTINCT FROM 'WHOLE'
      OR (
        ("commission_plans"."plan"->'tiers'->>'accumulator') = 'AMOUNT'
        AND jsonb_array_length(CASE WHEN jsonb_typeof("commission_plans"."plan"->'tiers'->'steps') = 'array' THEN "commission_plans"."plan"->'tiers'->'steps' ELSE '[]'::jsonb END) = 1
        AND ("commission_plans"."plan"->'tiers'->'steps'->0->'from'->>'kind') = 'AMOUNT'
        AND ("commission_plans"."plan"->'tiers'->'steps'->0->'calc'->>'kind') = 'PCT'
        AND CASE
          WHEN jsonb_typeof("commission_plans"."plan"->'tiers'->'steps'->0->'from'->'value') = 'number'
            THEN ("commission_plans"."plan"->'tiers'->'steps'->0->'from'->>'value')::numeric = 0
          WHEN ("commission_plans"."plan"->'tiers'->'steps'->0->'from'->>'value') ~ '^[0-9]+(\.[0-9]+)?$'
            THEN ("commission_plans"."plan"->'tiers'->'steps'->0->'from'->>'value')::numeric = 0
          ELSE false
        END
      )
    ),
    false
  )),
  CONSTRAINT "commission_plans_base_shape_check" CHECK (COALESCE(
    ("commission_plans"."plan"->'base'->>'enabled') IS DISTINCT FROM 'true'
    OR (
      jsonb_typeof("commission_plans"."plan"->'base'->'calc') = 'object'
      AND ("commission_plans"."plan"->'base'->'calc'->>'kind') IN ('PCT','FIXED')
    ),
    false
  )),
  CONSTRAINT "commission_plans_package_sale_shape_check" CHECK (COALESCE(
    ("commission_plans"."plan"->'package_sale'->>'enabled') IS DISTINCT FROM 'true'
    OR (
      jsonb_typeof("commission_plans"."plan"->'package_sale'->'calc') = 'object'
      AND ("commission_plans"."plan"->'package_sale'->'calc'->>'kind') IN ('PCT','FIXED')
    ),
    false
  )),
  CONSTRAINT "commission_plans_pct_bounds_check" CHECK (NOT jsonb_path_exists("commission_plans"."plan", '$.**.calc ? (@.kind == "PCT" && (!exists(@.bps) || @.bps < 0 || @.bps > 10000))')),
  CONSTRAINT "commission_plans_threshold_kind_check" CHECK (NOT jsonb_path_exists("commission_plans"."plan", '$.**.from ? (!(@.kind == "AMOUNT" || @.kind == "SESSIONS" || @.kind == "SALARY_MULTIPLE"))'))
);
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_plans_tenant_id_tenants_id_fk'
      AND conrelid = 'public.commission_plans'::regclass
  ) THEN
    ALTER TABLE "commission_plans" ADD CONSTRAINT "commission_plans_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_plans_created_by_users_id_fk'
      AND conrelid = 'public.commission_plans'::regclass
  ) THEN
    ALTER TABLE "commission_plans" ADD CONSTRAINT "commission_plans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
-- The target of the composite foreign key of commission_plan_versions.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_plans_tenant_id_id_key' AND conrelid = 'public.commission_plans'::regclass
  ) THEN
    ALTER TABLE "commission_plans" ADD CONSTRAINT "commission_plans_tenant_id_id_key" UNIQUE("tenant_id","id");
  END IF;
END $$;
--> statement-breakpoint
-- The name of a plan is unique inside the company, so the list of the plans
-- never shows two plans a reader cannot tell apart.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_plans_tenant_id_name_key' AND conrelid = 'public.commission_plans'::regclass
  ) THEN
    ALTER TABLE "commission_plans" ADD CONSTRAINT "commission_plans_tenant_id_name_key" UNIQUE("tenant_id","name");
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_commission_plans_tenant_id" ON "commission_plans" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_commission_plans_tenant_active" ON "commission_plans" USING btree ("tenant_id","is_active");
--> statement-breakpoint
-- The versions of a plan: the assignment of a plan to a staff member from a
-- date, with the body of the plan frozen at the moment of the assignment.
--
-- The engine picks the version of a staff member by the business date of the
-- line, then by the newest creation, then by the greatest version; it never
-- sorts by the effective date to choose the winner.
CREATE TABLE IF NOT EXISTS "commission_plan_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "plan_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "version" integer NOT NULL,
  "effective_from" date NOT NULL,
  "whole_period" boolean DEFAULT false NOT NULL,
  "plan" jsonb NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "commission_plan_versions_version_check" CHECK ("commission_plan_versions"."version" >= 1),
  CONSTRAINT "commission_plan_versions_effective_from_check" CHECK ("commission_plan_versions"."effective_from" >= DATE '2000-01-01'),
  CONSTRAINT "commission_plan_versions_plan_object_check" CHECK (jsonb_typeof("commission_plan_versions"."plan") = 'object'),
  CONSTRAINT "commission_plan_versions_plan_parts_check" CHECK ("commission_plan_versions"."plan" ? 'base' AND "commission_plan_versions"."plan" ? 'tiers' AND "commission_plan_versions"."plan" ? 'package_sale' AND jsonb_typeof("commission_plan_versions"."plan"->'base') = 'object' AND jsonb_typeof("commission_plan_versions"."plan"->'tiers') = 'object' AND jsonb_typeof("commission_plan_versions"."plan"->'package_sale') = 'object'),
  CONSTRAINT "commission_plan_versions_tiers_shape_check" CHECK (COALESCE(
    ("commission_plan_versions"."plan"->'tiers'->>'enabled') IS DISTINCT FROM 'true'
    OR (
      ("commission_plan_versions"."plan"->'tiers'->>'mode') IN ('MARGINAL','WHOLE')
      AND ("commission_plan_versions"."plan"->'tiers'->>'accumulator') IN ('AMOUNT','SESSIONS')
      AND jsonb_typeof("commission_plan_versions"."plan"->'tiers'->'steps') = 'array'
      AND jsonb_array_length(CASE WHEN jsonb_typeof("commission_plan_versions"."plan"->'tiers'->'steps') = 'array' THEN "commission_plan_versions"."plan"->'tiers'->'steps' ELSE '[]'::jsonb END) > 0
    ),
    false
  )),
  CONSTRAINT "commission_plan_versions_whole_shape_check" CHECK (COALESCE(
    ("commission_plan_versions"."plan"->'tiers'->>'enabled') IS DISTINCT FROM 'true'
    OR (
      ("commission_plan_versions"."plan"->'tiers'->>'mode') IS DISTINCT FROM 'WHOLE'
      OR (
        ("commission_plan_versions"."plan"->'tiers'->>'accumulator') = 'AMOUNT'
        AND jsonb_array_length(CASE WHEN jsonb_typeof("commission_plan_versions"."plan"->'tiers'->'steps') = 'array' THEN "commission_plan_versions"."plan"->'tiers'->'steps' ELSE '[]'::jsonb END) = 1
        AND ("commission_plan_versions"."plan"->'tiers'->'steps'->0->'from'->>'kind') = 'AMOUNT'
        AND ("commission_plan_versions"."plan"->'tiers'->'steps'->0->'calc'->>'kind') = 'PCT'
        AND CASE
          WHEN jsonb_typeof("commission_plan_versions"."plan"->'tiers'->'steps'->0->'from'->'value') = 'number'
            THEN ("commission_plan_versions"."plan"->'tiers'->'steps'->0->'from'->>'value')::numeric = 0
          WHEN ("commission_plan_versions"."plan"->'tiers'->'steps'->0->'from'->>'value') ~ '^[0-9]+(\.[0-9]+)?$'
            THEN ("commission_plan_versions"."plan"->'tiers'->'steps'->0->'from'->>'value')::numeric = 0
          ELSE false
        END
      )
    ),
    false
  )),
  CONSTRAINT "commission_plan_versions_base_shape_check" CHECK (COALESCE(
    ("commission_plan_versions"."plan"->'base'->>'enabled') IS DISTINCT FROM 'true'
    OR (
      jsonb_typeof("commission_plan_versions"."plan"->'base'->'calc') = 'object'
      AND ("commission_plan_versions"."plan"->'base'->'calc'->>'kind') IN ('PCT','FIXED')
    ),
    false
  )),
  CONSTRAINT "commission_plan_versions_package_sale_shape_check" CHECK (COALESCE(
    ("commission_plan_versions"."plan"->'package_sale'->>'enabled') IS DISTINCT FROM 'true'
    OR (
      jsonb_typeof("commission_plan_versions"."plan"->'package_sale'->'calc') = 'object'
      AND ("commission_plan_versions"."plan"->'package_sale'->'calc'->>'kind') IN ('PCT','FIXED')
    ),
    false
  )),
  CONSTRAINT "commission_plan_versions_pct_bounds_check" CHECK (NOT jsonb_path_exists("commission_plan_versions"."plan", '$.**.calc ? (@.kind == "PCT" && (!exists(@.bps) || @.bps < 0 || @.bps > 10000))')),
  CONSTRAINT "commission_plan_versions_threshold_kind_check" CHECK (NOT jsonb_path_exists("commission_plan_versions"."plan", '$.**.from ? (!(@.kind == "AMOUNT" || @.kind == "SESSIONS" || @.kind == "SALARY_MULTIPLE"))'))
);
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_plan_versions_tenant_id_tenants_id_fk'
      AND conrelid = 'public.commission_plan_versions'::regclass
  ) THEN
    ALTER TABLE "commission_plan_versions" ADD CONSTRAINT "commission_plan_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
-- The plan and the version belong to the same company: the key is composite,
-- so a version can never name a plan of another company.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_plan_versions_plan_fk'
      AND conrelid = 'public.commission_plan_versions'::regclass
  ) THEN
    ALTER TABLE "commission_plan_versions" ADD CONSTRAINT "commission_plan_versions_plan_fk" FOREIGN KEY ("tenant_id","plan_id") REFERENCES "public"."commission_plans"("tenant_id","id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
-- The staff member is deactivated, never deleted, so the reference refuses the
-- delete.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_plan_versions_user_fk'
      AND conrelid = 'public.commission_plan_versions'::regclass
  ) THEN
    ALTER TABLE "commission_plan_versions" ADD CONSTRAINT "commission_plan_versions_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_plan_versions_created_by_users_id_fk'
      AND conrelid = 'public.commission_plan_versions'::regclass
  ) THEN
    ALTER TABLE "commission_plan_versions" ADD CONSTRAINT "commission_plan_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_plan_versions_tenant_id_id_key' AND conrelid = 'public.commission_plan_versions'::regclass
  ) THEN
    ALTER TABLE "commission_plan_versions" ADD CONSTRAINT "commission_plan_versions_tenant_id_id_key" UNIQUE("tenant_id","id");
  END IF;
END $$;
--> statement-breakpoint
-- The sequence of the versions of one staff member never repeats.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_plan_versions_tenant_id_user_id_version_key'
      AND conrelid = 'public.commission_plan_versions'::regclass
  ) THEN
    ALTER TABLE "commission_plan_versions" ADD CONSTRAINT "commission_plan_versions_tenant_id_user_id_version_key" UNIQUE("tenant_id","user_id","version");
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_commission_plan_versions_tenant_user" ON "commission_plan_versions" USING btree ("tenant_id","user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_commission_plan_versions_tenant_plan" ON "commission_plan_versions" USING btree ("tenant_id","plan_id");
--> statement-breakpoint
-- The override of one service for one staff member.
--
-- The override beats the plan of the staff member (owner decision, 2026-12-10,
-- choice P1). It is a history of inputs: a new row cancels the older row by the
-- order of the engine, and an old row is never edited.
--
-- The rule is one of four: FOLLOW_PLAN (the plan of the staff member prices
-- the line), ZERO (the line earns nothing), PCT (a percentage in basis points)
-- and FIXED (a fixed amount).
CREATE TABLE IF NOT EXISTS "commission_service_overrides" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "service_id" uuid NOT NULL,
  "rule_kind" varchar(20) NOT NULL,
  "rule_pct_bps" integer,
  "rule_fixed_amount" numeric(14,3),
  "effective_from" date NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "commission_service_overrides_rule_kind_check" CHECK ("commission_service_overrides"."rule_kind" IN ('FOLLOW_PLAN','ZERO','PCT','FIXED')),
  CONSTRAINT "commission_service_overrides_rule_pct_present_check" CHECK (("commission_service_overrides"."rule_kind" = 'PCT') = ("commission_service_overrides"."rule_pct_bps" IS NOT NULL)),
  CONSTRAINT "commission_service_overrides_rule_pct_bounds_check" CHECK ("commission_service_overrides"."rule_pct_bps" IS NULL OR "commission_service_overrides"."rule_pct_bps" BETWEEN 0 AND 10000),
  CONSTRAINT "commission_service_overrides_rule_fixed_present_check" CHECK (("commission_service_overrides"."rule_kind" = 'FIXED') = ("commission_service_overrides"."rule_fixed_amount" IS NOT NULL)),
  CONSTRAINT "commission_service_overrides_rule_fixed_nonnegative_check" CHECK ("commission_service_overrides"."rule_fixed_amount" IS NULL OR "commission_service_overrides"."rule_fixed_amount" >= 0),
  CONSTRAINT "commission_service_overrides_effective_from_check" CHECK ("commission_service_overrides"."effective_from" >= DATE '2000-01-01')
);
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_service_overrides_tenant_id_tenants_id_fk'
      AND conrelid = 'public.commission_service_overrides'::regclass
  ) THEN
    ALTER TABLE "commission_service_overrides" ADD CONSTRAINT "commission_service_overrides_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_service_overrides_user_fk'
      AND conrelid = 'public.commission_service_overrides'::regclass
  ) THEN
    ALTER TABLE "commission_service_overrides" ADD CONSTRAINT "commission_service_overrides_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
-- The service and the override belong to the same company.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_service_overrides_service_fk'
      AND conrelid = 'public.commission_service_overrides'::regclass
  ) THEN
    ALTER TABLE "commission_service_overrides" ADD CONSTRAINT "commission_service_overrides_service_fk" FOREIGN KEY ("tenant_id","service_id") REFERENCES "public"."items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_service_overrides_created_by_users_id_fk'
      AND conrelid = 'public.commission_service_overrides'::regclass
  ) THEN
    ALTER TABLE "commission_service_overrides" ADD CONSTRAINT "commission_service_overrides_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_service_overrides_tenant_id_id_key' AND conrelid = 'public.commission_service_overrides'::regclass
  ) THEN
    ALTER TABLE "commission_service_overrides" ADD CONSTRAINT "commission_service_overrides_tenant_id_id_key" UNIQUE("tenant_id","id");
  END IF;
END $$;
--> statement-breakpoint
-- One override per staff member, per service, per date: two rows with the same
-- date would leave the reader guessing which one is the current rule.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'commission_service_overrides_user_service_date_key'
      AND conrelid = 'public.commission_service_overrides'::regclass
  ) THEN
    ALTER TABLE "commission_service_overrides" ADD CONSTRAINT "commission_service_overrides_user_service_date_key" UNIQUE("tenant_id","user_id","service_id","effective_from");
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_commission_service_overrides_tenant_user_service" ON "commission_service_overrides" USING btree ("tenant_id","user_id","service_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_commission_service_overrides_tenant_service" ON "commission_service_overrides" USING btree ("tenant_id","service_id");
--> statement-breakpoint
-- The three tables are tenant data: the tenant session reads and writes its own
-- rows only (same shape as 0148).
ALTER TABLE "commission_plans" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "commission_plans" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "commission_plans";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "commission_plans" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
ALTER TABLE "commission_plan_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "commission_plan_versions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "commission_plan_versions";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "commission_plan_versions" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
ALTER TABLE "commission_service_overrides" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "commission_service_overrides" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "commission_service_overrides";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "commission_service_overrides" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
-- 0073 grants the default SELECT/INSERT/UPDATE/DELETE on every future table;
-- the writes are spelled out here. DELETE stays: a voided plan drops its
-- versions with it, and the rules of a company are removed with the company.
GRANT SELECT, INSERT, UPDATE, DELETE ON "commission_plans" TO app_user;
--> statement-breakpoint
REVOKE TRUNCATE, TRIGGER, REFERENCES ON "commission_plans" FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "commission_plan_versions" TO app_user;
--> statement-breakpoint
REVOKE TRUNCATE, TRIGGER, REFERENCES ON "commission_plan_versions" FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "commission_service_overrides" TO app_user;
--> statement-breakpoint
REVOKE TRUNCATE, TRIGGER, REFERENCES ON "commission_service_overrides" FROM app_user;
--> statement-breakpoint
-- A rule that is in effect is never edited.
--
-- A version of a plan and an override of a service are history: a period that
-- is already computed must not change under the reader. The trigger refuses the
-- update of a row whose effective date has arrived; a rule that is not in
-- effect yet may still be corrected. The way to change a rule that is in effect
-- is a new row with a later date.
--
-- DELETE is not blocked: the company delete path removes every rule of a
-- company in ONE statement, and the rows of a company are removed with it.
--
-- The function runs as the caller (SECURITY INVOKER) with a pinned
-- search_path, and it does not depend on the role that owns it.
CREATE OR REPLACE FUNCTION public.pospay_commission_rules_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $func$
BEGIN
  IF OLD."effective_from" <= CURRENT_DATE THEN
    RAISE EXCEPTION 'A commission rule that is in effect cannot be edited (effective_from %)', OLD."effective_from"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$func$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'commission_plan_versions_immutable_trigger'
      AND tgrelid = 'public.commission_plan_versions'::regclass
  ) THEN
    CREATE TRIGGER "commission_plan_versions_immutable_trigger"
      BEFORE UPDATE ON "commission_plan_versions"
      FOR EACH ROW EXECUTE FUNCTION public.pospay_commission_rules_immutable();
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'commission_service_overrides_immutable_trigger'
      AND tgrelid = 'public.commission_service_overrides'::regclass
  ) THEN
    CREATE TRIGGER "commission_service_overrides_immutable_trigger"
      BEFORE UPDATE ON "commission_service_overrides"
      FOR EACH ROW EXECUTE FUNCTION public.pospay_commission_rules_immutable();
  END IF;
END $$;
--> statement-breakpoint
-- A trigger function needs no EXECUTE privilege to fire: the privilege is
-- taken from PUBLIC and from the tenant role (the same rule as the other
-- privileged functions of 0138), so no tenant session can call the function
-- by itself.
REVOKE EXECUTE ON FUNCTION public.pospay_commission_rules_immutable() FROM PUBLIC, app_user;

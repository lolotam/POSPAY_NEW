-- Station 1.7 (docs/pospay/specs/station-1.7-activities-branches.md, section 2 and K1/K4):
-- the activity and branch hierarchy, the nullable branch links on warehouses and
-- POS profiles, and the one atomic backfill that gives every tenant a default
-- activity and a default branch.
--
-- The order matters (K1): the lock timeout comes first, then the two tables with
-- their constraints and indexes, then the branch links, then the isolation and the
-- grants, then the conflict checks that abort the migration before anything is
-- written, and only then the backfill. drizzle-kit runs the whole file in one
-- transaction, so an aborted check leaves nothing half applied.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
CREATE TABLE "activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_ar" text,
	"business_type" "business_type" NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activities_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "activities_tenant_id_name_key" UNIQUE("tenant_id","name")
);
--> statement-breakpoint
CREATE TABLE "branches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_ar" text,
	"code" varchar(20) NOT NULL,
	"address" text,
	"phone" text,
	"timezone" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branches_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "branches_tenant_id_code_key" UNIQUE("tenant_id","code")
);
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_tenant_id_activity_id_activities_tenant_id_id_fk" FOREIGN KEY ("tenant_id","activity_id") REFERENCES "public"."activities"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idx_activities_tenant_id" ON "activities" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "activities_one_default" ON "activities" USING btree ("tenant_id") WHERE "activities"."is_default";
--> statement-breakpoint
CREATE INDEX "idx_branches_tenant_id" ON "branches" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "idx_branches_activity_id" ON "branches" USING btree ("activity_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "branches_one_default" ON "branches" USING btree ("tenant_id") WHERE "branches"."is_default";
--> statement-breakpoint
ALTER TABLE "warehouses" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_tenant_id_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ADD CONSTRAINT "pos_profiles_tenant_id_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idx_warehouses_branch_id" ON "warehouses" USING btree ("branch_id");
--> statement-breakpoint
CREATE INDEX "idx_pos_profiles_branch_id" ON "pos_profiles" USING btree ("branch_id");
--> statement-breakpoint
-- The hierarchy is tenant data: the tenant session reads and writes its own rows
-- only (same shape as 0140).
ALTER TABLE "activities" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "activities" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "activities" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
ALTER TABLE "branches" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "branches" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "branches" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
-- K1/0073: 0073 grants the default SELECT/INSERT/UPDATE/DELETE on every future
-- table, so the writes are spelled out here and DELETE is taken back: a tenant
-- route deactivates a row, it never removes one.
GRANT SELECT, INSERT, UPDATE ON "activities", "branches" TO app_user;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON "activities", "branches" FROM app_user;
--> statement-breakpoint
-- K1/K4: the conflict checks. They run before the backfill and abort the whole
-- migration when the seed names are taken or a child link cannot be resolved, so
-- no tenant is left half linked. The message names the tenant and the rows.
DO $$
DECLARE
  v_conflicts text;
BEGIN
  -- The seed activity name is business_type::text; a non-default activity that
  -- already owns it cannot be renamed here, so it must be reviewed.
  SELECT string_agg(
           format('tenant %s (%s): activity %s named %s', t."id", t."name", a."id", a."name"),
           '; ' ORDER BY t."id", a."id")
  INTO v_conflicts
  FROM "tenants" t
  JOIN "activities" a ON a."tenant_id" = t."id" AND a."name" = t."business_type"::text
  WHERE a."is_default" = false;

  IF v_conflicts IS NOT NULL THEN
    RAISE EXCEPTION 'Station 1.7 backfill conflict: the seed activity name (business_type::text) is already used by a non-default activity: %', v_conflicts;
  END IF;

  -- The seed branch code is MAIN; a non-default branch that already owns it
  -- blocks the seed branch of its tenant.
  SELECT string_agg(
           format('tenant %s (%s): branch %s with code %s', t."id", t."name", b."id", b."code"),
           '; ' ORDER BY t."id", b."id")
  INTO v_conflicts
  FROM "tenants" t
  JOIN "branches" b ON b."tenant_id" = t."id" AND b."code" = 'MAIN'
  WHERE b."is_default" = false;

  IF v_conflicts IS NOT NULL THEN
    RAISE EXCEPTION 'Station 1.7 backfill conflict: the seed branch code MAIN is already used by a non-default branch: %', v_conflicts;
  END IF;

  -- An existing default that cannot be reused: inactive, empty, or a default
  -- branch hanging under an inactive activity.
  SELECT string_agg(problem, '; ' ORDER BY problem)
  INTO v_conflicts
  FROM (
    SELECT format('tenant %s (%s): default activity %s is inactive', t."id", t."name", a."id") AS problem
    FROM "tenants" t
    JOIN "activities" a ON a."tenant_id" = t."id"
    WHERE a."is_default" = true AND a."is_active" = false
    UNION ALL
    SELECT format('tenant %s (%s): default activity %s has an empty name', t."id", t."name", a."id")
    FROM "tenants" t
    JOIN "activities" a ON a."tenant_id" = t."id"
    WHERE a."is_default" = true AND btrim(a."name") = ''
    UNION ALL
    SELECT format('tenant %s (%s): default branch %s is inactive', t."id", t."name", b."id")
    FROM "tenants" t
    JOIN "branches" b ON b."tenant_id" = t."id"
    WHERE b."is_default" = true AND b."is_active" = false
    UNION ALL
    SELECT format('tenant %s (%s): default branch %s has an empty name or code', t."id", t."name", b."id")
    FROM "tenants" t
    JOIN "branches" b ON b."tenant_id" = t."id"
    WHERE b."is_default" = true AND (btrim(b."name") = '' OR btrim(b."code") = '')
    UNION ALL
    SELECT format('tenant %s (%s): default branch %s hangs under the inactive activity %s', t."id", t."name", b."id", a."id")
    FROM "tenants" t
    JOIN "branches" b ON b."tenant_id" = t."id"
    JOIN "activities" a ON a."id" = b."activity_id" AND a."tenant_id" = b."tenant_id"
    WHERE b."is_default" = true AND a."is_active" = false
  ) problems;

  IF v_conflicts IS NOT NULL THEN
    RAISE EXCEPTION 'Station 1.7 backfill conflict: an existing default activity or branch is invalid: %', v_conflicts;
  END IF;

  -- A POS profile whose warehouse belongs to another tenant has no tenant-matched
  -- warehouse to follow, so its branch cannot be resolved.
  SELECT string_agg(
           format('tenant %s (%s): profile %s points at warehouse %s of tenant %s',
                  p."tenant_id", t."name", p."id", w."id", w."tenant_id"),
           '; ' ORDER BY p."id")
  INTO v_conflicts
  FROM "pos_profiles" p
  JOIN "warehouses" w ON w."id" = p."warehouse_id"
  JOIN "tenants" t ON t."id" = p."tenant_id"
  WHERE w."tenant_id" <> p."tenant_id";

  IF v_conflicts IS NOT NULL THEN
    RAISE EXCEPTION 'Station 1.7 backfill conflict: a POS profile points at a warehouse of another tenant: %', v_conflicts;
  END IF;

  -- A profile that already sits on a branch must sit on the same branch as its
  -- warehouse; the warehouse is resolved first (K4), so a warehouse that is still
  -- unlinked would end up on the default branch and disagree with the profile.
  SELECT string_agg(
           format('tenant %s (%s): profile %s is on branch %s but its warehouse %s is on branch %s',
                  p."tenant_id", t."name", p."id", p."branch_id", w."id", coalesce(w."branch_id"::text, 'NULL')),
           '; ' ORDER BY p."id")
  INTO v_conflicts
  FROM "pos_profiles" p
  JOIN "warehouses" w ON w."id" = p."warehouse_id" AND w."tenant_id" = p."tenant_id"
  JOIN "tenants" t ON t."id" = p."tenant_id"
  WHERE p."branch_id" IS NOT NULL
    AND (w."branch_id" IS NULL OR w."branch_id" <> p."branch_id");

  IF v_conflicts IS NOT NULL THEN
    RAISE EXCEPTION 'Station 1.7 backfill conflict: a POS profile and its warehouse disagree on the branch: %', v_conflicts;
  END IF;
END $$;
--> statement-breakpoint
-- The backfill (K1/K4). Every tenant gets one active default activity and one
-- active default branch under it, then the warehouses are linked first and the
-- profiles second, so a profile follows its own warehouse before the tenant
-- default is used. Every statement filters on the tenant id explicitly (K6) and
-- only touches rows that are still unlinked, so a second pass changes nothing.
INSERT INTO "activities" ("tenant_id", "name", "business_type", "is_default", "is_active")
SELECT t."id", t."business_type"::text, t."business_type", true, true
FROM "tenants" t
WHERE NOT EXISTS (
  SELECT 1 FROM "activities" a WHERE a."tenant_id" = t."id" AND a."is_default" = true
);
--> statement-breakpoint
INSERT INTO "branches" ("tenant_id", "activity_id", "name", "code", "is_default", "is_active")
SELECT t."id", a."id", t."name", 'MAIN', true, true
FROM "tenants" t
JOIN "activities" a ON a."tenant_id" = t."id" AND a."is_default" = true
WHERE NOT EXISTS (
  SELECT 1 FROM "branches" b WHERE b."tenant_id" = t."id" AND b."is_default" = true
);
--> statement-breakpoint
UPDATE "warehouses" w
SET "branch_id" = b."id", "updated_at" = now()
FROM "branches" b
WHERE w."tenant_id" = b."tenant_id"
  AND b."is_default" = true
  AND w."branch_id" IS NULL;
--> statement-breakpoint
UPDATE "pos_profiles" p
SET "branch_id" = w."branch_id", "updated_at" = now()
FROM "warehouses" w
WHERE p."tenant_id" = w."tenant_id"
  AND w."id" = p."warehouse_id"
  AND w."branch_id" IS NOT NULL
  AND p."branch_id" IS NULL;
--> statement-breakpoint
UPDATE "pos_profiles" p
SET "branch_id" = b."id", "updated_at" = now()
FROM "branches" b
WHERE p."tenant_id" = b."tenant_id"
  AND b."is_default" = true
  AND p."branch_id" IS NULL;

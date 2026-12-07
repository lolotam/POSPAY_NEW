-- Station 1.9 (docs/pospay/specs/station-1.9-scoped-permissions.md, section 2 and the
-- revisions K1, K2, K3, K5, K12, K13): the branch scope of a person.
--
-- The file adds the scope of a person (users.access_mode and the grant table
-- user_scopes), the two SQL functions that read the branch scope of the running
-- transaction, the RESTRICTIVE policies that bind the five money tables to that
-- scope, and the counters of the shift numbers (K5).
--
-- The order matters: the key of users comes before the table that references it,
-- the functions come before the policies that call them, and the counters are
-- seeded last, so the first number a tenant gets is one above the highest number
-- it already has.
--
-- The lock timeout comes first: a busy table must fail fast instead of blocking the
-- whole migration. drizzle-kit runs the whole file in one transaction, so an aborted
-- statement leaves nothing half applied. Every statement is rerun-safe as well.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
-- The scope of a person (R1): 'company' sees the whole company, 'scoped' sees only
-- the branches of the grants. Every existing user stays a company user.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "access_mode" text NOT NULL DEFAULT 'company';
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_access_mode_check' AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE "users" ADD CONSTRAINT "users_access_mode_check"
      CHECK ("access_mode" IN ('company','scoped'));
  END IF;
END $$;
--> statement-breakpoint
-- K13: the key the composite foreign keys of user_scopes point at. The id is the
-- primary key, so (tenant_id, id) is unique and the key can never fail to be made.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_tenant_id_id_key' AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_id_key" UNIQUE("tenant_id","id");
  END IF;
END $$;
--> statement-breakpoint
-- The grants of a person (R2). One row per grant: an activity grant or a branch
-- grant, never both. The tenant is on both sides of every key, so a grant of another
-- tenant cannot be attached to a user of this tenant.
CREATE TABLE IF NOT EXISTS "user_scopes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"activity_id" uuid,
	"branch_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_scopes_one_target_check" CHECK (("activity_id" IS NULL) <> ("branch_id" IS NULL))
);
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_scopes_tenant_id_tenants_id_fk'
      AND conrelid = 'public.user_scopes'::regclass
  ) THEN
    ALTER TABLE "user_scopes" ADD CONSTRAINT "user_scopes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_scopes_tenant_id_user_id_users_tenant_id_id_fk'
      AND conrelid = 'public.user_scopes'::regclass
  ) THEN
    ALTER TABLE "user_scopes" ADD CONSTRAINT "user_scopes_tenant_id_user_id_users_tenant_id_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_scopes_tenant_id_activity_id_activities_tenant_id_id_fk'
      AND conrelid = 'public.user_scopes'::regclass
  ) THEN
    ALTER TABLE "user_scopes" ADD CONSTRAINT "user_scopes_tenant_id_activity_id_activities_tenant_id_id_fk" FOREIGN KEY ("tenant_id","activity_id") REFERENCES "public"."activities"("tenant_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_scopes_tenant_id_branch_id_branches_tenant_id_id_fk'
      AND conrelid = 'public.user_scopes'::regclass
  ) THEN
    ALTER TABLE "user_scopes" ADD CONSTRAINT "user_scopes_tenant_id_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
-- The same activity (or the same branch) is not granted twice to the same user.
-- NULLS NOT DISTINCT: an activity grant and a branch grant of the same user differ
-- in the two target columns, so they never collide.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_scopes_tenant_id_user_id_activity_id_branch_id_key'
      AND conrelid = 'public.user_scopes'::regclass
  ) THEN
    ALTER TABLE "user_scopes" ADD CONSTRAINT "user_scopes_tenant_id_user_id_activity_id_branch_id_key"
      UNIQUE NULLS NOT DISTINCT ("tenant_id","user_id","activity_id","branch_id");
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_user_scopes_tenant_user" ON "user_scopes" USING btree ("tenant_id","user_id");
--> statement-breakpoint
-- The grants are tenant data: the tenant session reads and writes its own rows
-- only (same shape as 0142).
ALTER TABLE "user_scopes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "user_scopes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "user_scopes";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "user_scopes" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
-- 0073 grants the default SELECT/INSERT/UPDATE/DELETE on every future table; the
-- writes are spelled out here. DELETE stays: narrowing a scope removes grant rows.
GRANT SELECT, INSERT, UPDATE, DELETE ON "user_scopes" TO app_user;
--> statement-breakpoint
REVOKE TRUNCATE, TRIGGER, REFERENCES ON "user_scopes" FROM app_user;
--> statement-breakpoint
-- K3: the branch scope of the running transaction. The scope travels in the
-- setting app.branch_ids: '*' for a company user and for the system, the csv of
-- the branch ids for a scoped user, and the empty string for a scope without
-- branches (which reads nothing).
--
-- The functions read the setting once. A malformed value raises, so the statement
-- fails instead of allowing a row it should not.
CREATE OR REPLACE FUNCTION public.pospay_branch_scope_all()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  WITH s AS (SELECT COALESCE(current_setting('app.branch_ids', true), '') AS v)
  SELECT s.v = '*' FROM s
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.pospay_branch_scope_ids()
RETURNS uuid[]
LANGUAGE sql
STABLE
AS $$
  WITH s AS (SELECT COALESCE(current_setting('app.branch_ids', true), '') AS v)
  SELECT CASE
    WHEN s.v = '' OR s.v = '*' THEN ARRAY[]::uuid[]
    ELSE string_to_array(s.v, ',')::uuid[]
  END
  FROM s
$$;
--> statement-breakpoint
-- Only the tenant role may read the scope of the transaction.
REVOKE EXECUTE ON FUNCTION public.pospay_branch_scope_all() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_branch_scope_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pospay_branch_scope_all() TO app_user;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pospay_branch_scope_ids() TO app_user;
--> statement-breakpoint
-- The five money tables carry a branch stamp. A RESTRICTIVE policy is ANDed with
-- the permissive tenant policy, so a row of another branch is invisible to a
-- scoped user and unwritable by them, and a company user (or the system) sees
-- every branch as before.
--> statement-breakpoint
DROP POLICY IF EXISTS "branch_scope_policy" ON "sales";
--> statement-breakpoint
CREATE POLICY "branch_scope_policy" ON "sales" AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
DROP POLICY IF EXISTS "branch_scope_policy" ON "payments";
--> statement-breakpoint
CREATE POLICY "branch_scope_policy" ON "payments" AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
DROP POLICY IF EXISTS "branch_scope_policy" ON "refunds";
--> statement-breakpoint
CREATE POLICY "branch_scope_policy" ON "refunds" AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
DROP POLICY IF EXISTS "branch_scope_policy" ON "pos_opening_entries";
--> statement-breakpoint
CREATE POLICY "branch_scope_policy" ON "pos_opening_entries" AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
DROP POLICY IF EXISTS "branch_scope_policy" ON "pos_closing_entries";
--> statement-breakpoint
CREATE POLICY "branch_scope_policy" ON "pos_closing_entries" AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
-- The read paths of the scope: the rows of a branch are read per branch and per
-- time, like the index of 0143.
CREATE INDEX IF NOT EXISTS "idx_refunds_tenant_branch_created" ON "refunds" USING btree ("tenant_id","branch_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pos_opening_entries_tenant_branch_created" ON "pos_opening_entries" USING btree ("tenant_id","branch_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pos_closing_entries_tenant_branch_created" ON "pos_closing_entries" USING btree ("tenant_id","branch_id","created_at");
--> statement-breakpoint
-- K5: the shift numbers move to the counters, because the old numbering counted
-- the rows the session can see, and a scoped session sees only its own branches.
-- The series keeps the number format of today: the prefix, the day and the number.
--
-- The counter starts where the existing numbers end, so the first new number of a
-- day is one above the highest number the tenant already has that day. The seed
-- runs over every day the tenant has numbers for, so a tenant that opens the
-- shift of a day that already has rows does not reuse a number.
INSERT INTO "document_counters" ("tenant_id", "series", "last_value")
SELECT e."tenant_id",
       'POS-' || substr(e."entry_number", 5, 8) AS "series",
       MAX(CAST(substr(e."entry_number", 14) AS bigint)) AS "last_value"
FROM "pos_opening_entries" e
WHERE e."entry_number" ~ '^POS-[0-9]{8}-[0-9]+$'
GROUP BY e."tenant_id", 'POS-' || substr(e."entry_number", 5, 8)
ON CONFLICT ("tenant_id", "series") DO UPDATE
SET "last_value" = GREATEST("document_counters"."last_value", EXCLUDED."last_value");
--> statement-breakpoint
INSERT INTO "document_counters" ("tenant_id", "series", "last_value")
SELECT e."tenant_id",
       'CLOSE-' || substr(e."entry_number", 7, 8) AS "series",
       MAX(CAST(substr(e."entry_number", 16) AS bigint)) AS "last_value"
FROM "pos_closing_entries" e
WHERE e."entry_number" ~ '^CLOSE-[0-9]{8}-[0-9]+$'
GROUP BY e."tenant_id", 'CLOSE-' || substr(e."entry_number", 7, 8)
ON CONFLICT ("tenant_id", "series") DO UPDATE
SET "last_value" = GREATEST("document_counters"."last_value", EXCLUDED."last_value");

-- Migration 0121: Close schema.ts drift that only shows on a freshly migrated database
--
-- A replay of every migration into an empty PostgreSQL, compared column by column
-- with src/lib/db/schema.ts, found two objects the app uses but no migration creates
-- on a fresh database:
--
--   1. saved_reports: defined in schema.ts and used by /api/saved-reports, but never
--      created by any migration. 0099 lists it for RLS and now skips it when absent.
--   2. insurance_estimate_attachments.file_hash: added only by 0008, whose CREATE TABLE
--      is skipped on a fresh database because 0005 already created the table.
--
-- Every statement is idempotent, so databases that already have these objects
-- (created out of band) are unaffected.

CREATE TABLE IF NOT EXISTS "saved_reports" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "name" varchar(100) NOT NULL,
  "report_type" varchar(50) NOT NULL,
  "filters" jsonb NOT NULL,
  "columns" jsonb,
  "created_by" uuid,
  "is_public" boolean DEFAULT false NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'saved_reports_tenant_id_tenants_id_fk') THEN
    ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_tenant_id_tenants_id_fk"
      FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'saved_reports_created_by_users_id_fk') THEN
    ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_created_by_users_id_fk"
      FOREIGN KEY ("created_by") REFERENCES "public"."users"("id");
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "saved_reports" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "saved_reports";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "saved_reports" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "saved_reports" TO app_user;
--> statement-breakpoint
ALTER TABLE "insurance_estimate_attachments" ADD COLUMN IF NOT EXISTS "file_hash" varchar(64);

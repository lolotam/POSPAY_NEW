-- Shared rows (tenant_id IS NULL) on these five tables are the global system defaults.
-- The old tenant_isolation_policy let any tenant session INSERT/UPDATE/DELETE them
-- (USING and WITH CHECK both accepted tenant_id IS NULL), so one tenant could edit or
-- delete defaults seen by every other tenant.
-- New shape: tenants read shared rows and read/write only their own rows; shared rows are
-- written only by the privileged seed (scripts/seed-system-defaults.ts), which bypasses RLS.
DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname, tablename
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'vehicle_types',
        'inspection_templates',
        'inspection_categories',
        'inspection_checklist_items',
        'vehicle_type_diagram_views'
      )
  LOOP
    EXECUTE format('DROP POLICY %I ON %I', pol.policyname, pol.tablename);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE "vehicle_types" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "vehicle_types" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON vehicle_types
  FOR ALL USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
CREATE POLICY shared_rows_read_policy ON vehicle_types
  FOR SELECT USING (tenant_id IS NULL);
--> statement-breakpoint
ALTER TABLE "inspection_templates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inspection_templates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON inspection_templates
  FOR ALL USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
CREATE POLICY shared_rows_read_policy ON inspection_templates
  FOR SELECT USING (tenant_id IS NULL);
--> statement-breakpoint
ALTER TABLE "inspection_categories" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inspection_categories" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON inspection_categories
  FOR ALL USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
CREATE POLICY shared_rows_read_policy ON inspection_categories
  FOR SELECT USING (tenant_id IS NULL);
--> statement-breakpoint
ALTER TABLE "inspection_checklist_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inspection_checklist_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON inspection_checklist_items
  FOR ALL USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
CREATE POLICY shared_rows_read_policy ON inspection_checklist_items
  FOR SELECT USING (tenant_id IS NULL);
--> statement-breakpoint
ALTER TABLE "vehicle_type_diagram_views" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "vehicle_type_diagram_views" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON vehicle_type_diagram_views
  FOR ALL USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
CREATE POLICY shared_rows_read_policy ON vehicle_type_diagram_views
  FOR SELECT USING (tenant_id IS NULL);

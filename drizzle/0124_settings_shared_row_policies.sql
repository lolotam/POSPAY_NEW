-- Shared rows (tenant_id IS NULL) in settings are global defaults visible to every tenant.
-- The old tenant_isolation_policy let any tenant session INSERT/UPDATE/DELETE them
-- (USING and WITH CHECK both accepted tenant_id IS NULL), so one tenant could edit or
-- delete defaults seen by every other tenant.
-- New shape: tenants read shared rows and read/write only their own rows; shared rows are
-- written only by privileged code that bypasses RLS.
DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname, tablename
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'settings'
  LOOP
    EXECUTE format('DROP POLICY %I ON %I', pol.policyname, pol.tablename);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE "settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON settings
  FOR ALL USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
CREATE POLICY shared_rows_read_policy ON settings
  FOR SELECT USING (tenant_id IS NULL);

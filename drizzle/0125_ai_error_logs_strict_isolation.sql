-- ai_error_logs: strict tenant isolation.
-- The old tenant_isolation_policy (0058) let every tenant session SELECT/INSERT/UPDATE/DELETE
-- rows with tenant_id IS NULL, i.e. system error logs (stack traces, anonymous client errors).
-- New shape: a tenant session sees and writes only its own rows. System rows (tenant_id IS NULL)
-- are read and written only by privileged code that bypasses RLS (sys-control routes, raw db,
-- withoutTenant). There is no shared_rows_read_policy on this table.
DROP POLICY IF EXISTS tenant_isolation_policy ON ai_error_logs;
--> statement-breakpoint
DROP POLICY IF EXISTS shared_rows_read_policy ON ai_error_logs;
--> statement-breakpoint
ALTER TABLE "ai_error_logs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ai_error_logs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON ai_error_logs
  FOR ALL
  USING (
    NULLIF(current_setting('app.tenant_id', true), '') IS NOT NULL
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    NULLIF(current_setting('app.tenant_id', true), '') IS NOT NULL
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

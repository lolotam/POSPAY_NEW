-- Finding SC3: platform-admin session tokens and tenant access to platform-admin tables.
-- (1) admin_sessions.session_token held the raw admin cookie value, so anyone who could read the table
-- (DB backup, the app_user role, SQL injection in tenant code) could replay a super-admin session.
-- The application now stores sha256(token) hex and looks sessions up by that hash. Existing rows hold
-- raw tokens that no longer match, so they are deleted: every super admin signs in once more.
-- (2) 0073_rls_app_role.sql granted app_user full DML on ALL tables, including the platform-admin tables.
-- Tenant code (withTenant) never needs them; admin code uses the login role (db), not app_user.
-- RLS, policies, default privileges and every other table are not touched here.
DELETE FROM "admin_sessions";
--> statement-breakpoint
REVOKE ALL ON TABLE "admin_sessions", "admin_audit_logs", "admin_rate_limits", "super_admins" FROM app_user;

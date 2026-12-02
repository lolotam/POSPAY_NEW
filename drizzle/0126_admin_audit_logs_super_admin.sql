-- admin_audit_logs: the actor is a super admin, not an account (finding SC1).
-- account_id had a FK to accounts(id), but every writer (logAdminAction) passes session.superAdminId,
-- a super_admins.id. Every insert violated the FK, audit.ts swallowed the error, and the platform-admin
-- audit trail was never written. admin_sessions made the same move in 0013.
-- The old FK could not be satisfied by any caller, so the table holds no rows. If a database does hold
-- rows with an account_id, the new FK fails loudly instead of silently deleting audit records.
-- There was no index on account_id. RLS and grants are not touched here.
ALTER TABLE "admin_audit_logs" DROP CONSTRAINT "admin_audit_logs_account_id_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "admin_audit_logs" RENAME COLUMN "account_id" TO "super_admin_id";
--> statement-breakpoint
ALTER TABLE "admin_audit_logs" ADD CONSTRAINT "admin_audit_logs_super_admin_id_super_admins_id_fk" FOREIGN KEY ("super_admin_id") REFERENCES "public"."super_admins"("id") ON DELETE no action ON UPDATE no action;

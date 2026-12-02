-- Finding SC8: admin rate-limit buckets were keyed on (client IP, endpoint) and checked before the session,
-- so anyone behind the same IP as an admin (office NAT, shared proxy) could use up the quota and lock the
-- admin out. Buckets are now keyed per email+IP at login and per super admin after login, so the column
-- holds a caller-built key ("login:<sha256 of email>:<ip>" or "admin:<id>") instead of an IP address.
-- Existing rows are IP-keyed and transient (windows are minutes to an hour), so they are dropped.
DELETE FROM "admin_rate_limits";
--> statement-breakpoint
ALTER TABLE "admin_rate_limits" RENAME COLUMN "ip_address" TO "bucket_key";
--> statement-breakpoint
ALTER TABLE "admin_rate_limits" ALTER COLUMN "bucket_key" TYPE varchar(255);

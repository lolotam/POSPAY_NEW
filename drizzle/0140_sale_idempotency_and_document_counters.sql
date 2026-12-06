-- Station 1.10 (docs/pospay/specs/station-1.10-idempotency.md, section 2): the idempotency key
-- store and the per-tenant document counters, plus the unique index that makes an invoice
-- number unique inside its tenant.
--
-- The order matters (K11): the lock timeout comes first, then the tables with their
-- constraints and index, then the isolation and the grants, then the two checks that must
-- abort the migration before anything is seeded, then the seeding of the counters, and only
-- then the unique index.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"tenant_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"key" uuid NOT NULL,
	"membership_id" uuid,
	"user_id" uuid NOT NULL,
	"route_resources" jsonb DEFAULT '{}' NOT NULL,
	"branch_id" uuid,
	"request_hash" text NOT NULL,
	"status" text NOT NULL,
	"response_status" integer,
	"response_body" jsonb,
	"resource_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY("tenant_id","scope","key"),
	CONSTRAINT "idempotency_keys_request_hash_check" CHECK ("idempotency_keys"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "idempotency_keys_status_check" CHECK ("idempotency_keys"."status" IN ('in_progress','done')),
	CONSTRAINT "idempotency_keys_status_response_check" CHECK (("idempotency_keys"."status" = 'in_progress' AND "idempotency_keys"."response_status" IS NULL AND "idempotency_keys"."response_body" IS NULL) OR ("idempotency_keys"."status" = 'done' AND "idempotency_keys"."response_status" IS NOT NULL AND "idempotency_keys"."response_status" BETWEEN 200 AND 299 AND "idempotency_keys"."response_body" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "document_counters" (
	"tenant_id" uuid NOT NULL,
	"series" text NOT NULL,
	"last_value" bigint NOT NULL,
	CONSTRAINT "document_counters_pkey" PRIMARY KEY("tenant_id","series"),
	CONSTRAINT "document_counters_last_value_non_negative" CHECK ("document_counters"."last_value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "document_counters" ADD CONSTRAINT "document_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idempotency_keys_created_at_idx" ON "idempotency_keys" USING btree ("created_at");
--> statement-breakpoint
-- The counters and the key rows are tenant data: the tenant session reads and writes its own
-- rows only (same shape as 0121 and 0099).
ALTER TABLE "idempotency_keys" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "idempotency_keys" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "idempotency_keys" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
ALTER TABLE "document_counters" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "document_counters" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "document_counters" FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
-- K12: the tenant role keeps the reads and the writes the routes need. 0073 grants the
-- default SELECT/INSERT/UPDATE/DELETE on every future table, so the writes are spelled out
-- here and DELETE is taken back: no tenant route deletes a key row or a counter (the purge of
-- the idempotency rows runs on the privileged path).
GRANT SELECT, INSERT, UPDATE ON "idempotency_keys", "document_counters" TO app_user;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON "idempotency_keys", "document_counters" FROM app_user;
--> statement-breakpoint
-- K11: the unique index cannot be created while a tenant has the same invoice number twice.
-- The numbers are not renumbered here: the receipts already reference them. The query that
-- finds the duplicates is in the message.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "sales"
    GROUP BY "tenant_id", "invoice_no"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate (tenant_id, invoice_no) in sales: the unique index sales_tenant_invoice_no_uidx cannot be created. Find them with: SELECT tenant_id, invoice_no, COUNT(*) FROM sales GROUP BY tenant_id, invoice_no HAVING COUNT(*) > 1;';
  END IF;
END $$;
--> statement-breakpoint
-- K11: the counter holds a bigint, so a number with more than 18 digits does not fit. Such a
-- number cannot be produced by the counter, so the migration stops before the counters are
-- seeded and before the unique index exists.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "sales"
    WHERE "invoice_no" ~ '^(INV|RTN|VS)-[0-9]+$'
      AND length(split_part("invoice_no", '-', 2)) > 18
  ) THEN
    RAISE EXCEPTION 'An invoice number has more than 18 digits, which the counter cannot hold. Find them with: SELECT tenant_id, invoice_no FROM sales WHERE invoice_no ~ ''^(INV|RTN|VS)-[0-9]+$'' AND length(split_part(invoice_no, ''-'', 2)) > 18;';
  END IF;
END $$;
--> statement-breakpoint
-- The counters start where the existing numbers end, so the first new number is one above the
-- highest number the tenant already has. The series is the prefix (INV, RTN, VS).
INSERT INTO "document_counters" ("tenant_id", "series", "last_value")
SELECT s."tenant_id",
       split_part(s."invoice_no", '-', 1) AS "series",
       MAX(split_part(s."invoice_no", '-', 2)::bigint) AS "last_value"
FROM "sales" s
WHERE s."invoice_no" ~ '^(INV|RTN|VS)-[0-9]+$'
GROUP BY s."tenant_id", split_part(s."invoice_no", '-', 1)
ON CONFLICT ("tenant_id", "series") DO UPDATE
SET "last_value" = GREATEST("document_counters"."last_value", EXCLUDED."last_value");
--> statement-breakpoint
-- The counter allocates the number, this index keeps it: one invoice number per tenant.
CREATE UNIQUE INDEX "sales_tenant_invoice_no_uidx" ON "sales" USING btree ("tenant_id","invoice_no");

-- Station 1.9b part iii (docs/pospay/specs/station-1.9b-scoped-reads.md, section 6):
-- branch RLS on eight operational tables, document counter seeds for the seven
-- series moving off MAX(), and supporting (tenant_id, branch_id) indexes.
--
-- Order (section 6.3):
-- 1. Counter seeds run first as the privileged login (sees every branch).
-- 2. RESTRICTIVE branch_scope_policy on the eight tables.
-- 3. Indexes on (tenant_id, branch_id) (and from_branch_id / to_branch_id on stock_transfers).
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
-- B26: seed document_counters above the highest existing number per tenant
-- (and per day/year where the series has one) before branch RLS takes effect.
INSERT INTO "document_counters" ("tenant_id", "series", "last_value")
SELECT w."tenant_id",
       'WO' AS "series",
       MAX(CAST(substr(w."order_no", 4) AS bigint)) AS "last_value"
FROM "work_orders" w
WHERE w."order_no" ~ '^WO-[0-9]{1,18}$'
GROUP BY w."tenant_id"
ON CONFLICT ("tenant_id", "series") DO UPDATE
SET "last_value" = GREATEST("document_counters"."last_value", EXCLUDED."last_value");
--> statement-breakpoint
INSERT INTO "document_counters" ("tenant_id", "series", "last_value")
SELECT p."tenant_id",
       'PO-' || substr(p."order_no", 4, 8) AS "series",
       MAX(CAST(substr(p."order_no", 13) AS bigint)) AS "last_value"
FROM "purchase_orders" p
WHERE p."order_no" ~ '^PO-[0-9]{8}-[0-9]{1,18}$'
GROUP BY p."tenant_id", 'PO-' || substr(p."order_no", 4, 8)
ON CONFLICT ("tenant_id", "series") DO UPDATE
SET "last_value" = GREATEST("document_counters"."last_value", EXCLUDED."last_value");
--> statement-breakpoint
INSERT INTO "document_counters" ("tenant_id", "series", "last_value")
SELECT p."tenant_id",
       'PI-' || substr(p."purchase_no", 4, 8) AS "series",
       MAX(CAST(substr(p."purchase_no", 13) AS bigint)) AS "last_value"
FROM "purchases" p
WHERE p."purchase_no" ~ '^PI-[0-9]{8}-[0-9]{1,18}$'
GROUP BY p."tenant_id", 'PI-' || substr(p."purchase_no", 4, 8)
ON CONFLICT ("tenant_id", "series") DO UPDATE
SET "last_value" = GREATEST("document_counters"."last_value", EXCLUDED."last_value");
--> statement-breakpoint
INSERT INTO "document_counters" ("tenant_id", "series", "last_value")
SELECT p."tenant_id",
       'PR-' || substr(p."purchase_no", 4, 8) AS "series",
       MAX(CAST(substr(p."purchase_no", 13) AS bigint)) AS "last_value"
FROM "purchases" p
WHERE p."purchase_no" ~ '^PR-[0-9]{8}-[0-9]{1,18}$'
GROUP BY p."tenant_id", 'PR-' || substr(p."purchase_no", 4, 8)
ON CONFLICT ("tenant_id", "series") DO UPDATE
SET "last_value" = GREATEST("document_counters"."last_value", EXCLUDED."last_value");
--> statement-breakpoint
INSERT INTO "document_counters" ("tenant_id", "series", "last_value")
SELECT h."tenant_id",
       'HOLD' AS "series",
       MAX(CAST(substr(h."hold_number", 6) AS bigint)) AS "last_value"
FROM "held_sales" h
WHERE h."hold_number" ~ '^HOLD-[0-9]{1,18}$'
GROUP BY h."tenant_id"
ON CONFLICT ("tenant_id", "series") DO UPDATE
SET "last_value" = GREATEST("document_counters"."last_value", EXCLUDED."last_value");
--> statement-breakpoint
INSERT INTO "document_counters" ("tenant_id", "series", "last_value")
SELECT r."tenant_id",
       'RO' AS "series",
       MAX(CAST(substr(r."order_no", 4) AS bigint)) AS "last_value"
FROM "restaurant_orders" r
WHERE r."order_no" ~ '^RO-[0-9]{1,18}$'
GROUP BY r."tenant_id"
ON CONFLICT ("tenant_id", "series") DO UPDATE
SET "last_value" = GREATEST("document_counters"."last_value", EXCLUDED."last_value");
--> statement-breakpoint
INSERT INTO "document_counters" ("tenant_id", "series", "last_value")
SELECT t."tenant_id",
       'ST' || substr(t."transfer_no", 3, 4) AS "series",
       MAX(CAST(substr(t."transfer_no", 7) AS bigint)) AS "last_value"
FROM "stock_transfers" t
WHERE t."transfer_no" ~ '^ST[0-9]{4}[0-9]{1,18}$'
GROUP BY t."tenant_id", 'ST' || substr(t."transfer_no", 3, 4)
ON CONFLICT ("tenant_id", "series") DO UPDATE
SET "last_value" = GREATEST("document_counters"."last_value", EXCLUDED."last_value");
--> statement-breakpoint
-- RESTRICTIVE branch_scope_policy on the seven single-branch operational tables
-- and either-end policy on stock_transfers (OD-1, section 6.2-6.3).
DROP POLICY IF EXISTS "branch_scope_policy" ON "held_sales";
--> statement-breakpoint
CREATE POLICY "branch_scope_policy" ON "held_sales" AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
DROP POLICY IF EXISTS "branch_scope_policy" ON "restaurant_orders";
--> statement-breakpoint
CREATE POLICY "branch_scope_policy" ON "restaurant_orders" AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
DROP POLICY IF EXISTS "branch_scope_policy" ON "work_orders";
--> statement-breakpoint
CREATE POLICY "branch_scope_policy" ON "work_orders" AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
DROP POLICY IF EXISTS "branch_scope_policy" ON "appointments";
--> statement-breakpoint
CREATE POLICY "branch_scope_policy" ON "appointments" AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
DROP POLICY IF EXISTS "branch_scope_policy" ON "purchases";
--> statement-breakpoint
CREATE POLICY "branch_scope_policy" ON "purchases" AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
DROP POLICY IF EXISTS "branch_scope_policy" ON "purchase_orders";
--> statement-breakpoint
CREATE POLICY "branch_scope_policy" ON "purchase_orders" AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
DROP POLICY IF EXISTS "branch_scope_policy" ON "day_end_sessions";
--> statement-breakpoint
CREATE POLICY "branch_scope_policy" ON "day_end_sessions" AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
DROP POLICY IF EXISTS "branch_scope_policy" ON "stock_transfers";
--> statement-breakpoint
CREATE POLICY "branch_scope_policy" ON "stock_transfers" AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR from_branch_id = ANY (pospay_branch_scope_ids()) OR to_branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR from_branch_id = ANY (pospay_branch_scope_ids()) OR to_branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
-- Supporting branch indexes for the operational RLS policies.
CREATE INDEX IF NOT EXISTS "idx_held_sales_tenant_branch" ON "held_sales" USING btree ("tenant_id","branch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_restaurant_orders_tenant_branch" ON "restaurant_orders" USING btree ("tenant_id","branch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_work_orders_tenant_branch" ON "work_orders" USING btree ("tenant_id","branch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_appointments_tenant_branch" ON "appointments" USING btree ("tenant_id","branch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_purchases_tenant_branch" ON "purchases" USING btree ("tenant_id","branch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_purchase_orders_tenant_branch" ON "purchase_orders" USING btree ("tenant_id","branch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_day_end_sessions_tenant_branch" ON "day_end_sessions" USING btree ("tenant_id","branch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stock_transfers_tenant_from_branch" ON "stock_transfers" USING btree ("tenant_id","from_branch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stock_transfers_tenant_to_branch" ON "stock_transfers" USING btree ("tenant_id","to_branch_id");

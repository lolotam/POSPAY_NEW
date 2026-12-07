-- Station 1.8 (docs/pospay/specs/station-1.8-branch-operations.md, section 2 and the
-- revisions K1/K6): the expansion release A of the branch operations.
--
-- This file only adds the branch stamp of every operational table, the two
-- ends of a transfer, and the keys the contract step will need. It fills
-- nothing: the backfill belongs to scripts/verify-branch-links.ts (K3) and the
-- NOT NULL stamps and the parent keys belong to the contract migration (B),
-- which refuses to run while a stamp is still missing.
--
-- Every column is nullable on purpose. The columns are new and empty, so the
-- foreign keys need no NOT VALID: a NULL stamp passes the check.
--
-- Every stamp is a (tenant_id, branch) pair that points at the branch of the
-- same tenant (branches_tenant_id_id_key of 0142). The tenant is on both
-- sides of every key, so a stamp of another tenant can never be stored.
--
-- The lock timeout comes first: a table that is busy must fail fast instead of
-- blocking the whole migration. drizzle-kit runs the whole file in one
-- transaction, so an aborted statement leaves nothing half applied.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
ALTER TABLE "pos_opening_entries" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "pos_closing_entries" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "original_branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "held_sales" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "held_sales" ADD COLUMN "pos_opening_entry_id" uuid;
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "day_end_sessions" ADD COLUMN "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD COLUMN "from_branch_id" uuid;
--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD COLUMN "to_branch_id" uuid;
--> statement-breakpoint
-- The branch keys of the stamps. The parent triples (payments/refunds on a
-- sale, closings on an opening, sales/holds on an opening) and the NOT NULL
-- stamps are NOT here: they belong to the contract step, which checks that
-- every stamp is filled first.
ALTER TABLE "sales" ADD CONSTRAINT "sales_tenant_id_id_key" UNIQUE("tenant_id","id");
--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_tenant_id_branch_id_id_key" UNIQUE("tenant_id","branch_id","id");
--> statement-breakpoint
ALTER TABLE "pos_opening_entries" ADD CONSTRAINT "pos_opening_entries_tenant_id_branch_id_id_key" UNIQUE("tenant_id","branch_id","id");
--> statement-breakpoint
ALTER TABLE "pos_opening_entries" ADD CONSTRAINT "pos_opening_entries_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "pos_closing_entries" ADD CONSTRAINT "pos_closing_entries_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_original_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","original_branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "held_sales" ADD CONSTRAINT "held_sales_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD CONSTRAINT "restaurant_orders_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "day_end_sessions" ADD CONSTRAINT "day_end_sessions_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_from_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","from_branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_to_branch_id_branches_tenant_id_id_fk" FOREIGN KEY ("tenant_id","to_branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- The read paths of the branch filter of station 1.8: a sale, a stock
-- movement and a payment are read per branch and per time, a transfer is read
-- per end.
CREATE INDEX "idx_sales_tenant_branch_created" ON "sales" USING btree ("tenant_id","branch_id","created_at");
--> statement-breakpoint
CREATE INDEX "idx_stock_movements_tenant_branch_created" ON "stock_movements" USING btree ("tenant_id","branch_id","created_at");
--> statement-breakpoint
CREATE INDEX "idx_payments_tenant_branch_created" ON "payments" USING btree ("tenant_id","branch_id","created_at");
--> statement-breakpoint
CREATE INDEX "idx_stock_transfers_tenant_from_branch_created" ON "stock_transfers" USING btree ("tenant_id","from_branch_id","created_at");
--> statement-breakpoint
CREATE INDEX "idx_stock_transfers_tenant_to_branch_created" ON "stock_transfers" USING btree ("tenant_id","to_branch_id","created_at");


-- ===========================================================================
-- Station 1.8, dispatch 5: the contract of the branch operations.
--
-- K8 of the spec: one release, ONE migration, ONE transaction. The part
-- above added the columns; this part fills them, refuses to continue when
-- the data contradicts itself, adds the parent keys and makes every
-- required stamp NOT NULL. drizzle-kit runs the whole file in one
-- transaction, so a raised conflict rolls back everything.
--
-- The order of the backfill is the order of K3: the resources first, then
-- the shifts, then the source documents, then the sales and the holds, and
-- last the children (the closings, the payments, the refunds, the transfer
-- ends and the stock movements). Every statement fills only the NULL
-- stamps and never overwrites a stamp that is already there.
--
-- Every statement matches the tenant on both sides, so a row of another
-- tenant is a missing row and never a silent NULL.
--
-- The default branch is the answer of the last resort: it is the ACTIVE
-- default branch of the tenant under an ACTIVE activity, and it is used
-- only where the section 2 of the spec allows it.
--
-- Every named link is resolved BEFORE the default branch is used. A link
-- that points at no r-- ---------------------------------------------------------------------------
-- 1. The resources: a stock location and a register.
-- ---------------------------------------------------------------------------

-- The default branch of a tenant is its ACTIVE default branch under an
-- ACTIVE activity (section 2 of the spec). A tenant whose default branch is
-- inactive, or whose default activity is inactive, has NO default: its rows
-- keep a NULL stamp and the preflight reports NO_ACTIVE_DEFAULT instead of
-- guessing a site.
--
-- A stock location without a branch goes to that default branch. A tenant
-- without a qualifying default keeps the NULL and is reported.
UPDATE "warehouses" w
   SET "branch_id" = (SELECT b."id"
                        FROM "branches" b
                        JOIN "activities" act
                          ON act."tenant_id" = b."tenant_id"
                         AND act."id" = b."activity_id"
                       WHERE b."tenant_id" = w."tenant_id"
                         AND b."is_default" = true
                         AND b."is_active" = true
                         AND act."is_active" = true)
 WHERE w."branch_id" IS NULL
   AND EXISTS (SELECT 1
                 FROM "branches" b
                 JOIN "activities" act
                   ON act."tenant_id" = b."tenant_id"
                  AND act."id" = b."activity_id"
                WHERE b."tenant_id" = w."tenant_id"
                  AND b."is_default" = true
                  AND b."is_active" = true
                  AND act."is_active" = true);
--> statement-breakpoint

-- The default branch of every tenant, resolved once. Every fallback below
-- reads this view, so the active rule above is applied everywhere and in one
-- place.
DROP VIEW IF EXISTS branch_default_0143;
--> statement-breakpoint
CREATE TEMP VIEW branch_default_0143 AS
SELECT b."tenant_id" AS tenant_id,
       b."id" AS branch_id
  FROM "branches" b
  JOIN "activities" act
    ON act."tenant_id" = b."tenant_id"
   AND act."id" = b."activity_id"
 WHERE b."is_default" = true
   AND b."is_active" = true
   AND act."is_active" = true;
--> statement-breakpoint

-- A register follows its own stock location. A register without a stock
-- location goes to the default branch of its tenant. A register that names a
-- stock location of another tenant (or a location that does not exist) keeps
-- a NULL stamp: the preflight names it (FOREIGN_OR_DANGLING_LINK) instead of
-- the migration guessing a site.
WITH target AS (
  SELECT p."id" AS id,
         p."tenant_id" AS tenant_id,
         CASE
           WHEN p."warehouse_id" IS NOT NULL
             THEN (SELECT w."branch_id"
                     FROM "warehouses" w
                    WHERE w."tenant_id" = p."tenant_id"
                      AND w."id" = p."warehouse_id")
           ELSE (SELECT d."branch_id"
                   FROM branch_default_0143 d
                  WHERE d."tenant_id" = p."tenant_id")
         END AS branch_id
    FROM "pos_profiles" p
   WHERE p."branch_id" IS NULL
     AND (p."warehouse_id" IS NULL
          OR EXISTS (SELECT 1
                       FROM "warehouses" w
                      WHERE w."tenant_id" = p."tenant_id"
                        AND w."id" = p."warehouse_id"))
)
UPDATE "pos_profiles" p
   SET "branch_id" = t."branch_id"
  FROM target t
 WHERE p."id" = t."id"
   AND p."tenant_id" = t."tenant_id"
   AND t."branch_id" IS NOT NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. The shifts.
-- ---------------------------------------------------------------------------

-- A shift takes the branch of its register. Its own stock location is the
-- second, independent evidence: a register and a stock location that sit on
-- different branches are a contradiction, and the preflight names it. A shift
-- whose register or whose stock location does not exist in this tenant keeps
-- a NULL stamp and is reported.
WITH target AS (
  SELECT o."id" AS id,
         o."tenant_id" AS tenant_id,
         COALESCE(
           (SELECT p."branch_id"
              FROM "pos_profiles" p
             WHERE p."tenant_id" = o."tenant_id"
               AND p."id" = o."pos_profile_id"),
           (SELECT w."branch_id"
              FROM "warehouses" w
             WHERE w."tenant_id" = o."tenant_id"
               AND w."id" = o."warehouse_id")
         ) AS branch_id
    FROM "pos_opening_entries" o
   WHERE o."branch_id" IS NULL
     AND EXISTS (SELECT 1
                   FROM "pos_profiles" p
                  WHERE p."tenant_id" = o."tenant_id"
                    AND p."id" = o."pos_profile_id")
     AND EXISTS (SELECT 1
                   FROM "warehouses" w
                  WHERE w."tenant_id" = o."tenant_id"
                    AND w."id" = o."warehouse_id")
)
UPDATE "pos_opening_entries" o
   SET "branch_id" = t."branch_id"
  FROM target t
 WHERE o."id" = t."id"
   AND o."tenant_id" = t."tenant_id"
   AND t."branch_id" IS NOT NULL;
--> statement-breakpoint

-- A closing takes the stamp of the shift it closes. The register of the
-- closing is checked against the register of the shift by the preflight; it
-- is never the source of the stamp (a closing is never inferred from the
-- register of the moment).
WITH target AS (
  SELECT c."id" AS id,
         c."tenant_id" AS tenant_id,
         (SELECT o."branch_id"
            FROM "pos_opening_entries" o
           WHERE o."tenant_id" = c."tenant_id"
             AND o."id" = c."opening_entry_id") AS branch_id
    FROM "pos_closing_entries" c
   WHERE c."branch_id" IS NULL
     AND EXISTS (SELECT 1
                   FROM "pos_opening_entries" o
                  WHERE o."tenant_id" = c."tenant_id"
                    AND o."id" = c."opening_entry_id")
)
UPDATE "pos_closing_entries" c
   SET "branch_id" = t."branch_id"
  FROM target t
 WHERE c."id" = t."id"
   AND c."tenant_id" = t."tenant_id"
   AND t."branch_id" IS NOT NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. The sales, the holds and the restaurant orders.
-- ---------------------------------------------------------------------------

-- The sale, the restaurant order and the invoice that links them are one
-- group: the branch is resolved across the group before any default is
-- taken, because the links of the group point at each other.
--
-- (a) The sale takes the branch of the shift it was posted in, then the
--     stock location of the work order it was invoiced from (in BOTH
--     directions: sales.work_order_id and work_orders.sale_id), then its own
--     stock location, then the stock location of the sales order it
--     fulfils, then the stock location of the vehicle it was sold from, and
--     only then the default branch of its tenant.
--
--     A named link that points at no row of the same tenant blocks the
--     stamp: the row keeps a NULL stamp and the preflight names it
--     (FOREIGN_OR_DANGLING_LINK). A row whose named links are all NULL is
--     the only row that may fall back to the default branch.
DO $sales_and_restaurant_orders$
BEGIN
  WITH target AS (
    SELECT s."id" AS id,
           s."tenant_id" AS tenant_id,
           COALESCE(
             (SELECT o."branch_id"
                FROM "pos_opening_entries" o
               WHERE o."tenant_id" = s."tenant_id"
                 AND o."id" = s."pos_opening_entry_id"),
             (SELECT w."branch_id"
                FROM "work_orders" wo
                JOIN "warehouses" w
                  ON w."tenant_id" = wo."tenant_id"
                 AND w."id" = wo."warehouse_id"
               WHERE wo."tenant_id" = s."tenant_id"
                 AND wo."id" = s."work_order_id"),
             (SELECT w."branch_id"
                FROM "work_orders" wo
                JOIN "warehouses" w
                  ON w."tenant_id" = wo."tenant_id"
                 AND w."id" = wo."warehouse_id"
               WHERE wo."tenant_id" = s."tenant_id"
                 AND wo."sale_id" = s."id"
               ORDER BY wo."id"
               LIMIT 1),
             (SELECT w."branch_id"
                FROM "warehouses" w
               WHERE w."tenant_id" = s."tenant_id"
                 AND w."id" = s."warehouse_id"),
             (SELECT w."branch_id"
                FROM "sales_orders" so
                JOIN "warehouses" w
                  ON w."tenant_id" = so."tenant_id"
                 AND w."id" = so."warehouse_id"
               WHERE so."tenant_id" = s."tenant_id"
                 AND so."id" = s."sales_order_id"),
             (SELECT w."branch_id"
                FROM "vehicle_sale_details" vsd
                JOIN "vehicle_inventory" vi
                  ON vi."tenant_id" = vsd."tenant_id"
                 AND vi."id" = vsd."vehicle_inventory_id"
                JOIN "warehouses" w
                  ON w."tenant_id" = vi."tenant_id"
                 AND w."id" = vi."warehouse_id"
               WHERE vsd."tenant_id" = s."tenant_id"
                 AND vsd."sale_id" = s."id"),
             CASE
               WHEN s."pos_opening_entry_id" IS NULL
                AND s."warehouse_id" IS NULL
                AND s."work_order_id" IS NULL
                AND s."restaurant_order_id" IS NULL
                AND s."sales_order_id" IS NULL
                -- A vehicle link that does not resolve inside the tenant is
                -- never replaced by the default branch: the link is reported
                -- (FOREIGN_OR_DANGLING_LINK) and the sale keeps a NULL stamp
                -- until the data is repaired. A vehicle of the tenant without a
                -- stock location is not a broken link: it names no branch of its
                -- own, so the invoice falls to the default branch like any other
                -- invoice without evidence of its own.
                AND NOT EXISTS (SELECT 1
                                 FROM "vehicle_sale_details" vsd0
                                WHERE vsd0."tenant_id" = s."tenant_id"
                                  AND vsd0."sale_id" = s."id"
                                  AND NOT EXISTS (SELECT 1
                                                   FROM "vehicle_inventory" vi0
                                                  WHERE vi0."tenant_id" = vsd0."tenant_id"
                                                    AND vi0."id" = vsd0."vehicle_inventory_id"
                                                    AND (vi0."warehouse_id" IS NULL
                                                       OR EXISTS (SELECT 1
                                                         FROM "warehouses" w0
                                                        WHERE w0."tenant_id" = vi0."tenant_id"
                                                          AND w0."id" = vi0."warehouse_id"))))
                 THEN (SELECT d."branch_id"
                         FROM branch_default_0143 d
                        WHERE d."tenant_id" = s."tenant_id")
             END
           ) AS branch_id
      FROM "sales" s
     WHERE s."branch_id" IS NULL
       AND (s."pos_opening_entry_id" IS NULL
            OR EXISTS (SELECT 1
                         FROM "pos_opening_entries" o
                        WHERE o."tenant_id" = s."tenant_id"
                          AND o."id" = s."pos_opening_entry_id"))
       AND (s."warehouse_id" IS NULL
            OR EXISTS (SELECT 1
                         FROM "warehouses" w
                        WHERE w."tenant_id" = s."tenant_id"
                          AND w."id" = s."warehouse_id"))
       AND (s."work_order_id" IS NULL
            OR EXISTS (SELECT 1
                         FROM "work_orders" wo
                        WHERE wo."tenant_id" = s."tenant_id"
                          AND wo."id" = s."work_order_id"))
       AND (s."restaurant_order_id" IS NULL
            OR EXISTS (SELECT 1
                         FROM "restaurant_orders" r
                        WHERE r."tenant_id" = s."tenant_id"
                          AND r."id" = s."restaurant_order_id"))
       AND (s."sales_order_id" IS NULL
            OR EXISTS (SELECT 1
                         FROM "sales_orders" so
                        WHERE so."tenant_id" = s."tenant_id"
                          AND so."id" = s."sales_order_id"))
       -- The vehicle link is a named link like the others: a vehicle of
       -- another tenant, or a vehicle whose stock location is not a
       -- warehouse of the tenant, keeps the stamp empty and is reported.
       -- A vehicle of the tenant without a stock location resolves and
       -- names no branch of its own.
       AND NOT EXISTS (SELECT 1
            FROM "vehicle_sale_details" vsd0w
                        WHERE vsd0w."tenant_id" = s."tenant_id"
                        AND vsd0w."sale_id" = s."id"
                        AND NOT EXISTS (SELECT 1
                          FROM "vehicle_inventory" vi0w
                          WHERE vi0w."tenant_id" = vsd0w."tenant_id"
                            AND vi0w."id" = vsd0w."vehicle_inventory_id"
                            AND (vi0w."warehouse_id" IS NULL
                                 OR EXISTS (SELECT 1
                                    FROM "warehouses" w0w
                                   WHERE w0w."tenant_id" = vi0w."tenant_id"
                                     AND w0w."id" = vi0w."warehouse_id"))))
  )
  UPDATE "sales" s
     SET "branch_id" = t."branch_id"
    FROM target t
   WHERE s."id" = t."id"
     AND s."tenant_id" = t."tenant_id"
     AND t."branch_id" IS NOT NULL;

  -- (b) The restaurant order takes the branch of the invoice it was invoiced
  --     from, in BOTH directions: the sale that names it and the sale it
  --     names. A restaurant order without any invoice of its own falls back
  --     to the default branch of its tenant.
  WITH target AS (
    SELECT r."id" AS id,
           r."tenant_id" AS tenant_id,
           COALESCE(
             (SELECT s2."branch_id"
                FROM "sales" s2
               WHERE s2."tenant_id" = r."tenant_id"
                 AND s2."id" = r."sale_id"),
             (SELECT s3."branch_id"
                FROM "sales" s3
               WHERE s3."tenant_id" = r."tenant_id"
                 AND s3."restaurant_order_id" = r."id"
               ORDER BY s3."id"
               LIMIT 1),
             CASE
               WHEN r."sale_id" IS NULL
                -- The pair has no evidence of its own: the order and the
                -- invoice it names fall TOGETHER to the default branch of the
                -- tenant (spec K3). The invoice is evidence-free when every
                -- link that is not the link of the pair is empty. The links
                -- of the pair (work order and restaurant order) are the
                -- links of the OTHER pairs, and each pair is resolved on its
                -- own.
                -- own. A vehicle of the tenant without a stock location names no
                -- branch of its own: it is empty evidence as well.
                OR EXISTS (SELECT 1
                            FROM "sales" s2
                           WHERE s2."tenant_id" = r."tenant_id"
                             AND s2."id" = r."sale_id"
                             AND s2."branch_id" IS NULL
                             AND s2."pos_opening_entry_id" IS NULL
                             AND s2."work_order_id" IS NULL
                             AND s2."warehouse_id" IS NULL
                             AND s2."sales_order_id" IS NULL
                             AND NOT EXISTS (SELECT 1
                                              FROM "vehicle_sale_details" vsd2
                                             WHERE vsd2."tenant_id" = s2."tenant_id"
                                               AND vsd2."sale_id" = s2."id"
                                               AND NOT EXISTS (SELECT 1
                                                                FROM "vehicle_inventory" vi2
                                                               WHERE vi2."tenant_id" = vsd2."tenant_id"
                                                                AND vi2."id" = vsd2."vehicle_inventory_id"
                                                                AND vi2."warehouse_id" IS NULL)))
                THEN (SELECT d."branch_id"
                        FROM branch_default_0143 d
                       WHERE d."tenant_id" = r."tenant_id")
             END
           ) AS branch_id
      FROM "restaurant_orders" r
     WHERE r."branch_id" IS NULL
       AND (r."sale_id" IS NULL
            OR EXISTS (SELECT 1
                         FROM "sales" s2
                        WHERE s2."tenant_id" = r."tenant_id"
                          AND s2."id" = r."sale_id"))
  )
  UPDATE "restaurant_orders" r
     SET "branch_id" = t."branch_id"
    FROM target t
   WHERE r."id" = t."id"
     AND r."tenant_id" = t."tenant_id"
     AND t."branch_id" IS NOT NULL;

  -- (c) The invoice of a restaurant order takes the branch of its order when
  --     the order was stamped first. This closes the group: the order and
  --     its invoice always end on the same branch.
  WITH target AS (
    SELECT s."id" AS id,
           s."tenant_id" AS tenant_id,
           COALESCE(
             (SELECT s2."branch_id"
                FROM "restaurant_orders" r
                JOIN "sales" s2
                  ON s2."tenant_id" = r."tenant_id"
                 AND s2."id" = r."sale_id"
               WHERE r."tenant_id" = s."tenant_id"
                 AND r."id" = s."restaurant_order_id"),
             (SELECT r."branch_id"
                FROM "restaurant_orders" r
               WHERE r."tenant_id" = s."tenant_id"
                 AND r."id" = s."restaurant_order_id")
           ) AS branch_id
      FROM "sales" s
     WHERE s."branch_id" IS NULL
       AND s."restaurant_order_id" IS NOT NULL
       AND EXISTS (SELECT 1
                     FROM "restaurant_orders" r
                    WHERE r."tenant_id" = s."tenant_id"
                      AND r."id" = s."restaurant_order_id")
       -- The guards of the sale step above are repeated here: a link that
       -- points at no row of the tenant keeps the stamp empty, so the invoice
       -- of a restaurant order is never stamped from the order while another
       -- link of the invoice is dangling.
       AND (s."pos_opening_entry_id" IS NULL
            OR EXISTS (SELECT 1
                         FROM "pos_opening_entries" o
                        WHERE o."tenant_id" = s."tenant_id"
                          AND o."id" = s."pos_opening_entry_id"))
       AND (s."warehouse_id" IS NULL
            OR EXISTS (SELECT 1
                         FROM "warehouses" w
                        WHERE w."tenant_id" = s."tenant_id"
                          AND w."id" = s."warehouse_id"))
       AND (s."work_order_id" IS NULL
            OR EXISTS (SELECT 1
                         FROM "work_orders" wo
                        WHERE wo."tenant_id" = s."tenant_id"
                          AND wo."id" = s."work_order_id"))
       AND (s."sales_order_id" IS NULL
            OR EXISTS (SELECT 1
                         FROM "sales_orders" so
                        WHERE so."tenant_id" = s."tenant_id"
                          AND so."id" = s."sales_order_id"))
       AND NOT EXISTS (SELECT 1
                        FROM "vehicle_sale_details" vsd3
                       WHERE vsd3."tenant_id" = s."tenant_id"
                         AND vsd3."sale_id" = s."id"
                         AND NOT EXISTS (SELECT 1
                                          FROM "vehicle_inventory" vi3
                                          WHERE vi3."tenant_id" = vsd3."tenant_id"
                                            AND vi3."id" = vsd3."vehicle_inventory_id"
                                            AND (vi3."warehouse_id" IS NULL
                                               OR EXISTS (SELECT 1
                                                 FROM "warehouses" w3
                                                WHERE w3."tenant_id" = vi3."tenant_id"
                                                  AND w3."id" = vi3."warehouse_id"))))
  )
  UPDATE "sales" s
     SET "branch_id" = t."branch_id"
    FROM target t
   WHERE s."id" = t."id"
     AND s."tenant_id" = t."tenant_id"
     AND t."branch_id" IS NOT NULL;
END
$sales_and_restaurant_orders$;
--> statement-breakpoint

-- A hold takes the stamp of the shift it was taken in, then its own stock
-- location, then the default branch. A legacy hold without a shift keeps a
-- NULL shift link: the cashier, the time and the stock location do not prove
-- which shift owned the hold. A hold that names a shift of another tenant (or
-- a shift that does not exist) keeps a NULL stamp and is reported.
WITH target AS (
  SELECT h."id" AS id,
         h."tenant_id" AS tenant_id,
         COALESCE(
           (SELECT o."branch_id"
              FROM "pos_opening_entries" o
             WHERE o."tenant_id" = h."tenant_id"
               AND o."id" = h."pos_opening_entry_id"),
           (SELECT w."branch_id"
              FROM "warehouses" w
             WHERE w."tenant_id" = h."tenant_id"
               AND w."id" = h."warehouse_id"),
           CASE
             WHEN h."pos_opening_entry_id" IS NULL
              AND h."warehouse_id" IS NULL
               THEN (SELECT d."branch_id"
                       FROM branch_default_0143 d
                      WHERE d."tenant_id" = h."tenant_id")
           END
         ) AS branch_id
    FROM "held_sales" h
   WHERE h."branch_id" IS NULL
     AND (h."pos_opening_entry_id" IS NULL
          OR EXISTS (SELECT 1
                       FROM "pos_opening_entries" o
                      WHERE o."tenant_id" = h."tenant_id"
                        AND o."id" = h."pos_opening_entry_id"))
     AND (h."warehouse_id" IS NULL
          OR EXISTS (SELECT 1
                       FROM "warehouses" w
                      WHERE w."tenant_id" = h."tenant_id"
                        AND w."id" = h."warehouse_id"))
)
UPDATE "held_sales" h
   SET "branch_id" = t."branch_id"
  FROM target t
 WHERE h."id" = t."id"
   AND h."tenant_id" = t."tenant_id"
   AND t."branch_id" IS NOT NULL;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- 4. The source documents.
-- ---------------------------------------------------------------------------

-- A work order takes its own stock location, then the invoice it was
-- invoiced from, then the default branch. The invoice is read after the sales
-- above, so the pair is resolved from the independent evidence of both sides
-- and never from the mutual link alone.
WITH target AS (
  SELECT wo."id" AS id,
         wo."tenant_id" AS tenant_id,
         COALESCE(
           (SELECT w."branch_id"
              FROM "warehouses" w
             WHERE w."tenant_id" = wo."tenant_id"
               AND w."id" = wo."warehouse_id"),
           (SELECT s."branch_id"
              FROM "sales" s
             WHERE s."tenant_id" = wo."tenant_id"
               AND s."id" = wo."sale_id"),
           -- The invoice of the work order may name the work order instead of
           -- being named by it: the other direction of the pair is read as
           -- well, so a pair linked in one direction only is resolved from the
           -- branch of the invoice (the restaurant order reads its pair in
           -- both directions as well).
           (SELECT s2."branch_id"
              FROM "sales" s2
             WHERE s2."tenant_id" = wo."tenant_id"
               AND s2."work_order_id" = wo."id"
               AND s2."branch_id" IS NOT NULL
             ORDER BY s2."id"
             LIMIT 1),
           CASE
             WHEN wo."warehouse_id" IS NULL
              AND (wo."sale_id" IS NULL
                   -- The pair has no evidence of its own: the work order and
                   -- the invoice it names fall TOGETHER to the default
                   -- branch of the tenant (spec K3). The invoice is
                   -- evidence-free when every link that is not the link of
                   -- the pair is empty.
                   -- The links of the pair (work order and restaurant order) are the
                   -- links of the OTHER pairs, and each pair is resolved on its own.
                   -- A vehicle of the tenant without a stock location names no branch
                   -- of its own: it is empty evidence as well.
                   OR EXISTS (SELECT 1
                               FROM "sales" s
                              WHERE s."tenant_id" = wo."tenant_id"
                                AND s."id" = wo."sale_id"
                                AND s."branch_id" IS NULL
                                AND s."pos_opening_entry_id" IS NULL
                                AND s."warehouse_id" IS NULL
                                AND s."restaurant_order_id" IS NULL
                                AND s."sales_order_id" IS NULL
                                AND NOT EXISTS (SELECT 1
                                                 FROM "vehicle_sale_details" vsd4
                                                WHERE vsd4."tenant_id" = s."tenant_id"
                                                  AND vsd4."sale_id" = s."id"
                                                  AND NOT EXISTS (SELECT 1
                                                                   FROM "vehicle_inventory" vi4
                                                                   WHERE vi4."tenant_id" = vsd4."tenant_id"
                                                                     AND vi4."id" = vsd4."vehicle_inventory_id"
                                                                     AND vi4."warehouse_id" IS NULL))))
               THEN (SELECT d."branch_id"
                       FROM branch_default_0143 d
                      WHERE d."tenant_id" = wo."tenant_id")
           END
         ) AS branch_id
    FROM "work_orders" wo
   WHERE wo."branch_id" IS NULL
     AND (wo."warehouse_id" IS NULL
          OR EXISTS (SELECT 1
                       FROM "warehouses" w
                      WHERE w."tenant_id" = wo."tenant_id"
                        AND w."id" = wo."warehouse_id"))
     AND (wo."sale_id" IS NULL
          OR EXISTS (SELECT 1
                       FROM "sales" s
                      WHERE s."tenant_id" = wo."tenant_id"
                        AND s."id" = wo."sale_id"))
)
UPDATE "work_orders" wo
   SET "branch_id" = t."branch_id"
  FROM target t
 WHERE wo."id" = t."id"
   AND wo."tenant_id" = t."tenant_id"
   AND t."branch_id" IS NOT NULL;
--> statement-breakpoint

-- The invoice of a work order takes the stamp of its work order when the
-- work order was stamped first. This closes the pair: a work order and the
-- invoice it names always end on the same branch, and the payments of the
-- invoice (section 5) are stamped after this step, so they see the final
-- stamp of the invoice.
--
-- The guards are the ones of the sale step above: a link that points at no
-- row of the tenant keeps the stamp empty, and the row is reported instead
-- of being stamped from the work order.
UPDATE "sales" s
   SET "branch_id" = (SELECT wo."branch_id"
                        FROM "work_orders" wo
                       WHERE wo."tenant_id" = s."tenant_id"
                         AND wo."id" = s."work_order_id")
 WHERE s."branch_id" IS NULL
   AND s."work_order_id" IS NOT NULL
   AND EXISTS (SELECT 1
                 FROM "work_orders" wo
                WHERE wo."tenant_id" = s."tenant_id"
                  AND wo."id" = s."work_order_id"
                  AND wo."branch_id" IS NOT NULL)
   AND (s."pos_opening_entry_id" IS NULL
        OR EXISTS (SELECT 1
                     FROM "pos_opening_entries" o
                    WHERE o."tenant_id" = s."tenant_id"
                      AND o."id" = s."pos_opening_entry_id"))
   AND (s."warehouse_id" IS NULL
        OR EXISTS (SELECT 1
                     FROM "warehouses" w
                    WHERE w."tenant_id" = s."tenant_id"
                      AND w."id" = s."warehouse_id"))
   AND (s."restaurant_order_id" IS NULL
        OR EXISTS (SELECT 1
                     FROM "restaurant_orders" r
                    WHERE r."tenant_id" = s."tenant_id"
                      AND r."id" = s."restaurant_order_id"))
   AND (s."sales_order_id" IS NULL
        OR EXISTS (SELECT 1
                     FROM "sales_orders" so
                    WHERE so."tenant_id" = s."tenant_id"
                      AND so."id" = s."sales_order_id"))
   AND NOT EXISTS (SELECT 1
                    FROM "vehicle_sale_details" vsd5
                   WHERE vsd5."tenant_id" = s."tenant_id"
                     AND vsd5."sale_id" = s."id"
                     AND NOT EXISTS (SELECT 1
                                      FROM "vehicle_inventory" vi5
                                      WHERE vi5."tenant_id" = vsd5."tenant_id"
                                        AND vi5."id" = vsd5."vehicle_inventory_id"
                                        AND (vi5."warehouse_id" IS NULL
                                           OR EXISTS (SELECT 1
                                             FROM "warehouses" w5
                                            WHERE w5."tenant_id" = vi5."tenant_id"
                                              AND w5."id" = vi5."warehouse_id"))));
--> statement-breakpoint

-- A purchase order takes the branch of its receiving stock location. The
-- stock location is always named, so there is no default for a purchase
-- order: a location of another tenant keeps a NULL stamp and is reported.
WITH target AS (
  SELECT p."id" AS id,
         p."tenant_id" AS tenant_id,
         (SELECT w."branch_id"
            FROM "warehouses" w
           WHERE w."tenant_id" = p."tenant_id"
             AND w."id" = p."warehouse_id") AS branch_id
    FROM "purchase_orders" p
   WHERE p."branch_id" IS NULL
     AND EXISTS (SELECT 1
                   FROM "warehouses" w
                  WHERE w."tenant_id" = p."tenant_id"
                    AND w."id" = p."warehouse_id")
)
UPDATE "purchase_orders" p
   SET "branch_id" = t."branch_id"
  FROM target t
 WHERE p."id" = t."id"
   AND p."tenant_id" = t."tenant_id"
   AND t."branch_id" IS NOT NULL;
--> statement-breakpoint

-- A purchase invoice takes its receiving stock location, then the order it
-- was invoiced from. The original invoice of a return is resolved after the
-- invoices themselves, so a return never takes the default branch of the
-- tenant while its origin is still unknown.
DO $purchases$
DECLARE
  v_changed integer;
BEGIN
  WITH target AS (
    SELECT p."id" AS id,
           p."tenant_id" AS tenant_id,
           COALESCE(
             (SELECT w."branch_id"
                FROM "warehouses" w
               WHERE w."tenant_id" = p."tenant_id"
                 AND w."id" = p."warehouse_id"),
             (SELECT po."branch_id"
                FROM "purchase_orders" po
               WHERE po."tenant_id" = p."tenant_id"
                 AND po."id" = p."purchase_order_id")
           ) AS branch_id
      FROM "purchases" p
     WHERE p."branch_id" IS NULL
       AND (p."warehouse_id" IS NULL
            OR EXISTS (SELECT 1
                         FROM "warehouses" w
                        WHERE w."tenant_id" = p."tenant_id"
                          AND w."id" = p."warehouse_id"))
       AND (p."purchase_order_id" IS NULL
            OR EXISTS (SELECT 1
                         FROM "purchase_orders" po
                        WHERE po."tenant_id" = p."tenant_id"
                          AND po."id" = p."purchase_order_id"))
  )
  UPDATE "purchases" p
     SET "branch_id" = t."branch_id"
    FROM target t
   WHERE p."id" = t."id"
     AND p."tenant_id" = t."tenant_id"
     AND t."branch_id" IS NOT NULL;

  -- An invoice that names no stock location and no order takes the default
  -- branch of its tenant. A RETURN is never defaulted here: it is resolved
  -- from the invoice it was made against, and a return whose invoice stays
  -- unresolved is reported by the preflight instead of being guessed.
  UPDATE "purchases" p
     SET "branch_id" = (SELECT d."branch_id"
                          FROM branch_default_0143 d
                         WHERE d."tenant_id" = p."tenant_id")
   WHERE p."branch_id" IS NULL
     AND p."warehouse_id" IS NULL
     AND p."purchase_order_id" IS NULL
     AND p."return_against" IS NULL
     AND EXISTS (SELECT 1
                   FROM branch_default_0143 d
                  WHERE d."tenant_id" = p."tenant_id");

  -- The chain of the returns is walked after the default branch: a return
  -- follows the invoice it was made against, even when that invoice itself
  -- fell back to the default branch of the tenant. Every pass fills one more
  -- link and a chain that never resolves stops the loop instead of guessing.
  LOOP
    UPDATE "purchases" p
       SET "branch_id" = (SELECT o."branch_id"
                            FROM "purchases" o
                           WHERE o."tenant_id" = p."tenant_id"
                             AND o."id" = p."return_against")
     WHERE p."branch_id" IS NULL
       AND p."return_against" IS NOT NULL
       AND EXISTS (SELECT 1
                     FROM "purchases" o
                    WHERE o."tenant_id" = p."tenant_id"
                      AND o."id" = p."return_against"
                      AND o."branch_id" IS NOT NULL);
    GET DIAGNOSTICS v_changed = ROW_COUNT;
    EXIT WHEN v_changed = 0;
  END LOOP;
END
$purchases$;
--> statement-breakpoint

-- An appointment takes the branch of the work order it belongs to. A
-- recurring child follows its parent. The default branch is taken only by an
-- appointment that names neither a work order nor a parent.
DO $appointments$
DECLARE
  v_changed integer;
BEGIN
  WITH target AS (
    SELECT a."id" AS id,
           a."tenant_id" AS tenant_id,
           (SELECT wo."branch_id"
              FROM "work_orders" wo
             WHERE wo."tenant_id" = a."tenant_id"
               AND wo."id" = a."work_order_id") AS branch_id
      FROM "appointments" a
     WHERE a."branch_id" IS NULL
       AND a."work_order_id" IS NOT NULL
       AND EXISTS (SELECT 1
                     FROM "work_orders" wo
                    WHERE wo."tenant_id" = a."tenant_id"
                      AND wo."id" = a."work_order_id")
  )
  UPDATE "appointments" a
     SET "branch_id" = t."branch_id"
    FROM target t
   WHERE a."id" = t."id"
     AND a."tenant_id" = t."tenant_id"
     AND t."branch_id" IS NOT NULL;

  UPDATE "appointments" a
     SET "branch_id" = (SELECT d."branch_id"
                          FROM branch_default_0143 d
                         WHERE d."tenant_id" = a."tenant_id")
   WHERE a."branch_id" IS NULL
     AND a."work_order_id" IS NULL
     AND a."parent_appointment_id" IS NULL
     AND EXISTS (SELECT 1
                   FROM branch_default_0143 d
                  WHERE d."tenant_id" = a."tenant_id");

  -- The recurring children follow their parent, one link per pass, so a
  -- chain of children of children is resolved without guessing.
  LOOP
    UPDATE "appointments" a
       SET "branch_id" = (SELECT p."branch_id"
                            FROM "appointments" p
                           WHERE p."tenant_id" = a."tenant_id"
                             AND p."id" = a."parent_appointment_id")
     WHERE a."branch_id" IS NULL
       AND a."parent_appointment_id" IS NOT NULL
       AND EXISTS (SELECT 1
                     FROM "appointments" p
                    WHERE p."tenant_id" = a."tenant_id"
                      AND p."id" = a."parent_appointment_id"
                      AND p."branch_id" IS NOT NULL);
    GET DIAGNOSTICS v_changed = ROW_COUNT;
    EXIT WHEN v_changed = 0;
  END LOOP;
END
$appointments$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 5. The children of the sales.
-- ---------------------------------------------------------------------------

-- The origin branch of a return is the branch of the invoice it was made
-- against. A return without an invoice stays NULL: the origin of a return
-- without an invoice is unknown. The origin is read after every stamp of the
-- invoices is final, so a return against the invoice of a work order takes the
-- branch of that invoice and never a branch of its own.
WITH target AS (
  SELECT s."id" AS id,
         s."tenant_id" AS tenant_id,
         (SELECT o."branch_id"
            FROM "sales" o
           WHERE o."tenant_id" = s."tenant_id"
             AND o."id" = s."return_against") AS branch_id
    FROM "sales" s
   WHERE s."original_branch_id" IS NULL
     AND s."return_against" IS NOT NULL
     AND EXISTS (SELECT 1
                   FROM "sales" o
                  WHERE o."tenant_id" = s."tenant_id"
                    AND o."id" = s."return_against")
)
UPDATE "sales" s
   SET "original_branch_id" = t."branch_id"
  FROM target t
 WHERE s."id" = t."id"
   AND s."tenant_id" = t."tenant_id"
   AND t."branch_id" IS NOT NULL;
--> statement-breakpoint

-- A payment takes the stamp of the invoice it was paid against.
WITH target AS (
  SELECT p."id" AS id,
         p."tenant_id" AS tenant_id,
         (SELECT s."branch_id"
            FROM "sales" s
           WHERE s."tenant_id" = p."tenant_id"
             AND s."id" = p."sale_id") AS branch_id
    FROM "payments" p
   WHERE p."branch_id" IS NULL
     AND EXISTS (SELECT 1
                   FROM "sales" s
                  WHERE s."tenant_id" = p."tenant_id"
                    AND s."id" = p."sale_id")
)
UPDATE "payments" p
   SET "branch_id" = t."branch_id"
  FROM target t
 WHERE p."id" = t."id"
   AND p."tenant_id" = t."tenant_id"
   AND t."branch_id" IS NOT NULL;
--> statement-breakpoint

-- A refund takes the stamp of the return invoice it was paid against, never
-- the branch of the original invoice.
WITH target AS (
  SELECT r."id" AS id,
         r."tenant_id" AS tenant_id,
         (SELECT s."branch_id"
            FROM "sales" s
           WHERE s."tenant_id" = r."tenant_id"
             AND s."id" = r."sale_id") AS branch_id
    FROM "refunds" r
   WHERE r."branch_id" IS NULL
     AND EXISTS (SELECT 1
                   FROM "sales" s
                  WHERE s."tenant_id" = r."tenant_id"
                    AND s."id" = r."sale_id")
)
UPDATE "refunds" r
   SET "branch_id" = t."branch_id"
  FROM target t
 WHERE r."id" = t."id"
   AND r."tenant_id" = t."tenant_id"
   AND t."branch_id" IS NOT NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 6. The transfer ends, the stock movements and the day end sessions.
-- ---------------------------------------------------------------------------

-- A transfer has two ends, and each end takes the branch of its own stock
-- location. A transfer between two stock locations of the same branch stays
-- valid.
UPDATE "stock_transfers" t
   SET "from_branch_id" = (SELECT w."branch_id"
                             FROM "warehouses" w
                            WHERE w."tenant_id" = t."tenant_id"
                              AND w."id" = t."from_warehouse_id")
 WHERE t."from_branch_id" IS NULL
   AND EXISTS (SELECT 1
                 FROM "warehouses" w
                WHERE w."tenant_id" = t."tenant_id"
                  AND w."id" = t."from_warehouse_id"
                  AND w."branch_id" IS NOT NULL);
--> statement-breakpoint
UPDATE "stock_transfers" t
   SET "to_branch_id" = (SELECT w."branch_id"
                           FROM "warehouses" w
                          WHERE w."tenant_id" = t."tenant_id"
                            AND w."id" = t."to_warehouse_id")
 WHERE t."to_branch_id" IS NULL
   AND EXISTS (SELECT 1
                 FROM "warehouses" w
                WHERE w."tenant_id" = t."tenant_id"
                  AND w."id" = t."to_warehouse_id"
                  AND w."branch_id" IS NOT NULL);
--> statement-breakpoint

-- A movement takes the branch of the stock location it moved the goods of.
-- A legacy movement without a stock location takes the branch of the
-- document it refers to, and the direction of the movement decides the end
-- of a transfer: the shipment leaves the source, the receipt arrives at the
-- destination, and the cancellation of a transfer reverses the leg. Only a
-- company with a single branch falls back to that branch, and only when no
-- document is named; every other movement without evidence stays NULL and is
-- reported.
WITH target AS (
  SELECT m."id" AS id,
         m."tenant_id" AS tenant_id,
         COALESCE(
           (SELECT w."branch_id"
              FROM "warehouses" w
             WHERE w."tenant_id" = m."tenant_id"
               AND w."id" = m."warehouse_id"),
           CASE m."reference_type"
             WHEN 'sale' THEN (SELECT s."branch_id"
                                 FROM "sales" s
                                WHERE s."tenant_id" = m."tenant_id"
                                  AND s."id" = m."reference_id")
             WHEN 'return' THEN (SELECT s."branch_id"
                                   FROM "sales" s
                                  WHERE s."tenant_id" = m."tenant_id"
                                    AND s."id" = m."reference_id")
             WHEN 'purchase' THEN (SELECT p."branch_id"
                                     FROM "purchases" p
                                    WHERE p."tenant_id" = m."tenant_id"
                                      AND p."id" = m."reference_id")
             WHEN 'work_order' THEN (SELECT wo."branch_id"
                                       FROM "work_orders" wo
                                      WHERE wo."tenant_id" = m."tenant_id"
                                        AND wo."id" = m."reference_id")
             WHEN 'stock_transfer' THEN
               CASE m."type"
                 WHEN 'out' THEN (SELECT t."from_branch_id"
                                   FROM "stock_transfers" t
                                  WHERE t."tenant_id" = m."tenant_id"
                                    AND t."id" = m."reference_id")
                 WHEN 'in' THEN (SELECT t."to_branch_id"
                                  FROM "stock_transfers" t
                                 WHERE t."tenant_id" = m."tenant_id"
                                   AND t."id" = m."reference_id")
                 ELSE NULL
               END
             WHEN 'stock_transfer_cancelled' THEN
               CASE m."type"
                 WHEN 'out' THEN (SELECT t."to_branch_id"
                                   FROM "stock_transfers" t
                                  WHERE t."tenant_id" = m."tenant_id"
                                    AND t."id" = m."reference_id")
                 WHEN 'in' THEN (SELECT t."from_branch_id"
                                  FROM "stock_transfers" t
                                 WHERE t."tenant_id" = m."tenant_id"
                                   AND t."id" = m."reference_id")
                 ELSE NULL
               END
             ELSE NULL
           END,
           CASE
             WHEN m."warehouse_id" IS NULL
              AND (m."reference_id" IS NULL
                   OR m."reference_type" IS NULL
                   OR m."reference_type" NOT IN ('sale','return','purchase','work_order','stock_transfer','stock_transfer_cancelled'))
               THEN (SELECT d."branch_id"
                       FROM branch_default_0143 d
                      WHERE d."tenant_id" = m."tenant_id"
                        AND (SELECT count(*)
                               FROM "branches" b
                              WHERE b."tenant_id" = m."tenant_id") = 1)
           END
         ) AS branch_id
    FROM "stock_movements" m
   WHERE m."branch_id" IS NULL
     AND (m."warehouse_id" IS NULL
          OR EXISTS (SELECT 1
                       FROM "warehouses" w
                      WHERE w."tenant_id" = m."tenant_id"
                        AND w."id" = m."warehouse_id"))
)
UPDATE "stock_movements" m
   SET "branch_id" = t."branch_id"
  FROM target t
 WHERE m."id" = t."id"
   AND m."tenant_id" = t."tenant_id"
   AND t."branch_id" IS NOT NULL;
--> statement-breakpoint

-- A day end session is a session of the tenant, so it takes the default
-- branch of its tenant.
UPDATE "day_end_sessions" d
   SET "branch_id" = (SELECT def."branch_id"
                        FROM branch_default_0143 def
                       WHERE def."tenant_id" = d."tenant_id")
 WHERE d."branch_id" IS NULL
   AND EXISTS (SELECT 1
                 FROM branch_default_0143 def
                WHERE def."tenant_id" = d."tenant_id");
--> statement-breakpoint

-- ===========================================================================
-- 7. The preflight.
--
-- Every stamp has to be there and every stamp has to agree with the stamp of
-- its parent. A finding aborts the whole migration with the reason, the
-- table, the tenant and the ids of the rows, so the data can be repaired
-- and the migration can be run again.
--
-- Every join of the preflight is a LEFT JOIN: a parent that is missing or
-- that belongs to another tenant is REPORTED here, never skipped silently
-- and never left to a raw foreign key error later.
-- ===========================================================================
DO $branch_contract$
DECLARE
  v_count bigint;
  v_summary text;
  v_nulls text;
  link_row record;
BEGIN
  DROP TABLE IF EXISTS branch_contract_finding_0143;
  CREATE TEMP TABLE branch_contract_finding_0143 (
    reason text NOT NULL,
    table_name text NOT NULL,
    tenant_id uuid NOT NULL,
    row_id uuid NOT NULL
  );

  -- (1) A stamp that is still missing.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'NULL_STAMP', x.table_name, x.tenant_id, x.id
    FROM (
      SELECT 'warehouses' AS table_name, w."tenant_id" AS tenant_id, w."id" AS id FROM "warehouses" w WHERE w."branch_id" IS NULL
      UNION ALL SELECT 'pos_profiles', p."tenant_id", p."id" FROM "pos_profiles" p WHERE p."branch_id" IS NULL
      UNION ALL SELECT 'pos_opening_entries', o."tenant_id", o."id" FROM "pos_opening_entries" o WHERE o."branch_id" IS NULL
      UNION ALL SELECT 'pos_closing_entries', c."tenant_id", c."id" FROM "pos_closing_entries" c WHERE c."branch_id" IS NULL
      UNION ALL SELECT 'sales', s."tenant_id", s."id" FROM "sales" s WHERE s."branch_id" IS NULL
      UNION ALL SELECT 'held_sales', h."tenant_id", h."id" FROM "held_sales" h WHERE h."branch_id" IS NULL
      UNION ALL SELECT 'payments', p."tenant_id", p."id" FROM "payments" p WHERE p."branch_id" IS NULL
      UNION ALL SELECT 'refunds', r."tenant_id", r."id" FROM "refunds" r WHERE r."branch_id" IS NULL
      UNION ALL SELECT 'stock_movements', m."tenant_id", m."id" FROM "stock_movements" m WHERE m."branch_id" IS NULL
      UNION ALL SELECT 'purchase_orders', p."tenant_id", p."id" FROM "purchase_orders" p WHERE p."branch_id" IS NULL
      UNION ALL SELECT 'purchases', p."tenant_id", p."id" FROM "purchases" p WHERE p."branch_id" IS NULL
      UNION ALL SELECT 'work_orders', w."tenant_id", w."id" FROM "work_orders" w WHERE w."branch_id" IS NULL
      UNION ALL SELECT 'restaurant_orders', r."tenant_id", r."id" FROM "restaurant_orders" r WHERE r."branch_id" IS NULL
      UNION ALL SELECT 'appointments', a."tenant_id", a."id" FROM "appointments" a WHERE a."branch_id" IS NULL
      UNION ALL SELECT 'day_end_sessions', d."tenant_id", d."id" FROM "day_end_sessions" d WHERE d."branch_id" IS NULL
      UNION ALL SELECT 'stock_transfers.from', t."tenant_id", t."id" FROM "stock_transfers" t WHERE t."from_branch_id" IS NULL
      UNION ALL SELECT 'stock_transfers.to', t."tenant_id", t."id" FROM "stock_transfers" t WHERE t."to_branch_id" IS NULL
    ) x;

  -- (2) A named link that points at no row of the same tenant. The stamp of
  --     such a row stays NULL: the row is reported here with its table, its
  --     column, its tenant and its id instead of being stamped with the
  --     default branch of its tenant.
  FOR link_row IN SELECT * FROM (VALUES
      ('sales', 'pos_opening_entry_id', 'pos_opening_entries'),
      ('sales', 'warehouse_id', 'warehouses'),
      ('sales', 'work_order_id', 'work_orders'),
      ('sales', 'restaurant_order_id', 'restaurant_orders'),
      ('sales', 'sales_order_id', 'sales_orders'),
      ('sales', 'return_against', 'sales'),
      ('held_sales', 'pos_opening_entry_id', 'pos_opening_entries'),
      ('held_sales', 'warehouse_id', 'warehouses'),
      ('payments', 'sale_id', 'sales'),
      ('refunds', 'sale_id', 'sales'),
      ('refunds', 'original_sale_id', 'sales'),
      ('stock_movements', 'warehouse_id', 'warehouses'),
      ('purchase_orders', 'warehouse_id', 'warehouses'),
      ('purchases', 'warehouse_id', 'warehouses'),
      ('purchases', 'purchase_order_id', 'purchase_orders'),
      ('purchases', 'return_against', 'purchases'),
      ('work_orders', 'warehouse_id', 'warehouses'),
      ('work_orders', 'sale_id', 'sales'),
      ('restaurant_orders', 'sale_id', 'sales'),
      ('appointments', 'work_order_id', 'work_orders'),
      ('appointments', 'parent_appointment_id', 'appointments'),
      ('pos_profiles', 'warehouse_id', 'warehouses'),
      ('pos_opening_entries', 'pos_profile_id', 'pos_profiles'),
      ('pos_opening_entries', 'warehouse_id', 'warehouses'),
      ('pos_closing_entries', 'opening_entry_id', 'pos_opening_entries'),
      ('pos_closing_entries', 'pos_profile_id', 'pos_profiles'),
      ('stock_transfers', 'from_warehouse_id', 'warehouses'),
      ('stock_transfers', 'to_warehouse_id', 'warehouses'),
      ('vehicle_sale_details', 'sale_id', 'sales'),
      ('vehicle_sale_details', 'vehicle_inventory_id', 'vehicle_inventory'),
      ('vehicle_inventory', 'warehouse_id', 'warehouses')
    ) AS v(table_name, column_name, target_table)
  LOOP
    EXECUTE format(
      'INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
       SELECT %L, %L, t."tenant_id", t."id"
         FROM %I t
        WHERE t.%I IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM %I x
                           WHERE x."tenant_id" = t."tenant_id"
                             AND x."id" = t.%I)',
      'FOREIGN_OR_DANGLING_LINK',
      link_row.table_name || '.' || link_row.column_name,
      link_row.table_name,
      link_row.column_name,
      link_row.target_table,
      link_row.column_name);
  END LOOP;

  -- The document of a movement is named by its type, so its dangling check
  -- follows the type instead of a single column.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'FOREIGN_OR_DANGLING_LINK', 'stock_movements.reference_id', m."tenant_id", m."id"
    FROM "stock_movements" m
   WHERE m."reference_id" IS NOT NULL
     AND m."reference_type" IN ('sale','return','purchase','work_order','stock_transfer','stock_transfer_cancelled')
     AND NOT (
       (m."reference_type" IN ('sale','return')
        AND EXISTS (SELECT 1 FROM "sales" s
                     WHERE s."tenant_id" = m."tenant_id"
                       AND s."id" = m."reference_id"))
       OR (m."reference_type" = 'purchase'
           AND EXISTS (SELECT 1 FROM "purchases" p
                        WHERE p."tenant_id" = m."tenant_id"
                          AND p."id" = m."reference_id"))
       OR (m."reference_type" = 'work_order'
           AND EXISTS (SELECT 1 FROM "work_orders" wo
                        WHERE wo."tenant_id" = m."tenant_id"
                          AND wo."id" = m."reference_id"))
       OR (m."reference_type" IN ('stock_transfer','stock_transfer_cancelled')
           AND EXISTS (SELECT 1 FROM "stock_transfers" t
                        WHERE t."tenant_id" = m."tenant_id"
                          AND t."id" = m."reference_id"))
     );

  -- (3) A row that needs the default branch of its tenant and has no
  --     qualifying default branch (an inactive default, or a default under
  --     an inactive activity). The stamp stays NULL and the row is reported.
  FOR link_row IN SELECT * FROM (VALUES
      ('warehouses', ARRAY[]::text[]),
      ('pos_profiles', ARRAY['warehouse_id']::text[]),
      ('sales', ARRAY['pos_opening_entry_id','warehouse_id','work_order_id','restaurant_order_id','sales_order_id']::text[]),
      ('held_sales', ARRAY['pos_opening_entry_id','warehouse_id']::text[]),
      ('work_orders', ARRAY['warehouse_id','sale_id']::text[]),
      ('restaurant_orders', ARRAY['sale_id']::text[]),
      ('purchases', ARRAY['warehouse_id','purchase_order_id','return_against']::text[]),
      ('appointments', ARRAY['work_order_id','parent_appointment_id']::text[]),
      ('stock_movements', ARRAY['warehouse_id']::text[]),
      ('day_end_sessions', ARRAY[]::text[])
    ) AS v(table_name, link_columns)
  LOOP
    SELECT string_agg(format('%I IS NULL', c.col), ' AND ')
      INTO v_nulls
      FROM unnest(link_row.link_columns) AS c(col);
    IF v_nulls IS NULL THEN
      v_nulls := 'TRUE';
    END IF;
    EXECUTE format(
      'INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
       SELECT %L, %L, t."tenant_id", t."id"
         FROM %I t
        WHERE t."branch_id" IS NULL
          AND (%s)
          AND NOT EXISTS (SELECT 1 FROM branch_default_0143 d
                           WHERE d."tenant_id" = t."tenant_id")',
      'NO_ACTIVE_DEFAULT',
      link_row.table_name,
      link_row.table_name,
      v_nulls);
  END LOOP;

  -- The two mutually linked pairs need the default branch of their tenant as
  -- well: a sale and its restaurant order (or its work order) that have no
  -- evidence of their own fall TOGETHER to the default branch of the tenant
  -- (spec K3). Without an active default the pair keeps a NULL stamp, and
  -- the rows of the pair are reported here and not only as a missing stamp.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'NO_ACTIVE_DEFAULT', 'restaurant_orders', r."tenant_id", r."id"
    FROM "restaurant_orders" r
    JOIN "sales" s
      ON s."tenant_id" = r."tenant_id"
     AND s."id" = r."sale_id"
     AND s."restaurant_order_id" = r."id"
   WHERE r."branch_id" IS NULL
     AND s."branch_id" IS NULL
     AND s."pos_opening_entry_id" IS NULL
     AND s."warehouse_id" IS NULL
     AND s."sales_order_id" IS NULL
     AND NOT EXISTS (SELECT 1
                      FROM "vehicle_sale_details" vsd6
                     WHERE vsd6."tenant_id" = s."tenant_id"
                       AND vsd6."sale_id" = s."id"
                       AND NOT EXISTS (SELECT 1
                                        FROM "vehicle_inventory" vi6
                                          WHERE vi6."tenant_id" = vsd6."tenant_id"
                                         AND vi6."id" = vsd6."vehicle_inventory_id"
                                         AND vi6."warehouse_id" IS NULL))
     AND NOT EXISTS (SELECT 1
                       FROM branch_default_0143 d
                      WHERE d."tenant_id" = r."tenant_id");
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'NO_ACTIVE_DEFAULT', 'sales', s."tenant_id", s."id"
    FROM "sales" s
    JOIN "restaurant_orders" r
      ON r."tenant_id" = s."tenant_id"
     AND r."id" = s."restaurant_order_id"
     AND r."sale_id" = s."id"
   WHERE r."branch_id" IS NULL
     AND s."branch_id" IS NULL
     AND s."pos_opening_entry_id" IS NULL
     AND s."warehouse_id" IS NULL
     AND s."sales_order_id" IS NULL
     AND NOT EXISTS (SELECT 1
                      FROM "vehicle_sale_details" vsd6
                     WHERE vsd6."tenant_id" = s."tenant_id"
                       AND vsd6."sale_id" = s."id"
                       AND NOT EXISTS (SELECT 1
                                        FROM "vehicle_inventory" vi6
                                          WHERE vi6."tenant_id" = vsd6."tenant_id"
                                         AND vi6."id" = vsd6."vehicle_inventory_id"
                                         AND vi6."warehouse_id" IS NULL))
     AND NOT EXISTS (SELECT 1
                       FROM branch_default_0143 d
                      WHERE d."tenant_id" = s."tenant_id");
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'NO_ACTIVE_DEFAULT', 'work_orders', wo."tenant_id", wo."id"
    FROM "work_orders" wo
    JOIN "sales" s
      ON s."tenant_id" = wo."tenant_id"
     AND s."id" = wo."sale_id"
     AND s."work_order_id" = wo."id"
   WHERE wo."branch_id" IS NULL
     AND s."branch_id" IS NULL
     AND wo."warehouse_id" IS NULL
     AND s."pos_opening_entry_id" IS NULL
     AND s."warehouse_id" IS NULL
     AND s."sales_order_id" IS NULL
     AND NOT EXISTS (SELECT 1
                      FROM "vehicle_sale_details" vsd7
                     WHERE vsd7."tenant_id" = s."tenant_id"
                       AND vsd7."sale_id" = s."id"
                       AND NOT EXISTS (SELECT 1
                                        FROM "vehicle_inventory" vi7
                                          WHERE vi7."tenant_id" = vsd7."tenant_id"
                                         AND vi7."id" = vsd7."vehicle_inventory_id"
                                         AND vi7."warehouse_id" IS NULL))
     AND NOT EXISTS (SELECT 1
                       FROM branch_default_0143 d
                      WHERE d."tenant_id" = wo."tenant_id");
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'NO_ACTIVE_DEFAULT', 'sales', s."tenant_id", s."id"
    FROM "sales" s
    JOIN "work_orders" wo
      ON wo."tenant_id" = s."tenant_id"
     AND wo."id" = s."work_order_id"
     AND wo."sale_id" = s."id"
   WHERE wo."branch_id" IS NULL
     AND s."branch_id" IS NULL
     AND wo."warehouse_id" IS NULL
     AND s."pos_opening_entry_id" IS NULL
     AND s."warehouse_id" IS NULL
     AND s."sales_order_id" IS NULL
     AND NOT EXISTS (SELECT 1
                      FROM "vehicle_sale_details" vsd7
                     WHERE vsd7."tenant_id" = s."tenant_id"
                       AND vsd7."sale_id" = s."id"
                       AND NOT EXISTS (SELECT 1
                                        FROM "vehicle_inventory" vi7
                                          WHERE vi7."tenant_id" = vsd7."tenant_id"
                                         AND vi7."id" = vsd7."vehicle_inventory_id"
                                         AND vi7."warehouse_id" IS NULL))
     AND NOT EXISTS (SELECT 1
                       FROM branch_default_0143 d
                      WHERE d."tenant_id" = s."tenant_id");

  -- (4) A child whose stamp differs from the stamp of its parent.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'CHILD_PARENT_MISMATCH', 'payments', p."tenant_id", p."id"
    FROM "payments" p
    LEFT JOIN "sales" s ON s."tenant_id" = p."tenant_id" AND s."id" = p."sale_id"
   WHERE s."id" IS NOT NULL
     AND p."branch_id" IS DISTINCT FROM s."branch_id";
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'CHILD_PARENT_MISMATCH', 'refunds', r."tenant_id", r."id"
    FROM "refunds" r
    LEFT JOIN "sales" s ON s."tenant_id" = r."tenant_id" AND s."id" = r."sale_id"
   WHERE s."id" IS NOT NULL
     AND r."branch_id" IS DISTINCT FROM s."branch_id";
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'CHILD_PARENT_MISMATCH', 'pos_closing_entries', c."tenant_id", c."id"
    FROM "pos_closing_entries" c
    LEFT JOIN "pos_opening_entries" o ON o."tenant_id" = c."tenant_id" AND o."id" = c."opening_entry_id"
   WHERE o."id" IS NOT NULL
     AND c."branch_id" IS DISTINCT FROM o."branch_id";
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'CHILD_PARENT_MISMATCH', 'sales', s."tenant_id", s."id"
    FROM "sales" s
    LEFT JOIN "pos_opening_entries" o ON o."tenant_id" = s."tenant_id" AND o."id" = s."pos_opening_entry_id"
   WHERE o."id" IS NOT NULL
     AND s."branch_id" IS DISTINCT FROM o."branch_id";
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'CHILD_PARENT_MISMATCH', 'held_sales', h."tenant_id", h."id"
    FROM "held_sales" h
    LEFT JOIN "pos_opening_entries" o ON o."tenant_id" = h."tenant_id" AND o."id" = h."pos_opening_entry_id"
   WHERE o."id" IS NOT NULL
     AND h."branch_id" IS DISTINCT FROM o."branch_id";

  -- (5) A sale whose independent sources disagree.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'SALE_EVIDENCE_CONFLICT', 'sales', s."tenant_id", s."id"
    FROM "sales" s
    LEFT JOIN "pos_opening_entries" o ON o."tenant_id" = s."tenant_id" AND o."id" = s."pos_opening_entry_id"
    LEFT JOIN "warehouses" w ON w."tenant_id" = s."tenant_id" AND w."id" = s."warehouse_id"
    LEFT JOIN "work_orders" wo ON wo."tenant_id" = s."tenant_id" AND wo."id" = s."work_order_id"
    LEFT JOIN "warehouses" ww ON ww."tenant_id" = wo."tenant_id" AND ww."id" = wo."warehouse_id"
    LEFT JOIN LATERAL (
      SELECT w2."branch_id" AS branch_id
        FROM "work_orders" wo2
        JOIN "warehouses" w2 ON w2."tenant_id" = wo2."tenant_id" AND w2."id" = wo2."warehouse_id"
       WHERE wo2."tenant_id" = s."tenant_id"
         AND wo2."sale_id" = s."id"
       ORDER BY wo2."id"
       LIMIT 1
    ) wor ON true
    LEFT JOIN "sales_orders" so ON so."tenant_id" = s."tenant_id" AND so."id" = s."sales_order_id"
    LEFT JOIN "warehouses" ws ON ws."tenant_id" = so."tenant_id" AND ws."id" = so."warehouse_id"
    LEFT JOIN "vehicle_sale_details" vsd ON vsd."tenant_id" = s."tenant_id" AND vsd."sale_id" = s."id"
    LEFT JOIN "vehicle_inventory" vi ON vi."tenant_id" = vsd."tenant_id" AND vi."id" = vsd."vehicle_inventory_id"
    LEFT JOIN "warehouses" wv ON wv."tenant_id" = vi."tenant_id" AND wv."id" = vi."warehouse_id"
   WHERE (SELECT count(DISTINCT c.col)
            FROM unnest(ARRAY[o."branch_id", w."branch_id", ww."branch_id", wor."branch_id", ws."branch_id", wv."branch_id"]) AS c(col)
           WHERE c.col IS NOT NULL) > 1;

  -- (6) A stamp that points at the branch of another tenant.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'FOREIGN_BRANCH', x.table_name, x.tenant_id, x.id
    FROM (
      SELECT 'warehouses' AS table_name, w."tenant_id" AS tenant_id, w."id" AS id, w."branch_id" AS branch_id FROM "warehouses" w
      UNION ALL SELECT 'pos_profiles', p."tenant_id", p."id", p."branch_id" FROM "pos_profiles" p
      UNION ALL SELECT 'pos_opening_entries', o."tenant_id", o."id", o."branch_id" FROM "pos_opening_entries" o
      UNION ALL SELECT 'pos_closing_entries', c."tenant_id", c."id", c."branch_id" FROM "pos_closing_entries" c
      UNION ALL SELECT 'sales', s."tenant_id", s."id", s."branch_id" FROM "sales" s
      UNION ALL SELECT 'held_sales', h."tenant_id", h."id", h."branch_id" FROM "held_sales" h
      UNION ALL SELECT 'payments', p."tenant_id", p."id", p."branch_id" FROM "payments" p
      UNION ALL SELECT 'refunds', r."tenant_id", r."id", r."branch_id" FROM "refunds" r
      UNION ALL SELECT 'stock_movements', m."tenant_id", m."id", m."branch_id" FROM "stock_movements" m
      UNION ALL SELECT 'purchase_orders', p."tenant_id", p."id", p."branch_id" FROM "purchase_orders" p
      UNION ALL SELECT 'purchases', p."tenant_id", p."id", p."branch_id" FROM "purchases" p
      UNION ALL SELECT 'work_orders', w."tenant_id", w."id", w."branch_id" FROM "work_orders" w
      UNION ALL SELECT 'restaurant_orders', r."tenant_id", r."id", r."branch_id" FROM "restaurant_orders" r
      UNION ALL SELECT 'appointments', a."tenant_id", a."id", a."branch_id" FROM "appointments" a
      UNION ALL SELECT 'day_end_sessions', d."tenant_id", d."id", d."branch_id" FROM "day_end_sessions" d
      UNION ALL SELECT 'stock_transfers.from', t."tenant_id", t."id", t."from_branch_id" FROM "stock_transfers" t
      UNION ALL SELECT 'stock_transfers.to', t."tenant_id", t."id", t."to_branch_id" FROM "stock_transfers" t
    ) x
   WHERE x.branch_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "branches" b
                      WHERE b."tenant_id" = x.tenant_id
                        AND b."id" = x.branch_id);

  -- (7) A register and its stock location on different branches.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'PROFILE_WAREHOUSE_MISMATCH', 'pos_profiles', p."tenant_id", p."id"
    FROM "pos_profiles" p
    LEFT JOIN "warehouses" w ON w."tenant_id" = p."tenant_id" AND w."id" = p."warehouse_id"
   WHERE w."id" IS NOT NULL
     AND p."branch_id" IS DISTINCT FROM w."branch_id";

  -- (8) A shift whose register and stock location disagree.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'OPENING_EVIDENCE_CONFLICT', 'pos_opening_entries', o."tenant_id", o."id"
    FROM "pos_opening_entries" o
    LEFT JOIN "pos_profiles" p ON p."tenant_id" = o."tenant_id" AND p."id" = o."pos_profile_id"
    LEFT JOIN "warehouses" w ON w."tenant_id" = o."tenant_id" AND w."id" = o."warehouse_id"
   WHERE (p."id" IS NOT NULL AND w."id" IS NOT NULL AND p."branch_id" IS DISTINCT FROM w."branch_id")
      OR (p."id" IS NOT NULL AND o."branch_id" IS DISTINCT FROM p."branch_id");

  -- (8b) An OPEN shift whose stock location is not the stock location of its
  --      register. The ids must agree too, not only the branches.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'OPENING_WAREHOUSE_MISMATCH', 'pos_opening_entries', o."tenant_id", o."id"
    FROM "pos_opening_entries" o
    LEFT JOIN "pos_profiles" p ON p."tenant_id" = o."tenant_id" AND p."id" = o."pos_profile_id"
   WHERE o."status" = 'open'
     AND p."id" IS NOT NULL
     AND o."warehouse_id" IS DISTINCT FROM p."warehouse_id";

  -- (9) A closing of another register than the shift it closes.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'CLOSING_PROFILE_MISMATCH', 'pos_closing_entries', c."tenant_id", c."id"
    FROM "pos_closing_entries" c
    LEFT JOIN "pos_opening_entries" o ON o."tenant_id" = c."tenant_id" AND o."id" = c."opening_entry_id"
   WHERE o."id" IS NOT NULL
     AND c."pos_profile_id" IS DISTINCT FROM o."pos_profile_id";

  -- (10) A work order and its invoice on different branches.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'WORK_ORDER_SALE_BRANCH_MISMATCH', 'work_orders', wo."tenant_id", wo."id"
    FROM "work_orders" wo
    LEFT JOIN "sales" s ON s."tenant_id" = wo."tenant_id" AND s."id" = wo."sale_id"
   WHERE s."id" IS NOT NULL
     AND wo."branch_id" IS DISTINCT FROM s."branch_id";
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'WORK_ORDER_SALE_BRANCH_MISMATCH', 'sales', s."tenant_id", s."id"
    FROM "sales" s
    LEFT JOIN "work_orders" wo ON wo."tenant_id" = s."tenant_id" AND wo."id" = s."work_order_id"
   WHERE wo."id" IS NOT NULL
     AND s."branch_id" IS DISTINCT FROM wo."branch_id";

  -- (11) A restaurant order and its invoice on different branches.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'RESTAURANT_ORDER_SALE_BRANCH_MISMATCH', 'restaurant_orders', r."tenant_id", r."id"
    FROM "restaurant_orders" r
    LEFT JOIN "sales" s ON s."tenant_id" = r."tenant_id" AND s."id" = r."sale_id"
   WHERE s."id" IS NOT NULL
     AND r."branch_id" IS DISTINCT FROM s."branch_id";
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'RESTAURANT_ORDER_SALE_BRANCH_MISMATCH', 'sales', s."tenant_id", s."id"
    FROM "sales" s
    LEFT JOIN "restaurant_orders" r ON r."tenant_id" = s."tenant_id" AND r."id" = s."restaurant_order_id"
   WHERE r."id" IS NOT NULL
     AND s."branch_id" IS DISTINCT FROM r."branch_id";

  -- (12) A purchase whose receiving stock location is on another branch than
  --      its order, or than the invoice it was made against.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'PURCHASE_PO_BRANCH_MISMATCH', 'purchases', p."tenant_id", p."id"
    FROM "purchases" p
    LEFT JOIN "warehouses" w ON w."tenant_id" = p."tenant_id" AND w."id" = p."warehouse_id"
    LEFT JOIN "purchase_orders" po ON po."tenant_id" = p."tenant_id" AND po."id" = p."purchase_order_id"
   WHERE w."branch_id" IS NOT NULL
     AND po."branch_id" IS NOT NULL
     AND w."branch_id" IS DISTINCT FROM po."branch_id";
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'PURCHASE_ORIGIN_BRANCH_MISMATCH', 'purchases', p."tenant_id", p."id"
    FROM "purchases" p
    LEFT JOIN "purchases" o ON o."tenant_id" = p."tenant_id" AND o."id" = p."return_against"
   WHERE o."id" IS NOT NULL
     AND p."branch_id" IS DISTINCT FROM o."branch_id";

  -- (13) A recurring child whose work order is on another branch than its
  --      parent.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'RECURRING_APPOINTMENT_BRANCH_MISMATCH', 'appointments', a."tenant_id", a."id"
    FROM "appointments" a
    LEFT JOIN "work_orders" wo ON wo."tenant_id" = a."tenant_id" AND wo."id" = a."work_order_id"
    LEFT JOIN "appointments" p ON p."tenant_id" = a."tenant_id" AND p."id" = a."parent_appointment_id"
   WHERE p."id" IS NOT NULL
     AND wo."branch_id" IS NOT NULL
     AND wo."branch_id" IS DISTINCT FROM p."branch_id";

  -- (14) A movement whose stock location is on another branch than the
  --      document it refers to.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'MOVEMENT_DOCUMENT_BRANCH_MISMATCH', 'stock_movements', m."tenant_id", m."id"
    FROM "stock_movements" m
    LEFT JOIN LATERAL (
      SELECT CASE m."reference_type"
               WHEN 'sale' THEN (SELECT s."branch_id"
                                   FROM "sales" s
                                  WHERE s."tenant_id" = m."tenant_id"
                                    AND s."id" = m."reference_id")
               WHEN 'return' THEN (SELECT s."branch_id"
                                     FROM "sales" s
                                    WHERE s."tenant_id" = m."tenant_id"
                                      AND s."id" = m."reference_id")
               WHEN 'purchase' THEN (SELECT p."branch_id"
                                       FROM "purchases" p
                                      WHERE p."tenant_id" = m."tenant_id"
                                        AND p."id" = m."reference_id")
               WHEN 'work_order' THEN (SELECT wo."branch_id"
                                         FROM "work_orders" wo
                                        WHERE wo."tenant_id" = m."tenant_id"
                                          AND wo."id" = m."reference_id")
               WHEN 'stock_transfer' THEN
                 CASE m."type"
                   WHEN 'out' THEN (SELECT t."from_branch_id"
                                     FROM "stock_transfers" t
                                    WHERE t."tenant_id" = m."tenant_id"
                                      AND t."id" = m."reference_id")
                   WHEN 'in' THEN (SELECT t."to_branch_id"
                                    FROM "stock_transfers" t
                                   WHERE t."tenant_id" = m."tenant_id"
                                     AND t."id" = m."reference_id")
                   ELSE NULL
                 END
               WHEN 'stock_transfer_cancelled' THEN
                 CASE m."type"
                   WHEN 'out' THEN (SELECT t."to_branch_id"
                                     FROM "stock_transfers" t
                                    WHERE t."tenant_id" = m."tenant_id"
                                      AND t."id" = m."reference_id")
                   WHEN 'in' THEN (SELECT t."from_branch_id"
                                    FROM "stock_transfers" t
                                   WHERE t."tenant_id" = m."tenant_id"
                                     AND t."id" = m."reference_id")
                   ELSE NULL
                 END
               ELSE NULL
             END AS branch_id
    ) doc ON true
   WHERE m."reference_id" IS NOT NULL
     AND m."reference_type" IN ('sale','return','purchase','work_order','stock_transfer','stock_transfer_cancelled')
     AND doc."branch_id" IS NOT NULL
     AND m."branch_id" IS DISTINCT FROM doc."branch_id";

  -- (15) A refund whose original link is not the original of the return it
  --      was paid against.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'REFUND_ORIGIN_MISMATCH', 'refunds', r."tenant_id", r."id"
    FROM "refunds" r
    LEFT JOIN "sales" s ON s."tenant_id" = r."tenant_id" AND s."id" = r."sale_id"
   WHERE r."original_sale_id" IS NOT NULL
     AND s."id" IS NOT NULL
     AND r."original_sale_id" IS DISTINCT FROM COALESCE(s."return_against", s."id");

  -- (16) A return whose recorded origin branch is not the branch of the
  --      invoice it was made against.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'RETURN_ORIGIN_BRANCH_MISMATCH', 'sales', s."tenant_id", s."id"
    FROM "sales" s
    LEFT JOIN "sales" o ON o."tenant_id" = s."tenant_id" AND o."id" = s."return_against"
   WHERE o."id" IS NOT NULL
     AND s."original_branch_id" IS NOT NULL
     AND s."original_branch_id" IS DISTINCT FROM o."branch_id";

  SELECT count(*) INTO v_count FROM branch_contract_finding_0143;

  IF v_count > 0 THEN
    SELECT string_agg(
             format('reason=%s table=%s tenant=%s rows=%s ids=%s',
                    x.reason, x.table_name, x.tenant_id, x.rows, x.ids),
             E'\n  ' ORDER BY x.reason, x.table_name, x.tenant_id)
      INTO v_summary
      FROM (
        SELECT f.reason, f.table_name, f.tenant_id, count(*)::bigint AS rows,
               (SELECT string_agg(s.id::text, ', ' ORDER BY s.id)
                  FROM (SELECT g.row_id AS id
                          FROM branch_contract_finding_0143 g
                         WHERE g.reason = f.reason
                           AND g.table_name = f.table_name
                           AND g.tenant_id = f.tenant_id
                         ORDER BY g.row_id
                         LIMIT 20) s) AS ids
          FROM branch_contract_finding_0143 f
         GROUP BY f.reason, f.table_name, f.tenant_id
      ) x;
    RAISE EXCEPTION 'Station 1.8 branch contract preflight failed: % finding(s). Rows: %', v_count, v_summary;
  END IF;
END
$branch_contract$;
--> statement-breakpoint

-- ===========================================================================
-- 8. The contract: the parent keys of the branch.
--
-- The parent triple carries the tenant, the branch and the id of the
-- parent, so a child of one branch can never point at a parent of another
-- branch. The semantics are MATCH SIMPLE: a NULL optional parent (a hold
-- without a shift, a return without an invoice) stays valid.
-- ===========================================================================
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_branch_id_sale_id_fkey" FOREIGN KEY ("tenant_id","branch_id","sale_id") REFERENCES "public"."sales"("tenant_id","branch_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_tenant_id_branch_id_sale_id_fkey" FOREIGN KEY ("tenant_id","branch_id","sale_id") REFERENCES "public"."sales"("tenant_id","branch_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "pos_closing_entries" ADD CONSTRAINT "pos_closing_entries_tenant_id_branch_id_opening_entry_id_fkey" FOREIGN KEY ("tenant_id","branch_id","opening_entry_id") REFERENCES "public"."pos_opening_entries"("tenant_id","branch_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_tenant_id_branch_id_pos_opening_entry_id_fkey" FOREIGN KEY ("tenant_id","branch_id","pos_opening_entry_id") REFERENCES "public"."pos_opening_entries"("tenant_id","branch_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "held_sales" ADD CONSTRAINT "held_sales_tenant_id_branch_id_pos_opening_entry_id_fkey" FOREIGN KEY ("tenant_id","branch_id","pos_opening_entry_id") REFERENCES "public"."pos_opening_entries"("tenant_id","branch_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint

-- The origin of a return is the invoice it was made against. The pair of
-- the origin branch and the origin invoice is checked against the sale
-- itself, so the recorded origin branch can never name another branch of
-- the same invoice.
ALTER TABLE "sales" ADD CONSTRAINT "sales_tenant_id_original_branch_id_return_against_fkey" FOREIGN KEY ("tenant_id","original_branch_id","return_against") REFERENCES "public"."sales"("tenant_id","branch_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint

-- The audit link of a refund is a sale of the same tenant.
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_tenant_id_original_sale_id_fkey" FOREIGN KEY ("tenant_id","original_sale_id") REFERENCES "public"."sales"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint

-- The invoice a return was made against is a sale of the same tenant.
ALTER TABLE "sales" ADD CONSTRAINT "sales_tenant_id_return_against_fkey" FOREIGN KEY ("tenant_id","return_against") REFERENCES "public"."sales"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint

-- The origin of a return and the invoice it was made against belong
-- together: a return always names the branch of its invoice. The check is
-- only added when the data allows it; a legacy return without an invoice
-- is reported instead of blocking the release.
DO $origin_fields_together$
DECLARE
  v_violations bigint;
BEGIN
  SELECT count(*) INTO v_violations
    FROM "sales" s
   WHERE (s."original_branch_id" IS NULL) <> (s."return_against" IS NULL);

  IF v_violations = 0 THEN
    ALTER TABLE "sales"
      ADD CONSTRAINT "sales_origin_branch_and_return_together_check"
      CHECK (("original_branch_id" IS NULL) = ("return_against" IS NULL));
  ELSE
    RAISE NOTICE 'Station 1.8: % sale(s) name a return without an origin branch or the other way round. The check sales_origin_branch_and_return_together_check is not added.', v_violations;
  END IF;
END
$origin_fields_together$;
--> statement-breakpoint

-- ===========================================================================
-- 9. The contract: every required stamp is NOT NULL.
--
-- The optional links stay nullable: the shift of a hold without a shift and
-- the origin branch of a return without an invoice are unknown, and an
-- unknown is not a zero.
-- ===========================================================================
ALTER TABLE "warehouses" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "pos_profiles" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "pos_opening_entries" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "pos_closing_entries" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "sales" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "held_sales" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "refunds" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "stock_movements" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "purchase_orders" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "purchases" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "work_orders" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "appointments" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "day_end_sessions" ALTER COLUMN "branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "stock_transfers" ALTER COLUMN "from_branch_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "stock_transfers" ALTER COLUMN "to_branch_id" SET NOT NULL;

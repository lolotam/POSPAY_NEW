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
-- The default branch is the answer of the last resort: it is used only
-- where the section 2 of the spec allows it, and every row that falls back
-- to it is visible in the preflight below as a row of the default.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. The resources: a stock location and a register.
-- ---------------------------------------------------------------------------

-- A stock location without a branch goes to the default branch of its
-- tenant (K4 of 1.7). A tenant without a default branch keeps the NULL and
-- is reported by the preflight.
UPDATE "warehouses" w
   SET "branch_id" = b."id"
  FROM "branches" b
 WHERE w."branch_id" IS NULL
   AND b."tenant_id" = w."tenant_id"
   AND b."is_default" = true;
--> statement-breakpoint

-- A register follows its stock location. A register without a stock
-- location goes to the default branch. A register that names a stock
-- location of another tenant is left alone and reported.
UPDATE "pos_profiles" p
   SET "branch_id" = COALESCE(
         (SELECT w."branch_id"
            FROM "warehouses" w
           WHERE w."tenant_id" = p."tenant_id"
             AND w."id" = p."warehouse_id"),
         (SELECT b."id"
            FROM "branches" b
           WHERE b."tenant_id" = p."tenant_id"
             AND b."is_default" = true))
 WHERE p."branch_id" IS NULL
   AND (p."warehouse_id" IS NULL
        OR EXISTS (SELECT 1 FROM "warehouses" w
                    WHERE w."tenant_id" = p."tenant_id"
                      AND w."id" = p."warehouse_id"));
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. The shifts.
-- ---------------------------------------------------------------------------

-- A shift takes the branch of its register. The stock location of the shift
-- is checked independently by the preflight: a shift whose register and
-- stock location disagree is a contradiction, never a guess.
UPDATE "pos_opening_entries" o
   SET "branch_id" = COALESCE(
         (SELECT p."branch_id"
            FROM "pos_profiles" p
           WHERE p."tenant_id" = o."tenant_id"
             AND p."id" = o."pos_profile_id"),
         (SELECT w."branch_id"
            FROM "warehouses" w
           WHERE w."tenant_id" = o."tenant_id"
             AND w."id" = o."warehouse_id"))
 WHERE o."branch_id" IS NULL
   AND EXISTS (SELECT 1 FROM "pos_profiles" p
                WHERE p."tenant_id" = o."tenant_id"
                  AND p."id" = o."pos_profile_id")
   AND EXISTS (SELECT 1 FROM "warehouses" w
                WHERE w."tenant_id" = o."tenant_id"
                  AND w."id" = o."warehouse_id");
--> statement-breakpoint

-- A closing takes the stamp of the shift it closes. The register of the
-- closing is checked against the register of the shift by the preflight.
UPDATE "pos_closing_entries" c
   SET "branch_id" = (SELECT o."branch_id"
                        FROM "pos_opening_entries" o
                       WHERE o."tenant_id" = c."tenant_id"
                         AND o."id" = c."opening_entry_id")
 WHERE c."branch_id" IS NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. The sales and the holds.
-- ---------------------------------------------------------------------------

-- A sale takes the stamp of its shift, then the stock location of the work
-- order it was invoiced from, then its own stock location, then the default
-- branch. The link between a work order and its invoice is mutual, so it is
-- NOT evidence: the evidence of the work order is its own stock location.
UPDATE "sales" s
   SET "branch_id" = COALESCE(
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
            FROM "warehouses" w
           WHERE w."tenant_id" = s."tenant_id"
             AND w."id" = s."warehouse_id"),
         (SELECT b."id"
            FROM "branches" b
           WHERE b."tenant_id" = s."tenant_id"
             AND b."is_default" = true))
 WHERE s."branch_id" IS NULL;
--> statement-breakpoint

-- The origin branch of a return is the branch of the invoice it was made
-- against. A return without an invoice stays NULL: the origin of a return
-- without an invoice is unknown.
UPDATE "sales" s
   SET "original_branch_id" = (SELECT o."branch_id"
                                 FROM "sales" o
                                WHERE o."tenant_id" = s."tenant_id"
                                  AND o."id" = s."return_against")
 WHERE s."original_branch_id" IS NULL
   AND s."return_against" IS NOT NULL;
--> statement-breakpoint

-- A hold takes the stamp of the shift it was taken in, then its own stock
-- location, then the default branch. A legacy hold without a shift keeps a
-- NULL shift link: the cashier, the time and the stock location do not
-- prove which shift owned the hold.
UPDATE "held_sales" h
   SET "branch_id" = COALESCE(
         (SELECT o."branch_id"
            FROM "pos_opening_entries" o
           WHERE o."tenant_id" = h."tenant_id"
             AND o."id" = h."pos_opening_entry_id"),
         (SELECT w."branch_id"
            FROM "warehouses" w
           WHERE w."tenant_id" = h."tenant_id"
             AND w."id" = h."warehouse_id"),
         (SELECT b."id"
            FROM "branches" b
           WHERE b."tenant_id" = h."tenant_id"
             AND b."is_default" = true))
 WHERE h."branch_id" IS NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. The source documents.
-- ---------------------------------------------------------------------------

-- A work order takes its own stock location, then the invoice it was
-- invoiced from, then the default branch. The invoice is read after the
-- sales above, so the pair is resolved from the independent evidence of
-- both sides and never from the mutual link.
UPDATE "work_orders" wo
   SET "branch_id" = COALESCE(
         (SELECT w."branch_id"
            FROM "warehouses" w
           WHERE w."tenant_id" = wo."tenant_id"
             AND w."id" = wo."warehouse_id"),
         (SELECT s."branch_id"
            FROM "sales" s
           WHERE s."tenant_id" = wo."tenant_id"
             AND s."id" = wo."sale_id"),
         (SELECT b."id"
            FROM "branches" b
           WHERE b."tenant_id" = wo."tenant_id"
             AND b."is_default" = true))
 WHERE wo."branch_id" IS NULL;
--> statement-breakpoint

-- A restaurant order has no stock location and no register of its own, so
-- it takes the branch of the invoice it was invoiced from, then the default
-- branch. The table of the order stays tenant wide.
UPDATE "restaurant_orders" r
   SET "branch_id" = COALESCE(
         (SELECT s."branch_id"
            FROM "sales" s
           WHERE s."tenant_id" = r."tenant_id"
             AND s."id" = r."sale_id"),
         (SELECT b."id"
            FROM "branches" b
           WHERE b."tenant_id" = r."tenant_id"
             AND b."is_default" = true))
 WHERE r."branch_id" IS NULL;
--> statement-breakpoint

-- A purchase order takes the branch of its receiving stock location.
UPDATE "purchase_orders" p
   SET "branch_id" = (SELECT w."branch_id"
                        FROM "warehouses" w
                       WHERE w."tenant_id" = p."tenant_id"
                         AND w."id" = p."warehouse_id")
 WHERE p."branch_id" IS NULL;
--> statement-breakpoint

-- A purchase invoice takes its receiving stock location, then the order it
-- was invoiced from. The default branch is NOT taken here: a return of a
-- purchase is resolved from the invoice it was made against, and the
-- default branch of the tenant would hide that link.
UPDATE "purchases" p
   SET "branch_id" = COALESCE(
         (SELECT w."branch_id"
            FROM "warehouses" w
           WHERE w."tenant_id" = p."tenant_id"
             AND w."id" = p."warehouse_id"),
         (SELECT po."branch_id"
            FROM "purchase_orders" po
           WHERE po."tenant_id" = p."tenant_id"
             AND po."id" = p."purchase_order_id"))
 WHERE p."branch_id" IS NULL;
--> statement-breakpoint

-- A return of a purchase follows the invoice it was made against. This step
-- runs BEFORE the default branch of the tenant can reach a return, so a
-- return without a stock location and without an order of its own takes the
-- branch of its invoice and never the default. The loop walks the chain of
-- returns: every pass fills one more link, and a chain that never resolves
-- stops the loop instead of guessing.
DO $purchase_returns$
DECLARE
  v_changed integer;
BEGIN
  LOOP
    UPDATE "purchases" p
       SET "branch_id" = (SELECT o."branch_id"
                            FROM "purchases" o
                           WHERE o."tenant_id" = p."tenant_id"
                             AND o."id" = p."return_against")
     WHERE p."branch_id" IS NULL
       AND p."return_against" IS NOT NULL
       AND EXISTS (SELECT 1 FROM "purchases" o
                    WHERE o."tenant_id" = p."tenant_id"
                      AND o."id" = p."return_against"
                      AND o."branch_id" IS NOT NULL);
    GET DIAGNOSTICS v_changed = ROW_COUNT;
    EXIT WHEN v_changed = 0;
  END LOOP;
END
$purchase_returns$;
--> statement-breakpoint

-- A purchase that is not a return takes the default branch of its tenant
-- when it has no stock location and no order of its own. A return is never
-- defaulted here: it is resolved from the invoice it was made against, and
-- a return whose invoice stays unresolved is reported by the preflight
-- below instead of being guessed.
UPDATE "purchases" p
   SET "branch_id" = (SELECT b."id"
                        FROM "branches" b
                       WHERE b."tenant_id" = p."tenant_id"
                         AND b."is_default" = true)
 WHERE p."branch_id" IS NULL
   AND p."return_against" IS NULL;
--> statement-breakpoint

-- The default branch above may have resolved the invoice a return was made
-- against, so the chain of returns is walked once more: a return follows
-- the invoice it was made against even when that invoice itself fell back
-- to the default branch of the tenant.
DO $purchase_returns_after_default$
DECLARE
  v_changed integer;
BEGIN
  LOOP
    UPDATE "purchases" p
       SET "branch_id" = (SELECT o."branch_id"
                            FROM "purchases" o
                           WHERE o."tenant_id" = p."tenant_id"
                             AND o."id" = p."return_against")
     WHERE p."branch_id" IS NULL
       AND p."return_against" IS NOT NULL
       AND EXISTS (SELECT 1 FROM "purchases" o
                    WHERE o."tenant_id" = p."tenant_id"
                      AND o."id" = p."return_against"
                      AND o."branch_id" IS NOT NULL);
    GET DIAGNOSTICS v_changed = ROW_COUNT;
    EXIT WHEN v_changed = 0;
  END LOOP;
END
$purchase_returns_after_default$;
--> statement-breakpoint

-- An appointment takes the branch of the work order it belongs to. The
-- default branch is NOT taken here: a recurring child is resolved from its
-- parent, and the default branch of the tenant would hide that link.
UPDATE "appointments" a
   SET "branch_id" = (SELECT wo."branch_id"
                        FROM "work_orders" wo
                       WHERE wo."tenant_id" = a."tenant_id"
                         AND wo."id" = a."work_order_id")
 WHERE a."branch_id" IS NULL;
--> statement-breakpoint

-- The recurring children follow their parent. This step runs BEFORE the
-- default branch of the tenant can reach a child, so a recurring child
-- without a work order of its own takes the branch of its parent and
-- never the default.
DO $appointment_recurrence$
DECLARE
  v_changed integer;
BEGIN
  LOOP
    UPDATE "appointments" a
       SET "branch_id" = (SELECT p."branch_id"
                            FROM "appointments" p
                           WHERE p."tenant_id" = a."tenant_id"
                             AND p."id" = a."parent_appointment_id")
     WHERE a."branch_id" IS NULL
       AND a."parent_appointment_id" IS NOT NULL
       AND EXISTS (SELECT 1 FROM "appointments" p
                    WHERE p."tenant_id" = a."tenant_id"
                      AND p."id" = a."parent_appointment_id"
                      AND p."branch_id" IS NOT NULL);
    GET DIAGNOSTICS v_changed = ROW_COUNT;
    EXIT WHEN v_changed = 0;
  END LOOP;
END
$appointment_recurrence$;
--> statement-breakpoint

-- An appointment that is not a recurring child takes the default branch of
-- its tenant when it has no work order of its own. A recurring child is
-- never defaulted here: it is resolved from its parent, and a child whose
-- parent stays unresolved is reported by the preflight below instead of
-- being guessed.
UPDATE "appointments" a
   SET "branch_id" = (SELECT b."id"
                        FROM "branches" b
                       WHERE b."tenant_id" = a."tenant_id"
                         AND b."is_default" = true)
 WHERE a."branch_id" IS NULL
   AND a."parent_appointment_id" IS NULL;
--> statement-breakpoint

-- The default branch above may have resolved the parent of a recurring
-- child, so the chain of the recurring children is walked once more: a
-- child follows its parent even when that parent itself fell back to the
-- default branch of the tenant.
DO $appointment_recurrence_after_default$
DECLARE
  v_changed integer;
BEGIN
  LOOP
    UPDATE "appointments" a
       SET "branch_id" = (SELECT p."branch_id"
                            FROM "appointments" p
                           WHERE p."tenant_id" = a."tenant_id"
                             AND p."id" = a."parent_appointment_id")
     WHERE a."branch_id" IS NULL
       AND a."parent_appointment_id" IS NOT NULL
       AND EXISTS (SELECT 1 FROM "appointments" p
                    WHERE p."tenant_id" = a."tenant_id"
                      AND p."id" = a."parent_appointment_id"
                      AND p."branch_id" IS NOT NULL);
    GET DIAGNOSTICS v_changed = ROW_COUNT;
    EXIT WHEN v_changed = 0;
  END LOOP;
END
$appointment_recurrence_after_default$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 5. The children of the sales.
-- ---------------------------------------------------------------------------

-- A payment takes the stamp of the invoice it was paid against.
UPDATE "payments" p
   SET "branch_id" = (SELECT s."branch_id"
                        FROM "sales" s
                       WHERE s."tenant_id" = p."tenant_id"
                         AND s."id" = p."sale_id")
 WHERE p."branch_id" IS NULL;
--> statement-breakpoint

-- A refund takes the stamp of the return invoice it was paid against.
UPDATE "refunds" r
   SET "branch_id" = (SELECT s."branch_id"
                        FROM "sales" s
                       WHERE s."tenant_id" = r."tenant_id"
                         AND s."id" = r."sale_id")
 WHERE r."branch_id" IS NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 6. The transfer ends and the stock movements.
-- ---------------------------------------------------------------------------

-- A transfer has two ends, and each end takes the branch of its own stock
-- location.
UPDATE "stock_transfers" t
   SET "from_branch_id" = (SELECT w."branch_id"
                             FROM "warehouses" w
                            WHERE w."tenant_id" = t."tenant_id"
                              AND w."id" = t."from_warehouse_id"),
       "to_branch_id" = (SELECT w."branch_id"
                           FROM "warehouses" w
                          WHERE w."tenant_id" = t."tenant_id"
                            AND w."id" = t."to_warehouse_id")
 WHERE t."from_branch_id" IS NULL
    OR t."to_branch_id" IS NULL;
--> statement-breakpoint

-- A movement takes the branch of the stock location it moved the goods of.
-- A legacy movement without a stock location takes the branch of the
-- document it refers to, and the direction of the movement decides the end
-- of a transfer: the shipment leaves the source, the receipt arrives at the
-- destination, and the cancellation of a transfer reverses the leg. Only a
-- company with a single branch falls back to that branch; every other
-- movement without evidence stays NULL and is reported.
UPDATE "stock_movements" m
   SET "branch_id" = COALESCE(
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
         (SELECT b."id"
            FROM "branches" b
           WHERE b."tenant_id" = m."tenant_id"
             AND b."is_default" = true
             AND (SELECT count(*)
                    FROM "branches" b2
                   WHERE b2."tenant_id" = m."tenant_id") = 1))
 WHERE m."branch_id" IS NULL;
--> statement-breakpoint

-- A day end session is a session of the tenant, so it takes the default
-- branch.
UPDATE "day_end_sessions" d
   SET "branch_id" = (SELECT b."id"
                        FROM "branches" b
                       WHERE b."tenant_id" = d."tenant_id"
                         AND b."is_default" = true)
 WHERE d."branch_id" IS NULL;
--> statement-breakpoint

-- ===========================================================================
-- 7. The preflight.
--
-- Every stamp has to be there and every stamp has to agree with the stamp of
-- its parent. A finding aborts the whole migration with the reason, the
-- table, the tenant and the ids of the rows, so the data can be repaired
-- and the migration can be run again.
-- ===========================================================================
DO $branch_contract$
DECLARE
  v_count bigint;
  v_summary text;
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

  -- (2) A child whose stamp differs from the stamp of its parent.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'CHILD_PARENT_MISMATCH', 'payments', p."tenant_id", p."id"
    FROM "payments" p
    JOIN "sales" s ON s."tenant_id" = p."tenant_id" AND s."id" = p."sale_id"
   WHERE p."branch_id" IS DISTINCT FROM s."branch_id";
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'CHILD_PARENT_MISMATCH', 'refunds', r."tenant_id", r."id"
    FROM "refunds" r
    JOIN "sales" s ON s."tenant_id" = r."tenant_id" AND s."id" = r."sale_id"
   WHERE r."branch_id" IS DISTINCT FROM s."branch_id";
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'CHILD_PARENT_MISMATCH', 'pos_closing_entries', c."tenant_id", c."id"
    FROM "pos_closing_entries" c
    JOIN "pos_opening_entries" o ON o."tenant_id" = c."tenant_id" AND o."id" = c."opening_entry_id"
   WHERE c."branch_id" IS DISTINCT FROM o."branch_id";
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'CHILD_PARENT_MISMATCH', 'sales', s."tenant_id", s."id"
    FROM "sales" s
    JOIN "pos_opening_entries" o ON o."tenant_id" = s."tenant_id" AND o."id" = s."pos_opening_entry_id"
   WHERE s."branch_id" IS DISTINCT FROM o."branch_id";
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'CHILD_PARENT_MISMATCH', 'held_sales', h."tenant_id", h."id"
    FROM "held_sales" h
    JOIN "pos_opening_entries" o ON o."tenant_id" = h."tenant_id" AND o."id" = h."pos_opening_entry_id"
   WHERE h."branch_id" IS DISTINCT FROM o."branch_id";

  -- (3) A sale whose independent sources disagree.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'SALE_EVIDENCE_CONFLICT', 'sales', s."tenant_id", s."id"
    FROM "sales" s
    LEFT JOIN "pos_opening_entries" o ON o."tenant_id" = s."tenant_id" AND o."id" = s."pos_opening_entry_id"
    LEFT JOIN "warehouses" w ON w."tenant_id" = s."tenant_id" AND w."id" = s."warehouse_id"
    LEFT JOIN "work_orders" wo ON wo."tenant_id" = s."tenant_id" AND wo."id" = s."work_order_id"
    LEFT JOIN "warehouses" ww ON ww."tenant_id" = s."tenant_id" AND ww."id" = wo."warehouse_id"
   WHERE (o."branch_id" IS NOT NULL AND w."branch_id" IS NOT NULL AND o."branch_id" IS DISTINCT FROM w."branch_id")
      OR (o."branch_id" IS NOT NULL AND ww."branch_id" IS NOT NULL AND o."branch_id" IS DISTINCT FROM ww."branch_id")
      OR (w."branch_id" IS NOT NULL AND ww."branch_id" IS NOT NULL AND w."branch_id" IS DISTINCT FROM ww."branch_id");

  -- (4) A stamp that points at the branch of another tenant.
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

  -- (5) A register and its stock location on different branches.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'PROFILE_WAREHOUSE_MISMATCH', 'pos_profiles', p."tenant_id", p."id"
    FROM "pos_profiles" p
    JOIN "warehouses" w ON w."tenant_id" = p."tenant_id" AND w."id" = p."warehouse_id"
   WHERE p."branch_id" IS DISTINCT FROM w."branch_id";

  -- (6) A shift whose register and stock location disagree.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'OPENING_EVIDENCE_CONFLICT', 'pos_opening_entries', o."tenant_id", o."id"
    FROM "pos_opening_entries" o
    JOIN "pos_profiles" p ON p."tenant_id" = o."tenant_id" AND p."id" = o."pos_profile_id"
    JOIN "warehouses" w ON w."tenant_id" = o."tenant_id" AND w."id" = o."warehouse_id"
   WHERE p."branch_id" IS DISTINCT FROM w."branch_id"
      OR o."branch_id" IS DISTINCT FROM p."branch_id";

  -- (7) A closing of another register than the shift it closes.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'CLOSING_PROFILE_MISMATCH', 'pos_closing_entries', c."tenant_id", c."id"
    FROM "pos_closing_entries" c
    JOIN "pos_opening_entries" o ON o."tenant_id" = c."tenant_id" AND o."id" = c."opening_entry_id"
   WHERE c."pos_profile_id" IS DISTINCT FROM o."pos_profile_id";

  -- (8) An origin link that points at a row that does not exist.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'DANGLING_RETURN_ORIGIN', 'sales', s."tenant_id", s."id"
    FROM "sales" s
   WHERE s."return_against" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "sales" o
                      WHERE o."tenant_id" = s."tenant_id"
                        AND o."id" = s."return_against");
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'DANGLING_REFUND_ORIGIN', 'refunds', r."tenant_id", r."id"
    FROM "refunds" r
   WHERE r."original_sale_id" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "sales" o
                      WHERE o."tenant_id" = r."tenant_id"
                        AND o."id" = r."original_sale_id");
  -- (8b) The origins of the new leftover cases: a purchase return whose
  --      invoice does not exist and a recurring child whose parent does
  --      not exist. Such a row keeps a NULL stamp (it is never guessed)
  --      and the missing origin is named here.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'DANGLING_PURCHASE_RETURN_ORIGIN', 'purchases', p."tenant_id", p."id"
    FROM "purchases" p
   WHERE p."return_against" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "purchases" o
                      WHERE o."tenant_id" = p."tenant_id"
                        AND o."id" = p."return_against");
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'DANGLING_APPOINTMENT_PARENT', 'appointments', a."tenant_id", a."id"
    FROM "appointments" a
   WHERE a."parent_appointment_id" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "appointments" p
                      WHERE p."tenant_id" = a."tenant_id"
                        AND p."id" = a."parent_appointment_id");

  -- (9) A return whose recorded origin branch is not the branch of the
  --     invoice it was made against.
  INSERT INTO branch_contract_finding_0143 (reason, table_name, tenant_id, row_id)
  SELECT 'RETURN_ORIGIN_BRANCH_MISMATCH', 'sales', s."tenant_id", s."id"
    FROM "sales" s
    JOIN "sales" o ON o."tenant_id" = s."tenant_id" AND o."id" = s."return_against"
   WHERE s."original_branch_id" IS NOT NULL
     AND s."original_branch_id" IS DISTINCT FROM o."branch_id";

  SELECT count(*) INTO v_count FROM branch_contract_finding_0143;

  IF v_count > 0 THEN
    SELECT string_agg(
             format('reason=%s table=%s tenant=%s rows=%s ids=%s',
                    x.reason, x.table_name, x.tenant_id, x.rows, x.ids),
             E'
  ' ORDER BY x.reason, x.table_name, x.tenant_id)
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

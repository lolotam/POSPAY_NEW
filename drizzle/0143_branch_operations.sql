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

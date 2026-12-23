ALTER TABLE "tenants" ADD COLUMN "service_charge_enabled" boolean DEFAULT false NOT NULL
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "service_charge_rate_bps" integer
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "service_charge_revision" bigint DEFAULT 0 NOT NULL
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "service_charge_updated_at" timestamp with time zone
--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_service_charge_rate_check" CHECK ((NOT service_charge_enabled AND service_charge_rate_bps IS NULL) OR (service_charge_enabled AND service_charge_rate_bps IS NOT NULL AND service_charge_rate_bps BETWEEN 1 AND 10000))
--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_service_charge_revision_check" CHECK (service_charge_revision >= 0)
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "service_policy_revision" bigint
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "service_rate_bps" integer
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "service_base" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "service_amount" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "service_currency" varchar(3)
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "service_removed_at" timestamp with time zone
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "service_removed_amount" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "service_removal_id" uuid
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD CONSTRAINT "restaurant_orders_service_snapshot_check" CHECK (num_nonnulls(service_policy_revision, service_rate_bps, service_base, service_amount, service_currency) = 0 OR (num_nonnulls(service_policy_revision, service_rate_bps, service_base, service_amount, service_currency) = 5 AND service_policy_revision >= 0 AND service_rate_bps BETWEEN 0 AND 10000 AND service_base >= 0 AND service_base < 'Infinity'::numeric AND service_amount >= 0 AND service_amount < 'Infinity'::numeric AND service_currency IN ('KWD','BHD','OMR','AED','SAR','QAR')))
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD CONSTRAINT "restaurant_orders_service_removal_check" CHECK ((service_removed_at IS NULL AND service_removed_amount IS NULL AND service_removal_id IS NULL) OR (service_removed_at IS NOT NULL AND service_removed_amount IS NOT NULL AND service_removal_id IS NOT NULL AND service_removed_amount > 0 AND service_removed_amount < 'Infinity'::numeric AND service_amount IS NOT NULL AND service_amount = 0))
--> statement-breakpoint
CREATE UNIQUE INDEX "ro_service_removal_uidx" ON "restaurant_orders" USING btree ("tenant_id","service_removal_id") WHERE "restaurant_orders"."service_removal_id" IS NOT NULL
--> statement-breakpoint
CREATE FUNCTION public.guard_restaurant_service_removal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  IF OLD.service_removal_id IS NOT NULL OR OLD.service_removed_at IS NOT NULL OR OLD.service_removed_amount IS NOT NULL THEN
    IF NEW.service_removal_id IS DISTINCT FROM OLD.service_removal_id
      OR NEW.service_removed_at IS DISTINCT FROM OLD.service_removed_at
      OR NEW.service_removed_amount IS DISTINCT FROM OLD.service_removed_amount
      OR NEW.service_amount IS DISTINCT FROM OLD.service_amount
      OR NEW.service_rate_bps IS DISTINCT FROM OLD.service_rate_bps
      OR NEW.service_policy_revision IS DISTINCT FROM OLD.service_policy_revision
      OR NEW.service_currency IS DISTINCT FROM OLD.service_currency
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P4018', MESSAGE = 'RESTAURANT_SERVICE_REMOVAL_IMMUTABLE';
    END IF;
  END IF;
  RETURN NEW;
END;
$body$
--> statement-breakpoint
CREATE TRIGGER guard_restaurant_service_removal BEFORE UPDATE ON public.restaurant_orders
FOR EACH ROW EXECUTE FUNCTION public.guard_restaurant_service_removal()
--> statement-breakpoint
ALTER TABLE "restaurant_bill_parts" ADD COLUMN "service_amount" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "restaurant_bill_parts" ADD CONSTRAINT "restaurant_bill_parts_service_amount_check" CHECK (service_amount >= 0 AND service_amount < 'Infinity'::numeric)
--> statement-breakpoint
ALTER TABLE "restaurant_bill_part_lines" ADD COLUMN "service_eligible_base" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "restaurant_bill_part_lines" ADD CONSTRAINT "restaurant_bill_part_lines_service_eligible_base_check" CHECK (service_eligible_base >= 0 AND service_eligible_base < 'Infinity'::numeric)
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "service_policy_revision" bigint
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "service_rate_bps" integer
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "service_base" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "service_amount" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "service_removal_id" uuid
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "service_posting_exception" varchar(64)
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "service_posting_evidence_status" varchar(32)
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "service_return_posting_basis" varchar(32)
--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_service_amounts_check" CHECK ((service_rate_bps IS NULL OR service_rate_bps BETWEEN 0 AND 10000) AND (service_policy_revision IS NULL OR service_policy_revision >= 0) AND (service_base IS NULL OR (service_base >= 0 AND service_base < 'Infinity'::numeric)) AND (service_amount IS NULL OR (service_amount >= 0 AND service_amount < 'Infinity'::numeric)))
--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_service_posting_exception_check" CHECK ((service_return_posting_basis IS NULL OR service_return_posting_basis IN ('original_posting','current_income_mapping','posting_disabled')) AND ((service_posting_exception IS NULL AND service_posting_evidence_status IS NULL) OR (service_posting_exception IS NOT NULL AND service_posting_evidence_status IS NOT NULL AND service_return_posting_basis IS NOT NULL AND service_posting_exception = 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING' AND service_posting_evidence_status IN ('missing','unusable') AND service_return_posting_basis IN ('current_income_mapping','posting_disabled') AND is_return)))
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN "line_kind" varchar(40)
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN "service_eligible_base" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_line_kind_check" CHECK (line_kind IS NULL OR line_kind IN ('goods','service_charge'))
--> statement-breakpoint
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_service_eligible_base_check" CHECK (service_eligible_base >= 0 AND service_eligible_base < 'Infinity'::numeric)
--> statement-breakpoint
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_service_line_check" CHECK (line_kind IS DISTINCT FROM 'service_charge' OR (item_id IS NULL AND discount = 0 AND tax = 0 AND tax_amount = 0 AND tax_rate = 0 AND tax_template_id IS NULL AND serial_number_ids IS NULL AND restaurant_modifiers IS NULL AND restaurant_bill_part_id IS NULL AND restaurant_order_item_id IS NULL AND restaurant_bill_part_line_id IS NULL))
--> statement-breakpoint
CREATE UNIQUE INDEX "sale_items_service_line_once" ON "sale_items" USING btree ("tenant_id","sale_id") WHERE "sale_items"."line_kind" = 'service_charge'
--> statement-breakpoint
ALTER TABLE "gl_entries" ADD COLUMN "line_kind" varchar(40)
--> statement-breakpoint
ALTER TABLE "gl_entries" ADD CONSTRAINT "gl_entries_line_kind_check" CHECK (line_kind IS NULL OR line_kind IN ('goods','service_charge'))
--> statement-breakpoint
ALTER TABLE "gl_entries" ADD CONSTRAINT "gl_entries_service_line_check" CHECK (line_kind IS DISTINCT FROM 'service_charge' OR (((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)) AND voucher_type IN ('sale','refund','journal_entry')))
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" DROP CONSTRAINT "pos_offline_actions_rule_1"
--> statement-breakpoint
ALTER TABLE "pos_offline_actions" ADD CONSTRAINT "pos_offline_actions_rule_1" CHECK (operation IN ('order.create','order.update','line.add','line.update','line.remove','kitchen.send','kitchen.handoff','sale.create','order.complete','payment.verify','service.remove'))
--> statement-breakpoint
ALTER TABLE "pos_payment_attempts" ADD COLUMN "restaurant_order_id" uuid
--> statement-breakpoint
ALTER TABLE "pos_payment_attempts" ADD CONSTRAINT "pos_payment_attempts_order_fk" FOREIGN KEY ("tenant_id","branch_id","restaurant_order_id") REFERENCES "public"."restaurant_orders"("tenant_id","branch_id","id") ON DELETE no action ON UPDATE no action
--> statement-breakpoint
CREATE INDEX "pos_payment_attempts_order_idx" ON "pos_payment_attempts" USING btree ("tenant_id","branch_id","restaurant_order_id") WHERE "pos_payment_attempts"."restaurant_order_id" IS NOT NULL
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.split_invoice_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
DECLARE
  invoice sales%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME='sales' THEN
    IF TG_OP='UPDATE' AND OLD.restaurant_bill_part_id IS NOT NULL AND
      ROW(OLD.tenant_id,OLD.id,OLD.branch_id,OLD.restaurant_order_id,OLD.restaurant_bill_part_id,OLD.return_against,
        OLD.restaurant_part_no,OLD.restaurant_part_mode,OLD.restaurant_part_count,OLD.restaurant_receipt_evidence,
        OLD.restaurant_allocated_total,OLD.restaurant_allocated_tip,OLD.restaurant_added_tip,OLD.restaurant_loyalty_reduction)
      IS DISTINCT FROM ROW(NEW.tenant_id,NEW.id,NEW.branch_id,NEW.restaurant_order_id,NEW.restaurant_bill_part_id,NEW.return_against,
        NEW.restaurant_part_no,NEW.restaurant_part_mode,NEW.restaurant_part_count,NEW.restaurant_receipt_evidence,
        NEW.restaurant_allocated_total,NEW.restaurant_allocated_tip,NEW.restaurant_added_tip,NEW.restaurant_loyalty_reduction) THEN
      RAISE EXCEPTION 'SPLIT_INVOICE_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    IF NEW.restaurant_bill_part_id IS NOT NULL AND NOT NEW.is_return AND
        NEW.total+NEW.restaurant_loyalty_reduction<>NEW.restaurant_allocated_total+NEW.restaurant_added_tip THEN
      RAISE EXCEPTION 'SPLIT_TOTAL_MISMATCH' USING ERRCODE='23514';
    END IF;
    IF NEW.return_against IS NOT NULL AND EXISTS (
      SELECT 1 FROM sales s WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.return_against AND
      (s.restaurant_bill_part_id IS DISTINCT FROM NEW.restaurant_bill_part_id OR
       (NEW.restaurant_bill_part_id IS NOT NULL AND s.is_return))) THEN
      RAISE EXCEPTION 'SPLIT_RETURN_MISMATCH' USING ERRCODE='23503';
    END IF;
    IF NEW.restaurant_bill_part_id IS NOT NULL AND NOT NEW.is_return AND NOT EXISTS (
      SELECT 1 FROM restaurant_bill_parts p WHERE p.tenant_id=NEW.tenant_id AND p.branch_id=NEW.branch_id
        AND p.order_id=NEW.restaurant_order_id AND p.id=NEW.restaurant_bill_part_id
        AND p.part_no=NEW.restaurant_part_no AND p.mode=NEW.restaurant_part_mode
        AND p.total=NEW.restaurant_allocated_total AND p.tip_amount=NEW.restaurant_allocated_tip) THEN
      RAISE EXCEPTION 'SPLIT_SNAPSHOT_MISMATCH' USING ERRCODE='23503';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO invoice FROM sales WHERE tenant_id=NEW.tenant_id AND id=NEW.sale_id;
  IF TG_TABLE_NAME='sale_items' THEN
    IF NEW.restaurant_bill_part_id IS NOT NULL AND NEW.serial_number_ids IS NOT NULL THEN
      IF jsonb_typeof(NEW.serial_number_ids)<>'array'
         OR jsonb_array_length(NEW.serial_number_ids)<>COALESCE(abs(NEW.base_quantity), abs(NEW.quantity))
         OR (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(NEW.serial_number_ids))<>COALESCE(abs(NEW.base_quantity), abs(NEW.quantity)) THEN
        RAISE EXCEPTION 'SPLIT_SERIAL_MISMATCH' USING ERRCODE='23514';
      END IF;
    END IF;
    -- A part invoice carries its service share as one financial service line
    -- without a fictitious merchandise source line. A linked return carries
    -- its service reversal line pointing at the original invoice's service line.
    IF NEW.line_kind='service_charge' THEN
      IF invoice.is_return THEN
        IF NEW.restaurant_bill_part_id IS NOT NULL
          OR NEW.original_sale_item_id IS NULL
          OR invoice.service_amount IS NULL OR invoice.service_amount<=0
          OR NEW.total<>-invoice.service_amount
          OR NOT EXISTS (
            SELECT 1 FROM sale_items o
            WHERE o.tenant_id=NEW.tenant_id AND o.sale_id=invoice.return_against
              AND o.id=NEW.original_sale_item_id AND o.line_kind='service_charge'
          ) THEN
          RAISE EXCEPTION 'SPLIT_LINE_MISMATCH' USING ERRCODE='23503';
        END IF;
        RETURN NEW;
      END IF;
      IF NEW.restaurant_bill_part_id IS NOT NULL
        OR NEW.original_sale_item_id IS NOT NULL
        OR invoice.service_amount IS NULL OR invoice.service_amount<=0
        OR NEW.total<>invoice.service_amount THEN
        RAISE EXCEPTION 'SPLIT_LINE_MISMATCH' USING ERRCODE='23503';
      END IF;
      RETURN NEW;
    END IF;
    IF invoice.restaurant_bill_part_id IS DISTINCT FROM NEW.restaurant_bill_part_id OR
      (NEW.restaurant_bill_part_id IS NOT NULL AND (invoice.is_return<>(NEW.original_sale_item_id IS NOT NULL)
        OR (invoice.is_return AND NOT EXISTS (SELECT 1 FROM sale_items i WHERE i.tenant_id=NEW.tenant_id
          AND i.sale_id=invoice.return_against AND i.id=NEW.original_sale_item_id
          AND i.restaurant_bill_part_line_id=NEW.restaurant_bill_part_line_id)))) THEN
      RAISE EXCEPTION 'SPLIT_LINE_MISMATCH' USING ERRCODE='23503';
    END IF;
  ELSIF TG_TABLE_NAME='payments' THEN
    IF (invoice.restaurant_bill_part_id IS NULL AND (NEW.split_collection_unassigned OR NEW.terminal_id IS NOT NULL))
      -- The existing refund path records money out as a negative payment on the return.
      OR (invoice.restaurant_bill_part_id IS NOT NULL AND (
        invoice.branch_id IS DISTINCT FROM NEW.branch_id OR
        (invoice.is_return AND (NEW.amount >= 0 OR NEW.split_collection_unassigned OR NEW.terminal_id IS NOT NULL))
      )) THEN
      RAISE EXCEPTION 'SPLIT_PAYMENT_MISMATCH' USING ERRCODE='23503';
    END IF;
  ELSIF invoice.restaurant_bill_part_id IS NOT NULL AND
    (NOT invoice.is_return OR NEW.original_sale_id IS DISTINCT FROM invoice.return_against OR NEW.branch_id<>invoice.branch_id) THEN
    RAISE EXCEPTION 'SPLIT_REFUND_MISMATCH' USING ERRCODE='23503';
  END IF;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.split_invoice_sale_write_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.restaurant_bill_part_id IS NOT NULL AND
      ROW(OLD.tenant_id, OLD.id, OLD.branch_id, OLD.restaurant_order_id, OLD.restaurant_bill_part_id,
        OLD.return_against, OLD.restaurant_part_no, OLD.restaurant_part_mode, OLD.restaurant_part_count,
        OLD.restaurant_receipt_evidence, OLD.restaurant_allocated_total, OLD.restaurant_allocated_tip,
        OLD.restaurant_added_tip, OLD.restaurant_loyalty_reduction, OLD.restaurant_order_type, OLD.delivery_fee_charged,
        OLD.service_policy_revision, OLD.service_rate_bps, OLD.service_base, OLD.service_amount, OLD.service_removal_id)
      IS DISTINCT FROM
      ROW(NEW.tenant_id, NEW.id, NEW.branch_id, NEW.restaurant_order_id, NEW.restaurant_bill_part_id,
        NEW.return_against, NEW.restaurant_part_no, NEW.restaurant_part_mode, NEW.restaurant_part_count,
        NEW.restaurant_receipt_evidence, NEW.restaurant_allocated_total, NEW.restaurant_allocated_tip,
        NEW.restaurant_added_tip, NEW.restaurant_loyalty_reduction, NEW.restaurant_order_type, NEW.delivery_fee_charged,
        NEW.service_policy_revision, NEW.service_rate_bps, NEW.service_base, NEW.service_amount, NEW.service_removal_id) THEN
      RAISE EXCEPTION 'SPLIT_INVOICE_IMMUTABLE' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.restaurant_bill_part_id IS NOT NULL AND NOT NEW.is_return AND
    NEW.total + NEW.restaurant_loyalty_reduction <> NEW.restaurant_allocated_total + NEW.restaurant_added_tip THEN
    RAISE EXCEPTION 'SPLIT_TOTAL_MISMATCH' USING ERRCODE = '23514';
  END IF;
  IF NEW.return_against IS NOT NULL AND EXISTS (
    SELECT 1 FROM sales s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.return_against
      AND (s.restaurant_bill_part_id IS DISTINCT FROM NEW.restaurant_bill_part_id OR
        (NEW.restaurant_bill_part_id IS NOT NULL AND s.is_return))
  ) THEN
    RAISE EXCEPTION 'SPLIT_RETURN_MISMATCH' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.split_invoice_delivery_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  IF NEW.restaurant_bill_part_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM restaurant_bill_parts p
    JOIN restaurant_orders o ON o.tenant_id = p.tenant_id AND o.branch_id = p.branch_id AND o.id = p.order_id
    WHERE p.tenant_id = NEW.tenant_id AND p.branch_id = NEW.branch_id
      AND p.order_id = NEW.restaurant_order_id AND p.id = NEW.restaurant_bill_part_id
      AND (
        COALESCE(NEW.restaurant_order_type, o.order_type) = o.order_type
        AND CASE
          WHEN o.order_type = 'delivery' AND NOT NEW.is_return THEN
            NEW.restaurant_order_type IS NOT NULL AND NEW.delivery_fee_charged IS NOT DISTINCT FROM p.delivery_fee
          WHEN o.order_type = 'delivery' THEN
            NEW.delivery_fee_charged IS NULL OR NEW.delivery_fee_charged = p.delivery_fee
          ELSE COALESCE(NEW.delivery_fee_charged, 0) = 0
        END
      ) IS TRUE
  ) THEN
    RAISE EXCEPTION 'SPLIT_DELIVERY_SNAPSHOT_MISMATCH' USING ERRCODE = '23514';
  END IF;
  IF NEW.restaurant_bill_part_id IS NOT NULL AND NOT NEW.is_return AND NOT EXISTS (
    SELECT 1 FROM restaurant_bill_parts p
    WHERE p.tenant_id = NEW.tenant_id AND p.branch_id = NEW.branch_id
      AND p.order_id = NEW.restaurant_order_id AND p.id = NEW.restaurant_bill_part_id
      AND p.part_no = NEW.restaurant_part_no AND p.mode = NEW.restaurant_part_mode
      AND p.total = NEW.restaurant_allocated_total AND p.tip_amount = NEW.restaurant_allocated_tip
      AND p.service_amount IS NOT DISTINCT FROM NEW.service_amount
  ) THEN
    RAISE EXCEPTION 'SPLIT_SNAPSHOT_MISMATCH' USING ERRCODE = '23503';
  END IF;
  IF NEW.restaurant_bill_part_id IS NOT NULL AND NOT NEW.is_return AND NEW.service_amount IS NOT NULL THEN
    IF NEW.service_base IS NULL OR NEW.service_base <> (
      SELECT COALESCE(SUM(i.service_eligible_base), 0) FROM sale_items i
      WHERE i.tenant_id = NEW.tenant_id AND i.sale_id = NEW.id AND i.line_kind = 'goods'
    ) THEN
      RAISE EXCEPTION 'SPLIT_SERVICE_MISMATCH' USING ERRCODE = '23514';
    END IF;
    IF NEW.service_amount > 0 AND NOT EXISTS (
      SELECT 1 FROM sale_items i WHERE i.tenant_id = NEW.tenant_id AND i.sale_id = NEW.id
        AND i.line_kind = 'service_charge' AND i.total = NEW.service_amount
    ) THEN
      RAISE EXCEPTION 'SPLIT_SERVICE_MISMATCH' USING ERRCODE = '23514';
    END IF;
    IF NEW.service_amount = 0 AND EXISTS (
      SELECT 1 FROM sale_items i WHERE i.tenant_id = NEW.tenant_id AND i.sale_id = NEW.id
        AND i.line_kind = 'service_charge'
    ) THEN
      RAISE EXCEPTION 'SPLIT_SERVICE_MISMATCH' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NULL;
END;
$body$;

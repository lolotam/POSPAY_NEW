-- 5.1. Historical invoices retain null allocation references.
CREATE FUNCTION split_fraction_valid(n numeric, d numeric) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN n>0 AND d>0 AND n<1e128 AND d<1e128 AND scale(n)=0 AND scale(d)=0
    THEN gcd(n,d)=1 ELSE false END
$$;

ALTER TABLE kitchen_orders ADD CONSTRAINT split_batch_key UNIQUE(tenant_id,restaurant_order_id,id);
--> statement-breakpoint
ALTER TABLE restaurant_order_items ADD CONSTRAINT split_source_key UNIQUE(tenant_id,order_id,id);
--> statement-breakpoint
ALTER TABLE restaurant_orders
  ADD COLUMN split_mode text,
  ADD COLUMN split_currency varchar(3),
  ADD COLUMN split_automatic_batch_id uuid,
  ADD COLUMN split_allocation_digest char(64),
  ADD CONSTRAINT split_order_batch FOREIGN KEY(tenant_id,id,split_automatic_batch_id)
    REFERENCES kitchen_orders(tenant_id,restaurant_order_id,id) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT restaurant_orders_check CHECK (CASE WHEN split_mode IS NULL THEN
    num_nonnulls(split_currency,split_allocation_digest,split_automatic_batch_id)=0
    ELSE split_mode IN ('item','equal','remaining') AND order_type='dine_in'
      AND sale_id IS NULL AND table_id IS NOT NULL AND split_currency IS NOT NULL
      AND split_currency IN ('KWD','BHD','OMR','AED','SAR','QAR')
      AND split_allocation_digest IS NOT NULL AND split_allocation_digest ~ '^[0-9a-f]{64}$' END);

CREATE TABLE restaurant_bill_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  order_id uuid NOT NULL,
  part_no integer NOT NULL,
  mode text NOT NULL,
  subtotal numeric(14,3) NOT NULL CONSTRAINT restaurant_bill_parts_subtotal_check CHECK (subtotal >= 0 AND subtotal < 'Infinity'::numeric),
  discount_amount numeric(14,3) NOT NULL CONSTRAINT restaurant_bill_parts_discount_amount_check CHECK (discount_amount >= 0 AND discount_amount < 'Infinity'::numeric),
  tax_amount numeric(14,3) NOT NULL CONSTRAINT restaurant_bill_parts_tax_amount_check CHECK (tax_amount >= 0 AND tax_amount < 'Infinity'::numeric),
  tax_breakdown jsonb NOT NULL,
  tip_amount numeric(14,3) NOT NULL CONSTRAINT restaurant_bill_parts_tip_amount_check CHECK (tip_amount >= 0 AND tip_amount < 'Infinity'::numeric),
  total numeric(14,3) NOT NULL CONSTRAINT restaurant_bill_parts_total_check CHECK (total >= 0 AND total < 'Infinity'::numeric),
  pending_attempt_key uuid,
  pending_attempt jsonb,
  created_by uuid NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT rbp_owner UNIQUE(tenant_id,id),
  CONSTRAINT rbp_order UNIQUE(tenant_id,branch_id,order_id,id),
  CONSTRAINT rbp_number UNIQUE(tenant_id,order_id,part_no),
  CONSTRAINT rbp_number_positive CHECK (part_no>0),
  CONSTRAINT rbp_pending CHECK ((pending_attempt_key IS NULL)=(pending_attempt IS NULL)),
  CONSTRAINT restaurant_bill_parts_check CHECK (mode IN ('item','equal','remaining') AND discount_amount<=subtotal),
  FOREIGN KEY(tenant_id,branch_id,order_id) REFERENCES restaurant_orders(tenant_id,branch_id,id) ON DELETE CASCADE,
  FOREIGN KEY(tenant_id,created_by) REFERENCES users(tenant_id,id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX rbp_attempt ON restaurant_bill_parts(tenant_id,pending_attempt_key) WHERE pending_attempt_key IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX rbp_active ON restaurant_bill_parts(tenant_id,order_id) WHERE pending_attempt_key IS NOT NULL;
--> statement-breakpoint
CREATE INDEX rbp_creator ON restaurant_bill_parts(tenant_id,created_by);

CREATE TABLE restaurant_bill_part_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  order_id uuid NOT NULL,
  part_id uuid NOT NULL,
  restaurant_order_item_id uuid NOT NULL,
  quantity_numerator numeric NOT NULL,
  quantity_denominator numeric NOT NULL,
  posting_quantity numeric(12,3) NOT NULL CONSTRAINT restaurant_bill_part_lines_posting_quantity_check CHECK (posting_quantity >= 0 AND posting_quantity < 'Infinity'::numeric),
  gross_amount numeric(14,3) NOT NULL CONSTRAINT restaurant_bill_part_lines_gross_amount_check CHECK (gross_amount >= 0 AND gross_amount < 'Infinity'::numeric),
  discount_amount numeric(14,3) NOT NULL CONSTRAINT restaurant_bill_part_lines_discount_amount_check CHECK (discount_amount >= 0 AND discount_amount < 'Infinity'::numeric),
  tax_amount numeric(16,3) NOT NULL CONSTRAINT restaurant_bill_part_lines_tax_amount_check CHECK (tax_amount >= 0 AND tax_amount < 'Infinity'::numeric),
  tax_breakdown jsonb NOT NULL,
  total numeric(14,3) NOT NULL CONSTRAINT restaurant_bill_part_lines_total_check CHECK (total >= 0 AND total < 'Infinity'::numeric),
  allocated_cost numeric(16,3) CONSTRAINT restaurant_bill_part_lines_allocated_cost_check CHECK (allocated_cost >= 0 AND allocated_cost < 'Infinity'::numeric),
  CONSTRAINT rbpl_owner UNIQUE(tenant_id,id),
  CONSTRAINT rbpl_source UNIQUE(tenant_id,part_id,restaurant_order_item_id),
  CONSTRAINT rbpl_order UNIQUE(tenant_id,branch_id,order_id,part_id,id,restaurant_order_item_id),
  CONSTRAINT restaurant_bill_part_lines_check CHECK (split_fraction_valid(quantity_numerator,quantity_denominator) AND discount_amount<=gross_amount),
  FOREIGN KEY(tenant_id,branch_id,order_id,part_id)
    REFERENCES restaurant_bill_parts(tenant_id,branch_id,order_id,id) ON DELETE CASCADE,
  FOREIGN KEY(tenant_id,order_id,restaurant_order_item_id)
    REFERENCES restaurant_order_items(tenant_id,order_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX rbpl_lookup ON restaurant_bill_part_lines(tenant_id,order_id,restaurant_order_item_id);

ALTER TABLE sales
  ADD COLUMN restaurant_bill_part_id uuid,
  ADD COLUMN restaurant_part_no integer,
  ADD COLUMN restaurant_part_count integer,
  ADD COLUMN restaurant_part_mode text,
  ADD COLUMN restaurant_allocated_total numeric(14,3) CONSTRAINT sales_restaurant_allocated_total_check CHECK (restaurant_allocated_total >= 0 AND restaurant_allocated_total < 'Infinity'::numeric),
  ADD COLUMN restaurant_allocated_tip numeric(14,3) CONSTRAINT sales_restaurant_allocated_tip_check CHECK (restaurant_allocated_tip >= 0 AND restaurant_allocated_tip < 'Infinity'::numeric),
  ADD COLUMN restaurant_added_tip numeric(14,3) CONSTRAINT sales_restaurant_added_tip_check CHECK (restaurant_added_tip >= 0 AND restaurant_added_tip < 'Infinity'::numeric),
  ADD COLUMN restaurant_loyalty_reduction numeric(14,3) CONSTRAINT sales_restaurant_loyalty_reduction_check CHECK (restaurant_loyalty_reduction >= 0 AND restaurant_loyalty_reduction < 'Infinity'::numeric),
  ADD COLUMN restaurant_receipt_evidence jsonb,
  ADD CONSTRAINT split_invoice_key UNIQUE(tenant_id,branch_id,id,restaurant_order_id,restaurant_bill_part_id),
  ADD CONSTRAINT split_sale_part FOREIGN KEY(tenant_id,branch_id,restaurant_order_id,restaurant_bill_part_id)
    REFERENCES restaurant_bill_parts(tenant_id,branch_id,order_id,id) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT split_return_invoice FOREIGN KEY(tenant_id,branch_id,return_against,restaurant_order_id,restaurant_bill_part_id)
    REFERENCES sales(tenant_id,branch_id,id,restaurant_order_id,restaurant_bill_part_id) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT sales_check CHECK (CASE WHEN restaurant_bill_part_id IS NULL THEN
    num_nonnulls(restaurant_part_no,restaurant_part_count,restaurant_part_mode,restaurant_allocated_total,
      restaurant_allocated_tip,restaurant_added_tip,restaurant_loyalty_reduction,restaurant_receipt_evidence)=0
    ELSE restaurant_order_id IS NOT NULL AND status<>'void' AND is_return=(return_against IS NOT NULL)
      AND (is_return OR (num_nonnulls(restaurant_part_no,restaurant_part_count,restaurant_part_mode,
        restaurant_allocated_total,restaurant_allocated_tip,restaurant_added_tip,restaurant_loyalty_reduction,restaurant_receipt_evidence)=8
        AND restaurant_part_no>0 AND restaurant_part_count>0 AND restaurant_part_mode IN ('item','equal','remaining'))) END);
--> statement-breakpoint
DROP INDEX sale_live_order;
--> statement-breakpoint
CREATE UNIQUE INDEX sale_live_order ON sales(tenant_id,restaurant_order_id)
  WHERE restaurant_order_id IS NOT NULL AND restaurant_bill_part_id IS NULL AND status<>'void' AND NOT is_return;
--> statement-breakpoint
CREATE UNIQUE INDEX sale_split_original ON sales(tenant_id,restaurant_bill_part_id)
  WHERE restaurant_bill_part_id IS NOT NULL AND NOT is_return;
--> statement-breakpoint
CREATE INDEX sale_split_order ON sales(tenant_id,branch_id,restaurant_order_id,restaurant_bill_part_id);

ALTER TABLE sale_items
  ADD COLUMN restaurant_bill_part_line_id uuid,
  ADD COLUMN restaurant_bill_part_id uuid,
  ADD COLUMN restaurant_order_id uuid,
  ADD COLUMN restaurant_branch_id uuid,
  ADD COLUMN restaurant_return_quantity_numerator numeric,
  ADD COLUMN restaurant_return_quantity_denominator numeric,
  ADD COLUMN restaurant_allocated_cost numeric(16,3) CONSTRAINT sale_items_restaurant_allocated_cost_check CHECK (restaurant_allocated_cost >= 0 AND restaurant_allocated_cost < 'Infinity'::numeric),
  ADD CONSTRAINT split_item_sale FOREIGN KEY(tenant_id,restaurant_branch_id,sale_id,restaurant_order_id,restaurant_bill_part_id)
    REFERENCES sales(tenant_id,branch_id,id,restaurant_order_id,restaurant_bill_part_id) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT split_item_line FOREIGN KEY(tenant_id,restaurant_branch_id,restaurant_order_id,restaurant_bill_part_id,restaurant_bill_part_line_id,restaurant_order_item_id)
    REFERENCES restaurant_bill_part_lines(tenant_id,branch_id,order_id,part_id,id,restaurant_order_item_id) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT sale_items_check CHECK (CASE WHEN restaurant_bill_part_id IS NULL THEN
    num_nonnulls(restaurant_branch_id,restaurant_order_id,restaurant_bill_part_line_id,restaurant_return_quantity_numerator,
      restaurant_return_quantity_denominator,restaurant_allocated_cost)=0
    ELSE num_nonnulls(restaurant_branch_id,restaurant_order_id,restaurant_bill_part_line_id,restaurant_order_item_id)=4
      AND abs(quantity)<'Infinity'::numeric AND CASE WHEN original_sale_item_id IS NULL THEN
        quantity>=0 AND num_nonnulls(restaurant_return_quantity_numerator,restaurant_return_quantity_denominator)=0
      ELSE quantity<=0 AND split_fraction_valid(restaurant_return_quantity_numerator,restaurant_return_quantity_denominator) IS TRUE END END);
--> statement-breakpoint
CREATE UNIQUE INDEX split_original_line ON sale_items(tenant_id,restaurant_bill_part_line_id)
  WHERE restaurant_bill_part_line_id IS NOT NULL AND original_sale_item_id IS NULL;
--> statement-breakpoint
CREATE INDEX split_line_parent ON sale_items(tenant_id,restaurant_bill_part_id,restaurant_bill_part_line_id);

ALTER TABLE payments
  ADD COLUMN split_collection_unassigned boolean DEFAULT false NOT NULL,
  ADD COLUMN terminal_id text,
  ADD COLUMN terminal_business_date date,
  ADD CONSTRAINT payments_check CHECK (NOT split_collection_unassigned OR (pos_opening_entry_id IS NULL AND method<>'cash')),
  ADD CONSTRAINT payments_check1 CHECK ((terminal_id IS NULL AND terminal_business_date IS NULL) OR
    (terminal_id IS NOT NULL AND btrim(terminal_id)<>'' AND terminal_business_date IS NOT NULL
      AND reference IS NOT NULL AND btrim(reference)<>'' AND method IN ('card','knet')));
--> statement-breakpoint
CREATE UNIQUE INDEX split_terminal_assignment ON payments(tenant_id,branch_id,terminal_id,terminal_business_date,method,reference)
  WHERE terminal_id IS NOT NULL;

-- Recheck final relationships after coordinated edits and tenant deletion.
CREATE FUNCTION split_order_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  oid_key uuid;
  active boolean;
BEGIN
  IF TG_TABLE_NAME='restaurant_orders' THEN oid_key := NEW.id;
  ELSIF TG_TABLE_NAME='sales' THEN oid_key := NEW.restaurant_order_id;
  ELSIF TG_OP='DELETE' THEN oid_key := OLD.order_id;
  ELSE oid_key := NEW.order_id; END IF;
  IF oid_key IS NULL THEN RETURN NULL; END IF;
  SELECT split_mode IS NOT NULL INTO active FROM restaurant_orders
    WHERE tenant_id=coalesce(NEW.tenant_id,OLD.tenant_id) AND id=oid_key FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF active <> EXISTS(SELECT 1 FROM restaurant_bill_parts WHERE tenant_id=coalesce(NEW.tenant_id,OLD.tenant_id) AND order_id=oid_key)
    OR EXISTS(SELECT 1 FROM sales s WHERE s.tenant_id=coalesce(NEW.tenant_id,OLD.tenant_id) AND s.restaurant_order_id=oid_key
      AND NOT s.is_return AND s.status<>'void' AND active<>(s.restaurant_bill_part_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'SPLIT_ORDER_MISMATCH' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER split_order_check AFTER INSERT OR UPDATE ON restaurant_orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION split_order_guard();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER split_order_check AFTER INSERT OR UPDATE OR DELETE ON restaurant_bill_parts
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION split_order_guard();
--> statement-breakpoint
-- Ordinary restaurant invoices still need the mixed-billing check. Payment
-- progress only matters here when it changes membership in the live set.
CREATE CONSTRAINT TRIGGER split_order_check AFTER INSERT ON sales
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.restaurant_bill_part_id IS NOT NULL OR
    (NEW.restaurant_order_id IS NOT NULL AND NOT NEW.is_return AND NEW.status <> 'void'))
  EXECUTE FUNCTION split_order_guard();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER split_order_update_check
  AFTER UPDATE OF restaurant_order_id, restaurant_bill_part_id, status, is_return ON sales
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.restaurant_order_id IS NOT NULL AND (
    OLD.restaurant_order_id IS DISTINCT FROM NEW.restaurant_order_id OR
    OLD.restaurant_bill_part_id IS DISTINCT FROM NEW.restaurant_bill_part_id OR
    OLD.is_return IS DISTINCT FROM NEW.is_return OR
    (OLD.status = 'void') IS DISTINCT FROM (NEW.status = 'void')))
  EXECUTE FUNCTION split_order_guard();
--> statement-breakpoint
CREATE INDEX activity_logs_attempt_key_idx ON activity_logs (tenant_id, (metadata->>'attemptKey'))
  WHERE metadata ? 'attemptKey';
--> statement-breakpoint
CREATE FUNCTION split_invoice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
         OR jsonb_array_length(NEW.serial_number_ids)<>abs(NEW.quantity)
         OR (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(NEW.serial_number_ids))<>abs(NEW.quantity) THEN
        RAISE EXCEPTION 'SPLIT_SERIAL_MISMATCH' USING ERRCODE='23514';
      END IF;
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
END $$;
--> statement-breakpoint
CREATE TRIGGER split_invoice_check BEFORE INSERT OR UPDATE ON sales
  FOR EACH ROW EXECUTE FUNCTION split_invoice_guard();
--> statement-breakpoint
CREATE TRIGGER split_invoice_check BEFORE INSERT OR UPDATE ON sale_items
  FOR EACH ROW EXECUTE FUNCTION split_invoice_guard();
--> statement-breakpoint
CREATE TRIGGER split_invoice_check BEFORE INSERT OR UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION split_invoice_guard();
--> statement-breakpoint
CREATE TRIGGER split_invoice_check BEFORE INSERT OR UPDATE ON refunds
  FOR EACH ROW EXECUTE FUNCTION split_invoice_guard();

-- Sales are removed after the underlying orders during tenant deletion.
-- Reject removal when the original allocation survives the transaction.
CREATE FUNCTION split_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  part_key uuid;
BEGIN
  IF TG_TABLE_NAME='sales' THEN
    IF EXISTS (SELECT 1 FROM restaurant_bill_parts p WHERE p.tenant_id=OLD.tenant_id
      AND p.branch_id=OLD.branch_id AND p.order_id=OLD.restaurant_order_id AND p.id=OLD.restaurant_bill_part_id) THEN
      RAISE EXCEPTION 'SPLIT_INVOICE_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
  END IF;
  IF TG_TABLE_NAME='restaurant_bill_parts' THEN
    IF (NEW.tenant_id,NEW.branch_id,NEW.order_id,NEW.id) IS DISTINCT FROM
       (OLD.tenant_id,OLD.branch_id,OLD.order_id,OLD.id) THEN
      RAISE EXCEPTION 'SPLIT_PARENT_MISMATCH' USING ERRCODE='23503';
    END IF;
    part_key := OLD.id;
    IF (to_jsonb(NEW) - 'pending_attempt_key' - 'pending_attempt') =
       (to_jsonb(OLD) - 'pending_attempt_key' - 'pending_attempt') THEN RETURN NULL; END IF;
  ELSE
    part_key := OLD.part_id;
    IF TG_OP='DELETE' AND NOT EXISTS (SELECT 1 FROM restaurant_bill_parts p
      WHERE p.tenant_id=OLD.tenant_id AND p.branch_id=OLD.branch_id AND p.order_id=OLD.order_id AND p.id=part_key)
      THEN RETURN NULL; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM sales s WHERE s.tenant_id=OLD.tenant_id AND s.branch_id=OLD.branch_id
    AND s.restaurant_order_id=OLD.order_id AND s.restaurant_bill_part_id=part_key AND NOT s.is_return) THEN
    RAISE EXCEPTION 'SPLIT_ISSUED_ALLOCATION_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER split_invoice_delete AFTER DELETE ON sales
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.restaurant_bill_part_id IS NOT NULL)
  EXECUTE FUNCTION split_history_guard();
--> statement-breakpoint
CREATE TRIGGER split_part_history AFTER UPDATE ON restaurant_bill_parts
  FOR EACH ROW EXECUTE FUNCTION split_history_guard();
--> statement-breakpoint
CREATE TRIGGER split_line_update AFTER UPDATE ON restaurant_bill_part_lines
  FOR EACH ROW EXECUTE FUNCTION split_history_guard();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER split_line_history AFTER DELETE ON restaurant_bill_part_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION split_history_guard();
--> statement-breakpoint
ALTER TABLE restaurant_bill_parts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE restaurant_bill_parts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE,DELETE ON restaurant_bill_parts TO app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON restaurant_bill_parts FOR ALL TO app_user
  USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON restaurant_bill_parts AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
CREATE TRIGGER track_storage AFTER INSERT OR DELETE ON restaurant_bill_parts
  FOR EACH ROW EXECUTE FUNCTION track_storage_bytes();

ALTER TABLE restaurant_bill_part_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE restaurant_bill_part_lines FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE,DELETE ON restaurant_bill_part_lines TO app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON restaurant_bill_part_lines FOR ALL TO app_user
  USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON restaurant_bill_part_lines AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
CREATE TRIGGER track_storage AFTER INSERT OR DELETE ON restaurant_bill_part_lines
  FOR EACH ROW EXECUTE FUNCTION track_storage_bytes();

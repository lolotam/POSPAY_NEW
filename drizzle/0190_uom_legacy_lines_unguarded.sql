-- 0190: legacy (pre-units-of-measure) document lines are editable again.
-- 0183 guarded every non-null listed column even on rows whose item_unit_id is NULL,
-- which blocked ordinary edits of legacy sale, order and purchase lines (prod bug).
-- Rows carrying a snapshot (item_unit_id NOT NULL) and tables without item_unit_id stay frozen.
CREATE OR REPLACE FUNCTION public.uom_snapshot_immutable_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old JSONB := to_jsonb(OLD);
  v_new JSONB := to_jsonb(NEW);
  v_structured BOOLEAN := COALESCE(jsonb_typeof(v_old -> 'item_unit_id'), '') NOT IN ('', 'null');
  v_changed TEXT;
BEGIN
  -- 0190: a line without a units-of-measure snapshot (legacy, item_unit_id NULL) is not guarded.
  -- Tables without an item_unit_id column (cost history, bill part lines) stay guarded.
  IF (v_old ? 'item_unit_id') AND NOT v_structured THEN
    RETURN NEW;
  END IF;
  v_changed := public.uom_changed_snapshot_column(v_old, v_new, v_structured, TG_ARGV);
  IF v_changed IS NOT NULL THEN
    RAISE EXCEPTION 'UOM_SNAPSHOT_IMMUTABLE' USING ERRCODE = '23514', DETAIL = v_changed;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_document_line_immutable_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old JSONB := to_jsonb(OLD);
  v_new JSONB := to_jsonb(NEW);
  v_structured BOOLEAN := COALESCE(jsonb_typeof(v_old -> 'item_unit_id'), '') NOT IN ('', 'null');
  v_editable BOOLEAN := FALSE;
  v_changed TEXT;
BEGIN
  -- 0190: a line without a units-of-measure snapshot (legacy, item_unit_id NULL) is not guarded.
  -- Tables without an item_unit_id column (cost history, bill part lines) stay guarded.
  IF (v_old ? 'item_unit_id') AND NOT v_structured THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'purchase_order_items' THEN
    SELECT EXISTS (
      SELECT 1 FROM purchase_orders po
      WHERE po.tenant_id = OLD.tenant_id AND po.id = OLD.purchase_order_id AND po.status::text = 'draft'
    ) INTO v_editable;
  ELSIF TG_TABLE_NAME = 'purchase_items' THEN
    SELECT EXISTS (
      SELECT 1 FROM purchases p
      WHERE p.tenant_id = OLD.tenant_id AND p.id = OLD.purchase_id AND p.status::text = 'draft'
    ) INTO v_editable;
  ELSIF TG_TABLE_NAME = 'supplier_quotation_items' THEN
    SELECT EXISTS (
      SELECT 1 FROM supplier_quotations sq
      WHERE sq.tenant_id = OLD.tenant_id AND sq.id = OLD.quotation_id AND sq.status::text IN ('draft', 'received')
    ) INTO v_editable;
  ELSIF TG_TABLE_NAME = 'sales_order_items' THEN
    SELECT EXISTS (
      SELECT 1 FROM sales_orders so
      WHERE so.tenant_id = OLD.tenant_id AND so.id = OLD.sales_order_id AND so.status::text = 'draft'
    ) INTO v_editable;
  ELSIF TG_TABLE_NAME = 'restaurant_order_items' THEN
    SELECT EXISTS (
      SELECT 1 FROM restaurant_orders ro
      WHERE ro.tenant_id = OLD.tenant_id AND ro.id = OLD.order_id AND ro.status = 'open'
    ) INTO v_editable;
  END IF;
  IF v_editable THEN
    RETURN NEW;
  END IF;
  v_changed := public.uom_changed_snapshot_column(v_old, v_new, v_structured, TG_ARGV);
  IF v_changed IS NOT NULL THEN
    RAISE EXCEPTION 'UOM_SNAPSHOT_IMMUTABLE' USING ERRCODE = '23514', DETAIL = v_changed;
  END IF;
  RETURN NEW;
END $$;

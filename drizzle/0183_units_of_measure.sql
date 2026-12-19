-- 0183: Units of measure (Station 6.1, PR-A). Rerun-safe: every statement can be replayed inside the runner's single transaction.
--> statement-breakpoint
DO $$
DECLARE
  v_report TEXT;
BEGIN
  WITH violations AS (
    SELECT ri.id, ri.tenant_id, 'receipt_tenant_mismatch'::text AS reason
    FROM purchase_receipt_items ri
    LEFT JOIN purchase_receipts pr ON pr.id = ri.receipt_id
    WHERE pr.id IS NULL OR pr.tenant_id IS DISTINCT FROM ri.tenant_id
    UNION ALL
    SELECT ri.id, ri.tenant_id, 'missing_or_foreign_purchase_order_item'
    FROM purchase_receipt_items ri
    LEFT JOIN purchase_order_items poi ON poi.id = ri.purchase_order_item_id AND poi.tenant_id = ri.tenant_id
    WHERE ri.purchase_order_item_id IS NOT NULL AND poi.id IS NULL
    UNION ALL
    SELECT ri.id, ri.tenant_id, 'receipt_purchase_order_mismatch'
    FROM purchase_receipt_items ri
    JOIN purchase_order_items poi ON poi.id = ri.purchase_order_item_id AND poi.tenant_id = ri.tenant_id
    JOIN purchase_receipts pr ON pr.id = ri.receipt_id AND pr.tenant_id = ri.tenant_id
    WHERE ri.purchase_order_item_id IS NOT NULL
      AND pr.purchase_order_id IS DISTINCT FROM poi.purchase_order_id
    UNION ALL
    SELECT ri.id, ri.tenant_id, 'purchase_order_tenant_mismatch'
    FROM purchase_receipt_items ri
    JOIN purchase_order_items poi ON poi.id = ri.purchase_order_item_id AND poi.tenant_id = ri.tenant_id
    LEFT JOIN purchase_orders po ON po.id = poi.purchase_order_id AND po.tenant_id = poi.tenant_id
    WHERE ri.purchase_order_item_id IS NOT NULL AND po.id IS NULL
    UNION ALL
    SELECT ri.id, ri.tenant_id, 'item_mismatch'
    FROM purchase_receipt_items ri
    JOIN purchase_order_items poi ON poi.id = ri.purchase_order_item_id AND poi.tenant_id = ri.tenant_id
    WHERE ri.purchase_order_item_id IS NOT NULL
      AND ri.item_id IS DISTINCT FROM poi.item_id
    UNION ALL
    SELECT ri.id, ri.tenant_id, 'item_tenant_mismatch'
    FROM purchase_receipt_items ri
    LEFT JOIN items i ON i.id = ri.item_id AND i.tenant_id = ri.tenant_id
    WHERE ri.item_id IS NOT NULL AND i.id IS NULL
  )
  SELECT string_agg(format('tenant_id=%s reason=%s count=%s ids=%s', tenant_id, reason, n, ids), '; ' ORDER BY tenant_id, reason)
  INTO v_report
  FROM (
    SELECT tenant_id, reason, count(*) AS n, string_agg(id::text, ',' ORDER BY id) AS ids
    FROM violations
    GROUP BY tenant_id, reason
  ) grouped;
  IF v_report IS NOT NULL THEN
    RAISE EXCEPTION 'UOM_PREFLIGHT_FAILED %', v_report USING ERRCODE = '23514';
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"conversion_factor" numeric(20, 9) NOT NULL,
	"quantity_increment" numeric(12, 4) NOT NULL,
	"is_base" boolean DEFAULT false NOT NULL,
	"allow_purchase" boolean NOT NULL,
	"allow_sale" boolean NOT NULL,
	"allow_consumption" boolean NOT NULL,
	"is_default_purchase" boolean DEFAULT false NOT NULL,
	"is_default_sale" boolean DEFAULT false NOT NULL,
	"selling_price" numeric(14, 3),
	"barcode" varchar(100),
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_units_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "item_units_tenant_item_id_id_key" UNIQUE("tenant_id","item_id","id"),
	CONSTRAINT "item_units_tenant_item_unit_key" UNIQUE("tenant_id","item_id","unit_id"),
	CONSTRAINT "item_units_base_rule" CHECK (NOT "item_units"."is_base" OR ("item_units"."is_active" AND "item_units"."conversion_factor" = 1)),
	CONSTRAINT "item_units_default_purchase_rule" CHECK (NOT "item_units"."is_default_purchase" OR ("item_units"."is_active" AND "item_units"."allow_purchase")),
	CONSTRAINT "item_units_default_sale_rule" CHECK (NOT "item_units"."is_default_sale" OR ("item_units"."is_active" AND "item_units"."allow_sale")),
	CONSTRAINT "item_units_amounts_finite" CHECK ("item_units"."conversion_factor" > 0 AND "item_units"."conversion_factor" < 'Infinity'::numeric AND "item_units"."quantity_increment" > 0 AND "item_units"."quantity_increment" < 'Infinity'::numeric),
	CONSTRAINT "item_units_price_rule" CHECK ("item_units"."selling_price" IS NULL OR ("item_units"."selling_price" >= 0 AND "item_units"."selling_price" < 'Infinity'::numeric)),
	CONSTRAINT "item_units_barcode_rule" CHECK ("item_units"."barcode" IS NULL OR btrim("item_units"."barcode") <> ''),
	CONSTRAINT "item_units_version_rule" CHECK ("item_units"."version" > 0)
)
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "units_of_measure" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" varchar(50) NOT NULL,
	"name_en" varchar(100) NOT NULL,
	"name_ar" varchar(100) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "units_of_measure_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "units_of_measure_code_nonblank" CHECK (btrim(code) <> ''),
	CONSTRAINT "units_of_measure_name_en_nonblank" CHECK (btrim(name_en) <> ''),
	CONSTRAINT "units_of_measure_name_ar_nonblank" CHECK (btrim(name_ar) <> '')
)
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" DROP CONSTRAINT IF EXISTS "purchase_receipt_items_purchase_order_item_id_purchase_order_items_id_fk"
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ALTER COLUMN "received_quantity" DROP NOT NULL
--> statement-breakpoint
ALTER TABLE "item_cost_history" ADD COLUMN IF NOT EXISTS "purchase_item_id" uuid
--> statement-breakpoint
ALTER TABLE "item_cost_history" ADD COLUMN IF NOT EXISTS "purchase_receipt_item_id" uuid
--> statement-breakpoint
ALTER TABLE "item_cost_history" ADD COLUMN IF NOT EXISTS "commercial_value" numeric(16, 3)
--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "requires_whole_quantity" boolean DEFAULT false NOT NULL
--> statement-breakpoint
ALTER TABLE "layaway_items" ADD COLUMN IF NOT EXISTS "item_unit_id" uuid
--> statement-breakpoint
ALTER TABLE "layaway_items" ADD COLUMN IF NOT EXISTS "unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "layaway_items" ADD COLUMN IF NOT EXISTS "base_unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "layaway_items" ADD COLUMN IF NOT EXISTS "conversion_factor" numeric(20, 9)
--> statement-breakpoint
ALTER TABLE "layaway_items" ADD COLUMN IF NOT EXISTS "quantity_increment" numeric(12, 4)
--> statement-breakpoint
ALTER TABLE "layaway_items" ADD COLUMN IF NOT EXISTS "unit_version" integer
--> statement-breakpoint
ALTER TABLE "layaway_items" ADD COLUMN IF NOT EXISTS "base_quantity" numeric(12, 3)
--> statement-breakpoint
ALTER TABLE "layaway_items" ADD COLUMN IF NOT EXISTS "pricing_base_amount" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "original_purchase_item_id" uuid
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "purchase_order_item_id" uuid
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "purchase_receipt_item_id" uuid
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "stock_posted" boolean
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "allocated_components" jsonb
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "item_unit_id" uuid
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "base_unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "conversion_factor" numeric(20, 9)
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "quantity_increment" numeric(12, 4)
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "unit_version" integer
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "base_quantity" numeric(12, 3)
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD COLUMN IF NOT EXISTS "received_base_quantity" numeric(12, 3)
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD COLUMN IF NOT EXISTS "ordered_components" jsonb
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD COLUMN IF NOT EXISTS "item_unit_id" uuid
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD COLUMN IF NOT EXISTS "unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD COLUMN IF NOT EXISTS "base_unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD COLUMN IF NOT EXISTS "conversion_factor" numeric(20, 9)
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD COLUMN IF NOT EXISTS "quantity_increment" numeric(12, 4)
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD COLUMN IF NOT EXISTS "unit_version" integer
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD COLUMN IF NOT EXISTS "base_quantity" numeric(12, 3)
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "base_quantity_received" numeric(12, 3)
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "base_quantity_accepted" numeric(12, 3)
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "base_quantity_rejected" numeric(12, 3)
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "unit_price" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "received_value" numeric(16, 3)
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "accepted_value" numeric(16, 3)
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "stock_posted" boolean
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "received_components" jsonb
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "accepted_components" jsonb
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "item_unit_id" uuid
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "base_unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "conversion_factor" numeric(20, 9)
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "quantity_increment" numeric(12, 4)
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" ADD COLUMN IF NOT EXISTS "unit_version" integer
--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "po_command_id" uuid
--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "po_command_actor_id" uuid
--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "po_command_hash" text
--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "po_command_result" jsonb
--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD COLUMN IF NOT EXISTS "item_unit_id" uuid
--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD COLUMN IF NOT EXISTS "conversion_factor" numeric(20, 9)
--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD COLUMN IF NOT EXISTS "base_quantity" numeric(32, 13)
--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD COLUMN IF NOT EXISTS "base_unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD COLUMN IF NOT EXISTS "unit_version" integer
--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD COLUMN IF NOT EXISTS "quantity_increment" numeric(12, 4)
--> statement-breakpoint
ALTER TABLE "restaurant_bill_part_lines" ADD COLUMN IF NOT EXISTS "allocated_base_quantity" numeric(12, 3)
--> statement-breakpoint
ALTER TABLE "restaurant_order_items" ADD COLUMN IF NOT EXISTS "item_unit_id" uuid
--> statement-breakpoint
ALTER TABLE "restaurant_order_items" ADD COLUMN IF NOT EXISTS "unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "restaurant_order_items" ADD COLUMN IF NOT EXISTS "base_unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "restaurant_order_items" ADD COLUMN IF NOT EXISTS "conversion_factor" numeric(20, 9)
--> statement-breakpoint
ALTER TABLE "restaurant_order_items" ADD COLUMN IF NOT EXISTS "quantity_increment" numeric(12, 4)
--> statement-breakpoint
ALTER TABLE "restaurant_order_items" ADD COLUMN IF NOT EXISTS "unit_version" integer
--> statement-breakpoint
ALTER TABLE "restaurant_order_items" ADD COLUMN IF NOT EXISTS "base_quantity" numeric(12, 3)
--> statement-breakpoint
ALTER TABLE "restaurant_order_items" ADD COLUMN IF NOT EXISTS "pricing_base_amount" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "sales_order_item_id" uuid
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "measured_quantity" numeric(12, 4)
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "measurement_unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "line_cogs" numeric(16, 3)
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "returned_cogs" numeric(16, 3)
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "item_unit_id" uuid
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "base_unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "conversion_factor" numeric(20, 9)
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "quantity_increment" numeric(12, 4)
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "unit_version" integer
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "base_quantity" numeric(12, 3)
--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "pricing_base_amount" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD COLUMN IF NOT EXISTS "fulfilled_base_quantity" numeric(12, 3)
--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD COLUMN IF NOT EXISTS "item_unit_id" uuid
--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD COLUMN IF NOT EXISTS "unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD COLUMN IF NOT EXISTS "base_unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD COLUMN IF NOT EXISTS "conversion_factor" numeric(20, 9)
--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD COLUMN IF NOT EXISTS "quantity_increment" numeric(12, 4)
--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD COLUMN IF NOT EXISTS "unit_version" integer
--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD COLUMN IF NOT EXISTS "base_quantity" numeric(12, 3)
--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD COLUMN IF NOT EXISTS "pricing_base_amount" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "serial_number_movements" ADD COLUMN IF NOT EXISTS "purchase_item_id" uuid
--> statement-breakpoint
ALTER TABLE "serial_number_movements" ADD COLUMN IF NOT EXISTS "purchase_receipt_item_id" uuid
--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN IF NOT EXISTS "sale_item_id" uuid
--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN IF NOT EXISTS "purchase_item_id" uuid
--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN IF NOT EXISTS "purchase_receipt_item_id" uuid
--> statement-breakpoint
ALTER TABLE "supplier_quotation_items" ADD COLUMN IF NOT EXISTS "item_unit_id" uuid
--> statement-breakpoint
ALTER TABLE "supplier_quotation_items" ADD COLUMN IF NOT EXISTS "unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "supplier_quotation_items" ADD COLUMN IF NOT EXISTS "base_unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "supplier_quotation_items" ADD COLUMN IF NOT EXISTS "conversion_factor" numeric(20, 9)
--> statement-breakpoint
ALTER TABLE "supplier_quotation_items" ADD COLUMN IF NOT EXISTS "quantity_increment" numeric(12, 4)
--> statement-breakpoint
ALTER TABLE "supplier_quotation_items" ADD COLUMN IF NOT EXISTS "unit_version" integer
--> statement-breakpoint
ALTER TABLE "supplier_quotation_items" ADD COLUMN IF NOT EXISTS "base_quantity" numeric(12, 3)
--> statement-breakpoint
ALTER TABLE "waste_log" ADD COLUMN IF NOT EXISTS "item_unit_id" uuid
--> statement-breakpoint
ALTER TABLE "waste_log" ADD COLUMN IF NOT EXISTS "conversion_factor" numeric(20, 9)
--> statement-breakpoint
ALTER TABLE "waste_log" ADD COLUMN IF NOT EXISTS "base_quantity" numeric(32, 13)
--> statement-breakpoint
ALTER TABLE "waste_log" ADD COLUMN IF NOT EXISTS "base_unit_code" varchar(50)
--> statement-breakpoint
ALTER TABLE "waste_log" ADD COLUMN IF NOT EXISTS "unit_version" integer
--> statement-breakpoint
ALTER TABLE "waste_log" ADD COLUMN IF NOT EXISTS "quantity_increment" numeric(12, 4)
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_component_evidence_valid(p_evidence JSONB)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_money CONSTANT TEXT := '^-?[0-9]+\.[0-9]{3}$';
  v_tax JSONB;
BEGIN
  IF p_evidence IS NULL THEN
    RETURN TRUE;
  END IF;
  IF jsonb_typeof(p_evidence) <> 'object' OR p_evidence = '{}'::jsonb THEN
    RETURN FALSE;
  END IF;
  IF jsonb_typeof(p_evidence -> 'currency') IS DISTINCT FROM 'string'
     OR btrim(COALESCE(p_evidence ->> 'currency', '')) = '' THEN
    RETURN FALSE;
  END IF;
  IF jsonb_typeof(p_evidence -> 'subtotal') IS DISTINCT FROM 'string'
     OR (p_evidence ->> 'subtotal') !~ v_money THEN
    RETURN FALSE;
  END IF;
  IF jsonb_typeof(p_evidence -> 'discounts') IS DISTINCT FROM 'object' THEN
    RETURN FALSE;
  END IF;
  IF jsonb_typeof(p_evidence -> 'discounts' -> 'line') IS DISTINCT FROM 'string'
     OR (p_evidence -> 'discounts' ->> 'line') !~ v_money
     OR jsonb_typeof(p_evidence -> 'discounts' -> 'document') IS DISTINCT FROM 'string'
     OR (p_evidence -> 'discounts' ->> 'document') !~ v_money THEN
    RETURN FALSE;
  END IF;
  IF jsonb_typeof(p_evidence -> 'netSubtotal') IS DISTINCT FROM 'string'
     OR (p_evidence ->> 'netSubtotal') !~ v_money THEN
    RETURN FALSE;
  END IF;
  IF jsonb_typeof(p_evidence -> 'taxComponents') IS DISTINCT FROM 'array' THEN
    RETURN FALSE;
  END IF;
  FOR v_tax IN SELECT value FROM jsonb_array_elements(p_evidence -> 'taxComponents') LOOP
    IF jsonb_typeof(v_tax) <> 'object' THEN
      RETURN FALSE;
    END IF;
    IF jsonb_typeof(v_tax -> 'id') IS DISTINCT FROM 'string'
       OR btrim(COALESCE(v_tax ->> 'id', '')) = ''
       OR jsonb_typeof(v_tax -> 'rate') IS DISTINCT FROM 'string'
       OR (v_tax ->> 'rate') !~ v_money
       OR NOT (v_tax ? 'accountId')
       OR NOT (
         jsonb_typeof(v_tax -> 'accountId') = 'null'
         OR (jsonb_typeof(v_tax -> 'accountId') = 'string' AND btrim(COALESCE(v_tax ->> 'accountId', '')) <> '')
       )
       OR jsonb_typeof(v_tax -> 'inclusive') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(v_tax -> 'amount') IS DISTINCT FROM 'string'
       OR (v_tax ->> 'amount') !~ v_money THEN
      RETURN FALSE;
    END IF;
  END LOOP;
  IF jsonb_typeof(p_evidence -> 'total') IS DISTINCT FROM 'string'
     OR (p_evidence ->> 'total') !~ v_money THEN
    RETURN FALSE;
  END IF;
  IF jsonb_typeof(p_evidence -> 'eligibleCost') IS DISTINCT FROM 'string'
     OR (p_evidence ->> 'eligibleCost') !~ v_money THEN
    RETURN FALSE;
  END IF;
  RETURN TRUE;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_tenant_id_id_key" UNIQUE("tenant_id","id");
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_tenant_id_id_key" UNIQUE("tenant_id","id");
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "purchase_receipt_items_tenant_id_id_key" UNIQUE("tenant_id","id");
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_tenant_id_id_key" UNIQUE("tenant_id","id");
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "item_units" ADD CONSTRAINT "item_units_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "item_units" ADD CONSTRAINT "item_units_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."items"("tenant_id","id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "item_units" ADD CONSTRAINT "item_units_unit_fk" FOREIGN KEY ("tenant_id","unit_id") REFERENCES "public"."units_of_measure"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "units_of_measure" ADD CONSTRAINT "units_of_measure_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "item_cost_history" ADD CONSTRAINT "item_cost_history_purchase_item_fk" FOREIGN KEY ("tenant_id","purchase_item_id") REFERENCES "public"."purchase_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "item_cost_history" ADD CONSTRAINT "item_cost_history_purchase_receipt_item_fk" FOREIGN KEY ("tenant_id","purchase_receipt_item_id") REFERENCES "public"."purchase_receipt_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "layaway_items" ADD CONSTRAINT "layaway_items_item_unit_fk" FOREIGN KEY ("tenant_id","item_id","item_unit_id") REFERENCES "public"."item_units"("tenant_id","item_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_original_fk" FOREIGN KEY ("tenant_id","original_purchase_item_id") REFERENCES "public"."purchase_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_purchase_order_item_fk" FOREIGN KEY ("tenant_id","purchase_order_item_id") REFERENCES "public"."purchase_order_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_purchase_receipt_item_fk" FOREIGN KEY ("tenant_id","purchase_receipt_item_id") REFERENCES "public"."purchase_receipt_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_item_unit_fk" FOREIGN KEY ("tenant_id","item_id","item_unit_id") REFERENCES "public"."item_units"("tenant_id","item_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_item_unit_fk" FOREIGN KEY ("tenant_id","item_id","item_unit_id") REFERENCES "public"."item_units"("tenant_id","item_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "purchase_receipt_items_item_unit_fk" FOREIGN KEY ("tenant_id","item_id","item_unit_id") REFERENCES "public"."item_units"("tenant_id","item_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "purchase_receipt_items_purchase_order_item_fk" FOREIGN KEY ("tenant_id","purchase_order_item_id") REFERENCES "public"."purchase_order_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchases" ADD CONSTRAINT "purchases_po_command_actor_fk" FOREIGN KEY ("tenant_id","po_command_actor_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_item_unit_fk" FOREIGN KEY ("tenant_id","ingredient_item_id","item_unit_id") REFERENCES "public"."item_units"("tenant_id","item_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "restaurant_order_items" ADD CONSTRAINT "restaurant_order_items_item_unit_fk" FOREIGN KEY ("tenant_id","item_id","item_unit_id") REFERENCES "public"."item_units"("tenant_id","item_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_item_unit_fk" FOREIGN KEY ("tenant_id","item_id","item_unit_id") REFERENCES "public"."item_units"("tenant_id","item_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_sales_order_item_fk" FOREIGN KEY ("tenant_id","sales_order_item_id") REFERENCES "public"."sales_order_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_item_unit_fk" FOREIGN KEY ("tenant_id","item_id","item_unit_id") REFERENCES "public"."item_units"("tenant_id","item_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "serial_number_movements" ADD CONSTRAINT "serial_number_movements_purchase_item_fk" FOREIGN KEY ("tenant_id","purchase_item_id") REFERENCES "public"."purchase_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "serial_number_movements" ADD CONSTRAINT "serial_number_movements_purchase_receipt_item_fk" FOREIGN KEY ("tenant_id","purchase_receipt_item_id") REFERENCES "public"."purchase_receipt_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_sale_item_fk" FOREIGN KEY ("tenant_id","sale_item_id") REFERENCES "public"."sale_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_purchase_item_fk" FOREIGN KEY ("tenant_id","purchase_item_id") REFERENCES "public"."purchase_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_purchase_receipt_item_fk" FOREIGN KEY ("tenant_id","purchase_receipt_item_id") REFERENCES "public"."purchase_receipt_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "supplier_quotation_items_item_unit_fk" FOREIGN KEY ("tenant_id","item_id","item_unit_id") REFERENCES "public"."item_units"("tenant_id","item_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "waste_log" ADD CONSTRAINT "waste_log_item_unit_fk" FOREIGN KEY ("tenant_id","item_id","item_unit_id") REFERENCES "public"."item_units"("tenant_id","item_id","id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "item_cost_history" ADD CONSTRAINT "item_cost_history_commercial_value" CHECK (commercial_value IS NULL OR (commercial_value >= 0 AND commercial_value < 'Infinity'::numeric));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "layaway_items" ADD CONSTRAINT "layaway_items_uom_snapshot_complete" CHECK ((item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "layaway_items" ADD CONSTRAINT "layaway_items_uom_item_required" CHECK (item_unit_id IS NULL OR item_id IS NOT NULL);
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "layaway_items" ADD CONSTRAINT "layaway_items_uom_values" CHECK (conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> ''));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "layaway_items" ADD CONSTRAINT "layaway_items_pricing_basis" CHECK (pricing_base_amount IS NULL OR (pricing_base_amount >= 0 AND pricing_base_amount < 'Infinity'::numeric));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_uom_snapshot_complete" CHECK ((item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_uom_item_required" CHECK (item_unit_id IS NULL OR item_id IS NOT NULL);
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_uom_values" CHECK (conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity > '-Infinity'::numeric AND base_quantity < 'Infinity'::numeric AND ((quantity >= 0 AND base_quantity >= 0) OR (quantity < 0 AND base_quantity <= 0)) AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> ''));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_components" CHECK (allocated_components IS NULL OR public.uom_component_evidence_valid(allocated_components));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_uom_snapshot_complete" CHECK ((item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_uom_item_required" CHECK (item_unit_id IS NULL OR item_id IS NOT NULL);
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_uom_values" CHECK (conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> ''));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_received_base" CHECK (received_base_quantity IS NULL OR (received_base_quantity >= 0 AND received_base_quantity < 'Infinity'::numeric));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_components" CHECK (ordered_components IS NULL OR public.uom_component_evidence_valid(ordered_components));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "purchase_receipt_items_uom_snapshot_complete" CHECK ((item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "purchase_receipt_items_uom_item_required" CHECK (item_unit_id IS NULL OR item_id IS NOT NULL);
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "purchase_receipt_items_uom_values" CHECK (conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> ''));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "purchase_receipt_items_base_quantities" CHECK ((base_quantity_received IS NULL AND base_quantity_accepted IS NULL AND base_quantity_rejected IS NULL) OR (base_quantity_received IS NOT NULL AND base_quantity_accepted IS NOT NULL AND base_quantity_rejected IS NOT NULL AND base_quantity_received = base_quantity_accepted + base_quantity_rejected AND base_quantity_accepted >= 0 AND base_quantity_rejected >= 0 AND base_quantity_received < 'Infinity'::numeric));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "purchase_receipt_items_uom_base_quantities" CHECK (item_unit_id IS NULL OR (base_quantity_received IS NOT NULL AND base_quantity_accepted IS NOT NULL AND base_quantity_rejected IS NOT NULL));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "purchase_receipt_items_values" CHECK ((unit_price IS NULL OR (unit_price >= 0 AND unit_price < 'Infinity'::numeric)) AND (received_value IS NULL OR (received_value >= 0 AND received_value < 'Infinity'::numeric)) AND (accepted_value IS NULL OR (accepted_value >= 0 AND accepted_value < 'Infinity'::numeric)));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "purchase_receipt_items_components" CHECK ((received_components IS NULL OR public.uom_component_evidence_valid(received_components)) AND (accepted_components IS NULL OR public.uom_component_evidence_valid(accepted_components)));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "purchases" ADD CONSTRAINT "purchases_po_command_tuple" CHECK ((po_command_id IS NULL AND po_command_actor_id IS NULL AND po_command_hash IS NULL AND po_command_result IS NULL) OR (po_command_id IS NOT NULL AND po_command_actor_id IS NOT NULL AND po_command_hash IS NOT NULL AND btrim(po_command_hash) <> '' AND po_command_result IS NOT NULL AND jsonb_typeof(po_command_result) = 'object' AND purchase_order_id IS NOT NULL));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_uom_snapshot_complete" CHECK ((item_unit_id IS NULL AND conversion_factor IS NULL AND base_quantity IS NULL AND base_unit_code IS NULL AND unit_version IS NULL AND quantity_increment IS NULL) OR (item_unit_id IS NOT NULL AND conversion_factor IS NOT NULL AND base_quantity IS NOT NULL AND base_unit_code IS NOT NULL AND unit_version IS NOT NULL AND quantity_increment IS NOT NULL));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_uom_values" CHECK (conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(base_unit_code) <> ''));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "restaurant_bill_part_lines" ADD CONSTRAINT "restaurant_bill_part_lines_allocated_base_quantity_check" CHECK (allocated_base_quantity IS NULL OR (allocated_base_quantity >= 0 AND allocated_base_quantity < 'Infinity'::numeric));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "restaurant_order_items" ADD CONSTRAINT "restaurant_order_items_uom_snapshot_complete" CHECK ((item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "restaurant_order_items" ADD CONSTRAINT "restaurant_order_items_uom_item_required" CHECK (item_unit_id IS NULL OR item_id IS NOT NULL);
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "restaurant_order_items" ADD CONSTRAINT "restaurant_order_items_uom_values" CHECK (conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> ''));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "restaurant_order_items" ADD CONSTRAINT "restaurant_order_items_pricing_basis" CHECK (pricing_base_amount IS NULL OR (pricing_base_amount >= 0 AND pricing_base_amount < 'Infinity'::numeric));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_uom_snapshot_complete" CHECK ((item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_uom_item_required" CHECK (item_unit_id IS NULL OR item_id IS NOT NULL);
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_uom_values" CHECK (conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity > '-Infinity'::numeric AND base_quantity < 'Infinity'::numeric AND ((quantity >= 0 AND base_quantity >= 0) OR (quantity < 0 AND base_quantity <= 0)) AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> ''));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_pricing_basis" CHECK (pricing_base_amount IS NULL OR (pricing_base_amount >= 0 AND pricing_base_amount < 'Infinity'::numeric));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_cogs" CHECK ((line_cogs IS NULL OR (line_cogs >= 0 AND line_cogs < 'Infinity'::numeric)) AND (returned_cogs IS NULL OR (returned_cogs >= 0 AND returned_cogs < 'Infinity'::numeric)) AND NOT (line_cogs IS NOT NULL AND returned_cogs IS NOT NULL) AND (item_unit_id IS NULL OR (CASE WHEN original_sale_item_id IS NULL THEN line_cogs IS NOT NULL AND returned_cogs IS NULL ELSE line_cogs IS NULL AND returned_cogs IS NOT NULL END)));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_measurement" CHECK ((measured_quantity IS NULL AND measurement_unit_code IS NULL) OR (measured_quantity IS NOT NULL AND measured_quantity > 0 AND measured_quantity < 'Infinity'::numeric AND measurement_unit_code IS NOT NULL AND btrim(measurement_unit_code) <> ''));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_uom_snapshot_complete" CHECK ((item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_uom_item_required" CHECK (item_unit_id IS NULL OR item_id IS NOT NULL);
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_uom_values" CHECK (conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> ''));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_pricing_basis" CHECK (pricing_base_amount IS NULL OR (pricing_base_amount >= 0 AND pricing_base_amount < 'Infinity'::numeric));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_fulfilled_base" CHECK (fulfilled_base_quantity IS NULL OR (fulfilled_base_quantity >= 0 AND fulfilled_base_quantity < 'Infinity'::numeric));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "supplier_quotation_items_uom_snapshot_complete" CHECK ((item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "supplier_quotation_items_uom_item_required" CHECK (item_unit_id IS NULL OR item_id IS NOT NULL);
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "supplier_quotation_items" ADD CONSTRAINT "supplier_quotation_items_uom_values" CHECK (conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> ''));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "waste_log" ADD CONSTRAINT "waste_log_uom_snapshot_complete" CHECK ((item_unit_id IS NULL AND conversion_factor IS NULL AND base_quantity IS NULL AND base_unit_code IS NULL AND unit_version IS NULL AND quantity_increment IS NULL) OR (item_unit_id IS NOT NULL AND conversion_factor IS NOT NULL AND base_quantity IS NOT NULL AND base_unit_code IS NOT NULL AND unit_version IS NOT NULL AND quantity_increment IS NOT NULL));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "waste_log" ADD CONSTRAINT "waste_log_uom_values" CHECK (conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(base_unit_code) <> ''));
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_units_active_base_key" ON "item_units" USING btree ("tenant_id","item_id") WHERE "item_units"."is_base" AND "item_units"."is_active"
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_units_default_purchase_key" ON "item_units" USING btree ("tenant_id","item_id") WHERE "item_units"."is_default_purchase" AND "item_units"."is_active"
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_units_default_sale_key" ON "item_units" USING btree ("tenant_id","item_id") WHERE "item_units"."is_default_sale" AND "item_units"."is_active"
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_units_tenant_barcode_key" ON "item_units" USING btree ("tenant_id","barcode") WHERE "item_units"."barcode" IS NOT NULL
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_units_tenant_unit_idx" ON "item_units" USING btree ("tenant_id","unit_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_units_tenant_item_active_idx" ON "item_units" USING btree ("tenant_id","item_id","is_active")
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "units_of_measure_tenant_code_key" ON "units_of_measure" USING btree ("tenant_id",lower(btrim("code")))
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "units_of_measure_tenant_active_idx" ON "units_of_measure" USING btree ("tenant_id","is_active","code")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_cost_history_tenant_purchase_item_idx" ON "item_cost_history" USING btree ("tenant_id","purchase_item_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_cost_history_tenant_receipt_item_idx" ON "item_cost_history" USING btree ("tenant_id","purchase_receipt_item_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "layaway_items_tenant_item_unit_idx" ON "layaway_items" USING btree ("tenant_id","item_unit_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_items_tenant_original_idx" ON "purchase_items" USING btree ("tenant_id","original_purchase_item_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_items_tenant_order_item_idx" ON "purchase_items" USING btree ("tenant_id","purchase_order_item_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_items_tenant_receipt_item_idx" ON "purchase_items" USING btree ("tenant_id","purchase_receipt_item_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_items_tenant_item_unit_idx" ON "purchase_items" USING btree ("tenant_id","item_unit_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_order_items_tenant_order_idx" ON "purchase_order_items" USING btree ("tenant_id","purchase_order_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_order_items_tenant_item_unit_idx" ON "purchase_order_items" USING btree ("tenant_id","item_unit_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_receipt_items_tenant_order_item_idx" ON "purchase_receipt_items" USING btree ("tenant_id","purchase_order_item_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_receipt_items_tenant_item_unit_idx" ON "purchase_receipt_items" USING btree ("tenant_id","item_unit_id")
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "purchases_po_command_key" ON "purchases" USING btree ("tenant_id","purchase_order_id","po_command_id") WHERE "purchases"."po_command_id" IS NOT NULL
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "recipe_ingredients_tenant_item_unit_idx" ON "recipe_ingredients" USING btree ("tenant_id","ingredient_item_id","item_unit_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "restaurant_order_items_tenant_item_unit_idx" ON "restaurant_order_items" USING btree ("tenant_id","item_unit_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sale_items_tenant_order_item_idx" ON "sale_items" USING btree ("tenant_id","sales_order_item_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sale_items_tenant_item_unit_idx" ON "sale_items" USING btree ("tenant_id","item_unit_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_order_items_tenant_item_unit_idx" ON "sales_order_items" USING btree ("tenant_id","item_unit_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_number_movements_tenant_purchase_item_idx" ON "serial_number_movements" USING btree ("tenant_id","purchase_item_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serial_number_movements_tenant_receipt_item_idx" ON "serial_number_movements" USING btree ("tenant_id","purchase_receipt_item_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_movements_tenant_sale_item_idx" ON "stock_movements" USING btree ("tenant_id","sale_item_id") WHERE "stock_movements"."sale_item_id" IS NOT NULL
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_movements_tenant_purchase_item_idx" ON "stock_movements" USING btree ("tenant_id","purchase_item_id") WHERE "stock_movements"."purchase_item_id" IS NOT NULL
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_movements_tenant_receipt_item_idx" ON "stock_movements" USING btree ("tenant_id","purchase_receipt_item_id") WHERE "stock_movements"."purchase_receipt_item_id" IS NOT NULL
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_quotation_items_tenant_item_unit_idx" ON "supplier_quotation_items" USING btree ("tenant_id","item_unit_id")
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "waste_log_tenant_item_unit_idx" ON "waste_log" USING btree ("tenant_id","item_id","item_unit_id")
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_units_of_measure_storage_trg ON units_of_measure
--> statement-breakpoint
CREATE TRIGGER uom_units_of_measure_storage_trg AFTER INSERT OR DELETE ON units_of_measure FOR EACH ROW EXECUTE FUNCTION track_storage_bytes()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_item_units_storage_trg ON item_units
--> statement-breakpoint
CREATE TRIGGER uom_item_units_storage_trg AFTER INSERT OR DELETE ON item_units FOR EACH ROW EXECUTE FUNCTION track_storage_bytes()
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_unit_definition(p_label TEXT, OUT code TEXT, OUT name_en TEXT, OUT name_ar TEXT)
RETURNS record
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_label TEXT := btrim(COALESCE(p_label, ''));
  v_norm TEXT;
BEGIN
  IF v_label = '' THEN
    code := 'pcs'; name_en := 'Piece'; name_ar := 'قطعة';
    RETURN;
  END IF;
  v_norm := lower(v_label);
  IF v_norm IN ('pcs','piece','pieces','قطعة','قطع','حبة','حبات') THEN
    code := 'pcs'; name_en := 'Piece'; name_ar := 'قطعة';
  ELSIF v_norm IN ('kg','kilogram','kilograms','kilo','kilos','كيلوغرام','كيلوغرامات','كيلو','كجم') THEN
    code := 'kg'; name_en := 'Kilogram'; name_ar := 'كيلوغرام';
  ELSIF v_norm IN ('g','gram','grams','غرام','غرامات','جرام','جرامات','جم') THEN
    code := 'g'; name_en := 'Gram'; name_ar := 'غرام';
  ELSIF v_norm IN ('mg','milligram','milligrams','مليغرام','مليجرام','ملغ') THEN
    code := 'mg'; name_en := 'Milligram'; name_ar := 'مليغرام';
  ELSIF v_norm IN ('l','litre','liter','litres','liters','لتر','ليتر') THEN
    code := 'litre'; name_en := 'Litre'; name_ar := 'لتر';
  ELSIF v_norm IN ('ml','millilitre','milliliter','millilitres','milliliters','ملليلتر','مل') THEN
    code := 'ml'; name_en := 'Millilitre'; name_ar := 'ملليلتر';
  ELSIF v_norm IN ('carton','cartons','كرتون','كرتونة') THEN
    code := 'carton'; name_en := 'Carton'; name_ar := 'كرتون';
  ELSIF v_norm IN ('box','boxes','صندوق','صناديق','علبة','علب') THEN
    code := 'box'; name_en := 'Box'; name_ar := 'صندوق';
  ELSIF v_norm IN ('pack','packs','عبوة','عبوات') THEN
    code := 'pack'; name_en := 'Pack'; name_ar := 'عبوة';
  ELSIF v_norm IN ('dozen','dozens','درزن','دزينة') THEN
    code := 'dozen'; name_en := 'Dozen'; name_ar := 'درزن';
  ELSIF v_norm IN ('bottle','bottles','زجاجة','زجاجات','قارورة') THEN
    code := 'bottle'; name_en := 'Bottle'; name_ar := 'زجاجة';
  ELSIF v_norm IN ('bag','bags','كيس','أكياس') THEN
    code := 'bag'; name_en := 'Bag'; name_ar := 'كيس';
  ELSIF v_norm IN ('roll','rolls','لفة','لفات') THEN
    code := 'roll'; name_en := 'Roll'; name_ar := 'لفة';
  ELSIF v_norm IN ('metre','meter','metres','meters','متر','أمتار') THEN
    code := 'metre'; name_en := 'Metre'; name_ar := 'متر';
  ELSIF v_norm IN ('cm','centimetre','centimeter','سنتيمتر') THEN
    code := 'cm'; name_en := 'Centimetre'; name_ar := 'سنتيمتر';
  ELSIF v_norm IN ('mm','millimetre','millimeter','مليمتر') THEN
    code := 'mm'; name_en := 'Millimetre'; name_ar := 'مليمتر';
  ELSIF v_norm IN ('tray','trays','صينية','صواني') THEN
    code := 'tray'; name_en := 'Tray'; name_ar := 'صينية';
  ELSE
    code := left(v_label, 50);
    name_en := left(v_label, 100);
    name_ar := left(v_label, 100);
  END IF;
  IF octet_length(v_label) <> char_length(v_label) THEN
    name_ar := left(v_label, 100);
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_lock_identifier_namespace(p_tenant UUID, p_values TEXT[])
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key TEXT;
BEGIN
  IF p_tenant IS NULL OR p_values IS NULL THEN
    RETURN;
  END IF;
  FOR v_key IN
    SELECT k
    FROM (
      SELECT DISTINCT lower(btrim(raw.value)) AS k
      FROM unnest(p_values) AS raw(value)
      WHERE raw.value IS NOT NULL AND btrim(raw.value) <> ''
    ) AS keys
    ORDER BY k COLLATE "C"
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('uom:' || p_tenant::text || ':identifier:' || v_key, 0));
  END LOOP;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_prepare_item_unit_locks(p_tenant UUID, p_item UUID, p_label TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_label TEXT := btrim(COALESCE(p_label, ''));
  v_code TEXT;
  v_en TEXT;
  v_ar TEXT;
  v_own TEXT := left(v_label, 50);
  v_suffix TEXT := left(left(v_label, 50), 41) || '-' || substr(md5(lower(v_label)), 1, 8);
  v_keys TEXT[];
  v_key TEXT;
  r RECORD;
BEGIN
  IF p_tenant IS NULL THEN
    RETURN;
  END IF;
  SELECT d.code, d.name_en, d.name_ar INTO v_code, v_en, v_ar
  FROM public.uom_unit_definition(p_label) d;
  v_keys := ARRAY['uom:' || p_tenant::text || ':unit-code:' || lower(btrim(v_code))];
  IF v_own <> '' AND lower(btrim(v_own)) <> lower(btrim(v_code)) THEN
    v_keys := array_append(v_keys, 'uom:' || p_tenant::text || ':unit-code:' || lower(btrim(v_own)));
  END IF;
  IF v_label <> '' AND octet_length(v_label) <> char_length(v_label)
     AND lower(btrim(v_suffix)) <> lower(btrim(v_code))
     AND lower(btrim(v_suffix)) <> lower(btrim(v_own)) THEN
    v_keys := array_append(v_keys, 'uom:' || p_tenant::text || ':unit-code:' || lower(btrim(v_suffix)));
  END IF;
  FOR v_key IN
    SELECT k FROM (SELECT DISTINCT k FROM unnest(v_keys) AS k) AS keys ORDER BY k COLLATE "C"
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_key, 0));
  END LOOP;
  FOR r IN
    SELECT u.id FROM units_of_measure u
    WHERE u.tenant_id = p_tenant
      AND lower(btrim(u.code)) IN (
        lower(btrim(v_code)),
        lower(btrim(v_own)),
        lower(btrim(v_suffix))
      )
    ORDER BY u.id
    FOR UPDATE
  LOOP
    NULL;
  END LOOP;
  IF p_item IS NOT NULL THEN
    FOR r IN
      SELECT m.id FROM item_units m
      WHERE m.tenant_id = p_tenant AND m.item_id = p_item
      ORDER BY m.id
      FOR UPDATE
    LOOP
      NULL;
    END LOOP;
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_ensure_item_base(p_tenant UUID, p_item UUID, p_label TEXT, p_serial BOOLEAN DEFAULT FALSE, p_lock BOOLEAN DEFAULT TRUE)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_label TEXT := btrim(COALESCE(p_label, ''));
  v_code TEXT;
  v_en TEXT;
  v_ar TEXT;
  v_own TEXT := left(v_label, 50);
  v_suffix TEXT := left(left(v_label, 50), 41) || '-' || substr(md5(lower(v_label)), 1, 8);
  v_non_ascii BOOLEAN := v_label <> '' AND octet_length(v_label) <> char_length(v_label);
  v_unit_id UUID;
  v_existing_ar TEXT;
  v_use_fallback BOOLEAN := FALSE;
  v_fallback_code TEXT;
  v_fallback_id UUID;
  v_fallback_ar TEXT;
  v_mapping_id UUID;
  v_inc NUMERIC(12,4);
BEGIN
  IF p_tenant IS NULL OR p_item IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_lock THEN
    PERFORM public.uom_prepare_item_unit_locks(p_tenant, p_item, p_label);
  END IF;
  SELECT d.code, d.name_en, d.name_ar INTO v_code, v_en, v_ar
  FROM public.uom_unit_definition(p_label) d;

  SELECT u.id, u.name_ar INTO v_unit_id, v_existing_ar
  FROM units_of_measure u
  WHERE u.tenant_id = p_tenant AND lower(btrim(u.code)) = lower(btrim(v_code))
  ORDER BY u.created_at, u.id
  LIMIT 1;
  IF v_unit_id IS NOT NULL THEN
    IF v_non_ascii AND lower(btrim(v_existing_ar)) <> lower(btrim(v_ar)) THEN
      v_use_fallback := TRUE;
      v_unit_id := NULL;
    END IF;
  ELSE
    INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
    VALUES (p_tenant, v_code, v_en, v_ar)
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_unit_id;
    IF v_unit_id IS NULL THEN
      SELECT u.id, u.name_ar INTO v_unit_id, v_existing_ar
      FROM units_of_measure u
      WHERE u.tenant_id = p_tenant AND lower(btrim(u.code)) = lower(btrim(v_code))
      ORDER BY u.created_at, u.id
      LIMIT 1;
      IF v_unit_id IS NULL THEN
        RETURN NULL;
      END IF;
      IF v_non_ascii AND lower(btrim(v_existing_ar)) <> lower(btrim(v_ar)) THEN
        v_use_fallback := TRUE;
        v_unit_id := NULL;
      END IF;
    END IF;
  END IF;

  IF v_use_fallback THEN
    v_fallback_code := v_own;
    SELECT u.id, u.name_ar INTO v_fallback_id, v_fallback_ar
    FROM units_of_measure u
    WHERE u.tenant_id = p_tenant AND lower(btrim(u.code)) = lower(btrim(v_fallback_code))
    ORDER BY u.created_at, u.id
    LIMIT 1;
    IF v_fallback_id IS NOT NULL AND lower(btrim(v_fallback_ar)) = lower(btrim(v_ar)) THEN
      v_unit_id := v_fallback_id;
    ELSIF v_fallback_id IS NULL THEN
      INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
      VALUES (p_tenant, v_fallback_code, v_en, v_ar)
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_unit_id;
      IF v_unit_id IS NULL THEN
        SELECT u.id INTO v_unit_id
        FROM units_of_measure u
        WHERE u.tenant_id = p_tenant AND lower(btrim(u.code)) = lower(btrim(v_fallback_code))
        ORDER BY u.created_at, u.id
        LIMIT 1;
      END IF;
    ELSE
      v_fallback_code := v_suffix;
      SELECT u.id INTO v_fallback_id
      FROM units_of_measure u
      WHERE u.tenant_id = p_tenant AND lower(btrim(u.code)) = lower(btrim(v_fallback_code))
      ORDER BY u.created_at, u.id
      LIMIT 1;
      IF v_fallback_id IS NOT NULL THEN
        v_unit_id := v_fallback_id;
      ELSE
        INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
        VALUES (p_tenant, v_fallback_code, v_en, v_ar)
        ON CONFLICT DO NOTHING
        RETURNING id INTO v_unit_id;
        IF v_unit_id IS NULL THEN
          SELECT u.id INTO v_unit_id
          FROM units_of_measure u
          WHERE u.tenant_id = p_tenant AND lower(btrim(u.code)) = lower(btrim(v_fallback_code))
          ORDER BY u.created_at, u.id
          LIMIT 1;
        END IF;
      END IF;
    END IF;
  END IF;
  IF v_unit_id IS NULL THEN
    RETURN NULL;
  END IF;

  UPDATE units_of_measure
  SET is_active = true, updated_at = now()
  WHERE id = v_unit_id AND tenant_id = p_tenant AND NOT is_active;

  SELECT m.id INTO v_mapping_id
  FROM item_units m
  WHERE m.tenant_id = p_tenant AND m.item_id = p_item
  ORDER BY m.created_at, m.id
  LIMIT 1;
  IF v_mapping_id IS NOT NULL THEN
    RETURN v_mapping_id;
  END IF;

  v_inc := CASE WHEN COALESCE(p_serial, false) THEN 1.0000 ELSE 0.0010 END;
  INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment, is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version)
  VALUES (p_tenant, p_item, v_unit_id, 1, v_inc, true, true, true, true, false, false, true, 1)
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_mapping_id;

  IF v_mapping_id IS NULL THEN
    SELECT m.id INTO v_mapping_id
    FROM item_units m
    WHERE m.tenant_id = p_tenant AND m.item_id = p_item
    ORDER BY m.created_at, m.id
    LIMIT 1;
  END IF;
  RETURN v_mapping_id;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_items_prepare_base()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.tenant_id IS NOT NULL AND NEW.id IS NOT NULL THEN
    PERFORM public.uom_prepare_item_unit_locks(NEW.tenant_id, NEW.id, NEW.unit);
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_assert_active_base()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant UUID;
  v_item UUID;
  v_count INTEGER;
  v_exists BOOLEAN;
BEGIN
  IF TG_TABLE_NAME = 'units_of_measure' THEN
    IF NOT NEW.is_active AND EXISTS (
      SELECT 1 FROM item_units m
      WHERE m.tenant_id = NEW.tenant_id AND m.unit_id = NEW.id AND m.is_base AND m.is_active
    ) THEN
      RAISE EXCEPTION 'UOM_BASE_INACTIVE_UNIT' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END IF;

  IF TG_TABLE_NAME = 'items' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN NULL;
    END IF;
    v_tenant := NEW.tenant_id;
    v_item := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    v_tenant := OLD.tenant_id;
    v_item := OLD.item_id;
  ELSE
    v_tenant := NEW.tenant_id;
    v_item := NEW.item_id;
  END IF;

  SELECT EXISTS (SELECT 1 FROM items i WHERE i.tenant_id = v_tenant AND i.id = v_item) INTO v_exists;
  IF NOT v_exists THEN
    RETURN NULL;
  END IF;

  SELECT count(*) INTO v_count
  FROM item_units m
  JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
  WHERE m.tenant_id = v_tenant AND m.item_id = v_item
    AND m.is_base AND m.is_active AND u.is_active AND m.conversion_factor = 1;

  IF v_count <> 1 THEN
    RAISE EXCEPTION 'UOM_BASE_INTEGRITY' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_items_create_base()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.tenant_id IS NULL OR NEW.id IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM public.uom_ensure_item_base(NEW.tenant_id, NEW.id, NEW.unit, COALESCE(NEW.track_serial_numbers, false), false);
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_item_units_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.item_id IS DISTINCT FROM OLD.item_id
       OR NEW.unit_id IS DISTINCT FROM OLD.unit_id THEN
      RAISE EXCEPTION 'UOM_MAPPING_IDENTITY_IMMUTABLE' USING ERRCODE = '23514';
    END IF;
    IF NEW.version < OLD.version THEN
      RAISE EXCEPTION 'UOM_MAPPING_VERSION_INVALID' USING ERRCODE = '23514';
    END IF;
    IF NEW.version = OLD.version THEN
      NEW.version := OLD.version + 1;
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_units_of_measure_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'UOM_UNIT_IDENTITY_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF lower(btrim(NEW.code)) IS DISTINCT FROM lower(btrim(OLD.code))
     AND EXISTS (SELECT 1 FROM item_units m WHERE m.tenant_id = OLD.tenant_id AND m.unit_id = OLD.id) THEN
    RAISE EXCEPTION 'UOM_UNIT_CODE_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_changed_snapshot_column(p_old JSONB, p_new JSONB, p_structured BOOLEAN, p_columns TEXT[])
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_col TEXT;
BEGIN
  FOREACH v_col IN ARRAY p_columns LOOP
    IF p_structured THEN
      IF (p_old -> v_col) IS DISTINCT FROM (p_new -> v_col) THEN
        RETURN v_col;
      END IF;
    ELSIF COALESCE(jsonb_typeof(p_old -> v_col), '') <> 'null'
      AND (p_old -> v_col) IS DISTINCT FROM (p_new -> v_col) THEN
      RETURN v_col;
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
--> statement-breakpoint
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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_items_barcode_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_barcode_changed BOOLEAN;
  v_plu_changed BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_barcode_changed := TRUE;
    v_plu_changed := TRUE;
    PERFORM public.uom_lock_identifier_namespace(NEW.tenant_id, ARRAY[NEW.barcode, NEW.plu_code]);
  ELSE
    v_barcode_changed := NEW.barcode IS DISTINCT FROM OLD.barcode;
    v_plu_changed := NEW.plu_code IS DISTINCT FROM OLD.plu_code;
    IF v_barcode_changed OR v_plu_changed THEN
      PERFORM public.uom_lock_identifier_namespace(
        NEW.tenant_id,
        ARRAY[OLD.barcode, OLD.plu_code, NEW.barcode, NEW.plu_code]
      );
    END IF;
  END IF;
  IF v_barcode_changed AND NEW.barcode IS NOT NULL AND btrim(NEW.barcode) <> '' THEN
    IF EXISTS (
      SELECT 1 FROM items i
      WHERE i.tenant_id = NEW.tenant_id AND i.id <> NEW.id
        AND (i.barcode = NEW.barcode OR i.plu_code = NEW.barcode)
    ) OR EXISTS (
      SELECT 1 FROM item_units m
      WHERE m.tenant_id = NEW.tenant_id AND m.barcode = NEW.barcode
        AND (m.item_id <> NEW.id OR NOT m.is_base)
    ) THEN
      RAISE EXCEPTION 'UOM_BARCODE_DUPLICATE' USING ERRCODE = '23505';
    END IF;
  END IF;
  IF v_plu_changed AND NEW.plu_code IS NOT NULL AND btrim(NEW.plu_code) <> '' THEN
    IF EXISTS (
      SELECT 1 FROM items i
      WHERE i.tenant_id = NEW.tenant_id AND i.id <> NEW.id
        AND (i.barcode = NEW.plu_code OR i.plu_code = NEW.plu_code)
    ) OR EXISTS (
      SELECT 1 FROM item_units m
      WHERE m.tenant_id = NEW.tenant_id AND m.barcode = NEW.plu_code
        AND (m.item_id <> NEW.id OR NOT m.is_base)
    ) THEN
      RAISE EXCEPTION 'UOM_BARCODE_DUPLICATE' USING ERRCODE = '23505';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_item_units_barcode_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_new_claim BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.uom_lock_identifier_namespace(NEW.tenant_id, ARRAY[NEW.barcode]);
  ELSIF OLD.barcode IS DISTINCT FROM NEW.barcode
     OR OLD.item_id IS DISTINCT FROM NEW.item_id
     OR OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
     OR OLD.unit_id IS DISTINCT FROM NEW.unit_id
     OR OLD.is_base IS DISTINCT FROM NEW.is_base THEN
    PERFORM public.uom_lock_identifier_namespace(NEW.tenant_id, ARRAY[OLD.barcode, NEW.barcode]);
  END IF;
  IF NEW.barcode IS NOT NULL THEN
    IF btrim(NEW.barcode) = '' THEN
      RAISE EXCEPTION 'UOM_BARCODE_INVALID' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'INSERT' THEN
      v_new_claim := TRUE;
    ELSE
      v_new_claim := NEW.barcode IS DISTINCT FROM OLD.barcode
        OR NEW.item_id IS DISTINCT FROM OLD.item_id
        OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
        OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
        OR NEW.is_base IS DISTINCT FROM OLD.is_base;
    END IF;
    IF v_new_claim THEN
      IF NOT NEW.is_active OR NOT EXISTS (
        SELECT 1 FROM units_of_measure u
        WHERE u.tenant_id = NEW.tenant_id AND u.id = NEW.unit_id AND u.is_active
      ) THEN
        RAISE EXCEPTION 'UOM_BARCODE_INACTIVE' USING ERRCODE = '23514';
      END IF;
      IF EXISTS (
        SELECT 1 FROM item_units m
        WHERE m.tenant_id = NEW.tenant_id AND m.id <> NEW.id AND m.barcode = NEW.barcode
      ) OR EXISTS (
        SELECT 1 FROM items i
        WHERE i.tenant_id = NEW.tenant_id
          AND (i.barcode = NEW.barcode OR i.plu_code = NEW.barcode)
          AND (i.id <> NEW.item_id OR NOT NEW.is_base)
      ) THEN
        RAISE EXCEPTION 'UOM_BARCODE_DUPLICATE' USING ERRCODE = '23505';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_stock_movement_lineage_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.sale_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM sale_items si
    WHERE si.tenant_id = NEW.tenant_id AND si.id = NEW.sale_item_id AND si.item_id = NEW.item_id
  ) THEN
    RAISE EXCEPTION 'UOM_SOURCE_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  IF NEW.purchase_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM purchase_items pi
    WHERE pi.tenant_id = NEW.tenant_id AND pi.id = NEW.purchase_item_id AND pi.item_id = NEW.item_id
  ) THEN
    RAISE EXCEPTION 'UOM_SOURCE_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  IF NEW.purchase_receipt_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM purchase_receipt_items pri
    WHERE pri.tenant_id = NEW.tenant_id AND pri.id = NEW.purchase_receipt_item_id AND pri.item_id = NEW.item_id
  ) THEN
    RAISE EXCEPTION 'UOM_SOURCE_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_serial_movement_lineage_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item UUID;
BEGIN
  SELECT s.item_id INTO v_item
  FROM item_serial_numbers s
  WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.serial_number_id;
  IF v_item IS NULL THEN
    RAISE EXCEPTION 'UOM_SERIAL_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  IF NEW.purchase_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM purchase_items pi
    WHERE pi.tenant_id = NEW.tenant_id AND pi.id = NEW.purchase_item_id AND pi.item_id = v_item
  ) THEN
    RAISE EXCEPTION 'UOM_SERIAL_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  IF NEW.purchase_receipt_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM purchase_receipt_items pri
    WHERE pri.tenant_id = NEW.tenant_id AND pri.id = NEW.purchase_receipt_item_id AND pri.item_id = v_item
  ) THEN
    RAISE EXCEPTION 'UOM_SERIAL_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_purchase_items_lineage_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.original_purchase_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM purchase_items p
    WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.original_purchase_item_id
      AND p.item_id IS NOT DISTINCT FROM NEW.item_id
  ) THEN
    RAISE EXCEPTION 'UOM_SOURCE_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  IF NEW.purchase_order_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM purchase_order_items poi
    WHERE poi.tenant_id = NEW.tenant_id AND poi.id = NEW.purchase_order_item_id
      AND poi.item_id IS NOT DISTINCT FROM NEW.item_id
  ) THEN
    RAISE EXCEPTION 'UOM_SOURCE_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  IF NEW.purchase_receipt_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM purchase_receipt_items pri
    WHERE pri.tenant_id = NEW.tenant_id AND pri.id = NEW.purchase_receipt_item_id
      AND pri.item_id IS NOT DISTINCT FROM NEW.item_id
  ) THEN
    RAISE EXCEPTION 'UOM_SOURCE_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_item_cost_history_lineage_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.purchase_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM purchase_items pi
    WHERE pi.tenant_id = NEW.tenant_id AND pi.id = NEW.purchase_item_id AND pi.item_id = NEW.item_id
  ) THEN
    RAISE EXCEPTION 'UOM_SOURCE_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  IF NEW.purchase_receipt_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM purchase_receipt_items pri
    WHERE pri.tenant_id = NEW.tenant_id AND pri.id = NEW.purchase_receipt_item_id AND pri.item_id = NEW.item_id
  ) THEN
    RAISE EXCEPTION 'UOM_SOURCE_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_purchases_evidence_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.po_command_id IS NOT NULL OR OLD.po_command_actor_id IS NOT NULL
        OR OLD.po_command_hash IS NOT NULL OR OLD.po_command_result IS NOT NULL) THEN
      IF NEW.po_command_id IS DISTINCT FROM OLD.po_command_id
         OR NEW.po_command_actor_id IS DISTINCT FROM OLD.po_command_actor_id
         OR NEW.po_command_hash IS DISTINCT FROM OLD.po_command_hash
         OR NEW.po_command_result IS DISTINCT FROM OLD.po_command_result THEN
        RAISE EXCEPTION 'UOM_PO_COMMAND_IMMUTABLE' USING ERRCODE = '23514';
      END IF;
    ELSIF NEW.po_command_id IS NOT NULL OR NEW.po_command_actor_id IS NOT NULL
      OR NEW.po_command_hash IS NOT NULL OR NEW.po_command_result IS NOT NULL THEN
      RAISE EXCEPTION 'UOM_PO_COMMAND_INVALID' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.po_command_id IS NOT NULL THEN
    IF NEW.purchase_order_id IS NULL OR NEW.po_command_actor_id IS NULL
       OR NEW.po_command_hash IS NULL OR btrim(NEW.po_command_hash) = ''
       OR NEW.po_command_result IS NULL OR jsonb_typeof(NEW.po_command_result) <> 'object' THEN
      RAISE EXCEPTION 'UOM_PO_COMMAND_INVALID' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM purchase_orders po WHERE po.tenant_id = NEW.tenant_id AND po.id = NEW.purchase_order_id)
       OR NOT EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = NEW.tenant_id AND u.id = NEW.po_command_actor_id) THEN
      RAISE EXCEPTION 'UOM_PO_COMMAND_INVALID' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_recipe_ingredients_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item_unit_id UUID;
  v_factor NUMERIC(20,9);
  v_inc NUMERIC(12,4);
  v_version INTEGER;
  v_base_unit_code TEXT;
  v_unit_norm TEXT := lower(btrim(COALESCE(NEW.unit, '')));
  v_redefine BOOLEAN;
  v_explicit BOOLEAN := FALSE;
  v_has_structured_fields BOOLEAN;
  v_mapping_active BOOLEAN;
  v_unit_active BOOLEAN;
  v_allow_consumption BOOLEAN;
BEGIN
  v_has_structured_fields := NEW.item_unit_id IS NOT NULL
    OR NEW.conversion_factor IS NOT NULL
    OR NEW.base_quantity IS NOT NULL
    OR NEW.base_unit_code IS NOT NULL
    OR NEW.unit_version IS NOT NULL
    OR NEW.quantity_increment IS NOT NULL;

  IF TG_OP = 'INSERT' THEN
    v_redefine := TRUE;
    v_explicit := NEW.item_unit_id IS NOT NULL;
  ELSE
    v_redefine := NEW.ingredient_item_id IS DISTINCT FROM OLD.ingredient_item_id
      OR v_unit_norm IS DISTINCT FROM lower(btrim(COALESCE(OLD.unit, '')))
      OR (OLD.item_unit_id IS NULL AND NEW.quantity IS DISTINCT FROM OLD.quantity);
    v_explicit := NEW.item_unit_id IS NOT NULL AND (
      OLD.item_unit_id IS NULL
      OR NEW.item_unit_id IS DISTINCT FROM OLD.item_unit_id
      OR NEW.conversion_factor IS DISTINCT FROM OLD.conversion_factor
      OR NEW.base_quantity IS DISTINCT FROM OLD.base_quantity
      OR NEW.base_unit_code IS DISTINCT FROM OLD.base_unit_code
      OR NEW.unit_version IS DISTINCT FROM OLD.unit_version
      OR NEW.quantity_increment IS DISTINCT FROM OLD.quantity_increment
    );
  END IF;

  -- Never rewrite or clear a partial structured definition supplied by the caller;
  -- the completeness constraint rejects it instead.
  IF NEW.item_unit_id IS NULL AND v_has_structured_fields THEN
    RETURN NEW;
  END IF;

  IF v_explicit THEN
    IF NEW.conversion_factor IS NULL OR NEW.base_quantity IS NULL
       OR NEW.base_unit_code IS NULL OR NEW.unit_version IS NULL
       OR NEW.quantity_increment IS NULL THEN
      RETURN NEW;
    END IF;
    SELECT m.conversion_factor, m.quantity_increment, m.version,
           COALESCE(bu.code, u.code), m.is_active, u.is_active, m.allow_consumption
      INTO v_factor, v_inc, v_version, v_base_unit_code,
           v_mapping_active, v_unit_active, v_allow_consumption
    FROM item_units m
    JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
    LEFT JOIN item_units bm ON bm.tenant_id = m.tenant_id AND bm.item_id = m.item_id AND bm.is_base AND bm.is_active
    LEFT JOIN units_of_measure bu ON bu.tenant_id = bm.tenant_id AND bu.id = bm.unit_id
    WHERE m.tenant_id = NEW.tenant_id
      AND m.item_id = NEW.ingredient_item_id
      AND m.id = NEW.item_unit_id
    LIMIT 1;
    IF NOT FOUND THEN
      -- Leave ownership/tenant mismatches to the composite foreign key (23503).
      RETURN NEW;
    END IF;
    IF NOT v_mapping_active OR NOT v_unit_active THEN
      RAISE EXCEPTION 'UOM_UNIT_INACTIVE' USING ERRCODE = '23514';
    END IF;
    IF NOT v_allow_consumption THEN
      RAISE EXCEPTION 'UOM_CONTEXT_NOT_ALLOWED' USING ERRCODE = '23514';
    END IF;
    IF NEW.conversion_factor IS DISTINCT FROM v_factor THEN
      RAISE EXCEPTION 'UOM_FACTOR_MISMATCH' USING ERRCODE = '23514';
    END IF;
    IF NEW.base_unit_code IS DISTINCT FROM v_base_unit_code
       OR NEW.unit_version IS DISTINCT FROM v_version
       OR NEW.quantity_increment IS DISTINCT FROM v_inc THEN
      RAISE EXCEPTION 'UOM_SNAPSHOT_INVALID' USING ERRCODE = '23514';
    END IF;
    IF NEW.base_quantity IS DISTINCT FROM (COALESCE(NEW.quantity, 0)::numeric * v_factor)::numeric(32,13) THEN
      RAISE EXCEPTION 'UOM_BASE_QTY_MISMATCH' USING ERRCODE = '23514';
    END IF;
    IF v_inc IS NULL OR v_inc <= 0
       OR (NEW.quantity IS NOT NULL AND mod(NEW.quantity, v_inc) <> 0) THEN
      RAISE EXCEPTION 'UOM_QTY_INCREMENT' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF v_redefine THEN
    SELECT m.id, m.conversion_factor, m.quantity_increment, m.version, COALESCE(bu.code, u.code)
      INTO v_item_unit_id, v_factor, v_inc, v_version, v_base_unit_code
    FROM item_units m
    JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
    JOIN items i ON i.tenant_id = m.tenant_id AND i.id = m.item_id
    LEFT JOIN item_units bm ON bm.tenant_id = m.tenant_id AND bm.item_id = m.item_id AND bm.is_base AND bm.is_active
    LEFT JOIN units_of_measure bu ON bu.tenant_id = bm.tenant_id AND bu.id = bm.unit_id
    WHERE m.tenant_id = NEW.tenant_id
      AND m.item_id = NEW.ingredient_item_id
      AND m.is_active AND u.is_active AND m.allow_consumption
      AND (v_unit_norm IN (lower(btrim(u.code)), lower(btrim(u.name_en)), lower(btrim(u.name_ar)))
        OR (m.is_base AND lower(btrim(COALESCE(i.unit, ''))) = v_unit_norm))
    ORDER BY m.is_base DESC, m.created_at, m.id
    LIMIT 1;
    -- Like the backfill, leave off-increment free text unresolved.
    IF FOUND AND mod(NEW.quantity, v_inc) = 0 THEN
      NEW.item_unit_id := v_item_unit_id;
      NEW.conversion_factor := v_factor;
      NEW.base_quantity := (COALESCE(NEW.quantity, 0)::numeric * v_factor)::numeric(32,13);
      NEW.base_unit_code := v_base_unit_code;
      NEW.unit_version := v_version;
      NEW.quantity_increment := v_inc;
      RETURN NEW;
    END IF;
    NEW.item_unit_id := NULL;
  END IF;

  IF NEW.item_unit_id IS NULL OR mod(NEW.quantity, NEW.quantity_increment) <> 0 THEN
    NEW.item_unit_id := NULL;
    NEW.conversion_factor := NULL;
    NEW.base_quantity := NULL;
    NEW.base_unit_code := NULL;
    NEW.unit_version := NULL;
    NEW.quantity_increment := NULL;
    RETURN NEW;
  END IF;
  IF NEW.conversion_factor IS NOT NULL AND NEW.quantity IS NOT NULL THEN
    NEW.base_quantity := (NEW.quantity::numeric * NEW.conversion_factor)::numeric(32,13);
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_legacy_counter_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'purchase_order_items' THEN
    IF NEW.item_unit_id IS NULL THEN
      IF TG_OP = 'INSERT' THEN
        IF NEW.received_base_quantity IS NULL THEN
          NEW.received_base_quantity := NEW.received_quantity;
        END IF;
      ELSIF NEW.received_quantity IS DISTINCT FROM OLD.received_quantity
        AND NEW.received_base_quantity IS NOT DISTINCT FROM OLD.received_base_quantity THEN
        NEW.received_base_quantity := NEW.received_quantity;
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'sales_order_items' THEN
    IF NEW.item_unit_id IS NULL THEN
      IF TG_OP = 'INSERT' THEN
        IF NEW.fulfilled_base_quantity IS NULL THEN
          NEW.fulfilled_base_quantity := NEW.fulfilled_quantity;
        END IF;
      ELSIF NEW.fulfilled_quantity IS DISTINCT FROM OLD.fulfilled_quantity
        AND NEW.fulfilled_base_quantity IS NOT DISTINCT FROM OLD.fulfilled_base_quantity THEN
        NEW.fulfilled_base_quantity := NEW.fulfilled_quantity;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_sale_items_lineage_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'sales' THEN
    IF EXISTS (SELECT 1 FROM sale_items i WHERE i.tenant_id = OLD.tenant_id
               AND i.sale_id = OLD.id AND i.item_unit_id IS NOT NULL) THEN
      RAISE EXCEPTION 'UOM_SOURCE_LINEAGE_MISMATCH' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.sales_order_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM sales_order_items soi
    WHERE soi.tenant_id = NEW.tenant_id AND soi.id = NEW.sales_order_item_id
      AND soi.item_id IS NOT DISTINCT FROM NEW.item_id
  ) THEN
    RAISE EXCEPTION 'UOM_SOURCE_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  -- The header and sign establish ancestry. sale_items_cogs then checks
  -- the applicable evidence. An original line may predate UOM snapshots.
  IF NEW.item_unit_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM sales s
    WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.sale_id
      AND (
        (NOT s.is_return AND NEW.quantity >= 0 AND NEW.original_sale_item_id IS NULL)
        OR (s.is_return AND NEW.quantity <= 0 AND EXISTS (
          SELECT 1 FROM sale_items src
          JOIN sales orig ON orig.tenant_id = src.tenant_id AND orig.id = src.sale_id
          WHERE src.tenant_id = s.tenant_id AND src.sale_id = s.return_against
            AND src.id = NEW.original_sale_item_id AND src.item_id = NEW.item_id
            AND NOT orig.is_return AND src.original_sale_item_id IS NULL AND src.quantity >= 0
        ))
      )
  ) THEN
    RAISE EXCEPTION 'UOM_SOURCE_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_purchase_receipt_items_lineage_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.purchase_order_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM purchase_order_items poi
    JOIN purchase_receipts pr ON pr.tenant_id = NEW.tenant_id AND pr.id = NEW.receipt_id
    WHERE poi.tenant_id = NEW.tenant_id AND poi.id = NEW.purchase_order_item_id
      AND poi.item_id IS NOT DISTINCT FROM NEW.item_id
      AND pr.purchase_order_id IS NOT DISTINCT FROM poi.purchase_order_id
  ) THEN
    RAISE EXCEPTION 'UOM_SOURCE_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.uom_purchase_receipts_po_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.purchase_order_id IS DISTINCT FROM OLD.purchase_order_id AND EXISTS (
    SELECT 1
    FROM purchase_receipt_items pri
    JOIN purchase_order_items poi
      ON poi.tenant_id = pri.tenant_id AND poi.id = pri.purchase_order_item_id
    WHERE pri.tenant_id = OLD.tenant_id AND pri.receipt_id = OLD.id
      AND pri.purchase_order_item_id IS NOT NULL
      AND poi.purchase_order_id IS DISTINCT FROM NEW.purchase_order_id
  ) THEN
    RAISE EXCEPTION 'UOM_SOURCE_LINEAGE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
UPDATE items SET unit = 'pcs' WHERE unit IS NULL OR btrim(unit) = ''
--> statement-breakpoint
DO $$
DECLARE
  r RECORD;
  t RECORD;
  v_before BIGINT;
  v_rows BIGINT;
BEGIN
  -- Reserve all namespace keys before taking any tenant storage lock.
  PERFORM public.uom_prepare_item_unit_locks(i.tenant_id, i.id, i.unit)
  FROM items i WHERE NOT EXISTS (
    SELECT 1 FROM item_units m WHERE m.tenant_id = i.tenant_id AND m.item_id = i.id
  ) ORDER BY i.tenant_id, i.id;
  FOR t IN SELECT id FROM tenants ORDER BY id LOOP
    PERFORM pg_advisory_xact_lock(public.tenant_storage_lock_key(t.id));
    INSERT INTO tenant_usage (tenant_id) VALUES (t.id) ON CONFLICT (tenant_id) DO NOTHING;
    SELECT storage_bytes INTO v_before FROM tenant_usage WHERE tenant_id = t.id;
    SELECT (SELECT count(*) FROM units_of_measure WHERE tenant_id = t.id)
         + (SELECT count(*) FROM item_units WHERE tenant_id = t.id) INTO v_rows;
    FOR r IN
      SELECT i.id, i.unit, COALESCE(i.track_serial_numbers, false) AS serial
      FROM items i WHERE i.tenant_id = t.id AND NOT EXISTS (
        SELECT 1 FROM item_units m WHERE m.tenant_id = t.id AND m.item_id = i.id
      )
      ORDER BY i.id
    LOOP
      PERFORM public.uom_ensure_item_base(t.id, r.id, r.unit, r.serial, false);
    END LOOP;
    -- Verify trigger increments before the final recount can mask a missing write.
    IF (SELECT storage_bytes FROM tenant_usage WHERE tenant_id = t.id) - v_before
       IS DISTINCT FROM 300 * ((SELECT count(*) FROM units_of_measure WHERE tenant_id = t.id)
                            + (SELECT count(*) FROM item_units WHERE tenant_id = t.id) - v_rows) THEN
      RAISE EXCEPTION 'UOM_STORAGE_DELTA_MISMATCH' USING ERRCODE = '23514';
    END IF;
    UPDATE tenant_usage
    SET storage_bytes = calculate_tenant_storage_bytes(t.id), updated_at = NOW()
    WHERE tenant_id = t.id;
  END LOOP;
END $$;
--> statement-breakpoint
UPDATE purchase_order_items SET received_base_quantity = received_quantity WHERE item_unit_id IS NULL AND received_base_quantity IS NULL AND received_quantity IS NOT NULL
--> statement-breakpoint
UPDATE sales_order_items SET fulfilled_base_quantity = fulfilled_quantity WHERE item_unit_id IS NULL AND fulfilled_base_quantity IS NULL AND fulfilled_quantity IS NOT NULL
--> statement-breakpoint
UPDATE recipe_ingredients ri
SET item_unit_id = m.id,
    conversion_factor = 1,
    base_quantity = ri.quantity::numeric(32,13),
    base_unit_code = u.code,
    unit_version = m.version,
    quantity_increment = m.quantity_increment
FROM item_units m, units_of_measure u, items i
WHERE ri.item_unit_id IS NULL
  AND m.tenant_id = ri.tenant_id AND m.item_id = ri.ingredient_item_id
  AND u.tenant_id = m.tenant_id AND u.id = m.unit_id
  AND i.tenant_id = ri.tenant_id AND i.id = ri.ingredient_item_id
  AND m.is_base AND m.is_active AND u.is_active AND m.allow_consumption
  AND mod(ri.quantity, m.quantity_increment) = 0
  AND lower(btrim(ri.unit)) IN (
    lower(btrim(u.code)), lower(btrim(u.name_en)), lower(btrim(u.name_ar)), lower(btrim(i.unit))
  )
--> statement-breakpoint
UPDATE waste_log w
SET item_unit_id = m.id,
    conversion_factor = 1,
    base_quantity = w.quantity::numeric(32,13),
    base_unit_code = u.code,
    unit_version = m.version,
    quantity_increment = m.quantity_increment
FROM item_units m, units_of_measure u, items i
WHERE w.item_unit_id IS NULL
  AND m.tenant_id = w.tenant_id AND m.item_id = w.item_id
  AND u.tenant_id = m.tenant_id AND u.id = m.unit_id
  AND i.tenant_id = w.tenant_id AND i.id = w.item_id
  AND m.is_base AND m.is_active AND u.is_active AND m.allow_consumption
  AND mod(w.quantity, m.quantity_increment) = 0
  AND lower(btrim(w.unit)) IN (
    lower(btrim(u.code)), lower(btrim(u.name_en)), lower(btrim(u.name_ar)), lower(btrim(i.unit))
  )
--> statement-breakpoint
UPDATE stock_movements sm
SET sale_item_id = x.line_id
FROM (
  SELECT sm2.id AS movement_id, (array_agg(si.id ORDER BY si.id))[1] AS line_id
  FROM stock_movements sm2
  JOIN sale_items si ON si.tenant_id = sm2.tenant_id AND si.sale_id = sm2.reference_id AND si.item_id = sm2.item_id
  WHERE sm2.sale_item_id IS NULL AND sm2.reference_type = 'sale' AND sm2.reference_id IS NOT NULL
  GROUP BY sm2.id HAVING count(*) = 1
) x
WHERE sm.id = x.movement_id AND sm.sale_item_id IS NULL
--> statement-breakpoint
UPDATE stock_movements sm
SET purchase_item_id = x.line_id
FROM (
  SELECT sm2.id AS movement_id, (array_agg(pi.id ORDER BY pi.id))[1] AS line_id
  FROM stock_movements sm2
  JOIN purchase_items pi ON pi.tenant_id = sm2.tenant_id AND pi.purchase_id = sm2.reference_id AND pi.item_id = sm2.item_id
  WHERE sm2.purchase_item_id IS NULL AND sm2.reference_type = 'purchase' AND sm2.reference_id IS NOT NULL
  GROUP BY sm2.id HAVING count(*) = 1
) x
WHERE sm.id = x.movement_id AND sm.purchase_item_id IS NULL
--> statement-breakpoint
UPDATE stock_movements sm
SET purchase_receipt_item_id = x.line_id
FROM (
  SELECT sm2.id AS movement_id, (array_agg(pri.id ORDER BY pri.id))[1] AS line_id
  FROM stock_movements sm2
  JOIN purchase_receipt_items pri ON pri.tenant_id = sm2.tenant_id AND pri.receipt_id = sm2.reference_id AND pri.item_id = sm2.item_id
  WHERE sm2.purchase_receipt_item_id IS NULL AND sm2.reference_type = 'purchase_receipt' AND sm2.reference_id IS NOT NULL
  GROUP BY sm2.id HAVING count(*) = 1
) x
WHERE sm.id = x.movement_id AND sm.purchase_receipt_item_id IS NULL
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_items_prepare_base_trg ON items
--> statement-breakpoint
CREATE TRIGGER uom_items_prepare_base_trg BEFORE INSERT ON items FOR EACH ROW EXECUTE FUNCTION public.uom_items_prepare_base()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_items_create_base_trg ON items
--> statement-breakpoint
CREATE TRIGGER uom_items_create_base_trg AFTER INSERT ON items FOR EACH ROW EXECUTE FUNCTION public.uom_items_create_base()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_items_barcode_guard_trg ON items
--> statement-breakpoint
CREATE TRIGGER uom_items_barcode_guard_trg BEFORE INSERT OR UPDATE ON items FOR EACH ROW EXECUTE FUNCTION public.uom_items_barcode_guard()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_item_units_guard_trg ON item_units
--> statement-breakpoint
CREATE TRIGGER uom_item_units_guard_trg BEFORE UPDATE ON item_units FOR EACH ROW EXECUTE FUNCTION public.uom_item_units_guard()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_item_units_barcode_guard_trg ON item_units
--> statement-breakpoint
CREATE TRIGGER uom_item_units_barcode_guard_trg BEFORE INSERT OR UPDATE ON item_units FOR EACH ROW EXECUTE FUNCTION public.uom_item_units_barcode_guard()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_units_of_measure_guard_trg ON units_of_measure
--> statement-breakpoint
CREATE TRIGGER uom_units_of_measure_guard_trg BEFORE UPDATE ON units_of_measure FOR EACH ROW EXECUTE FUNCTION public.uom_units_of_measure_guard()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_stock_movement_lineage_trg ON stock_movements
--> statement-breakpoint
CREATE TRIGGER uom_stock_movement_lineage_trg BEFORE INSERT OR UPDATE ON stock_movements FOR EACH ROW EXECUTE FUNCTION public.uom_stock_movement_lineage_guard()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_serial_movement_lineage_trg ON serial_number_movements
--> statement-breakpoint
CREATE TRIGGER uom_serial_movement_lineage_trg BEFORE INSERT OR UPDATE ON serial_number_movements FOR EACH ROW EXECUTE FUNCTION public.uom_serial_movement_lineage_guard()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_purchase_items_lineage_trg ON purchase_items
--> statement-breakpoint
CREATE TRIGGER uom_purchase_items_lineage_trg BEFORE INSERT OR UPDATE ON purchase_items FOR EACH ROW EXECUTE FUNCTION public.uom_purchase_items_lineage_guard()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_sales_lineage_trg ON sales
--> statement-breakpoint
CREATE TRIGGER uom_sales_lineage_trg BEFORE UPDATE OF is_return, return_against ON sales
FOR EACH ROW WHEN (OLD.is_return IS DISTINCT FROM NEW.is_return OR OLD.return_against IS DISTINCT FROM NEW.return_against)
EXECUTE FUNCTION public.uom_sale_items_lineage_guard()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_sale_items_lineage_trg ON sale_items
--> statement-breakpoint
CREATE TRIGGER uom_sale_items_lineage_trg BEFORE INSERT OR UPDATE ON sale_items FOR EACH ROW EXECUTE FUNCTION public.uom_sale_items_lineage_guard()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_purchase_receipt_items_lineage_trg ON purchase_receipt_items
--> statement-breakpoint
CREATE TRIGGER uom_purchase_receipt_items_lineage_trg BEFORE INSERT OR UPDATE ON purchase_receipt_items FOR EACH ROW EXECUTE FUNCTION public.uom_purchase_receipt_items_lineage_guard()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_purchase_receipts_po_guard_trg ON purchase_receipts
--> statement-breakpoint
CREATE TRIGGER uom_purchase_receipts_po_guard_trg BEFORE UPDATE OF purchase_order_id ON purchase_receipts FOR EACH ROW EXECUTE FUNCTION public.uom_purchase_receipts_po_guard()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_item_cost_history_lineage_trg ON item_cost_history
--> statement-breakpoint
CREATE TRIGGER uom_item_cost_history_lineage_trg BEFORE INSERT OR UPDATE ON item_cost_history FOR EACH ROW EXECUTE FUNCTION public.uom_item_cost_history_lineage_guard()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_purchases_evidence_guard_trg ON purchases
--> statement-breakpoint
CREATE TRIGGER uom_purchases_evidence_guard_trg BEFORE INSERT OR UPDATE ON purchases FOR EACH ROW EXECUTE FUNCTION public.uom_purchases_evidence_guard()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_purchase_order_items_counter_sync_trg ON purchase_order_items
--> statement-breakpoint
CREATE TRIGGER uom_purchase_order_items_counter_sync_trg BEFORE INSERT OR UPDATE ON purchase_order_items FOR EACH ROW EXECUTE FUNCTION public.uom_legacy_counter_sync()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_sales_order_items_counter_sync_trg ON sales_order_items
--> statement-breakpoint
CREATE TRIGGER uom_sales_order_items_counter_sync_trg BEFORE INSERT OR UPDATE ON sales_order_items FOR EACH ROW EXECUTE FUNCTION public.uom_legacy_counter_sync()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_item_units_base_check_trg ON item_units
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER uom_item_units_base_check_trg AFTER INSERT OR UPDATE OR DELETE ON item_units DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.uom_assert_active_base()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_items_base_check_trg ON items
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER uom_items_base_check_trg AFTER INSERT OR DELETE ON items DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.uom_assert_active_base()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_units_base_check_trg ON units_of_measure
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER uom_units_base_check_trg AFTER UPDATE OF is_active ON units_of_measure DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.uom_assert_active_base()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_supplier_quotation_items_immutable_trg ON supplier_quotation_items
--> statement-breakpoint
CREATE TRIGGER uom_supplier_quotation_items_immutable_trg BEFORE UPDATE ON supplier_quotation_items FOR EACH ROW EXECUTE FUNCTION public.uom_document_line_immutable_guard('item_unit_id', 'unit_code', 'base_unit_code', 'conversion_factor', 'quantity_increment', 'unit_version', 'base_quantity', 'quotation_id', 'item_id', 'quantity', 'unit_price', 'tax', 'tax_rate', 'tax_amount', 'tax_template_id', 'tax_breakdown', 'total')
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_purchase_order_items_immutable_trg ON purchase_order_items
--> statement-breakpoint
CREATE TRIGGER uom_purchase_order_items_immutable_trg BEFORE UPDATE ON purchase_order_items FOR EACH ROW EXECUTE FUNCTION public.uom_document_line_immutable_guard('item_unit_id', 'unit_code', 'base_unit_code', 'conversion_factor', 'quantity_increment', 'unit_version', 'base_quantity', 'ordered_components', 'purchase_order_id', 'item_id', 'quantity', 'unit_price', 'tax', 'tax_rate', 'tax_amount', 'tax_template_id', 'tax_breakdown', 'total')
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_purchase_receipt_items_immutable_trg ON purchase_receipt_items
--> statement-breakpoint
CREATE TRIGGER uom_purchase_receipt_items_immutable_trg BEFORE UPDATE ON purchase_receipt_items FOR EACH ROW EXECUTE FUNCTION public.uom_snapshot_immutable_guard('item_unit_id', 'unit_code', 'base_unit_code', 'conversion_factor', 'quantity_increment', 'unit_version', 'base_quantity_received', 'base_quantity_accepted', 'base_quantity_rejected', 'unit_price', 'received_value', 'accepted_value', 'stock_posted', 'received_components', 'accepted_components', 'receipt_id', 'purchase_order_item_id', 'item_id', 'quantity_received', 'quantity_accepted', 'quantity_rejected')
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_purchase_items_immutable_trg ON purchase_items
--> statement-breakpoint
CREATE TRIGGER uom_purchase_items_immutable_trg BEFORE UPDATE ON purchase_items FOR EACH ROW EXECUTE FUNCTION public.uom_document_line_immutable_guard('item_unit_id', 'unit_code', 'base_unit_code', 'conversion_factor', 'quantity_increment', 'unit_version', 'base_quantity', 'allocated_components', 'stock_posted', 'original_purchase_item_id', 'purchase_order_item_id', 'purchase_receipt_item_id', 'purchase_id', 'item_id', 'quantity', 'unit_price', 'tax', 'tax_rate', 'tax_amount', 'tax_template_id', 'tax_breakdown', 'total')
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_sale_items_immutable_trg ON sale_items
--> statement-breakpoint
CREATE TRIGGER uom_sale_items_immutable_trg BEFORE UPDATE ON sale_items FOR EACH ROW EXECUTE FUNCTION public.uom_snapshot_immutable_guard('item_unit_id', 'unit_code', 'base_unit_code', 'conversion_factor', 'quantity_increment', 'unit_version', 'base_quantity', 'pricing_base_amount', 'measured_quantity', 'measurement_unit_code', 'line_cogs', 'returned_cogs', 'original_sale_item_id', 'sales_order_item_id', 'sale_id', 'item_id', 'quantity', 'unit_price', 'discount', 'discount_type', 'tax', 'tax_amount', 'tax_rate', 'tax_template_id', 'tax_breakdown', 'total')
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_layaway_items_immutable_trg ON layaway_items
--> statement-breakpoint
CREATE TRIGGER uom_layaway_items_immutable_trg BEFORE UPDATE ON layaway_items FOR EACH ROW EXECUTE FUNCTION public.uom_snapshot_immutable_guard('item_unit_id', 'unit_code', 'base_unit_code', 'conversion_factor', 'quantity_increment', 'unit_version', 'base_quantity', 'pricing_base_amount', 'layaway_id', 'item_id', 'quantity', 'unit_price', 'tax_rate', 'tax_amount', 'tax_template_id', 'tax_breakdown', 'total')
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_sales_order_items_immutable_trg ON sales_order_items
--> statement-breakpoint
CREATE TRIGGER uom_sales_order_items_immutable_trg BEFORE UPDATE ON sales_order_items FOR EACH ROW EXECUTE FUNCTION public.uom_document_line_immutable_guard('item_unit_id', 'unit_code', 'base_unit_code', 'conversion_factor', 'quantity_increment', 'unit_version', 'base_quantity', 'pricing_base_amount', 'sales_order_id', 'item_id', 'quantity', 'unit_price', 'discount', 'discount_type', 'tax', 'tax_amount', 'tax_rate', 'tax_template_id', 'tax_breakdown', 'total')
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_restaurant_order_items_immutable_trg ON restaurant_order_items
--> statement-breakpoint
CREATE TRIGGER uom_restaurant_order_items_immutable_trg BEFORE UPDATE ON restaurant_order_items FOR EACH ROW EXECUTE FUNCTION public.uom_document_line_immutable_guard('item_unit_id', 'unit_code', 'base_unit_code', 'conversion_factor', 'quantity_increment', 'unit_version', 'base_quantity', 'pricing_base_amount', 'order_id', 'item_id', 'quantity', 'unit_price')
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_recipe_ingredients_immutable_trg ON recipe_ingredients
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_recipe_ingredients_sync_trg ON recipe_ingredients
--> statement-breakpoint
CREATE TRIGGER uom_recipe_ingredients_sync_trg BEFORE INSERT OR UPDATE ON recipe_ingredients FOR EACH ROW EXECUTE FUNCTION public.uom_recipe_ingredients_sync()
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_waste_log_immutable_trg ON waste_log
--> statement-breakpoint
CREATE TRIGGER uom_waste_log_immutable_trg BEFORE UPDATE ON waste_log FOR EACH ROW EXECUTE FUNCTION public.uom_snapshot_immutable_guard('item_unit_id', 'conversion_factor', 'base_quantity', 'base_unit_code', 'unit_version', 'quantity_increment', 'item_id', 'quantity', 'unit')
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_restaurant_bill_part_lines_immutable_trg ON restaurant_bill_part_lines
--> statement-breakpoint
CREATE TRIGGER uom_restaurant_bill_part_lines_immutable_trg BEFORE UPDATE ON restaurant_bill_part_lines FOR EACH ROW EXECUTE FUNCTION public.uom_snapshot_immutable_guard('allocated_base_quantity')
--> statement-breakpoint
DROP TRIGGER IF EXISTS uom_item_cost_history_immutable_trg ON item_cost_history
--> statement-breakpoint
CREATE TRIGGER uom_item_cost_history_immutable_trg BEFORE UPDATE ON item_cost_history FOR EACH ROW EXECUTE FUNCTION public.uom_snapshot_immutable_guard('purchase_item_id', 'purchase_receipt_item_id', 'commercial_value')
--> statement-breakpoint
SET CONSTRAINTS uom_item_units_base_check_trg, uom_items_base_check_trg, uom_units_base_check_trg IMMEDIATE
--> statement-breakpoint
SET CONSTRAINTS uom_item_units_base_check_trg, uom_items_base_check_trg, uom_units_base_check_trg DEFERRED
--> statement-breakpoint
ALTER TABLE public.units_of_measure ENABLE ROW LEVEL SECURITY
--> statement-breakpoint
ALTER TABLE public.units_of_measure FORCE ROW LEVEL SECURITY
--> statement-breakpoint
DROP POLICY IF EXISTS units_of_measure_tenant_policy ON public.units_of_measure
--> statement-breakpoint
CREATE POLICY units_of_measure_tenant_policy ON public.units_of_measure FOR ALL TO app_user USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
--> statement-breakpoint
REVOKE ALL ON TABLE public.units_of_measure FROM PUBLIC, app_user
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.units_of_measure TO app_user
--> statement-breakpoint
ALTER TABLE public.item_units ENABLE ROW LEVEL SECURITY
--> statement-breakpoint
ALTER TABLE public.item_units FORCE ROW LEVEL SECURITY
--> statement-breakpoint
DROP POLICY IF EXISTS item_units_tenant_policy ON public.item_units
--> statement-breakpoint
CREATE POLICY item_units_tenant_policy ON public.item_units FOR ALL TO app_user USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
--> statement-breakpoint
REVOKE ALL ON TABLE public.item_units FROM PUBLIC, app_user
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.item_units TO app_user
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.split_invoice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
DO $$
DECLARE
  v_missing BIGINT;
  v_duplicate BIGINT;
BEGIN
  SELECT count(*) INTO v_missing
  FROM items i
  WHERE NOT EXISTS (
    SELECT 1 FROM item_units m
    JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
    WHERE m.tenant_id = i.tenant_id AND m.item_id = i.id
      AND m.is_base AND m.is_active AND u.is_active AND m.conversion_factor = 1
  );
  IF v_missing <> 0 THEN
    RAISE EXCEPTION 'UOM_MIGRATION_ASSERTION_FAILED missing_base_count=%', v_missing USING ERRCODE = '23514';
  END IF;
  SELECT count(*) INTO v_duplicate
  FROM (
    SELECT tenant_id, item_id FROM item_units
    WHERE is_base AND is_active
    GROUP BY tenant_id, item_id HAVING count(*) <> 1
  ) d;
  IF v_duplicate <> 0 THEN
    RAISE EXCEPTION 'UOM_MIGRATION_ASSERTION_FAILED duplicate_base_count=%', v_duplicate USING ERRCODE = '23514';
  END IF;
END $$;

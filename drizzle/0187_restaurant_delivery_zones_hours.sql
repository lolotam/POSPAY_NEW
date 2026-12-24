CREATE TABLE "restaurant_delivery_policies" (
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"is_active" boolean DEFAULT false NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"weekly_hours" jsonb,
	"activated_at" timestamp with time zone,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "restaurant_delivery_policies_tenant_branch_key" UNIQUE("tenant_id","branch_id"),
	CONSTRAINT "restaurant_delivery_policies_check" CHECK (revision > 0 AND (NOT is_active OR activated_at IS NOT NULL) AND (weekly_hours IS NULL OR jsonb_typeof(weekly_hours) = 'object') AND isfinite(updated_at))
)
--> statement-breakpoint
ALTER TABLE "restaurant_delivery_policies" ADD CONSTRAINT "restaurant_delivery_policies_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action
--> statement-breakpoint
ALTER TABLE "restaurant_delivery_policies" ADD CONSTRAINT "restaurant_delivery_policies_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action
--> statement-breakpoint
ALTER TABLE "restaurant_delivery_policies" ADD CONSTRAINT "restaurant_delivery_policies_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action
--> statement-breakpoint
CREATE TABLE "restaurant_delivery_areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"normalized_name_ar" text NOT NULL,
	"normalized_name_en" text NOT NULL,
	"fee" numeric(14, 3) NOT NULL,
	"minimum_order" numeric(14, 3),
	"free_delivery_from" numeric(14, 3),
	"is_active" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "restaurant_delivery_areas_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "restaurant_delivery_areas_tenant_branch_id_key" UNIQUE("tenant_id","branch_id","id"),
	CONSTRAINT "restaurant_delivery_areas_names_check" CHECK (btrim(name_ar) <> '' AND char_length(name_ar) <= 120 AND btrim(name_en) <> '' AND char_length(name_en) <= 120 AND btrim(normalized_name_ar) <> '' AND btrim(normalized_name_en) <> ''),
	CONSTRAINT "restaurant_delivery_areas_amounts_check" CHECK (fee >= 0 AND fee < 'Infinity'::numeric AND (minimum_order IS NULL OR (minimum_order >= 0 AND minimum_order < 'Infinity'::numeric)) AND (free_delivery_from IS NULL OR (free_delivery_from >= 0 AND free_delivery_from < 'Infinity'::numeric)) AND (minimum_order IS NULL OR free_delivery_from IS NULL OR free_delivery_from >= minimum_order)),
	CONSTRAINT "restaurant_delivery_areas_timestamps_check" CHECK (isfinite(updated_at))
)
--> statement-breakpoint
ALTER TABLE "restaurant_delivery_areas" ADD CONSTRAINT "restaurant_delivery_areas_policy_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."restaurant_delivery_policies"("tenant_id","branch_id") ON DELETE no action ON UPDATE no action
--> statement-breakpoint
CREATE UNIQUE INDEX "restaurant_delivery_areas_active_name_ar" ON "restaurant_delivery_areas" USING btree ("tenant_id","branch_id","normalized_name_ar") WHERE is_active = true
--> statement-breakpoint
CREATE UNIQUE INDEX "restaurant_delivery_areas_active_name_en" ON "restaurant_delivery_areas" USING btree ("tenant_id","branch_id","normalized_name_en") WHERE is_active = true
--> statement-breakpoint
CREATE INDEX "restaurant_delivery_areas_branch_idx" ON "restaurant_delivery_areas" USING btree ("tenant_id","branch_id")
--> statement-breakpoint
CREATE TABLE "restaurant_delivery_calendar_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"hours" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "restaurant_delivery_calendar_exceptions_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "restaurant_delivery_calendar_exceptions_branch_date_key" UNIQUE("tenant_id","branch_id","local_date"),
	CONSTRAINT "restaurant_delivery_calendar_exceptions_hours_check" CHECK ((isfinite(local_date) AND isfinite(updated_at) AND jsonb_typeof(hours) = 'object' AND hours ? 'mode' AND hours->>'mode' IN ('periods','closed','all_day') AND ((hours->>'mode' = 'periods' AND jsonb_typeof(hours->'periods') = 'array') OR (hours->>'mode' <> 'periods' AND NOT (hours ? 'periods')))) IS TRUE)
)
--> statement-breakpoint
ALTER TABLE "restaurant_delivery_calendar_exceptions" ADD CONSTRAINT "restaurant_delivery_calendar_exceptions_policy_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."restaurant_delivery_policies"("tenant_id","branch_id") ON DELETE no action ON UPDATE no action
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "delivery_policy_state" text
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ALTER COLUMN "delivery_policy_state" SET DEFAULT 'unclassified'
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "delivery_area_id" uuid
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "delivery_area_name" text
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "delivery_accepted_at" timestamp with time zone
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "delivery_policy_revision" integer
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "delivery_decision_revision" integer DEFAULT 0 NOT NULL
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "delivery_eligible_amount" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "delivery_base_fee" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "delivery_minimum_order" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "delivery_free_from" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "delivery_ordinary_fee" numeric(14, 3)
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "delivery_decision" jsonb
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD COLUMN "delivery_draft_confirmation" jsonb
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD CONSTRAINT "restaurant_orders_delivery_area_fk" FOREIGN KEY ("tenant_id","branch_id","delivery_area_id") REFERENCES "public"."restaurant_delivery_areas"("tenant_id","branch_id","id") ON DELETE no action ON UPDATE no action
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD CONSTRAINT "restaurant_orders_delivery_state_check" CHECK ((delivery_policy_state IS NULL OR delivery_policy_state IN ('draft','accepted','manual','historical','unclassified')) AND delivery_decision_revision >= 0 AND (delivery_accepted_at IS NULL OR isfinite(delivery_accepted_at)) AND (delivery_policy_revision IS NULL OR delivery_policy_revision > 0) AND (delivery_draft_confirmation IS NULL OR ((delivery_policy_state IN ('accepted','manual') AND jsonb_typeof(delivery_draft_confirmation) = 'object' AND delivery_draft_confirmation->>'schemaVersion' = '1' AND (delivery_draft_confirmation->>'draftKey') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND delivery_draft_confirmation->>'orderId' = id::text AND COALESCE(btrim(delivery_draft_confirmation->>'orderNo'),'') <> '' AND delivery_draft_confirmation->>'outcome' = 'CONFIRMED' AND jsonb_typeof(delivery_draft_confirmation->'kitchen') = 'object' AND delivery_draft_confirmation->'kitchen'->>'state' = 'sent' AND (delivery_draft_confirmation->'kitchen'->>'batchId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND (delivery_draft_confirmation->'kitchen'->>'sentQuantity') ~ '^[1-9][0-9]*$' AND jsonb_typeof(delivery_draft_confirmation->'kitchen'->'lines') = 'array') IS TRUE)) AND (CASE delivery_policy_state WHEN 'accepted' THEN delivery_accepted_at IS NOT NULL AND delivery_decision_revision > 0 AND delivery_fee IS NOT NULL AND delivery_eligible_amount IS NOT NULL AND delivery_decision IS NOT NULL AND jsonb_typeof(delivery_decision) = 'object' AND (delivery_area_id IS NOT NULL OR COALESCE(btrim(delivery_area_name), '') <> '') AND COALESCE(btrim(delivery_address), '') <> '' AND COALESCE(btrim(delivery_phone), '') <> '' WHEN 'manual' THEN delivery_accepted_at IS NOT NULL AND delivery_decision_revision > 0 AND delivery_fee IS NOT NULL AND delivery_area_id IS NULL AND delivery_area_name IS NULL AND delivery_policy_revision IS NULL AND delivery_eligible_amount IS NULL AND delivery_base_fee IS NULL AND delivery_minimum_order IS NULL AND delivery_free_from IS NULL AND delivery_ordinary_fee IS NULL AND delivery_decision IS NULL WHEN 'draft' THEN delivery_accepted_at IS NULL AND delivery_fee IS NULL AND delivery_policy_revision IS NULL AND delivery_eligible_amount IS NULL AND delivery_base_fee IS NULL AND delivery_minimum_order IS NULL AND delivery_free_from IS NULL AND delivery_ordinary_fee IS NULL AND delivery_decision IS NULL WHEN 'unclassified' THEN delivery_accepted_at IS NULL AND delivery_decision_revision = 0 AND delivery_area_id IS NULL AND delivery_area_name IS NULL AND delivery_policy_revision IS NULL AND delivery_eligible_amount IS NULL AND delivery_base_fee IS NULL AND delivery_minimum_order IS NULL AND delivery_free_from IS NULL AND delivery_ordinary_fee IS NULL AND delivery_decision IS NULL WHEN 'historical' THEN delivery_accepted_at IS NULL AND delivery_decision_revision = 0 AND delivery_area_id IS NULL AND delivery_area_name IS NULL AND delivery_policy_revision IS NULL AND delivery_eligible_amount IS NULL AND delivery_base_fee IS NULL AND delivery_minimum_order IS NULL AND delivery_free_from IS NULL AND delivery_ordinary_fee IS NULL AND delivery_decision IS NULL ELSE delivery_accepted_at IS NULL AND delivery_decision_revision = 0 AND delivery_area_id IS NULL AND delivery_area_name IS NULL AND delivery_policy_revision IS NULL AND delivery_eligible_amount IS NULL AND delivery_base_fee IS NULL AND delivery_minimum_order IS NULL AND delivery_free_from IS NULL AND delivery_ordinary_fee IS NULL AND delivery_decision IS NULL AND delivery_draft_confirmation IS NULL END))
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ADD CONSTRAINT "restaurant_orders_delivery_amounts_check" CHECK ((delivery_fee IS NULL OR (delivery_fee >= 0 AND delivery_fee < 'Infinity'::numeric)) AND (delivery_eligible_amount IS NULL OR (delivery_eligible_amount >= 0 AND delivery_eligible_amount < 'Infinity'::numeric)) AND (delivery_base_fee IS NULL OR (delivery_base_fee >= 0 AND delivery_base_fee < 'Infinity'::numeric)) AND (delivery_minimum_order IS NULL OR (delivery_minimum_order >= 0 AND delivery_minimum_order < 'Infinity'::numeric)) AND (delivery_free_from IS NULL OR (delivery_free_from >= 0 AND delivery_free_from < 'Infinity'::numeric)) AND (delivery_ordinary_fee IS NULL OR (delivery_ordinary_fee >= 0 AND delivery_ordinary_fee < 'Infinity'::numeric)) AND (delivery_minimum_order IS NULL OR delivery_free_from IS NULL OR delivery_free_from >= delivery_minimum_order) AND (delivery_decision IS NULL OR jsonb_typeof(delivery_decision) = 'object'))
--> statement-breakpoint
CREATE FUNCTION public.guard_restaurant_delivery_order_state() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.delivery_policy_state IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'RESTAURANT_DELIVERY_STATE_REQUIRED';
    END IF;
    IF NEW.delivery_policy_state = 'historical' AND current_user = 'app_user' THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'RESTAURANT_DELIVERY_HISTORICAL_STATE_FORBIDDEN';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.delivery_policy_state IS NULL AND NEW.delivery_policy_state IS NOT NULL THEN
    IF NOT (OLD.order_type <> 'delivery' AND NEW.order_type = 'delivery' AND NEW.delivery_policy_state IN ('draft', 'manual')) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'RESTAURANT_DELIVERY_HISTORICAL_STATE_IMMUTABLE';
    END IF;
  END IF;
  IF OLD.delivery_policy_state IS NOT NULL AND NEW.delivery_policy_state IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'RESTAURANT_DELIVERY_STATE_REQUIRED';
  END IF;
  IF OLD.delivery_policy_state = 'historical' AND NEW.delivery_policy_state IS DISTINCT FROM OLD.delivery_policy_state THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'RESTAURANT_DELIVERY_HISTORICAL_STATE_IMMUTABLE';
  END IF;
  IF OLD.delivery_policy_state IS DISTINCT FROM 'historical' AND NEW.delivery_policy_state = 'historical' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'RESTAURANT_DELIVERY_HISTORICAL_STATE_FORBIDDEN';
  END IF;
  IF NEW.delivery_decision_revision < OLD.delivery_decision_revision THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'RESTAURANT_DELIVERY_DECISION_REVISION_REGRESSION';
  END IF;
  IF OLD.delivery_draft_confirmation IS NOT NULL AND NEW.delivery_draft_confirmation IS DISTINCT FROM OLD.delivery_draft_confirmation THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'RESTAURANT_DELIVERY_CONFIRMATION_IMMUTABLE';
  END IF;
  RETURN NEW;
END;
$body$
--> statement-breakpoint
CREATE TRIGGER guard_restaurant_delivery_order_state BEFORE INSERT OR UPDATE ON public.restaurant_orders
FOR EACH ROW EXECUTE FUNCTION public.guard_restaurant_delivery_order_state()
--> statement-breakpoint
ALTER TABLE public.restaurant_delivery_policies ENABLE ROW LEVEL SECURITY
--> statement-breakpoint
ALTER TABLE public.restaurant_delivery_policies FORCE ROW LEVEL SECURITY
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.restaurant_delivery_policies FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.restaurant_delivery_policies AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
--> statement-breakpoint
REVOKE ALL ON TABLE public.restaurant_delivery_policies FROM PUBLIC, app_user
--> statement-breakpoint
ALTER TABLE public.restaurant_delivery_areas ENABLE ROW LEVEL SECURITY
--> statement-breakpoint
ALTER TABLE public.restaurant_delivery_areas FORCE ROW LEVEL SECURITY
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.restaurant_delivery_areas FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.restaurant_delivery_areas AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
--> statement-breakpoint
REVOKE ALL ON TABLE public.restaurant_delivery_areas FROM PUBLIC, app_user
--> statement-breakpoint
ALTER TABLE public.restaurant_delivery_calendar_exceptions ENABLE ROW LEVEL SECURITY
--> statement-breakpoint
ALTER TABLE public.restaurant_delivery_calendar_exceptions FORCE ROW LEVEL SECURITY
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.restaurant_delivery_calendar_exceptions FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.restaurant_delivery_calendar_exceptions AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
--> statement-breakpoint
REVOKE ALL ON TABLE public.restaurant_delivery_calendar_exceptions FROM PUBLIC, app_user
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (is_active, revision, weekly_hours, activated_at, updated_by, updated_at) ON TABLE public.restaurant_delivery_policies TO app_user
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (name_ar, name_en, normalized_name_ar, normalized_name_en, fee, minimum_order, free_delivery_from, is_active, updated_at) ON TABLE public.restaurant_delivery_areas TO app_user
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (hours, updated_at), DELETE ON TABLE public.restaurant_delivery_calendar_exceptions TO app_user

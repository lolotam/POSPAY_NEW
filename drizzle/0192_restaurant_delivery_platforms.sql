-- Station 5.8 (023), part 1: delivery platforms.
--
-- A delivery platform brings orders to the restaurant, sets the prices and
-- collects from the customer. The restaurant accepts the order and the platform
-- pays it later, minus a commission. This migration adds the platform settings,
-- the platform identity of an order, the marker of a platform invoice and the
-- financial statements of both. The routes that write them come with the
-- following slices of the station.
--
-- Three rules run through every guard of this file:
--   * the tenant is on both sides of every link, so a row of a platform never
--     reaches a row of another tenant;
--   * what the platform and the restaurant accepted never changes: the platform
--     of an order, its reference and its terms are written once;
--   * a tenant session never changes or removes platform evidence. Only the
--     privileged login, the tenant erasure, removes such a row.
--
-- The guards run as the caller (SECURITY INVOKER) with a pinned search path.

-- The account that receives what the delivery platforms collect for the tenant.
ALTER TABLE public.accounting_settings ADD COLUMN platform_clearing_account_id uuid;
--> statement-breakpoint
ALTER TABLE public.accounting_settings ADD CONSTRAINT accounting_settings_platform_clearing_account_fk
  FOREIGN KEY (tenant_id, platform_clearing_account_id) REFERENCES public.chart_of_accounts (tenant_id, id)
  ON DELETE no action ON UPDATE no action;
--> statement-breakpoint

-- A platform of the tenant. `name_key` is the folded name (one space between the
-- words, lower case), so two platforms never share a name.
CREATE TABLE public.restaurant_delivery_platforms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  name varchar(120) NOT NULL,
  name_key text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rdp_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT rdp_tenant_name_key UNIQUE (tenant_id, name_key),
  CONSTRAINT rdp_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants (id)
    ON DELETE CASCADE ON UPDATE no action,
  CONSTRAINT rdp_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.users (tenant_id, id)
    ON DELETE no action ON UPDATE no action,
  CONSTRAINT rdp_updated_by_fk FOREIGN KEY (tenant_id, updated_by) REFERENCES public.users (tenant_id, id)
    ON DELETE no action ON UPDATE no action,
  CONSTRAINT rdp_name_check CHECK (name = btrim(name) AND name <> '' AND char_length(name) <= 120
    AND name !~ '[[:cntrl:]]'
    AND name_key = btrim(name_key) AND name_key <> '' AND name_key = lower(name_key) AND name_key !~ '[[:cntrl:]]'),
  CONSTRAINT rdp_revision_check CHECK (revision > 0 AND isfinite(created_at) AND isfinite(updated_at))
);
CREATE INDEX rdp_tenant_active_idx ON public.restaurant_delivery_platforms (tenant_id, active, id);
--> statement-breakpoint

-- The terms of a platform in one branch of the tenant. The commission is in
-- basis points of the eligible base of an order.
CREATE TABLE public.restaurant_delivery_platform_branches (
  tenant_id uuid NOT NULL,
  platform_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  commission_bps integer NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rdpb_pk PRIMARY KEY (tenant_id, platform_id, branch_id),
  CONSTRAINT rdpb_platform_fk FOREIGN KEY (tenant_id, platform_id)
    REFERENCES public.restaurant_delivery_platforms (tenant_id, id) ON DELETE no action ON UPDATE no action,
  CONSTRAINT rdpb_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches (tenant_id, id)
    ON DELETE no action ON UPDATE no action,
  CONSTRAINT rdpb_updated_by_fk FOREIGN KEY (tenant_id, updated_by) REFERENCES public.users (tenant_id, id)
    ON DELETE no action ON UPDATE no action,
  CONSTRAINT rdpb_terms_check CHECK (commission_bps BETWEEN 0 AND 10000 AND revision > 0 AND isfinite(updated_at))
);
CREATE INDEX rdpb_branch_enabled_idx
  ON public.restaurant_delivery_platform_branches (tenant_id, branch_id, enabled, platform_id);
--> statement-breakpoint

-- The platform identity of an order. All eight columns are NULL on an ordinary
-- order and are written together when a platform order is accepted.
ALTER TABLE public.restaurant_orders
  ADD COLUMN delivery_platform_id uuid,
  ADD COLUMN platform_reference varchar(160),
  ADD COLUMN platform_name_snapshot varchar(120),
  ADD COLUMN platform_origin text,
  ADD COLUMN platform_commission_bps integer,
  ADD COLUMN platform_policy_revision integer,
  ADD COLUMN platform_currency varchar(3),
  ADD COLUMN platform_accepted_at timestamptz;
--> statement-breakpoint
ALTER TABLE public.restaurant_orders ADD CONSTRAINT ro_delivery_platform_branch_fk
  FOREIGN KEY (tenant_id, delivery_platform_id, branch_id)
  REFERENCES public.restaurant_delivery_platform_branches (tenant_id, platform_id, branch_id)
  ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- The kind of source of the order: a platform order (true) or an ordinary one
-- (false). The column is computed from the marker, so the two never disagree.
-- It is on both sides of the links between an order and its invoices, where a
-- foreign key is checked without regard to row security: a platform order is
-- linked to a platform invoice and an ordinary order to an ordinary one, even
-- when the session that writes the link cannot see the other row.
ALTER TABLE public.restaurant_orders
  ADD COLUMN platform_source boolean GENERATED ALWAYS AS (delivery_platform_id IS NOT NULL) STORED NOT NULL;
--> statement-breakpoint
ALTER TABLE public.restaurant_orders ADD CONSTRAINT ro_tenant_id_platform_source_key
  UNIQUE (tenant_id, id, platform_source);
--> statement-breakpoint
-- An ordinary order carries none of the platform columns. A platform order is a
-- delivery order of the manual origin with nothing of the restaurant's own
-- delivery flow on it: no table, no customer, no driver, no fee, no tip, no
-- service, no split, no offline evidence, and no state of the delivery policy.
ALTER TABLE public.restaurant_orders ADD CONSTRAINT ro_platform_identity_check CHECK (
  CASE WHEN delivery_platform_id IS NULL THEN
    num_nonnulls(platform_reference, platform_name_snapshot, platform_origin, platform_commission_bps,
      platform_policy_revision, platform_currency, platform_accepted_at) = 0
  ELSE
    num_nonnulls(platform_reference, platform_name_snapshot, platform_origin, platform_commission_bps,
      platform_policy_revision, platform_currency, platform_accepted_at) = 7
    AND order_type = 'delivery'::order_type
    AND platform_reference = btrim(platform_reference) AND platform_reference <> ''
      AND char_length(platform_reference) <= 160 AND platform_reference !~ '[[:cntrl:]]'
    AND platform_name_snapshot = btrim(platform_name_snapshot) AND platform_name_snapshot <> ''
      AND char_length(platform_name_snapshot) <= 120 AND platform_name_snapshot !~ '[[:cntrl:]]'
    AND platform_origin = 'manual'
    AND platform_commission_bps BETWEEN 0 AND 10000
    AND platform_policy_revision > 0
    AND platform_currency IN ('KWD', 'BHD', 'OMR', 'AED', 'SAR', 'QAR')
    AND isfinite(platform_accepted_at)
    AND table_id IS NULL AND customer_id IS NULL
    AND delivery_address IS NULL AND delivery_phone IS NULL AND delivery_notes IS NULL
    AND driver_name IS NULL AND driver_phone IS NULL
    AND estimated_delivery_time IS NULL AND actual_delivery_time IS NULL
    AND (delivery_status IS NULL OR delivery_status = 'pending'::delivery_status)
    AND COALESCE(delivery_fee, 0) = 0
    AND tip_amount = 0
    AND (service_amount IS NULL OR service_amount = 0)
    AND service_removed_at IS NULL AND service_removed_amount IS NULL AND service_removal_id IS NULL
    AND split_mode IS NULL
    AND client_order_id IS NULL AND origin_device_id IS NULL AND pending_offline_action_id IS NULL
    AND delivery_policy_state IS NOT NULL AND delivery_policy_state = 'unclassified'
    AND delivery_area_id IS NULL AND delivery_area_name IS NULL
    AND delivery_accepted_at IS NULL AND delivery_policy_revision IS NULL
    AND delivery_decision_revision = 0 AND delivery_decision IS NULL
    AND delivery_draft_confirmation IS NULL
  END
);
--> statement-breakpoint
-- The platform says an order once per branch. The reference keeps its case, its
-- leading zeros and its punctuation: the index is not folded.
CREATE UNIQUE INDEX ro_platform_identity_uidx
  ON public.restaurant_orders (tenant_id, branch_id, delivery_platform_id, platform_reference)
  WHERE delivery_platform_id IS NOT NULL;
CREATE INDEX ro_platform_created_idx
  ON public.restaurant_orders (tenant_id, branch_id, delivery_platform_id, created_at)
  WHERE delivery_platform_id IS NOT NULL;
CREATE INDEX ro_platform_reference_idx
  ON public.restaurant_orders (tenant_id, delivery_platform_id, platform_reference)
  WHERE delivery_platform_id IS NOT NULL;
--> statement-breakpoint

-- The platform of an invoice. NULL on every ordinary invoice. A set marker
-- makes the invoice a platform sale: the platform collected it.
ALTER TABLE public.sales ADD COLUMN delivery_platform_id uuid;
--> statement-breakpoint
ALTER TABLE public.sales ADD CONSTRAINT sales_delivery_platform_fk
  FOREIGN KEY (tenant_id, delivery_platform_id) REFERENCES public.restaurant_delivery_platforms (tenant_id, id)
  ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- The kind of source of the invoice: a platform invoice (true) or an ordinary
-- one (false). It is the column the order carries, computed from the marker.
ALTER TABLE public.sales
  ADD COLUMN platform_source boolean GENERATED ALWAYS AS (delivery_platform_id IS NOT NULL) STORED NOT NULL;
--> statement-breakpoint
ALTER TABLE public.sales ADD CONSTRAINT sales_tenant_id_platform_source_key
  UNIQUE (tenant_id, id, platform_source);
--> statement-breakpoint
-- A platform invoice belongs to a delivery order of its branch. The platform
-- collected it: no tender, no customer, no part of a split and no charge of the
-- restaurant. A live one is paid in full by the collection of the platform; a
-- return names the invoice it comes from.
ALTER TABLE public.sales ADD CONSTRAINT sales_platform_marker_check CHECK (
  delivery_platform_id IS NULL OR (
    restaurant_order_id IS NOT NULL
    AND restaurant_order_type IS NOT NULL AND restaurant_order_type = 'delivery'::order_type
    AND payment_method IS NULL AND customer_id IS NULL
    AND restaurant_bill_part_id IS NULL AND restaurant_receipt_evidence IS NULL
    AND offline_receipt_no IS NULL
    AND COALESCE(delivery_fee_charged, 0) = 0 AND COALESCE(tip_amount, 0) = 0 AND COALESCE(service_amount, 0) = 0
    AND cash_tendered IS NULL AND change_amount IS NULL
    AND ((NOT is_return AND return_against IS NULL
          AND status IN ('completed'::sale_status, 'void'::sale_status) AND paid_amount = total)
      OR (is_return AND return_against IS NOT NULL AND status = 'completed'::sale_status))
  )
);
--> statement-breakpoint
-- One live platform invoice per order. A return against it is the only other
-- invoice of that order that carries the marker.
CREATE UNIQUE INDEX sales_platform_order_once_uidx
  ON public.sales (tenant_id, restaurant_order_id)
  WHERE delivery_platform_id IS NOT NULL AND is_return = false;
CREATE INDEX sales_tenant_branch_platform_created_idx
  ON public.sales (tenant_id, branch_id, delivery_platform_id, created_at)
  WHERE delivery_platform_id IS NOT NULL;
--> statement-breakpoint
-- The links between an order and its invoices, both ways, and between a return
-- and the invoice it returns. Each one names the kind of source of both rows:
--   * an order is linked to an invoice of its own kind, so an ordinary order
--     never takes the invoice of a platform order and a platform order never
--     takes an ordinary one;
--   * an invoice belongs to an order of its own kind, so an ordinary invoice
--     never belongs to a platform order;
--   * a platform return comes from a platform invoice, and an ordinary return
--     from an ordinary one.
-- The guards read the other row as the session that writes, and a session
-- limited to some branches does not see a row of another branch. A foreign key
-- is checked without regard to row security, so the kind of source holds there
-- too. The two links between an order and its invoice are deferred, like the
-- link they complete (`sales_restaurant_order_id_fkey`): the tenant erasure
-- removes the orders, then the invoices, in one transaction. The link of a
-- return is checked at once, like the link it completes.
ALTER TABLE public.restaurant_orders ADD CONSTRAINT ro_sale_platform_source_fk
  FOREIGN KEY (tenant_id, sale_id, platform_source) REFERENCES public.sales (tenant_id, id, platform_source)
  ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE public.sales ADD CONSTRAINT sales_order_platform_source_fk
  FOREIGN KEY (tenant_id, restaurant_order_id, platform_source)
  REFERENCES public.restaurant_orders (tenant_id, id, platform_source)
  ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE public.sales ADD CONSTRAINT sales_return_platform_source_fk
  FOREIGN KEY (tenant_id, return_against, platform_source) REFERENCES public.sales (tenant_id, id, platform_source)
  ON DELETE no action ON UPDATE no action;
--> statement-breakpoint

-- The financial statement of one platform invoice. A collection is written when
-- the platform confirms an order. A refund is written when the platform takes its
-- money back for a return, and names the collection it comes from.
CREATE TABLE public.restaurant_platform_financials (
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  order_id uuid NOT NULL,
  platform_id uuid NOT NULL,
  kind text NOT NULL,
  original_sale_id uuid,
  currency varchar(3) NOT NULL,
  commission_bps integer NOT NULL,
  eligible_base numeric(14, 3) NOT NULL,
  restaurant_discount numeric(14, 3) NOT NULL,
  tax_amount numeric(14, 3) NOT NULL,
  gross_amount numeric(14, 3) NOT NULL,
  estimated_commission numeric(14, 3) NOT NULL,
  confirmed_by uuid NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  reason text,
  clearing_account_id uuid,
  posted boolean NOT NULL DEFAULT false,
  operation_key uuid NOT NULL,
  CONSTRAINT rpf_pk PRIMARY KEY (tenant_id, sale_id),
  CONSTRAINT rpf_branch_sale_key UNIQUE (tenant_id, branch_id, sale_id),
  CONSTRAINT rpf_operation_key UNIQUE (tenant_id, operation_key),
  CONSTRAINT rpf_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches (tenant_id, id)
    ON DELETE no action ON UPDATE no action,
  CONSTRAINT rpf_sale_fk FOREIGN KEY (tenant_id, branch_id, sale_id)
    REFERENCES public.sales (tenant_id, branch_id, id) ON DELETE no action ON UPDATE no action,
  CONSTRAINT rpf_order_fk FOREIGN KEY (tenant_id, branch_id, order_id)
    REFERENCES public.restaurant_orders (tenant_id, branch_id, id) ON DELETE no action ON UPDATE no action,
  CONSTRAINT rpf_platform_branch_fk FOREIGN KEY (tenant_id, platform_id, branch_id)
    REFERENCES public.restaurant_delivery_platform_branches (tenant_id, platform_id, branch_id)
    ON DELETE no action ON UPDATE no action,
  CONSTRAINT rpf_original_sale_fk FOREIGN KEY (tenant_id, original_sale_id)
    REFERENCES public.restaurant_platform_financials (tenant_id, sale_id)
    ON DELETE no action ON UPDATE no action,
  CONSTRAINT rpf_confirmed_by_fk FOREIGN KEY (tenant_id, confirmed_by) REFERENCES public.users (tenant_id, id)
    ON DELETE no action ON UPDATE no action,
  CONSTRAINT rpf_clearing_account_fk FOREIGN KEY (tenant_id, clearing_account_id)
    REFERENCES public.chart_of_accounts (tenant_id, id) ON DELETE no action ON UPDATE no action,
  CONSTRAINT rpf_kind_check CHECK (kind IN ('collection', 'refund') AND (
    (kind = 'collection' AND original_sale_id IS NULL AND reason IS NULL)
    OR (kind = 'refund' AND original_sale_id IS NOT NULL AND original_sale_id <> sale_id
        AND reason IS NOT NULL AND btrim(reason) <> '' AND char_length(btrim(reason)) <= 1000))),
  CONSTRAINT rpf_amounts_check CHECK (currency IN ('KWD', 'BHD', 'OMR', 'AED', 'SAR', 'QAR')
    AND commission_bps BETWEEN 0 AND 10000
    AND eligible_base >= 0 AND eligible_base < 'Infinity'::numeric
    AND restaurant_discount >= 0 AND restaurant_discount < 'Infinity'::numeric
    AND tax_amount >= 0 AND tax_amount < 'Infinity'::numeric
    AND gross_amount >= 0 AND gross_amount < 'Infinity'::numeric
    AND estimated_commission >= 0 AND estimated_commission < 'Infinity'::numeric
    AND estimated_commission <= eligible_base
    AND (NOT posted OR clearing_account_id IS NOT NULL)
    AND isfinite(confirmed_at))
);
--> statement-breakpoint
-- An order is collected once. A command that reaches the server twice writes
-- one statement.
CREATE UNIQUE INDEX rpf_collection_order_uidx
  ON public.restaurant_platform_financials (tenant_id, order_id) WHERE kind = 'collection';
CREATE INDEX rpf_platform_confirmed_idx
  ON public.restaurant_platform_financials (tenant_id, branch_id, platform_id, confirmed_at);
CREATE INDEX rpf_original_sale_idx
  ON public.restaurant_platform_financials (tenant_id, original_sale_id)
  WHERE original_sale_id IS NOT NULL;
--> statement-breakpoint

-- One line of the statement of a platform invoice. A collection line carries the
-- share of its sale line. A refund line also names the collection line it
-- returns and where the returned units went: back to stock, to waste, or both.
CREATE TABLE public.restaurant_platform_financial_lines (
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  sale_item_id uuid NOT NULL,
  original_sale_item_id uuid,
  eligible_base numeric(14, 3) NOT NULL,
  discount_share numeric(14, 3) NOT NULL,
  tax_share numeric(14, 3) NOT NULL,
  gross_share numeric(14, 3) NOT NULL,
  restock_quantity numeric(12, 3) NOT NULL DEFAULT '0',
  waste_quantity numeric(12, 3) NOT NULL DEFAULT '0',
  CONSTRAINT rpfl_pk PRIMARY KEY (tenant_id, sale_item_id),
  CONSTRAINT rpfl_branch_sale_item_key UNIQUE (tenant_id, branch_id, sale_id, sale_item_id),
  CONSTRAINT rpfl_financial_fk FOREIGN KEY (tenant_id, branch_id, sale_id)
    REFERENCES public.restaurant_platform_financials (tenant_id, branch_id, sale_id)
    ON DELETE no action ON UPDATE no action,
  CONSTRAINT rpfl_sale_item_fk FOREIGN KEY (tenant_id, sale_id, sale_item_id)
    REFERENCES public.sale_items (tenant_id, sale_id, id) ON DELETE no action ON UPDATE no action,
  CONSTRAINT rpfl_original_sale_item_fk FOREIGN KEY (tenant_id, original_sale_item_id)
    REFERENCES public.restaurant_platform_financial_lines (tenant_id, sale_item_id)
    ON DELETE no action ON UPDATE no action,
  CONSTRAINT rpfl_amounts_check CHECK (eligible_base >= 0 AND eligible_base < 'Infinity'::numeric
    AND discount_share >= 0 AND discount_share < 'Infinity'::numeric
    AND tax_share >= 0 AND tax_share < 'Infinity'::numeric
    AND gross_share >= 0 AND gross_share < 'Infinity'::numeric
    AND restock_quantity >= 0 AND restock_quantity < 'Infinity'::numeric
    AND waste_quantity >= 0 AND waste_quantity < 'Infinity'::numeric
    AND (original_sale_item_id IS NULL OR original_sale_item_id <> sale_item_id))
);
CREATE INDEX rpfl_sale_idx ON public.restaurant_platform_financial_lines (tenant_id, branch_id, sale_id);
CREATE INDEX rpfl_original_line_idx ON public.restaurant_platform_financial_lines (tenant_id, original_sale_item_id)
  WHERE original_sale_item_id IS NOT NULL;
--> statement-breakpoint

-- The platform refund behind an entry of the waste log. All four columns are
-- NULL together on every entry a person wrote by hand.
ALTER TABLE public.waste_log
  ADD COLUMN branch_id uuid,
  ADD COLUMN source_sale_id uuid,
  ADD COLUMN source_sale_item_id uuid,
  ADD COLUMN source_operation_key uuid;
--> statement-breakpoint
ALTER TABLE public.waste_log ADD CONSTRAINT waste_log_platform_source_check
  CHECK (num_nonnulls(branch_id, source_sale_id, source_sale_item_id, source_operation_key) IN (0, 4));
ALTER TABLE public.waste_log ADD CONSTRAINT waste_log_branch_fk
  FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches (tenant_id, id)
  ON DELETE no action ON UPDATE no action;
ALTER TABLE public.waste_log ADD CONSTRAINT waste_log_platform_financial_line_fk
  FOREIGN KEY (tenant_id, branch_id, source_sale_id, source_sale_item_id)
  REFERENCES public.restaurant_platform_financial_lines (tenant_id, branch_id, sale_id, sale_item_id)
  ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- One waste entry per refund line and command.
CREATE UNIQUE INDEX waste_log_platform_operation_line_uidx
  ON public.waste_log (tenant_id, source_operation_key, source_sale_item_id)
  WHERE source_operation_key IS NOT NULL;
CREATE INDEX waste_log_source_sale_idx ON public.waste_log (tenant_id, source_sale_id)
  WHERE source_sale_id IS NOT NULL;
--> statement-breakpoint
-- One waste entry per line of an invoice, whatever the command that wrote it.
-- The guard of an entry reads the entries written before it; two commands that
-- reach the server at the same moment both read none, and only this index
-- refuses the second one.
CREATE UNIQUE INDEX waste_log_platform_source_line_uidx ON public.waste_log (tenant_id, source_sale_id, source_sale_item_id)
  WHERE source_sale_item_id IS NOT NULL;
--> statement-breakpoint

-- The identity of a platform never changes. An update changes the name, the
-- active flag and the revision, and nothing else. The revision moves one step at
-- a time. Only the tenant erasure removes a platform.
CREATE FUNCTION public.guard_rdp_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_IDENTITY_LOCKED';
  END IF;

  IF (NEW.id, NEW.tenant_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_IDENTITY_LOCKED';
  END IF;
  IF NEW.revision <> OLD.revision + 1 THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_REVISION_INVALID';
  END IF;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER guard_rdp_mutation BEFORE UPDATE OR DELETE ON public.restaurant_delivery_platforms
FOR EACH ROW EXECUTE FUNCTION public.guard_rdp_mutation();
--> statement-breakpoint

-- The same rule for the terms of a platform in a branch. An update changes the
-- enabled flag, the commission and the revision, and nothing else.
CREATE FUNCTION public.guard_rdpb_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_IDENTITY_LOCKED';
  END IF;

  IF (NEW.tenant_id, NEW.platform_id, NEW.branch_id)
     IS DISTINCT FROM (OLD.tenant_id, OLD.platform_id, OLD.branch_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_IDENTITY_LOCKED';
  END IF;
  IF NEW.revision <> OLD.revision + 1 THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_REVISION_INVALID';
  END IF;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER guard_rdpb_mutation BEFORE UPDATE OR DELETE
ON public.restaurant_delivery_platform_branches
FOR EACH ROW EXECUTE FUNCTION public.guard_rdpb_mutation();
--> statement-breakpoint

-- The platform identity of an order is written when the order is created and
-- never changes. An ordinary order never becomes a platform order, and a
-- platform order never loses its platform, its reference or its terms. A
-- platform order is created without its invoice: the invoice is linked to the
-- order once, afterwards, and it is the invoice of that order which is not a
-- return and carries the same platform. An ordinary order never takes the
-- invoice of a platform order, neither when it is created nor when it is
-- updated. Only the tenant erasure removes a platform order.
CREATE FUNCTION public.guard_restaurant_order_platform_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- The invoice of a platform order is linked to the order afterwards, so an
    -- order is never created with one.
    IF NEW.delivery_platform_id IS NOT NULL AND NEW.sale_id IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;

    -- An ordinary order never takes the invoice of a platform order. The
    -- invoice is read with the tenant of the order, so the answer is an
    -- invoice of this tenant or no invoice.
    IF NEW.delivery_platform_id IS NULL AND NEW.sale_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.sales s
       WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.sale_id AND s.delivery_platform_id IS NOT NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.delivery_platform_id IS NULL THEN
      RETURN OLD;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_IDENTITY_LOCKED';
  END IF;

  IF OLD.delivery_platform_id IS NULL AND NEW.delivery_platform_id IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_IDENTITY_LOCKED';
  END IF;

  -- The invoice an order takes is read from `sales` with the tenant of the
  -- order, so the answer is an invoice of this tenant or no invoice.
  IF OLD.delivery_platform_id IS NULL THEN
    -- An ordinary order never takes the invoice of a platform order.
    IF NEW.sale_id IS NOT NULL AND NEW.sale_id IS DISTINCT FROM OLD.sale_id THEN
      IF EXISTS (
        SELECT 1 FROM public.sales s
         WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.sale_id AND s.delivery_platform_id IS NOT NULL
      ) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.tenant_id, NEW.id, NEW.branch_id, NEW.order_type, NEW.delivery_platform_id, NEW.platform_reference,
      NEW.platform_name_snapshot, NEW.platform_origin, NEW.platform_commission_bps, NEW.platform_policy_revision,
      NEW.platform_currency, NEW.platform_accepted_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.branch_id, OLD.order_type, OLD.delivery_platform_id, OLD.platform_reference,
      OLD.platform_name_snapshot, OLD.platform_origin, OLD.platform_commission_bps, OLD.platform_policy_revision,
      OLD.platform_currency, OLD.platform_accepted_at)
     OR (OLD.sale_id IS NOT NULL AND NEW.sale_id IS DISTINCT FROM OLD.sale_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_IDENTITY_LOCKED';
  END IF;

  -- The invoice of a platform order is linked once. It is the invoice of this
  -- order, of the same tenant, branch and platform, and it is not a return.
  IF OLD.sale_id IS NULL AND NEW.sale_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.sales s
       WHERE s.tenant_id = NEW.tenant_id
         AND s.branch_id = NEW.branch_id
         AND s.id = NEW.sale_id
         AND s.restaurant_order_id = NEW.id
         AND s.delivery_platform_id = NEW.delivery_platform_id
         AND NOT s.is_return
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;
  END IF;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER guard_restaurant_order_platform_identity BEFORE INSERT OR UPDATE OR DELETE ON public.restaurant_orders
FOR EACH ROW EXECUTE FUNCTION public.guard_restaurant_order_platform_identity();
--> statement-breakpoint

-- The marker of a platform invoice is written with the invoice and never
-- changes. A platform invoice names the platform order of its branch, and the
-- same platform. A return names the live platform invoice of the same order:
-- one that is not a return and was not voided. The invoice of a platform order
-- keeps its tenant, its branch, its order and its origin.
--
-- The rule runs both ways. An ordinary invoice never belongs to a platform
-- order, and an ordinary return never comes from a platform invoice: a sale
-- that carries no marker is refused when the order or the invoice it names
-- carries one.
--
-- The money of a platform invoice is the money the platform collected. Its
-- amounts, what was paid and the type of its order never change. The void is
-- the one change the restaurant writes afterwards: a completed invoice becomes
-- void, with its reason and its time, and a voided invoice never comes back.
-- The void is written on an invoice that nobody returned and the platform did
-- not refund: a return is never voided, and an invoice that has a return or a
-- refund keeps its state. Only the tenant erasure removes a platform invoice.
CREATE FUNCTION public.guard_sales_platform_marker() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- An ordinary sale is not read: only the tenant erasure removes a platform
    -- invoice, which is the money the platform collected.
    IF OLD.delivery_platform_id IS NULL THEN
      RETURN OLD;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_FINANCIAL_IMMUTABLE';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.delivery_platform_id IS NULL THEN
      -- The rule runs both ways: an ordinary invoice never belongs to a
      -- platform order, and an ordinary return never comes from a platform invoice.
      IF NEW.restaurant_order_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.restaurant_orders o
         WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.restaurant_order_id
           AND o.delivery_platform_id IS NOT NULL
      ) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
      END IF;
      IF NEW.return_against IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.sales s
         WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.return_against
           AND s.delivery_platform_id IS NOT NULL
      ) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
      END IF;
      RETURN NEW;
    END IF;
    -- A platform invoice is written as completed, a collection and a return
    -- alike. The void is the change the restaurant writes afterwards, on a
    -- collection, and never the state an invoice is created with.
    IF NEW.status IS DISTINCT FROM 'completed'::sale_status THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.restaurant_orders o
       WHERE o.tenant_id = NEW.tenant_id AND o.branch_id = NEW.branch_id AND o.id = NEW.restaurant_order_id
         AND o.delivery_platform_id = NEW.delivery_platform_id
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;
    IF NEW.is_return AND NOT EXISTS (
      SELECT 1 FROM public.sales s
       WHERE s.tenant_id = NEW.tenant_id AND s.branch_id = NEW.branch_id AND s.id = NEW.return_against
         AND s.delivery_platform_id = NEW.delivery_platform_id
         AND s.restaurant_order_id = NEW.restaurant_order_id
         AND NOT s.is_return
         AND s.status = 'completed'::sale_status
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;
    RETURN NEW;
  END IF;

  -- The columns are compared one by one, so the NULL pair of `return_against`
  -- on a live invoice reads as equal on every release of PostgreSQL.
  IF NEW.delivery_platform_id IS DISTINCT FROM OLD.delivery_platform_id
     OR (OLD.delivery_platform_id IS NOT NULL AND
         (NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
          OR NEW.id IS DISTINCT FROM OLD.id
          OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
          OR NEW.restaurant_order_id IS DISTINCT FROM OLD.restaurant_order_id
          OR NEW.is_return IS DISTINCT FROM OLD.is_return
          OR NEW.return_against IS DISTINCT FROM OLD.return_against)) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_IDENTITY_LOCKED';
  END IF;

  -- An update reads the invoice an ordinary sale takes the same way, but only
  -- the link the update writes: a link the row already carried is not read again.
  IF OLD.delivery_platform_id IS NULL THEN
    IF NEW.restaurant_order_id IS NOT NULL AND NEW.restaurant_order_id IS DISTINCT FROM OLD.restaurant_order_id
       AND EXISTS (
         SELECT 1 FROM public.restaurant_orders o
          WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.restaurant_order_id
            AND o.delivery_platform_id IS NOT NULL
       ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;
    IF NEW.return_against IS NOT NULL AND NEW.return_against IS DISTINCT FROM OLD.return_against
       AND EXISTS (
         SELECT 1 FROM public.sales s
          WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.return_against
            AND s.delivery_platform_id IS NOT NULL
       ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;
    RETURN NEW;
  END IF;

  -- The money of a platform invoice never changes. The columns are compared
  -- one by one, so a NULL is a change and never reads as equal.
  IF NEW.subtotal IS DISTINCT FROM OLD.subtotal
     OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
     OR NEW.tax_amount IS DISTINCT FROM OLD.tax_amount
     OR NEW.total IS DISTINCT FROM OLD.total
     OR NEW.paid_amount IS DISTINCT FROM OLD.paid_amount
     OR NEW.restaurant_order_type IS DISTINCT FROM OLD.restaurant_order_type THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_FINANCIAL_IMMUTABLE';
  END IF;
  -- A voided invoice never comes back. The void itself, from completed to
  -- void, passes: its reason and its time are not compared here.
  IF OLD.status = 'void'::sale_status AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_FINANCIAL_IMMUTABLE';
  END IF;

  -- The void is written on an invoice that nobody returned and the platform
  -- did not refund. A return of an invoice is written in the branch of the
  -- invoice, so the returns are read there, where the session that voids the
  -- invoice sees them.
  IF NEW.status = 'void'::sale_status AND OLD.status IS DISTINCT FROM 'void'::sale_status THEN
    IF OLD.is_return
       OR EXISTS (
         SELECT 1 FROM public.sales r
          WHERE r.tenant_id = OLD.tenant_id AND r.branch_id = OLD.branch_id
            AND r.return_against = OLD.id AND r.is_return
       )
       OR EXISTS (
         SELECT 1 FROM public.restaurant_platform_financials rf
          WHERE rf.tenant_id = OLD.tenant_id AND rf.original_sale_id = OLD.id AND rf.kind = 'refund'
       ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;
  END IF;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER guard_sales_platform_marker BEFORE INSERT OR UPDATE OR DELETE ON public.sales
FOR EACH ROW EXECUTE FUNCTION public.guard_sales_platform_marker();
--> statement-breakpoint

-- The lines of a platform invoice are the money the platform collected, like
-- the invoice itself. A line of a platform sale never changes, in none of its
-- columns, and is never removed by a tenant session. A line never leaves a
-- platform sale and never moves into one. Only the tenant erasure removes such
-- a line.
-- The invoice of a line is read on every write, as the session that writes. A
-- line is written only on an invoice the session sees, and never on a platform
-- invoice that was voided or that has a financial statement. A line is changed
-- or removed only on an ordinary sale the session sees: the privileged login
-- itself changes no line of a platform invoice, and removes its lines only for
-- the tenant erasure.
CREATE FUNCTION public.guard_platform_sale_items_immutable() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- The invoice the line is added to is read as the session that writes: a
    -- session that does not see it adds no line to it.
    IF NOT EXISTS (
      SELECT 1 FROM public.sales s
       WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.sale_id
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_FINANCIAL_IMMUTABLE';
    END IF;
    -- A line is added neither to a voided platform invoice nor to one that has
    -- a statement: the money the platform collected is closed.
    IF EXISTS (
      SELECT 1 FROM public.sales s
       WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.sale_id
         AND s.delivery_platform_id IS NOT NULL
         AND (s.status = 'void'::sale_status
              OR EXISTS (
                SELECT 1 FROM public.restaurant_platform_financials rpf
                 WHERE rpf.tenant_id = NEW.tenant_id AND rpf.sale_id = NEW.sale_id
              ))
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_FINANCIAL_IMMUTABLE';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    -- Only the tenant erasure removes the line of a platform invoice, which is
    -- the money the platform collected.
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
      RETURN OLD;
    END IF;
    -- A tenant session removes a line only from an ordinary sale it sees.
    IF NOT EXISTS (
      SELECT 1 FROM public.sales s
       WHERE s.tenant_id = OLD.tenant_id AND s.id = OLD.sale_id
         AND s.delivery_platform_id IS NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_FINANCIAL_IMMUTABLE';
    END IF;
    RETURN OLD;
  END IF;

  -- An update. Every column of a line of a platform sale is frozen, and the
  -- invoice of the line is read as the session that writes, for the privileged
  -- login as well: a line is changed only on an ordinary sale the session sees.
  IF NOT EXISTS (
    SELECT 1 FROM public.sales s
     WHERE s.tenant_id = OLD.tenant_id AND s.id = OLD.sale_id
       AND s.delivery_platform_id IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_FINANCIAL_IMMUTABLE';
  END IF;
  -- A line that moves to another invoice is read there too: it never moves into
  -- a platform sale, nor into an invoice the session does not see.
  IF (NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.sale_id IS DISTINCT FROM OLD.sale_id)
     AND NOT EXISTS (
       SELECT 1 FROM public.sales s
        WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.sale_id
          AND s.delivery_platform_id IS NULL
     ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_FINANCIAL_IMMUTABLE';
  END IF;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER guard_platform_sale_items_immutable BEFORE INSERT OR UPDATE OR DELETE ON public.sale_items
FOR EACH ROW EXECUTE FUNCTION public.guard_platform_sale_items_immutable();
--> statement-breakpoint

-- The platform collects a platform invoice. The restaurant never tenders it:
-- no payment row names such an invoice, whatever the method.
CREATE FUNCTION public.guard_platform_sale_no_payments() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.sales s
     WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.sale_id AND s.delivery_platform_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_TENDER_NOT_ALLOWED';
  END IF;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER guard_platform_sale_no_payments BEFORE INSERT OR UPDATE ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.guard_platform_sale_no_payments();
--> statement-breakpoint

-- A financial statement is written once and never changes. It agrees with the
-- invoice it explains (the platform, the order, the kind) and with the terms the
-- order carries, and it says the money of that invoice: the gross, the tax and
-- the restaurant discount are those of the invoice, and the eligible base is
-- the gross without the tax. Every amount is money of the currency of the
-- statement: a currency of two decimals carries no third decimal. The
-- commission of a collection is the commission of the terms of the order,
-- rounded once on the eligible base, half up to the minor unit of the currency.
-- A refund names a collection of the same branch, order, platform, currency and
-- commission, takes no commission back where the terms carry none, and the
-- refunds of one collection never take back more of the gross, the eligible
-- base, the tax, the restaurant discount or the commission than it collected.
--
-- The reads are plain: a tenant session holds no UPDATE on this table, so a row
-- lock here would fail. The caller serializes the refunds of one collection on
-- the invoice of the collection.
CREATE FUNCTION public.guard_rpf_write() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
DECLARE
  invoice public.sales%ROWTYPE;
  origin public.restaurant_orders%ROWTYPE;
  collected public.restaurant_platform_financials%ROWTYPE;
  already_refunded RECORD;
  scale_factor numeric;
  eligible_minor numeric;
  expected_comm_minor numeric;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_FINANCIAL_IMMUTABLE';
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_FINANCIAL_IMMUTABLE';
  END IF;

  SELECT * INTO invoice FROM public.sales
   WHERE tenant_id = NEW.tenant_id AND branch_id = NEW.branch_id AND id = NEW.sale_id;
  IF NOT FOUND
     OR invoice.delivery_platform_id IS DISTINCT FROM NEW.platform_id
     OR invoice.restaurant_order_id IS DISTINCT FROM NEW.order_id
     OR invoice.is_return IS DISTINCT FROM (NEW.kind = 'refund')
     OR invoice.return_against IS DISTINCT FROM NEW.original_sale_id THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
  END IF;

  -- Every amount is money of the currency of the statement. The columns keep
  -- three decimals, and a currency of two decimals (the Saudi riyal, the Emirati
  -- dirham and the Qatari riyal) has no third one: an amount that carries one is
  -- refused and never rounded. The rule is read as a requirement.
  IF NEW.currency IN ('SAR', 'AED', 'QAR')
     AND (NEW.eligible_base * 100 = trunc(NEW.eligible_base * 100)
          AND NEW.restaurant_discount * 100 = trunc(NEW.restaurant_discount * 100)
          AND NEW.tax_amount * 100 = trunc(NEW.tax_amount * 100)
          AND NEW.gross_amount * 100 = trunc(NEW.gross_amount * 100)
          AND NEW.estimated_commission * 100 = trunc(NEW.estimated_commission * 100)) IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
  END IF;

  -- The statement says the money of its invoice. The amounts of the statement
  -- are those of the invoice without their sign: the return a refund explains
  -- carries them negative. The eligible base, what the commission is computed
  -- on, is the gross without the tax. A collection explains an invoice whose
  -- total, tax and discount are not negative; a refund explains a return whose
  -- total and tax are not positive. The equalities are compared with IS
  -- DISTINCT FROM, and every rule is read as a requirement, so a NULL is
  -- refused and never reads as equal.
  IF NEW.gross_amount IS DISTINCT FROM abs(invoice.total)
     OR NEW.tax_amount IS DISTINCT FROM abs(invoice.tax_amount)
     OR NEW.restaurant_discount IS DISTINCT FROM abs(invoice.discount_amount)
     OR NEW.eligible_base IS DISTINCT FROM NEW.gross_amount - NEW.tax_amount
     OR (NEW.kind = 'collection'
         AND (invoice.total >= 0 AND invoice.tax_amount >= 0 AND invoice.discount_amount >= 0) IS NOT TRUE)
     OR (NEW.kind = 'refund' AND (invoice.total <= 0 AND invoice.tax_amount <= 0) IS NOT TRUE) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
  END IF;

  SELECT * INTO origin FROM public.restaurant_orders
   WHERE tenant_id = NEW.tenant_id AND branch_id = NEW.branch_id AND id = NEW.order_id;
  IF NOT FOUND
     OR origin.delivery_platform_id IS DISTINCT FROM NEW.platform_id
     OR origin.platform_commission_bps IS DISTINCT FROM NEW.commission_bps
     OR origin.platform_currency IS DISTINCT FROM NEW.currency THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
  END IF;

  IF NEW.kind = 'collection' THEN
    -- The commission is the commission of the terms of the order, rounded once
    -- on the eligible base, half up to the minor unit of the currency: three
    -- decimals for the dinars and two for the other currencies. A half of the
    -- minor unit rounds up.
    scale_factor := CASE WHEN NEW.currency IN ('KWD', 'BHD', 'OMR') THEN 1000 ELSE 100 END;
    eligible_minor := trunc(NEW.eligible_base * scale_factor);
    expected_comm_minor := floor(((2 * eligible_minor * NEW.commission_bps) + 10000) / 20000);
    IF trunc(NEW.estimated_commission * scale_factor) IS DISTINCT FROM expected_comm_minor THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;
  END IF;

  IF NEW.kind = 'refund' THEN
    SELECT * INTO collected FROM public.restaurant_platform_financials
     WHERE tenant_id = NEW.tenant_id AND sale_id = NEW.original_sale_id;
    IF NOT FOUND
       OR collected.kind IS DISTINCT FROM 'collection'
       OR (collected.branch_id, collected.order_id, collected.platform_id, collected.currency,
           collected.commission_bps)
          IS DISTINCT FROM
          (NEW.branch_id, NEW.order_id, NEW.platform_id, NEW.currency, NEW.commission_bps) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;

    -- The terms carry no commission: no commission comes back with a refund.
    IF NEW.commission_bps = 0 AND NEW.estimated_commission <> 0 THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;

    -- What the refunds written before this one already took back of the same
    -- collection. This statement is not written yet, so it is not among them.
    SELECT COALESCE(sum(gross_amount), 0) AS gross_amount,
           COALESCE(sum(eligible_base), 0) AS eligible_base,
           COALESCE(sum(estimated_commission), 0) AS estimated_commission,
           COALESCE(sum(tax_amount), 0) AS tax_amount,
           COALESCE(sum(restaurant_discount), 0) AS restaurant_discount
      INTO already_refunded
      FROM public.restaurant_platform_financials
     WHERE tenant_id = NEW.tenant_id AND kind = 'refund' AND original_sale_id = NEW.original_sale_id;
    IF already_refunded.gross_amount + NEW.gross_amount > collected.gross_amount
       OR already_refunded.eligible_base + NEW.eligible_base > collected.eligible_base
       OR already_refunded.estimated_commission + NEW.estimated_commission > collected.estimated_commission
       OR already_refunded.tax_amount + NEW.tax_amount > collected.tax_amount
       OR already_refunded.restaurant_discount + NEW.restaurant_discount > collected.restaurant_discount THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_REFUND_EXCEEDED';
    END IF;
  END IF;

  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER guard_rpf_write BEFORE INSERT OR UPDATE OR DELETE ON public.restaurant_platform_financials
FOR EACH ROW EXECUTE FUNCTION public.guard_rpf_write();
--> statement-breakpoint

-- A line of a financial statement is written once and never changes, and it
-- agrees with the statement it belongs to and with its sale line: the gross,
-- the tax and the discount share are those of the line without their sign, and
-- the eligible base is the gross without the tax, in the money of the currency
-- of the statement. A collection line is a sold line with no returned units.
-- A refund line is a return line of the item the collection line was sold as,
-- that names the collection line it returns and says where the units went,
-- back to stock or to waste: the disposition is the whole quantity of the
-- return line. The refunds of one collection line never return more units,
-- more base, more gross, more tax or more discount than the collection line
-- carries.
CREATE FUNCTION public.guard_rpfl_write() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
DECLARE
  statement_row public.restaurant_platform_financials%ROWTYPE;
  sale_line public.sale_items%ROWTYPE;
  original_line public.restaurant_platform_financial_lines%ROWTYPE;
  original_sale_line public.sale_items%ROWTYPE;
  prior_returned RECORD;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_FINANCIAL_IMMUTABLE';
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_FINANCIAL_IMMUTABLE';
  END IF;

  SELECT * INTO statement_row FROM public.restaurant_platform_financials
   WHERE tenant_id = NEW.tenant_id AND branch_id = NEW.branch_id AND sale_id = NEW.sale_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
  END IF;

  SELECT * INTO sale_line FROM public.sale_items
   WHERE tenant_id = NEW.tenant_id AND sale_id = NEW.sale_id AND id = NEW.sale_item_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
  END IF;

  -- Every amount is money of the currency of the statement. The columns keep
  -- three decimals, and a currency of two decimals (the Saudi riyal, the Emirati
  -- dirham and the Qatari riyal) has no third one: an amount that carries one is
  -- refused and never rounded. The rule is read as a requirement.
  IF statement_row.currency IN ('SAR', 'AED', 'QAR')
     AND (NEW.eligible_base * 100 = trunc(NEW.eligible_base * 100)
          AND NEW.discount_share * 100 = trunc(NEW.discount_share * 100)
          AND NEW.tax_share * 100 = trunc(NEW.tax_share * 100)
          AND NEW.gross_share * 100 = trunc(NEW.gross_share * 100)) IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
  END IF;

  -- A line says the money of its sale line: the gross, the tax and the discount
  -- are those of the line without their sign (the lines of a return are
  -- negative), and the eligible base is the gross without the tax.
  IF NEW.gross_share IS DISTINCT FROM abs(sale_line.total)
     OR NEW.tax_share IS DISTINCT FROM abs(sale_line.tax_amount)
     OR NEW.discount_share IS DISTINCT FROM abs(sale_line.discount)
     OR NEW.eligible_base IS DISTINCT FROM NEW.gross_share - NEW.tax_share THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
  END IF;

  IF statement_row.kind = 'collection' THEN
    IF NEW.original_sale_item_id IS NOT NULL
       OR sale_line.original_sale_item_id IS NOT NULL
       OR NEW.restock_quantity <> 0
       OR NEW.waste_quantity <> 0 THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;
  ELSE
    -- Each rule is a requirement: a rule that does not read as true refuses
    -- the line, so a NULL is refused and never reads as equal.
    IF (NEW.original_sale_item_id IS NOT NULL) IS NOT TRUE
       OR (sale_line.original_sale_item_id IS NOT DISTINCT FROM NEW.original_sale_item_id) IS NOT TRUE
       OR (sale_line.quantity < 0) IS NOT TRUE
       OR (NEW.restock_quantity + NEW.waste_quantity = abs(sale_line.quantity)) IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;

    -- The collection line this refund returns, and the sold line of the
    -- original invoice it was written for. Each read is followed by its own
    -- check: FOUND says nothing about the read before it.
    SELECT * INTO original_line FROM public.restaurant_platform_financial_lines
     WHERE tenant_id = NEW.tenant_id
       AND sale_id = statement_row.original_sale_id
       AND sale_item_id = NEW.original_sale_item_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;

    SELECT * INTO original_sale_line FROM public.sale_items
     WHERE tenant_id = NEW.tenant_id
       AND sale_id = statement_row.original_sale_id
       AND id = NEW.original_sale_item_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;

    -- The returned units are those of the sold line: the return line is a line
    -- of the item the collection line was sold as.
    IF (sale_line.item_id IS NOT DISTINCT FROM original_sale_line.item_id) IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;

    -- What the refunds written before this one already returned of the same
    -- collection line. This line is not written yet, so it is not among them.
    SELECT COALESCE(sum(prev.restock_quantity + prev.waste_quantity), 0) AS qty,
           COALESCE(sum(prev.eligible_base), 0) AS eligible_base,
           COALESCE(sum(prev.gross_share), 0) AS gross_share,
           COALESCE(sum(prev.tax_share), 0) AS tax_share,
           COALESCE(sum(prev.discount_share), 0) AS discount_share
      INTO prior_returned
      FROM public.restaurant_platform_financial_lines prev
      JOIN public.restaurant_platform_financials prev_fin
        ON prev_fin.tenant_id = prev.tenant_id AND prev_fin.sale_id = prev.sale_id
     WHERE prev.tenant_id = NEW.tenant_id
       AND prev.original_sale_item_id = NEW.original_sale_item_id
       AND prev_fin.kind = 'refund';
    IF prior_returned.qty + NEW.restock_quantity + NEW.waste_quantity > original_sale_line.quantity
       OR prior_returned.eligible_base + NEW.eligible_base > original_line.eligible_base
       OR prior_returned.gross_share + NEW.gross_share > original_line.gross_share
       OR prior_returned.tax_share + NEW.tax_share > original_line.tax_share
       OR prior_returned.discount_share + NEW.discount_share > original_line.discount_share THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_REFUND_EXCEEDED';
    END IF;
  END IF;

  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER guard_rpfl_write BEFORE INSERT OR UPDATE OR DELETE
ON public.restaurant_platform_financial_lines
FOR EACH ROW EXECUTE FUNCTION public.guard_rpfl_write();
--> statement-breakpoint

-- The platform refund behind a waste entry never changes, and only the tenant
-- erasure removes an entry that came from one.
--
-- An entry that came from a platform is read when it is written. It names the
-- statement, the line of the statement, the invoice and the line of the
-- invoice, and the four are of one tenant and one branch; its item is the item
-- of the invoice line. The waste of a refund line is the quantity that line
-- wasted, under the command of the refund statement. The waste of a voided
-- platform invoice is written under another command than the one that
-- collected the invoice, at most the quantity the line sold, and each line of
-- the invoice is written once. A person limited to some branches reads and
-- writes the platform waste of those branches only: the policy
-- `waste_log_platform_branch_scope_policy`, at the end of this file, narrows
-- the table to the branches of the session, and the rule is read here too, so
-- the refusal carries the code of the station.
--
-- An entry that came from a platform never changes afterwards, by none of its
-- columns: not its quantity, its cost, its reason or its notes, and not its
-- item or its link. An entry a person wrote by hand stays editable, as long as
-- the update gives it none of the columns of a platform link.
CREATE FUNCTION public.guard_waste_log_platform_link() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
DECLARE
  statement_row public.restaurant_platform_financials%ROWTYPE;
  fin_line public.restaurant_platform_financial_lines%ROWTYPE;
  sale_row public.sales%ROWTYPE;
  sale_line public.sale_items%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.source_operation_key IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_WASTE_LINK_IMMUTABLE';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- An entry a person wrote by hand carries nothing of a platform. It is not read.
    IF NEW.source_operation_key IS NULL THEN
      RETURN NEW;
    END IF;

    -- The branch scope is read by a session that is neither the privileged
    -- login nor a role that bypasses row security.
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
      IF NOT (pospay_branch_scope_all() OR NEW.branch_id = ANY (pospay_branch_scope_ids())) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'PLATFORM_WASTE_SCOPE_DENIED';
      END IF;
    END IF;

    -- Each read is followed by its own check: FOUND says nothing about the
    -- read before it.
    SELECT * INTO statement_row FROM public.restaurant_platform_financials
     WHERE tenant_id = NEW.tenant_id AND branch_id = NEW.branch_id AND sale_id = NEW.source_sale_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;

    SELECT * INTO fin_line FROM public.restaurant_platform_financial_lines
     WHERE tenant_id = NEW.tenant_id AND branch_id = NEW.branch_id
       AND sale_id = NEW.source_sale_id AND sale_item_id = NEW.source_sale_item_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;

    SELECT * INTO sale_row FROM public.sales
     WHERE tenant_id = NEW.tenant_id AND branch_id = NEW.branch_id AND id = NEW.source_sale_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;

    SELECT * INTO sale_line FROM public.sale_items
     WHERE tenant_id = NEW.tenant_id AND sale_id = NEW.source_sale_id AND id = NEW.source_sale_item_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;
    -- The rules are requirements: a rule that does not read as true refuses
    -- the entry, so a NULL is refused and never reads as equal.
    IF sale_line.item_id IS DISTINCT FROM NEW.item_id
       OR (NEW.quantity > 0) IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
    END IF;

    IF statement_row.kind = 'refund' THEN
      -- The waste of a refund line: the command of the refund statement, and
      -- exactly the quantity its line wasted.
      IF (NEW.source_operation_key = statement_row.operation_key
          AND fin_line.waste_quantity > 0
          AND NEW.quantity = fin_line.waste_quantity) IS NOT TRUE THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
      END IF;
    ELSE
      -- The waste of a voided platform invoice. The statement is the
      -- collection, and the command of the entry is the void, never the collection.
      IF (sale_row.status = 'void'::sale_status
          AND NEW.source_operation_key <> statement_row.operation_key
          AND NEW.quantity <= sale_line.quantity) IS NOT TRUE
         OR EXISTS (
           SELECT 1 FROM public.waste_log w
            WHERE w.tenant_id = NEW.tenant_id AND w.source_sale_id = NEW.source_sale_id
              AND w.source_sale_item_id = NEW.source_sale_item_id
         ) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_INELIGIBLE';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- An entry that came from a platform never changes, by none of its columns.
  -- The branch scope is read first, the way it is read when the entry is
  -- written, so a person limited to other branches is answered with the scope.
  IF OLD.source_operation_key IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
      IF NOT (pospay_branch_scope_all() OR OLD.branch_id = ANY (pospay_branch_scope_ids())) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'PLATFORM_WASTE_SCOPE_DENIED';
      END IF;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_WASTE_LINK_IMMUTABLE';
  END IF;

  -- One by one: the four columns are NULL together on every hand-written
  -- entry, and the update of such an entry gives it none of them.
  IF NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.source_sale_id IS DISTINCT FROM OLD.source_sale_id
     OR NEW.source_sale_item_id IS DISTINCT FROM OLD.source_sale_item_id
     OR NEW.source_operation_key IS DISTINCT FROM OLD.source_operation_key THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'PLATFORM_WASTE_LINK_IMMUTABLE';
  END IF;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER guard_waste_log_platform_link BEFORE INSERT OR UPDATE OR DELETE ON public.waste_log
FOR EACH ROW EXECUTE FUNCTION public.guard_waste_log_platform_link();
--> statement-breakpoint

-- A platform belongs to the tenant as a whole: it has no branch of its own.
ALTER TABLE public.restaurant_delivery_platforms ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.restaurant_delivery_platforms FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.restaurant_delivery_platforms FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.restaurant_delivery_platforms FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (name, name_key, active, revision, updated_by, updated_at)
ON TABLE public.restaurant_delivery_platforms TO app_user;
--> statement-breakpoint

-- The terms, the statements and their lines belong to a branch of the tenant: a
-- person limited to some branches sees and writes the rows of those branches.
ALTER TABLE public.restaurant_delivery_platform_branches ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.restaurant_delivery_platform_branches FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.restaurant_delivery_platform_branches FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.restaurant_delivery_platform_branches FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.restaurant_delivery_platform_branches AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (enabled, commission_bps, revision, updated_by, updated_at)
ON TABLE public.restaurant_delivery_platform_branches TO app_user;
--> statement-breakpoint

-- The statements and their lines are evidence: a tenant session reads and
-- appends them, and never rewrites them.
ALTER TABLE public.restaurant_platform_financials ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.restaurant_platform_financials FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.restaurant_platform_financials FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.restaurant_platform_financials FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.restaurant_platform_financials AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE public.restaurant_platform_financials TO app_user;
--> statement-breakpoint

ALTER TABLE public.restaurant_platform_financial_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.restaurant_platform_financial_lines FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.restaurant_platform_financial_lines FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.restaurant_platform_financial_lines FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.restaurant_platform_financial_lines AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE public.restaurant_platform_financial_lines TO app_user;
--> statement-breakpoint

-- The platform waste belongs to a branch of the tenant, like the statements it
-- comes from. A person limited to some branches reads and writes the entries of
-- those branches only. An entry a person wrote by hand has no branch and stays
-- open to the whole tenant. The policy is restrictive: it narrows the tenant
-- policy of the table and replaces none of it.
CREATE POLICY waste_log_platform_branch_scope_policy ON public.waste_log AS RESTRICTIVE FOR ALL TO app_user
  USING (branch_id IS NULL OR pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (branch_id IS NULL OR pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));

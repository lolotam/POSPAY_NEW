CREATE TABLE IF NOT EXISTS public."salon_payroll_allocations" (
	"tenant_id" uuid NOT NULL,
	"slip_id" uuid NOT NULL,
	"payout_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"currency" varchar(3) NOT NULL,
	"approved_due" numeric(14, 3) NOT NULL,
	"payable" numeric(14, 3) NOT NULL,
	"difference" numeric(14, 3) NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	"released_by" uuid,
	CONSTRAINT "salon_payroll_allocations_pkey" PRIMARY KEY("tenant_id","slip_id","payout_id"),
	CONSTRAINT "salon_payroll_allocations_currency_chk" CHECK ("salon_payroll_allocations"."currency" IN ('AED', 'SAR', 'QAR', 'KWD', 'BHD', 'OMR')),
	CONSTRAINT "salon_payroll_allocations_amounts_chk" CHECK ("salon_payroll_allocations"."approved_due" > 0 AND "salon_payroll_allocations"."payable" > 0),
	CONSTRAINT "salon_payroll_allocations_payable_chk" CHECK ("salon_payroll_allocations"."payable" = "salon_payroll_allocations"."approved_due" + "salon_payroll_allocations"."difference"),
	CONSTRAINT "salon_payroll_allocations_release_pair_chk" CHECK (("salon_payroll_allocations"."released_at" IS NULL AND "salon_payroll_allocations"."released_by" IS NULL) OR ("salon_payroll_allocations"."released_at" IS NOT NULL AND "salon_payroll_allocations"."released_by" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE public.salon_payroll_allocations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.salon_payroll_allocations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'salon_payroll_allocations'
      AND policyname = 'tenant_isolation_policy'
  ) THEN
    EXECUTE $policy$
      CREATE POLICY tenant_isolation_policy
      ON public.salon_payroll_allocations
      FOR ALL
      TO app_user
      USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    $policy$;
  END IF;
END
$$;
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON TABLE public.salon_payroll_allocations FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL PRIVILEGES ON TABLE public.salon_payroll_allocations FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.salon_payroll_allocations TO app_user;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "commission_payouts_tenant_id_id_user_id_uq" ON public."commission_payouts" USING btree ("tenant_id","id","user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "employee_advances_tenant_id_id_user_id_uq" ON public."employee_advances" USING btree ("tenant_id","id","user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "employee_profiles_tenant_id_id_user_id_uq" ON public."employee_profiles" USING btree ("tenant_id","id","user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "salary_slips_tenant_id_id_user_id_uq" ON public."salary_slips" USING btree ("tenant_id","id","user_id");
--> statement-breakpoint
ALTER TABLE public."advance_recovery_records" ADD COLUMN IF NOT EXISTS "user_id" uuid;
--> statement-breakpoint
ALTER TABLE public."advance_recovery_records" ADD COLUMN IF NOT EXISTS "applied_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE public."advance_recovery_records" ADD COLUMN IF NOT EXISTS "reversed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE public."advance_recovery_records" ADD COLUMN IF NOT EXISTS "reversed_by" uuid;
--> statement-breakpoint
ALTER TABLE public."payroll_runs" ADD COLUMN IF NOT EXISTS "branch_id" uuid;
--> statement-breakpoint
ALTER TABLE public."payroll_runs" ADD COLUMN IF NOT EXISTS "review_version" integer;
--> statement-breakpoint
ALTER TABLE public."payroll_runs" ADD COLUMN IF NOT EXISTS "posting" jsonb;
--> statement-breakpoint
ALTER TABLE public."salary_slips" ADD COLUMN IF NOT EXISTS "evidence" jsonb;
--> statement-breakpoint
ALTER TABLE public."salon_commission_periods" ADD COLUMN IF NOT EXISTS "salary_basis" numeric(14, 3);
--> statement-breakpoint
ALTER TABLE public."salon_commission_periods" ADD COLUMN IF NOT EXISTS "salary_profile_id" uuid;
--> statement-breakpoint
ALTER TABLE public."salon_commission_periods" ADD COLUMN IF NOT EXISTS "salary_sampled_at" timestamp with time zone;
--> statement-breakpoint
GRANT UPDATE (salary_basis, salary_profile_id, salary_sampled_at) ON public.salon_commission_periods TO app_user;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.salon_payroll_allocations'::regclass AND conname = 'salon_payroll_allocations_tenant_fk') THEN
    ALTER TABLE public."salon_payroll_allocations" ADD CONSTRAINT "salon_payroll_allocations_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.salon_payroll_allocations'::regclass AND conname = 'salon_payroll_allocations_slip_user_fk') THEN
    ALTER TABLE public."salon_payroll_allocations" ADD CONSTRAINT "salon_payroll_allocations_slip_user_fk" FOREIGN KEY ("tenant_id","slip_id","user_id") REFERENCES "public"."salary_slips"("tenant_id","id","user_id") ON DELETE no action ON UPDATE no action;
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.salon_payroll_allocations'::regclass AND conname = 'salon_payroll_allocations_payout_user_fk') THEN
    ALTER TABLE public."salon_payroll_allocations" ADD CONSTRAINT "salon_payroll_allocations_payout_user_fk" FOREIGN KEY ("tenant_id","payout_id","user_id") REFERENCES "public"."commission_payouts"("tenant_id","id","user_id") ON DELETE no action ON UPDATE no action;
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.salon_payroll_allocations'::regclass AND conname = 'salon_payroll_allocations_user_fk') THEN
    ALTER TABLE public."salon_payroll_allocations" ADD CONSTRAINT "salon_payroll_allocations_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.salon_payroll_allocations'::regclass AND conname = 'salon_payroll_allocations_created_by_fk') THEN
    ALTER TABLE public."salon_payroll_allocations" ADD CONSTRAINT "salon_payroll_allocations_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.salon_payroll_allocations'::regclass AND conname = 'salon_payroll_allocations_released_by_fk') THEN
    ALTER TABLE public."salon_payroll_allocations" ADD CONSTRAINT "salon_payroll_allocations_released_by_fk" FOREIGN KEY ("tenant_id","released_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END;
$$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "salon_payroll_allocations_open_payout_uq" ON public."salon_payroll_allocations" USING btree ("tenant_id","payout_id") WHERE "salon_payroll_allocations"."released_at" IS NULL;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.advance_recovery_records'::regclass AND conname = 'advance_recovery_records_advance_user_fk') THEN
    ALTER TABLE public."advance_recovery_records" ADD CONSTRAINT "advance_recovery_records_advance_user_fk" FOREIGN KEY ("tenant_id","advance_id","user_id") REFERENCES "public"."employee_advances"("tenant_id","id","user_id") ON DELETE no action ON UPDATE no action;
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.advance_recovery_records'::regclass AND conname = 'advance_recovery_records_salary_slip_user_fk') THEN
    ALTER TABLE public."advance_recovery_records" ADD CONSTRAINT "advance_recovery_records_salary_slip_user_fk" FOREIGN KEY ("tenant_id","salary_slip_id","user_id") REFERENCES "public"."salary_slips"("tenant_id","id","user_id") ON DELETE no action ON UPDATE no action;
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.advance_recovery_records'::regclass AND conname = 'advance_recovery_records_reversed_by_fk') THEN
    ALTER TABLE public."advance_recovery_records" ADD CONSTRAINT "advance_recovery_records_reversed_by_fk" FOREIGN KEY ("tenant_id","reversed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.payroll_runs'::regclass AND conname = 'payroll_runs_tenant_branch_fk') THEN
    ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_tenant_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.salon_commission_periods'::regclass AND conname = 'salon_commission_periods_salary_profile_fk') THEN
    ALTER TABLE public."salon_commission_periods" ADD CONSTRAINT "salon_commission_periods_salary_profile_fk" FOREIGN KEY ("tenant_id","salary_profile_id","user_id") REFERENCES "public"."employee_profiles"("tenant_id","id","user_id") ON DELETE no action ON UPDATE no action;
  END IF;
END;
$$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "advance_recovery_records_applied_uq" ON public."advance_recovery_records" USING btree ("tenant_id","advance_id","salary_slip_id") WHERE "advance_recovery_records"."applied_at" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "salary_slips_evidence_period_uq" ON public."salary_slips" USING btree ("tenant_id","user_id","payroll_year","payroll_month") WHERE "salary_slips"."evidence" IS NOT NULL AND "salary_slips"."status" <> 'cancelled'::salary_slip_status;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.advance_recovery_records'::regclass AND conname = 'advance_recovery_records_marked_chk') THEN
    ALTER TABLE public."advance_recovery_records" ADD CONSTRAINT "advance_recovery_records_marked_chk" CHECK ("advance_recovery_records"."applied_at" IS NULL OR ("advance_recovery_records"."user_id" IS NOT NULL AND "advance_recovery_records"."amount" IS NOT NULL AND "advance_recovery_records"."amount" > 0 AND "advance_recovery_records"."balance_after" IS NOT NULL AND "advance_recovery_records"."balance_after" >= 0));
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.advance_recovery_records'::regclass AND conname = 'advance_recovery_records_reversal_pair_chk') THEN
    ALTER TABLE public."advance_recovery_records" ADD CONSTRAINT "advance_recovery_records_reversal_pair_chk" CHECK (("advance_recovery_records"."applied_at" IS NULL AND "advance_recovery_records"."reversed_at" IS NULL AND "advance_recovery_records"."reversed_by" IS NULL) OR ("advance_recovery_records"."applied_at" IS NOT NULL AND (("advance_recovery_records"."reversed_at" IS NULL AND "advance_recovery_records"."reversed_by" IS NULL) OR ("advance_recovery_records"."reversed_at" IS NOT NULL AND "advance_recovery_records"."reversed_by" IS NOT NULL))));
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.payroll_runs'::regclass AND conname = 'payroll_runs_review_version_chk') THEN
    ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_review_version_chk" CHECK ("payroll_runs"."review_version" > 0);
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.payroll_runs'::regclass AND conname = 'payroll_runs_posting_object_chk') THEN
    ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_posting_object_chk" CHECK (jsonb_typeof("payroll_runs"."posting") = 'object');
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.salon_commission_periods'::regclass AND conname = 'salon_commission_periods_salary_basis_chk') THEN
    ALTER TABLE public."salon_commission_periods" ADD CONSTRAINT "salon_commission_periods_salary_basis_chk" CHECK ("salon_commission_periods"."salary_basis" >= 0);
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.salon_commission_periods'::regclass AND conname = 'salon_commission_periods_salary_triplet_chk') THEN
    ALTER TABLE public."salon_commission_periods" ADD CONSTRAINT "salon_commission_periods_salary_triplet_chk" CHECK (num_nonnulls("salon_commission_periods"."salary_basis", "salon_commission_periods"."salary_profile_id", "salon_commission_periods"."salary_sampled_at") IN (0, 3));
  END IF;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.guard_advance_recovery_record()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_slip_user uuid;
  v_advance_user uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.applied_at IS NULL THEN
      IF NEW.applied_at IS NOT NULL THEN
        RAISE EXCEPTION 'legacy advance recovery record cannot be marked' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.applied_at IS NULL THEN
      RAISE EXCEPTION 'marked advance recovery applied_at cannot be removed' USING ERRCODE = '23514';
    END IF;
    IF NEW.user_id IS NULL THEN
      RAISE EXCEPTION 'marked advance recovery user_id cannot be null' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.applied_at IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT s.user_id INTO v_slip_user
  FROM public.salary_slips AS s
  WHERE s.tenant_id = NEW.tenant_id
    AND s.id = NEW.salary_slip_id;
  IF NOT FOUND OR v_slip_user IS NULL THEN
    RAISE EXCEPTION 'salary slip not found for marked advance recovery' USING ERRCODE = '23503';
  END IF;

  IF NEW.user_id IS NULL THEN
    NEW.user_id := v_slip_user;
  ELSIF NEW.user_id IS DISTINCT FROM v_slip_user THEN
    RAISE EXCEPTION 'advance recovery user_id conflicts with salary slip' USING ERRCODE = '23503';
  END IF;

  SELECT a.user_id INTO v_advance_user
  FROM public.employee_advances AS a
  WHERE a.tenant_id = NEW.tenant_id
    AND a.id = NEW.advance_id;
  IF NOT FOUND OR v_advance_user IS NULL THEN
    RAISE EXCEPTION 'employee advance not found for marked advance recovery' USING ERRCODE = '23503';
  END IF;
  IF v_advance_user IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'employee advance conflicts with recovery user' USING ERRCODE = '23503';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF (NEW.tenant_id, NEW.advance_id, NEW.salary_slip_id, NEW.user_id)
       IS DISTINCT FROM
       (OLD.tenant_id, OLD.advance_id, OLD.salary_slip_id, OLD.user_id)
    THEN
      RAISE EXCEPTION 'marked advance recovery identity is immutable' USING ERRCODE = '23514';
    END IF;
    IF (NEW.amount, NEW.balance_after) IS DISTINCT FROM (OLD.amount, OLD.balance_after) THEN
      RAISE EXCEPTION 'marked advance recovery amount and balance_after are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.applied_at IS DISTINCT FROM OLD.applied_at THEN
      RAISE EXCEPTION 'marked advance recovery applied_at is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.reversed_at IS NOT NULL OR OLD.reversed_by IS NOT NULL THEN
      IF (NEW.reversed_at, NEW.reversed_by) IS DISTINCT FROM (OLD.reversed_at, OLD.reversed_by) THEN
        RAISE EXCEPTION 'advance recovery reversal is immutable once recorded' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.guard_advance_recovery_record() FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER advance_recovery_records_guard_trg
BEFORE INSERT OR UPDATE ON public.advance_recovery_records
FOR EACH ROW
EXECUTE FUNCTION public.guard_advance_recovery_record();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.guard_salary_slip_evidence_status()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.evidence IS NOT NULL
     AND OLD.status::text IN ('submitted', 'cancelled')
     AND NEW.evidence IS DISTINCT FROM OLD.evidence
  THEN
    RAISE EXCEPTION 'submitted or cancelled salary slip evidence is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.evidence IS NOT NULL
     AND OLD.status::text IN ('submitted', 'cancelled')
     AND NEW.status::text = 'draft'
  THEN
    RAISE EXCEPTION 'salary slip status cannot reopen as draft' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.guard_salary_slip_evidence_status() FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER salary_slips_evidence_status_guard_trg
BEFORE UPDATE ON public.salary_slips
FOR EACH ROW
EXECUTE FUNCTION public.guard_salary_slip_evidence_status();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.guard_salon_commission_salary_fields()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.salary_basis IS NOT NULL
     AND NEW.salary_basis IS DISTINCT FROM OLD.salary_basis
  THEN
    RAISE EXCEPTION 'salary_basis is immutable once set' USING ERRCODE = '23514';
  END IF;
  IF OLD.salary_profile_id IS NOT NULL
     AND NEW.salary_profile_id IS DISTINCT FROM OLD.salary_profile_id
  THEN
    RAISE EXCEPTION 'salary_profile_id is immutable once set' USING ERRCODE = '23514';
  END IF;
  IF OLD.salary_sampled_at IS NOT NULL
     AND NEW.salary_sampled_at IS DISTINCT FROM OLD.salary_sampled_at
  THEN
    RAISE EXCEPTION 'salary_sampled_at is immutable once set' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.guard_salon_commission_salary_fields() FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER salon_commission_periods_salary_guard_trg
BEFORE UPDATE OF salary_basis, salary_profile_id, salary_sampled_at ON public.salon_commission_periods
FOR EACH ROW
EXECUTE FUNCTION public.guard_salon_commission_salary_fields();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.guard_salon_payroll_allocation_insert()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_payout_user uuid;
  v_origin text;
  v_status text;
  v_disposition text;
  v_currency text;
  v_total_amount numeric;
  v_decimals integer;
  v_expected_payable numeric;
BEGIN
  IF current_user = 'app_user'
     AND (nullif(current_setting('app.tenant_id', true), '')::uuid) IS DISTINCT FROM NEW.tenant_id
  THEN
    RAISE EXCEPTION 'cross-tenant salon payroll allocation insert is not permitted' USING ERRCODE = '42501';
  END IF;

  IF NEW.released_at IS NOT NULL OR NEW.released_by IS NOT NULL THEN
    RAISE EXCEPTION 'salon payroll allocation cannot be inserted as released' USING ERRCODE = '23514';
  END IF;

  SELECT cp.user_id,
         cp.origin::text,
         cp.status::text,
         cp.disposition::text,
         cp.currency::text,
         cp.total_amount::numeric
    INTO v_payout_user, v_origin, v_status, v_disposition, v_currency, v_total_amount
  FROM public.commission_payouts AS cp
  WHERE cp.tenant_id = NEW.tenant_id
    AND cp.id = NEW.payout_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'commission payout not found for salon payroll allocation' USING ERRCODE = '23503';
  END IF;
  IF v_payout_user IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'commission payout user does not match allocation user' USING ERRCODE = '23503';
  END IF;
  IF v_origin IS DISTINCT FROM 'salon'
     OR v_status IS DISTINCT FROM 'approved'
     OR v_disposition IS DISTINCT FROM 'payable'
  THEN
    RAISE EXCEPTION 'commission payout is not an approved payable salon payout' USING ERRCODE = '23514';
  END IF;
  IF v_currency IS DISTINCT FROM NEW.currency::text THEN
    RAISE EXCEPTION 'allocation currency must match commission payout currency' USING ERRCODE = '23514';
  END IF;
  IF NEW.approved_due::numeric IS DISTINCT FROM v_total_amount THEN
    RAISE EXCEPTION 'allocation approved_due must equal payout total_amount' USING ERRCODE = '23514';
  END IF;

  v_decimals := CASE NEW.currency::text
    WHEN 'KWD' THEN 3
    WHEN 'BHD' THEN 3
    WHEN 'OMR' THEN 3
    WHEN 'AED' THEN 2
    WHEN 'SAR' THEN 2
    WHEN 'QAR' THEN 2
    ELSE NULL
  END;
  IF v_decimals IS NULL THEN
    RAISE EXCEPTION 'unsupported payroll allocation currency' USING ERRCODE = '23514';
  END IF;
  v_expected_payable := round(v_total_amount, v_decimals);
  IF NEW.payable::numeric IS DISTINCT FROM v_expected_payable THEN
    RAISE EXCEPTION 'allocation payable must equal rounded payout total_amount' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.guard_salon_payroll_allocation_insert() FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER salon_payroll_allocations_insert_guard_trg
BEFORE INSERT ON public.salon_payroll_allocations
FOR EACH ROW
EXECUTE FUNCTION public.guard_salon_payroll_allocation_insert();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.guard_salon_payroll_allocation_update()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (NEW.tenant_id, NEW.slip_id, NEW.payout_id, NEW.user_id, NEW.currency, NEW.approved_due, NEW.payable, NEW.difference, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.slip_id, OLD.payout_id, OLD.user_id, OLD.currency, OLD.approved_due, OLD.payable, OLD.difference, OLD.created_by, OLD.created_at)
  THEN
    RAISE EXCEPTION 'salon payroll allocation evidence and identity are immutable' USING ERRCODE = '23514';
  END IF;

  IF OLD.released_at IS NOT NULL OR OLD.released_by IS NOT NULL THEN
    IF (NEW.released_at, NEW.released_by) IS DISTINCT FROM (OLD.released_at, OLD.released_by) THEN
      RAISE EXCEPTION 'released salon payroll allocation is immutable' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF (NEW.released_at IS NULL) <> (NEW.released_by IS NULL) THEN
      RAISE EXCEPTION 'salon payroll allocation release fields must be paired' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.guard_salon_payroll_allocation_update() FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER salon_payroll_allocations_update_guard_trg
BEFORE UPDATE ON public.salon_payroll_allocations
FOR EACH ROW
EXECUTE FUNCTION public.guard_salon_payroll_allocation_update();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.guard_salon_payout_allocation_status()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status::text = 'paid'
     AND OLD.status::text IS DISTINCT FROM 'paid'
     AND NEW.origin::text = 'salon'
  THEN
    IF EXISTS (
      SELECT 1
      FROM public.salon_payroll_allocations AS spa
      WHERE spa.tenant_id = NEW.tenant_id
        AND spa.payout_id = NEW.id
        AND spa.released_at IS NULL
    ) THEN
      RAISE EXCEPTION 'salon payout cannot be paid while an active payroll allocation exists' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.guard_salon_payout_allocation_status() FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER commission_payouts_salon_alloc_status_guard_trg
BEFORE UPDATE OF status ON public.commission_payouts
FOR EACH ROW
EXECUTE FUNCTION public.guard_salon_payout_allocation_status();

-- Station 4.5 (docs/pospay/specs/salon-4-5-plan.md, section 2): the automatic
-- salon commission.
--
-- The file is a DRAFT and stays unnumbered: it lives in docs/pospay/specs/ and
-- is applied by hand on top of the journaled migrations, statement by
-- statement. The number is assigned by the PM after the deployment window of
-- section 2.1 is accepted, and the numbered migration carries the journal
-- entry and the snapshot.
--
-- The file holds the slices of section 2 that steps 1 and 3 of the plan
-- deliver:
--   - step 1: the scope of the lines a plan pays a commission on (decision A).
--   - step 3: the parent keys, the activation records, the accumulators of the
--     pooled month, the immutable entries, their isolation and their
--     privileges.
-- The source marks of section 2.2 (the epoch and the expected staff of an
-- invoice) arrive with the writer that stamps them (steps 5 and 6).
--
-- The lock timeout comes first: a busy table must fail fast instead of
-- blocking the whole migration. Every statement is rerun-safe.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
-- The scope of the lines of the head of a plan.
--
-- A body of station 4.4 carries no scope at all and stays valid: the absent
-- field means services, and the historical JSON is never rewritten. A body
-- that carries the field carries one of the three values of decision A; a
-- JSON null is not a value, and the ->> of a JSON null is SQL NULL, so the
-- explicit IS NOT NULL keeps it out.
--
-- The constraint is added NOT VALID and validated separately: the short DDL
-- commits first, and the existing rows are checked outside the transaction
-- that holds the lock (section 2.1).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sc_plan_lines_ck' AND conrelid = 'public.commission_plans'::regclass
  ) THEN
    ALTER TABLE public.commission_plans
      ADD CONSTRAINT sc_plan_lines_ck CHECK (
        NOT (plan ? 'commissionableLines')
        OR ((plan ->> 'commissionableLines') IS NOT NULL
            AND plan ->> 'commissionableLines' IN ('services','products','both'))
      ) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
-- The same scope on the frozen copy of a version: an assignment freezes the
-- normalized value, so a version written by station 4.5 always carries it,
-- and a version written by station 4.4 keeps its historical JSON.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sc_version_lines_ck' AND conrelid = 'public.commission_plan_versions'::regclass
  ) THEN
    ALTER TABLE public.commission_plan_versions
      ADD CONSTRAINT sc_version_lines_ck CHECK (
        NOT (plan ? 'commissionableLines')
        OR ((plan ->> 'commissionableLines') IS NOT NULL
            AND plan ->> 'commissionableLines' IN ('services','products','both'))
      ) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
-- The parent keys of the ledger (section 2.2).
--
-- A foreign key needs a unique key on the columns it points at. The keys of
-- station 4.3 and 4.4 cover (tenant_id, id); the ledger names the document of
-- a line, the catalog item of a line, the origin of a return line, the origin
-- of a return invoice, the staff member of a version and the service of an
-- override, so each of them gets the key it needs. They are built before the
-- tables that use them (section 2.1).
CREATE UNIQUE INDEX IF NOT EXISTS sc_line_document_uq
  ON public.sale_items (tenant_id, sale_id, id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS sc_return_line_origin_uq
  ON public.sale_items (tenant_id, id, original_sale_item_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS sc_line_item_uq
  ON public.sale_items (tenant_id, id, item_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS sc_return_sale_origin_uq
  ON public.sales (tenant_id, id, return_against);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS sc_version_staff_uq
  ON public.commission_plan_versions (tenant_id, user_id, id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS sc_override_staff_item_uq
  ON public.commission_service_overrides (tenant_id, user_id, service_id, id);
--> statement-breakpoint
-- The activation record of a company (section 2.2): the pool calendar of the
-- shared month is fixed once, at the activation fence, and never changes.
--
-- A nonempty zone is only a storage check: the trusted activation operation
-- validates the persisted tenant timezone as an IANA zone, and the writer of
-- the invoice refuses a company that has no record.
CREATE TABLE IF NOT EXISTS public.salon_commission_activations (
  tenant_id uuid NOT NULL,
  epoch smallint NOT NULL,
  activated_at timestamptz NOT NULL,
  writer_version text NOT NULL,
  pool_zone text NOT NULL,
  CONSTRAINT salon_commission_activations_pkey PRIMARY KEY (tenant_id),
  CONSTRAINT salon_commission_activations_tenant_id_tenants_id_fk
    FOREIGN KEY (tenant_id) REFERENCES public.tenants(id),
  CONSTRAINT salon_commission_activations_epoch_check CHECK (epoch = 1),
  CONSTRAINT salon_commission_activations_writer_version_check CHECK (length(writer_version) > 0),
  CONSTRAINT salon_commission_activations_pool_zone_check CHECK (length(pool_zone) > 0)
);
--> statement-breakpoint
-- The accumulator of one pooled month (section 2.3): the qualifying amount
-- and the number of sessions of one person, in one currency, in one month of
-- the pool calendar. The month is a first-of-month civil date.
--
-- A balance starts at zero under G1 and is only ever advanced by the entries
-- of the ledger: the key of the period is the key every entry points at, so a
-- line can never be priced against a month that does not exist.
CREATE TABLE IF NOT EXISTS public.salon_commission_periods (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  currency varchar(3) NOT NULL,
  tier_month date NOT NULL,
  qualifying_amount numeric(30,3) NOT NULL DEFAULT 0,
  sessions bigint NOT NULL DEFAULT 0,
  last_seq bigint NOT NULL DEFAULT 0,
  CONSTRAINT salon_commission_periods_pkey PRIMARY KEY (tenant_id, user_id, currency, tier_month),
  CONSTRAINT salon_commission_periods_tenant_id_tenants_id_fk
    FOREIGN KEY (tenant_id) REFERENCES public.tenants(id),
  CONSTRAINT salon_commission_periods_user_fk
    FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id),
  CONSTRAINT salon_commission_periods_currency_check CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT salon_commission_periods_tier_month_check CHECK (extract(day FROM tier_month) = 1),
  CONSTRAINT salon_commission_periods_qualifying_amount_check
    CHECK (qualifying_amount >= 0 AND qualifying_amount < 'Infinity'::numeric),
  CONSTRAINT salon_commission_periods_sessions_check CHECK (sessions >= 0),
  CONSTRAINT salon_commission_periods_last_seq_check CHECK (last_seq >= 0)
);
--> statement-breakpoint
-- The immutable ledger (section 2.3): one row per performer and per event.
--
-- An earn names the line it comes from, the month it advances (progress_month)
-- and the month it is reported in (statement_month). A reversal names its
-- parent earn, and the key of the parent binds the performer, the source
-- line, the currency, the pool month, the share and both zones to it, so a
-- clawback can never be attributed to another person, another month or
-- another calendar.
--
-- The generated columns carry the constants of the key of the parent:
-- parent_kind is always 'earn', so a reversal can only point at an earn, and
-- return_sale_id / return_line_id are the event of a return, so the origin
-- keys of a return are checked by the database.
CREATE TABLE IF NOT EXISTS public.salon_commission_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  kind text NOT NULL,
  user_id uuid NOT NULL,
  currency varchar(3) NOT NULL,
  source_tier_month date NOT NULL,
  progress_month date NOT NULL,
  statement_month date NOT NULL,
  seq bigint NOT NULL,

  event_sale_id uuid NOT NULL,
  event_line_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  source_sale_id uuid NOT NULL,
  source_line_id uuid NOT NULL,
  earning_branch_id uuid NOT NULL,
  item_id uuid NOT NULL,
  parent_id uuid,
  parent_kind text GENERATED ALWAYS AS ('earn'::text) STORED NOT NULL,
  return_sale_id uuid GENERATED ALWAYS AS
    (CASE WHEN kind = 'return' THEN event_sale_id END) STORED,
  return_line_id uuid GENERATED ALWAYS AS
    (CASE WHEN kind = 'return' THEN event_line_id END) STORED,

  posted_at timestamptz NOT NULL,
  posting_zone text NOT NULL,
  pool_zone text NOT NULL,
  business_date date NOT NULL,
  line_ordinal integer NOT NULL,
  share_bps integer NOT NULL,
  quantity_delta numeric(12,3) NOT NULL,
  base_delta numeric(14,3) NOT NULL,
  session_delta smallint NOT NULL,
  commission_amount numeric(14,3) NOT NULL,

  rule_kind text,
  version_id uuid,
  override_id uuid,
  pre_tax_line_net numeric(14,3),
  allocated_discount numeric(14,3),
  pricing_snapshot jsonb,

  CONSTRAINT salon_commission_entries_tenant_id_tenants_id_fk
    FOREIGN KEY (tenant_id) REFERENCES public.tenants(id),
  CONSTRAINT sc_entry_period_fk
    FOREIGN KEY (tenant_id, user_id, currency, progress_month)
    REFERENCES public.salon_commission_periods (tenant_id, user_id, currency, tier_month),
  CONSTRAINT sc_entry_event_sale_fk
    FOREIGN KEY (tenant_id, branch_id, event_sale_id)
    REFERENCES public.sales (tenant_id, branch_id, id),
  CONSTRAINT sc_entry_source_sale_fk
    FOREIGN KEY (tenant_id, earning_branch_id, source_sale_id)
    REFERENCES public.sales (tenant_id, branch_id, id),
  CONSTRAINT sc_entry_event_line_fk
    FOREIGN KEY (tenant_id, event_sale_id, event_line_id)
    REFERENCES public.sale_items (tenant_id, sale_id, id),
  CONSTRAINT sc_entry_source_line_fk
    FOREIGN KEY (tenant_id, source_sale_id, source_line_id)
    REFERENCES public.sale_items (tenant_id, sale_id, id),
  CONSTRAINT sc_entry_source_item_fk
    FOREIGN KEY (tenant_id, source_line_id, item_id)
    REFERENCES public.sale_items (tenant_id, id, item_id),
  CONSTRAINT sc_entry_performer_fk
    FOREIGN KEY (tenant_id, source_line_id, user_id)
    REFERENCES public.sale_item_performers (tenant_id, sale_item_id, user_id),
  CONSTRAINT sc_entry_return_sale_fk
    FOREIGN KEY (tenant_id, return_sale_id, source_sale_id)
    REFERENCES public.sales (tenant_id, id, return_against),
  CONSTRAINT sc_entry_return_line_fk
    FOREIGN KEY (tenant_id, return_line_id, source_line_id)
    REFERENCES public.sale_items (tenant_id, id, original_sale_item_id),
  CONSTRAINT sc_entry_version_fk
    FOREIGN KEY (tenant_id, user_id, version_id)
    REFERENCES public.commission_plan_versions (tenant_id, user_id, id),
  CONSTRAINT sc_entry_override_fk
    FOREIGN KEY (tenant_id, user_id, item_id, override_id)
    REFERENCES public.commission_service_overrides (tenant_id, user_id, service_id, id),

  CONSTRAINT sc_entry_seq_key UNIQUE (tenant_id, user_id, currency, progress_month, seq),
  CONSTRAINT sc_entry_parent_key UNIQUE (tenant_id, id, kind, user_id, source_line_id,
    currency, source_tier_month, share_bps, posting_zone, pool_zone),
  CONSTRAINT sc_entry_parent_fk
    FOREIGN KEY (tenant_id, parent_id, parent_kind, user_id, source_line_id,
                 currency, source_tier_month, share_bps, posting_zone, pool_zone)
    REFERENCES public.salon_commission_entries
      (tenant_id, id, kind, user_id, source_line_id, currency,
       source_tier_month, share_bps, posting_zone, pool_zone),

  CONSTRAINT sc_entry_kind_check CHECK (kind IN ('earn','return','void')),
  CONSTRAINT sc_entry_source_month_check CHECK (extract(day FROM source_tier_month) = 1),
  CONSTRAINT sc_entry_progress_month_day_check CHECK (extract(day FROM progress_month) = 1),
  CONSTRAINT sc_entry_statement_month_check CHECK (extract(day FROM statement_month) = 1),
  CONSTRAINT sc_entry_seq_check CHECK (seq > 0),
  CONSTRAINT sc_entry_posting_zone_check CHECK (length(posting_zone) > 0),
  CONSTRAINT sc_entry_pool_zone_check CHECK (length(pool_zone) > 0),
  CONSTRAINT sc_entry_line_ordinal_check CHECK (line_ordinal >= 0),
  CONSTRAINT sc_entry_share_bps_check CHECK (share_bps BETWEEN 1 AND 10000),
  CONSTRAINT sc_entry_session_delta_check CHECK (session_delta BETWEEN -1 AND 1),
  CONSTRAINT sc_entry_business_date_check
    CHECK (business_date = (posted_at AT TIME ZONE posting_zone)::date),
  CONSTRAINT sc_entry_statement_month_value_check
    CHECK (statement_month = date_trunc('month', business_date::timestamp)::date),
  CONSTRAINT sc_entry_progress_month_check CHECK (progress_month = source_tier_month),
  CONSTRAINT sc_entry_finite_check CHECK (quantity_delta < 'Infinity'::numeric
     AND base_delta < 'Infinity'::numeric
     AND commission_amount < 'Infinity'::numeric),
  CONSTRAINT sc_entry_shape_check CHECK (
    (kind = 'earn' AND parent_id IS NULL
      AND event_sale_id = source_sale_id AND event_line_id = source_line_id
      AND branch_id = earning_branch_id
      AND source_tier_month =
          date_trunc('month', posted_at AT TIME ZONE pool_zone)::date
      AND quantity_delta > 0 AND base_delta >= 0
      AND commission_amount >= 0 AND session_delta = 1)
    OR
    (kind IN ('return','void') AND parent_id IS NOT NULL
      AND quantity_delta < 0 AND base_delta <= 0
      AND commission_amount <= 0 AND session_delta IN (-1,0))
  ),
  CONSTRAINT sc_entry_void_check CHECK (kind <> 'void' OR
    (event_sale_id = source_sale_id AND event_line_id = source_line_id
     AND branch_id = earning_branch_id AND session_delta = -1)),
  CONSTRAINT sc_entry_pricing_check CHECK (
    (kind = 'earn'
      AND rule_kind IS NOT NULL AND rule_kind IN ('FOLLOW_PLAN','ZERO','PCT','FIXED')
      AND (rule_kind <> 'FOLLOW_PLAN' OR version_id IS NOT NULL)
      AND (rule_kind = 'FOLLOW_PLAN' OR override_id IS NOT NULL)
      AND pre_tax_line_net IS NOT NULL AND pre_tax_line_net >= 0
      AND pre_tax_line_net < 'Infinity'::numeric
      AND allocated_discount IS NOT NULL
      AND allocated_discount BETWEEN 0 AND pre_tax_line_net
      AND base_delta <= pre_tax_line_net - allocated_discount
      AND pricing_snapshot IS NOT NULL AND jsonb_typeof(pricing_snapshot) = 'object')
    OR
    (kind <> 'earn' AND rule_kind IS NULL AND version_id IS NULL AND override_id IS NULL
      AND pre_tax_line_net IS NULL AND allocated_discount IS NULL
      AND pricing_snapshot IS NULL)
  )
);
--> statement-breakpoint
-- One earn per source line and per person: a second writer that replays the
-- same sale finds the row and writes nothing.
CREATE UNIQUE INDEX IF NOT EXISTS sc_earn_once ON public.salon_commission_entries
  (tenant_id, source_line_id, user_id) WHERE kind = 'earn';
--> statement-breakpoint
-- One reversal per return line and per parent earn: a second line of the same
-- request cannot reverse the same earn twice.
CREATE UNIQUE INDEX IF NOT EXISTS sc_return_once ON public.salon_commission_entries
  (tenant_id, event_line_id, parent_id) WHERE kind = 'return';
--> statement-breakpoint
-- One void per parent earn: a void is the complete reversal of an earn.
CREATE UNIQUE INDEX IF NOT EXISTS sc_void_once ON public.salon_commission_entries
  (tenant_id, parent_id) WHERE kind = 'void';
--> statement-breakpoint
-- The history of a parent: the bounded read of section 1.6 reads the
-- reversals of the verified earns of one locked sale.
CREATE INDEX IF NOT EXISTS sc_by_parent ON public.salon_commission_entries
  (tenant_id, parent_id) WHERE parent_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sc_by_source ON public.salon_commission_entries (tenant_id, source_sale_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sc_by_event ON public.salon_commission_entries (tenant_id, event_sale_id);
--> statement-breakpoint
-- The read of station 4.6: the signed commission of a person, per currency and
-- per statement month, in posting order.
CREATE INDEX IF NOT EXISTS sc_statement ON public.salon_commission_entries
  (tenant_id, user_id, currency, statement_month, posted_at, id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sc_event_branch ON public.salon_commission_entries
  (tenant_id, branch_id, business_date);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sc_earning_branch ON public.salon_commission_entries
  (tenant_id, earning_branch_id, business_date);
--> statement-breakpoint
-- The three tables are tenant data: the tenant session reads and writes its
-- own rows only (section 2.4).
ALTER TABLE public.salon_commission_entries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.salon_commission_entries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.salon_commission_periods ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.salon_commission_periods FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.salon_commission_activations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.salon_commission_activations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON public.salon_commission_entries;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.salon_commission_entries
  FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON public.salon_commission_periods;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.salon_commission_periods
  FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- The activation record is read by the ordinary checkout and written by the
-- trusted cutover and provisioning operations only.
DROP POLICY IF EXISTS tenant_isolation_policy ON public.salon_commission_activations;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.salon_commission_activations
  FOR SELECT TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- Ordinary ledger visibility needs both branches of the row: the branch the
-- event was posted in and the branch the work was earned in.
DROP POLICY IF EXISTS branch_scope_policy ON public.salon_commission_entries;
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.salon_commission_entries
  AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR
    (branch_id = ANY(pospay_branch_scope_ids())
     AND earning_branch_id = ANY(pospay_branch_scope_ids())))
  WITH CHECK (pospay_branch_scope_all() OR
    (branch_id = ANY(pospay_branch_scope_ids())
     AND earning_branch_id = ANY(pospay_branch_scope_ids())));
--> statement-breakpoint
-- 0073 grants the default SELECT/INSERT/UPDATE/DELETE on every future table;
-- the ledger takes the privileges it needs and nothing more. An entry is
-- inserted and read, never updated and never deleted by a tenant session; a
-- period advances its three balances only; an activation record is read only.
REVOKE ALL ON public.salon_commission_entries, public.salon_commission_periods,
  public.salon_commission_activations FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.salon_commission_entries TO app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.salon_commission_periods TO app_user;
--> statement-breakpoint
GRANT UPDATE (qualifying_amount, sessions, last_seq)
  ON public.salon_commission_periods TO app_user;
--> statement-breakpoint
GRANT SELECT ON public.salon_commission_activations TO app_user;
--> statement-breakpoint
-- The ledger is immutable: an entry is appended, never edited.
--
-- UPDATE is refused for every role, the privileged login included: a correction
-- is a linked return and a new sale, never a rewritten row.
--
-- DELETE is refused for the tenant role (which holds no DELETE privilege
-- either) and stays open to the login role that bypasses RLS: the controlled
-- tenant erasure removes the entries of a company together, before the periods
-- and the activation record they point at.
--
-- The function runs as the caller (SECURITY INVOKER) with a pinned
-- search_path, and it does not depend on the role that owns it.
CREATE OR REPLACE FUNCTION public.pospay_salon_commission_entries_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $func$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A salon commission entry is immutable: the ledger is append only (id %)', OLD.id
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = current_user AND (rolsuper OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'A salon commission entry is immutable: only the tenant erasure removes a row (id %)', OLD.id
      USING ERRCODE = '42501';
  END IF;

  RETURN OLD;
END;
$func$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'salon_commission_entries_immutable_trigger'
      AND tgrelid = 'public.salon_commission_entries'::regclass
  ) THEN
    CREATE TRIGGER salon_commission_entries_immutable_trigger
      BEFORE UPDATE OR DELETE ON public.salon_commission_entries
      FOR EACH ROW EXECUTE FUNCTION public.pospay_salon_commission_entries_immutable();
  END IF;
END $$;
--> statement-breakpoint
-- A trigger function needs no EXECUTE privilege to fire: the privilege is
-- taken from PUBLIC and from the tenant role (the same rule as the other
-- privileged functions of 0138), so no tenant session can call the function
-- by itself.
REVOKE EXECUTE ON FUNCTION public.pospay_salon_commission_entries_immutable() FROM PUBLIC, app_user;
--> statement-breakpoint
-- The post-lock guard of a rule mutation (section 1.2, items 6 and 7).
--
-- A rule that is in effect is history: a period that was computed with it must
-- not change under the reader. 0153 compared the effective date of the row
-- with CURRENT_DATE, the date of the START of the transaction, so a mutation
-- that waited for its locks across midnight edited a rule that was already in
-- effect. The decision now reads the instant of the operation, sampled after
-- the locks, and the same decision answers the route and the trigger.
--
-- The rehearsal role exists for the tests of this repository only. It is
-- granted to nobody: a superuser is a member of every role, so the rehearsal
-- clock can be moved by the migration owner and by no tenant session. A
-- session that is not a member and tries to move the clock is refused, which
-- keeps a caller-supplied guard timestamp impossible.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pospay_guard_clock_rehearsal') THEN
    CREATE ROLE pospay_guard_clock_rehearsal NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
-- The instant of the guard: the database clock, sampled in the statement that
-- runs after the locks are held.
--
-- The function runs as the caller (SECURITY INVOKER) on purpose: the rehearsal
-- clock is honoured only for a session that is a member of the rehearsal role,
-- and the membership has to be read from the real current user.
CREATE OR REPLACE FUNCTION public.pospay_salon_rule_guard_instant()
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $func$
DECLARE
  rehearsal text;
BEGIN
  rehearsal := current_setting('pospay.salon_guard_clock', true);
  IF rehearsal IS NULL OR rehearsal = '' THEN
    RETURN clock_timestamp();
  END IF;

  IF NOT pg_has_role(current_user, 'pospay_guard_clock_rehearsal', 'MEMBER') THEN
    RAISE EXCEPTION 'A session cannot move the clock of the rule guard'
      USING ERRCODE = '42501';
  END IF;

  RETURN rehearsal::timestamptz;
END;
$func$;
--> statement-breakpoint
-- Whether a rule is in effect at an instant: its effective date is on or
-- before the local date of the instant in ANY salon branch of the company, the
-- branch zone falling back to the zone of the company; a company without a
-- salon branch uses the date of the company.
--
-- The function is SECURITY DEFINER because the decision has to see every salon
-- branch of the company, whatever the branch scope of the caller is. Its owner
-- is the role that applies this file, which must bypass RLS.
CREATE OR REPLACE FUNCTION public.pospay_salon_rule_in_effect(
  rule_tenant_id uuid,
  rule_effective_from date,
  guard_instant timestamptz
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $func$
  SELECT COALESCE(
    (SELECT bool_or(rule_effective_from
              <= (guard_instant AT TIME ZONE COALESCE(NULLIF(b.timezone, ''), t.timezone))::date)
       FROM public.branches b
       JOIN public.activities a
         ON a.tenant_id = b.tenant_id AND a.id = b.activity_id
       CROSS JOIN (SELECT timezone FROM public.tenants WHERE id = rule_tenant_id) t
      WHERE b.tenant_id = rule_tenant_id AND a.business_type = 'salon'),
    rule_effective_from
      <= (guard_instant AT TIME ZONE (SELECT timezone FROM public.tenants WHERE id = rule_tenant_id))::date
  );
$func$;
--> statement-breakpoint
-- Whether a posted earning was priced with a rule. A posted reference protects
-- its rule through later calendar changes: the ledger names the version and the
-- override that priced an earn, and neither may be edited afterwards.
--
-- SECURITY DEFINER for the same reason as the decision above: the reference has
-- to be visible whatever the branch scope of the caller is.
CREATE OR REPLACE FUNCTION public.pospay_salon_rule_posted(
  rule_tenant_id uuid,
  rule_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $func$
  SELECT EXISTS (
    SELECT 1 FROM public.salon_commission_entries e
     WHERE e.tenant_id = rule_tenant_id
       AND (e.version_id = rule_id OR e.override_id = rule_id)
  );
$func$;
--> statement-breakpoint
-- The guard of 0153, reading the post-lock instant instead of CURRENT_DATE.
--
-- The trigger stays UPDATE only: the controlled tenant erasure removes the
-- rules of a company together, and a DELETE guard would break it. The refusal
-- keeps the code and the message of 0153 so the API and the screens read the
-- same answer as before.
CREATE OR REPLACE FUNCTION public.pospay_commission_rules_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $func$
DECLARE
  guard_instant timestamptz;
BEGIN
  guard_instant := public.pospay_salon_rule_guard_instant();

  IF public.pospay_salon_rule_in_effect(OLD.tenant_id, OLD.effective_from, guard_instant) THEN
    RAISE EXCEPTION 'A commission rule that is in effect cannot be edited (effective_from %)', OLD.effective_from
      USING ERRCODE = '23514';
  END IF;

  IF public.pospay_salon_rule_posted(OLD.tenant_id, OLD.id) THEN
    RAISE EXCEPTION 'A commission rule a posted earning was priced with cannot be edited (id %)', OLD.id
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$func$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_commission_rules_immutable() FROM PUBLIC, app_user;
--> statement-breakpoint
-- The two decisions are read by the trigger (as the caller) and by the guarded
-- delete of the route, so the tenant role needs to execute them; they only read
-- the zones of the branches and the references of the ledger.
REVOKE EXECUTE ON FUNCTION public.pospay_salon_rule_guard_instant() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pospay_salon_rule_guard_instant() TO app_user;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_salon_rule_in_effect(uuid, date, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pospay_salon_rule_in_effect(uuid, date, timestamptz) TO app_user;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_salon_rule_posted(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pospay_salon_rule_posted(uuid, uuid) TO app_user;


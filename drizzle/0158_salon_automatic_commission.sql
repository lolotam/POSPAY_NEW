-- Station 4.5 (docs/pospay/specs/salon-4-5-plan.md, section 2): the automatic
-- salon commission.
--
-- The file is the numbered migration 0158: drizzle-kit migrate applies it with
-- the journaled migrations, inside the ONE transaction it opens for the
-- pending files (production migrates on start, and no SQL of this station is
-- applied by hand). Everything below therefore runs inside that single
-- transaction, so the file carries no BEGIN, no COMMIT, no SET LOCAL and no
-- session-level lock_timeout of its own.
--
-- The file holds the slices of section 2 that steps 1 and 3 of the plan
-- deliver:
--   - step 1: the scope of the lines a plan pays a commission on (decision A).
--   - step 3: the parent keys, the activation records, the accumulators of the
--     pooled month, the immutable entries, their isolation and their
--     privileges.
--   - step 5: the source marks of section 2.2 (the epoch, the writer and the
--     classified ownership of an invoice, the expected staff of a line), the
--     live classifier of an invoice, the immutability of the marks and the
--     completeness check of the earnings against the mark of their line.
--
-- The CHECK constraints on the existing tables are added NOT VALID and
-- validated at the end of this file, inside that same transaction: ADD
-- CONSTRAINT ... NOT VALID followed by VALIDATE CONSTRAINT in one transaction
-- is accepted by PostgreSQL, and the file stays one atomic unit.
--
-- Every statement is rerun-safe: a second run creates nothing twice and fails
-- on nothing.
--
-- The six CREATE UNIQUE INDEX statements below build on sales and sale_items,
-- the two hottest tables of the product, and are not CONCURRENT: CREATE INDEX
-- CONCURRENTLY cannot run inside a transaction, so each of them takes a SHARE
-- lock for the length of its build, inside the transaction of the migration.
-- The scope of the lines of the head of a plan.
--
-- A body of station 4.4 carries no scope at all and stays valid: the absent
-- field means services, and the historical JSON is never rewritten. A body
-- that carries the field carries one of the three values of decision A; a
-- JSON null is not a value, and the ->> of a JSON null is SQL NULL, so the
-- explicit IS NOT NULL keeps it out.
--
-- The constraint is added NOT VALID and validated at the end of this file,
-- inside the transaction of the migration (section 2.1).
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
-- Branch and activity configuration uses tenant scope. The caller can read it
-- without bypassing RLS. Bind the tenant-role call to its current tenant.
--
-- The decision fails closed: a session that carries a tenant and asks about
-- the rules of ANOTHER company is refused, never answered NULL. The binding
-- reads the tenant of the session instead of the name of a role, so a
-- deployment that names its tenant role differently keeps the protection.
CREATE OR REPLACE FUNCTION public.pospay_salon_rule_in_effect(
  rule_tenant_id uuid,
  rule_effective_from date,
  guard_instant timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $func$
DECLARE
  session_tenant uuid;
BEGIN
  session_tenant := nullif(current_setting('app.tenant_id', true), '')::uuid;

  IF session_tenant IS NOT NULL AND rule_tenant_id IS DISTINCT FROM session_tenant THEN
    RAISE EXCEPTION 'A session cannot ask about the commission rules of another company'
      USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE(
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
END;
$func$;
--> statement-breakpoint
-- Whether a posted earning was priced with a rule. A posted reference protects
-- its rule through later calendar changes: the ledger names the version and the
-- override that priced an earn, and neither may be edited afterwards.
--
-- The posted reference can be in another branch. This decision bypasses branch
-- RLS and keeps the tenant boundary of the calling transaction.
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
       AND e.tenant_id = COALESCE(
         nullif(current_setting('app.tenant_id', true), '')::uuid,
         CASE WHEN current_setting('role', true) = 'none' AND EXISTS (
           SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user AND (rolsuper OR rolbypassrls)
         )
           THEN rule_tenant_id END
       )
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
-- The invoker trigger needs all three helpers. The guarded delete also calls
-- the invoker calendar decision. Only the posted-reference check needs to
-- bypass branch RLS.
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
--> statement-breakpoint
-- The same decision guards a DELETE (section 1.2, item 7: cover direct
-- ordinary DML, or revoke it).
--
-- 0153 grants DELETE on the three rule tables to the tenant role, and the
-- UPDATE trigger of 0153 does not fire on a delete, so a direct DELETE used to
-- remove a rule that is in effect and that no posted earning references yet.
-- The controlled tenant erasure still removes the rules of a company: it runs
-- as the login role that bypasses RLS, and that role is let through.
CREATE OR REPLACE FUNCTION public.pospay_commission_rules_delete_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $func$
DECLARE
  guard_instant timestamptz;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = current_user AND (rolsuper OR rolbypassrls)
  ) THEN
    RETURN OLD;
  END IF;

  guard_instant := public.pospay_salon_rule_guard_instant();

  IF public.pospay_salon_rule_in_effect(OLD.tenant_id, OLD.effective_from, guard_instant) THEN
    RAISE EXCEPTION 'A commission rule that is in effect cannot be deleted (effective_from %)', OLD.effective_from
      USING ERRCODE = '23514';
  END IF;

  IF public.pospay_salon_rule_posted(OLD.tenant_id, OLD.id) THEN
    RAISE EXCEPTION 'A commission rule a posted earning was priced with cannot be deleted (id %)', OLD.id
      USING ERRCODE = '23514';
  END IF;

  RETURN OLD;
END;
$func$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'commission_plan_versions_delete_guard_trigger'
      AND tgrelid = 'public.commission_plan_versions'::regclass
  ) THEN
    CREATE TRIGGER commission_plan_versions_delete_guard_trigger
      BEFORE DELETE ON public.commission_plan_versions
      FOR EACH ROW EXECUTE FUNCTION public.pospay_commission_rules_delete_guard();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'commission_service_overrides_delete_guard_trigger'
      AND tgrelid = 'public.commission_service_overrides'::regclass
  ) THEN
    CREATE TRIGGER commission_service_overrides_delete_guard_trigger
      BEFORE DELETE ON public.commission_service_overrides
      FOR EACH ROW EXECUTE FUNCTION public.pospay_commission_rules_delete_guard();
  END IF;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_commission_rules_delete_guard() FROM PUBLIC, app_user;
--> statement-breakpoint
-- The source marks of an invoice (section 2.2): the epoch of the fence, the
-- writer that inserted the invoice and the classified ownership of its
-- commission.
--
-- Epoch 0 is the historical side of the fence: an invoice that was written
-- before the station went live keeps its null ownership and is never claimed by
-- it. Epoch 1 is the live side: every invoice carries the writer that wrote it
-- and the owner of its commission.
ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS salon_posting_epoch smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS salon_posting_writer text,
  ADD COLUMN IF NOT EXISTS salon_commission_owner text;
--> statement-breakpoint
-- The marks of a line (section 2.2): how many people the line was expected to
-- earn for, and who they were with their original share.
--
-- A line of an invoice the salon commission owns carries a mark; a line of any
-- other invoice carries none. The mark is written by the writer that posts the
-- earnings, so the completeness check of the database can compare the two.
ALTER TABLE public.sale_items
  ADD COLUMN IF NOT EXISTS salon_commission_expected_count smallint,
  ADD COLUMN IF NOT EXISTS salon_commission_expected_staff jsonb;
--> statement-breakpoint
-- The epoch and the ownership of an invoice agree with each other.
--
-- The constraint is added NOT VALID and validated in the same transaction,
-- like the checks of step 1 (section 2.1).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sc_sale_epoch_ck' AND conrelid = 'public.sales'::regclass
  ) THEN
    ALTER TABLE public.sales
      ADD CONSTRAINT sc_sale_epoch_ck CHECK (
        (salon_posting_epoch = 0 AND salon_posting_writer IS NULL
         AND salon_commission_owner IS NULL)
        OR
        (salon_posting_epoch = 1
         AND salon_posting_writer IS NOT NULL
         AND salon_commission_owner IS NOT NULL
         AND salon_commission_owner IN ('salon_v1', 'legacy', 'outside'))
      ) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
-- The mark of a line agrees with its own shape: the staff is an array whose
-- length is the count, and the count stays inside the roster of a line (0 to
-- 10 performers).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sc_line_expectation_ck' AND conrelid = 'public.sale_items'::regclass
  ) THEN
    ALTER TABLE public.sale_items
      ADD CONSTRAINT sc_line_expectation_ck CHECK (
        (salon_commission_expected_count IS NULL
         AND salon_commission_expected_staff IS NULL)
        OR
        (salon_commission_expected_count IS NOT NULL
         AND salon_commission_expected_count BETWEEN 0 AND 10
         AND salon_commission_expected_staff IS NOT NULL
         AND CASE WHEN jsonb_typeof(salon_commission_expected_staff) = 'array'
                  THEN jsonb_array_length(salon_commission_expected_staff)
                         = salon_commission_expected_count
                  ELSE false END)
      ) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
-- The constraints above were added NOT VALID and are validated here, inside
-- the transaction of the migration: ADD CONSTRAINT ... NOT VALID followed by
-- VALIDATE CONSTRAINT in one transaction is accepted by PostgreSQL (section
-- 2.1). VALIDATE CONSTRAINT takes a SHARE UPDATE EXCLUSIVE lock, which
-- blocks neither the reads nor the writes of the product.
ALTER TABLE public.commission_plans VALIDATE CONSTRAINT sc_plan_lines_ck;
--> statement-breakpoint
ALTER TABLE public.commission_plan_versions VALIDATE CONSTRAINT sc_version_lines_ck;
--> statement-breakpoint
ALTER TABLE public.sales VALIDATE CONSTRAINT sc_sale_epoch_ck;
--> statement-breakpoint
ALTER TABLE public.sale_items VALIDATE CONSTRAINT sc_line_expectation_ck;
--> statement-breakpoint
-- The read of the ownership guard: the invoices of a company on one side of the
-- fence, and the invoices a work order was invoiced with.
CREATE INDEX IF NOT EXISTS sc_sale_owner_idx
  ON public.sales (tenant_id, salon_posting_epoch, salon_commission_owner);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sc_sale_work_order_idx
  ON public.sales (tenant_id, work_order_id) WHERE work_order_id IS NOT NULL;
--> statement-breakpoint
-- The live classifier of an invoice (section 1.8 and section 2.4, item 3).
--
-- A company that carries an activation record is on the live side: every
-- invoice it inserts carries epoch 1, one of the six known writers and a
-- classified owner. A writer that omits the protocol, and a stale binary that
-- never learned it, are both refused here, whatever the application says.
--
-- A company without an activation record is on the historical side: it may not
-- claim the live epoch, so a tenant-creation race lands wholly on one side.
--
-- The function reads the activation record of the company as the caller: the
-- record is readable by its own tenant and by nobody else.
CREATE OR REPLACE FUNCTION public.pospay_salon_invoice_writer_check()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $func$
DECLARE
  live boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.salon_commission_activations a
     WHERE a.tenant_id = NEW.tenant_id
  ) INTO live;

  IF live THEN
    IF NEW.salon_posting_epoch <> 1 THEN
      RAISE EXCEPTION 'A company on the live side stamps every invoice with epoch 1 (invoice %)', NEW.invoice_no
        USING ERRCODE = '23514';
    END IF;

    IF NEW.salon_posting_writer IS NULL
       OR NEW.salon_posting_writer NOT IN ('pos', 'work_order_invoice', 'layaway_completion',
                                           'sales_order_invoice', 'restaurant_order', 'vehicle_sale') THEN
      RAISE EXCEPTION 'An invoice of a company on the live side names no known writer (invoice %, writer %)',
        NEW.invoice_no, NEW.salon_posting_writer
        USING ERRCODE = '23514';
    END IF;

    IF NEW.salon_commission_owner IS NULL
       OR NEW.salon_commission_owner NOT IN ('salon_v1', 'legacy', 'outside') THEN
      RAISE EXCEPTION 'An invoice of a company on the live side names no classified owner (invoice %, owner %)',
        NEW.invoice_no, NEW.salon_commission_owner
        USING ERRCODE = '23514';
    END IF;
  ELSE
    IF NEW.salon_posting_epoch <> 0
       OR NEW.salon_posting_writer IS NOT NULL
       OR NEW.salon_commission_owner IS NOT NULL THEN
      RAISE EXCEPTION 'A company without an activation record cannot claim the live epoch (invoice %)', NEW.invoice_no
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$func$;
--> statement-breakpoint
-- The trigger that enables this classifier is NOT created here: it is created
-- by the cutover at the end of this file, in the same transaction that
-- provisions the activation records, so the fence cannot be switched on while
-- a company that needs it is left without one.
REVOKE EXECUTE ON FUNCTION public.pospay_salon_invoice_writer_check() FROM PUBLIC, app_user;
--> statement-breakpoint
-- The marks of an invoice and of a line are immutable once they are written
-- (section 2.2: protect ownership, epoch and finalized expectations from
-- ordinary edits).
--
-- The first mark of a line is written by the writer that posts its earnings,
-- inside the transaction that inserted the line, so a line that carries no mark
-- yet may still receive one. A mark that exists is never changed.
CREATE OR REPLACE FUNCTION public.pospay_salon_invoice_marks_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $func$
BEGIN
  IF TG_TABLE_NAME = 'sales' THEN
    IF NEW.salon_posting_epoch IS DISTINCT FROM OLD.salon_posting_epoch
       OR NEW.salon_posting_writer IS DISTINCT FROM OLD.salon_posting_writer
       OR NEW.salon_commission_owner IS DISTINCT FROM OLD.salon_commission_owner THEN
      RAISE EXCEPTION 'The epoch, the writer and the owner of an invoice are immutable (invoice %)', OLD.id
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.salon_commission_expected_count IS NOT NULL
     AND (NEW.salon_commission_expected_count IS DISTINCT FROM OLD.salon_commission_expected_count
          OR NEW.salon_commission_expected_staff IS DISTINCT FROM OLD.salon_commission_expected_staff) THEN
    RAISE EXCEPTION 'The expected staff of a line is immutable once it is marked (line %)', OLD.id
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$func$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'salon_invoice_marks_immutable_trigger'
      AND tgrelid = 'public.sales'::regclass
  ) THEN
    CREATE TRIGGER salon_invoice_marks_immutable_trigger
      BEFORE UPDATE ON public.sales
      FOR EACH ROW EXECUTE FUNCTION public.pospay_salon_invoice_marks_immutable();
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'salon_line_marks_immutable_trigger'
      AND tgrelid = 'public.sale_items'::regclass
  ) THEN
    CREATE TRIGGER salon_line_marks_immutable_trigger
      BEFORE UPDATE ON public.sale_items
      FOR EACH ROW EXECUTE FUNCTION public.pospay_salon_invoice_marks_immutable();
  END IF;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_salon_invoice_marks_immutable() FROM PUBLIC, app_user;
--> statement-breakpoint
-- The completeness of the earnings of a line against its mark (section 1.8 and
-- section 2.2).
--
-- Every line of an invoice the salon commission owns carries the staff it was
-- expected to earn for. The check is deferred to the end of the transaction,
-- so the line, its performers and its earnings keep their normal order and the
-- check reads the final state: a missing mark, an incomplete set and an
-- earning for a person the line does not expect all abort the transaction.
--
-- A checked expected count of zero is valid: a line nobody was assigned earns
-- nothing and carries an empty array.
CREATE OR REPLACE FUNCTION public.pospay_salon_line_expectation_check()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $func$
DECLARE
  line_id uuid;
  line_tenant uuid;
  line_sale uuid;
  line_count smallint;
  line_staff jsonb;
  line_owner text;
  line_is_return boolean;
  posted_count integer;
BEGIN
  IF TG_TABLE_NAME = 'sale_items' THEN
    line_id := NEW.id;
  ELSE
    line_id := NEW.source_line_id;
  END IF;

  SELECT si.tenant_id, si.sale_id, si.salon_commission_expected_count, si.salon_commission_expected_staff
    INTO line_tenant, line_sale, line_count, line_staff
    FROM public.sale_items si
   WHERE si.id = line_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT s.salon_commission_owner, s.is_return INTO line_owner, line_is_return
    FROM public.sales s
   WHERE s.id = line_sale AND s.tenant_id = line_tenant;

  -- A return names no expected staff of its own: it reverses the earnings of
  -- the lines of the invoice it answers to (section 1.8), so its own lines are
  -- never compared to a mark.
  IF line_owner IS DISTINCT FROM 'salon_v1' OR line_is_return THEN
    RETURN NULL;
  END IF;

  IF line_count IS NULL OR line_staff IS NULL THEN
    RAISE EXCEPTION 'A line of a salon invoice carries no expected staff mark (line %)', line_id
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(line_staff) e
     WHERE jsonb_typeof(e) <> 'object'
        OR NOT (e ? 'userId') OR NOT (e ? 'shareBps')
        OR jsonb_typeof(e -> 'userId') <> 'string'
        OR jsonb_typeof(e -> 'shareBps') <> 'number'
  ) THEN
    RAISE EXCEPTION 'The expected staff of a line is not a list of {userId, shareBps} pairs (line %)', line_id
      USING ERRCODE = '23514';
  END IF;

  IF (
    SELECT count(DISTINCT e ->> 'userId') FROM jsonb_array_elements(line_staff) e
  ) <> jsonb_array_length(line_staff) THEN
    RAISE EXCEPTION 'The expected staff of a line names a person twice (line %)', line_id
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(line_staff) e
     WHERE (e ->> 'shareBps')::integer NOT BETWEEN 1 AND 10000
  ) THEN
    RAISE EXCEPTION 'The expected staff of a line carries a share outside 1..10000 (line %)', line_id
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO posted_count
    FROM public.salon_commission_entries en
   WHERE en.tenant_id = line_tenant
     AND en.source_line_id = line_id
     AND en.kind = 'earn';

  IF posted_count <> line_count THEN
    RAISE EXCEPTION 'The earnings of a line do not match its expected staff: % expected, % posted (line %)',
      line_count, posted_count, line_id
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.salon_commission_entries en
     WHERE en.tenant_id = line_tenant
       AND en.source_line_id = line_id
       AND en.kind = 'earn'
       AND NOT EXISTS (
         SELECT 1 FROM jsonb_array_elements(line_staff) e
          WHERE e ->> 'userId' = en.user_id::text
            AND (e ->> 'shareBps')::integer = en.share_bps
       )
  ) THEN
    RAISE EXCEPTION 'An earning of a line names a person or a share the line does not expect (line %)', line_id
      USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END;
$func$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'salon_line_expectation_items_trigger'
      AND tgrelid = 'public.sale_items'::regclass
  ) THEN
    CREATE CONSTRAINT TRIGGER salon_line_expectation_items_trigger
      AFTER INSERT OR UPDATE ON public.sale_items
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION public.pospay_salon_line_expectation_check();
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'salon_line_expectation_entries_trigger'
      AND tgrelid = 'public.salon_commission_entries'::regclass
  ) THEN
    CREATE CONSTRAINT TRIGGER salon_line_expectation_entries_trigger
      AFTER INSERT ON public.salon_commission_entries
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION public.pospay_salon_line_expectation_check();
  END IF;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_salon_line_expectation_check() FROM PUBLIC, app_user;
--> statement-breakpoint
-- The cutover of section 2.4, item 3.
--
-- The deployment is switched on here, and nowhere else. The statements below
-- run inside the transaction of the migration itself, which is the single
-- transaction drizzle-kit migrate opens: the barrier, the enumeration of the
-- committed companies, the activation record of every one of them with the
-- pool zone fixed from its persisted timezone, the check that there is
-- exactly one record per company, and the trigger that enables the live
-- classifier of the invoice.
--
-- Without this block every company that existed before the deployment carries
-- no activation record, the checkout refuses its salon invoices with
-- SALON_ACTIVATION_MISSING, and there is no recovery path: the writer never
-- creates the record it is missing.
--
-- The barrier is the transaction scoped advisory lock of namespace 46 with the
-- constant key 0: it is deployment wide, not per company. The trusted
-- provisioning operation of a new company takes its shared side before it
-- writes its record, so a creation that is in flight either commits before the
-- cutover enumerates the companies, or waits for the cutover and provisions its
-- own record. A stale invoice writer that never learned the barrier is still
-- caught by the classifier: from this commit on, a company that carries a
-- record cannot insert an epoch-0 invoice.
--
-- A company whose persisted timezone is not an IANA zone aborts the whole
-- cutover, and with it the transaction of the migration: the pool calendar of
-- that company cannot be fixed, and a silent skip would leave it unable to
-- sell. Fix the data and apply the migration again; every statement of it is
-- rerun-safe and a record that already exists is never replaced.
SELECT pg_advisory_xact_lock(46, 0);
--> statement-breakpoint
DO $$
DECLARE
  unknown_zones text;
BEGIN
  SELECT string_agg(t.id::text || ' (' || coalesce(t.timezone, '<null>') || ')', ', ')
    INTO unknown_zones
    FROM public.tenants t
   WHERE t.timezone IS NULL
      OR NOT EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name = t.timezone);

  IF unknown_zones IS NOT NULL THEN
    RAISE EXCEPTION 'The cutover refuses a company whose persisted timezone is not an IANA zone: %', unknown_zones
      USING ERRCODE = '23514';
  END IF;
END $$;
--> statement-breakpoint
INSERT INTO public.salon_commission_activations
  (tenant_id, epoch, activated_at, writer_version, pool_zone)
SELECT t.id, 1, clock_timestamp(), 'salon-4-5/1', t.timezone
  FROM public.tenants t
ON CONFLICT (tenant_id) DO NOTHING;
--> statement-breakpoint
DO $$
DECLARE
  companies integer;
  records integer;
BEGIN
  SELECT count(*) INTO companies FROM public.tenants;
  SELECT count(*) INTO records FROM public.salon_commission_activations;

  IF records <> companies THEN
    RAISE EXCEPTION 'The cutover provisioned % activation records for % companies', records, companies
      USING ERRCODE = '23514';
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'salon_invoice_writer_check_trigger'
      AND tgrelid = 'public.sales'::regclass
  ) THEN
    CREATE TRIGGER salon_invoice_writer_check_trigger
      BEFORE INSERT ON public.sales
      FOR EACH ROW EXECUTE FUNCTION public.pospay_salon_invoice_writer_check();
  END IF;
END $$;

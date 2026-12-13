-- Station 4.6 (specs/003-salon-commission-statement/data-model.md sections 2, 3, 7 and 8):
-- the salon commission statement.
--
-- The file is the numbered migration of the station: drizzle-kit migrate applies it with the
-- journaled migrations, inside the ONE transaction it opens for the pending files (production
-- migrates on start, and no SQL of this station is applied by hand). Everything below therefore
-- runs inside that single transaction, so the file carries no BEGIN, no COMMIT and no SET LOCAL
-- of its own.
--
-- Every statement is rerun-safe: a second run creates nothing twice and fails on nothing.
--
-- Data change: the payouts that already exist are classified as 'legacy'. Their amounts, actors,
-- dates, salary links and lifecycle are preserved; the salon columns stay NULL on them and the
-- salon constraints below never apply to them.
--> statement-breakpoint
-- The origin of a payout: 'legacy' for every row that existed before the station and for every
-- payout the auto-service workflow writes, 'salon' for a statement of the salon.
ALTER TABLE public.commission_payouts
  ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'legacy';
--> statement-breakpoint
ALTER TABLE public.commission_payouts ADD COLUMN IF NOT EXISTS employee_name text;
--> statement-breakpoint
ALTER TABLE public.commission_payouts ADD COLUMN IF NOT EXISTS currency varchar(3);
--> statement-breakpoint
ALTER TABLE public.commission_payouts ADD COLUMN IF NOT EXISTS edition integer;
--> statement-breakpoint
ALTER TABLE public.commission_payouts ADD COLUMN IF NOT EXISTS disposition text;
--> statement-breakpoint
ALTER TABLE public.commission_payouts ADD COLUMN IF NOT EXISTS settled_amount numeric(14,3);
--> statement-breakpoint
ALTER TABLE public.commission_payouts ADD COLUMN IF NOT EXISTS auto_posted boolean;
--> statement-breakpoint
ALTER TABLE public.commission_payouts ADD COLUMN IF NOT EXISTS posting_note text;
--> statement-breakpoint
-- The classification of the rows that existed before the station (idempotent: a row that already
-- carries an origin keeps it).
UPDATE public.commission_payouts SET origin = 'legacy' WHERE origin IS NULL;
--> statement-breakpoint
-- The tenant-qualified reference keys the membership table points at. A foreign key needs a
-- unique key on the columns it names, so the statement header and the immutable ledger each get
-- (tenant_id, id).
CREATE UNIQUE INDEX IF NOT EXISTS salon_payout_tenant_id_uq
  ON public.commission_payouts (tenant_id, id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS salon_entry_tenant_id_uq
  ON public.salon_commission_entries (tenant_id, id);
--> statement-breakpoint
-- One edition of a month per employee and currency.
CREATE UNIQUE INDEX IF NOT EXISTS salon_payout_edition_uq
  ON public.commission_payouts (tenant_id, user_id, currency, period_start, edition)
  WHERE origin = 'salon';
--> statement-breakpoint
-- One active draft per employee, currency and month.
CREATE UNIQUE INDEX IF NOT EXISTS salon_payout_active_draft_uq
  ON public.commission_payouts (tenant_id, user_id, currency, period_start)
  WHERE origin = 'salon' AND status = 'draft';
--> statement-breakpoint
-- The lifecycle and the state combinations of a salon statement (data-model.md section 2).
--
-- The constraint is conditional: a legacy payout keeps every combination it had. A salon
-- statement is never cancelled, carries its employee snapshot, one of the six GCC currencies, a
-- whole calendar month, a positive edition and a positive event count, and each of its three
-- states carries exactly the evidence of that state.
-- The constraint is replaced when the file runs again: the definition of the
-- statement below is the one of the schema of the repository, and a database
-- that carries an older definition of it must carry the new one.
ALTER TABLE public.commission_payouts
  DROP CONSTRAINT IF EXISTS salon_payout_statement_ck;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'salon_payout_statement_ck' AND conrelid = 'public.commission_payouts'::regclass
  ) THEN
    ALTER TABLE public.commission_payouts
      ADD CONSTRAINT salon_payout_statement_ck CHECK (
        origin IN ('legacy', 'salon')
        AND (
          origin = 'legacy'
          OR (
            employee_name IS NOT NULL AND length(btrim(employee_name)) > 0
            AND currency IS NOT NULL
            AND currency IN ('KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR')
            AND period_start IS NOT NULL AND period_end IS NOT NULL
            AND extract(day FROM period_start) = 1
            AND period_end = (date_trunc('month', period_start::timestamp) + interval '1 month' - interval '1 day')::date
            AND edition IS NOT NULL AND edition >= 1
            AND commissions_count >= 1
            AND created_by IS NOT NULL
            AND salary_slip_id IS NULL
            AND status IN ('draft', 'approved', 'paid')
            AND (
              (
                status = 'draft'
                AND approved_by IS NULL AND approved_at IS NULL AND disposition IS NULL
                AND paid_by IS NULL AND paid_at IS NULL AND payment_method IS NULL
                AND payment_reference IS NULL AND settled_amount IS NULL
                AND auto_posted IS NULL AND posting_note IS NULL
              )
              OR (
                status = 'approved'
                AND approved_by IS NOT NULL AND approved_at IS NOT NULL
                AND disposition IS NOT NULL
                AND disposition IN ('payable', 'closed_zero', 'carry_forward')
                AND paid_by IS NULL AND paid_at IS NULL AND payment_method IS NULL
                AND payment_reference IS NULL AND settled_amount IS NULL
                AND auto_posted IS NULL AND posting_note IS NULL
              )
              OR (
                -- A paid statement settles an amount: it is PAYABLE and never
                -- carried forward. A statement that is carried forward or
                -- closed at zero is never settled by a bank transfer.
                status = 'paid'
                AND approved_by IS NOT NULL AND approved_at IS NOT NULL
                AND disposition IS NOT NULL AND disposition = 'payable'
                AND paid_by IS NOT NULL AND paid_at IS NOT NULL
                AND payment_method IS NOT NULL AND payment_method = 'bank_transfer'
                AND payment_reference IS NOT NULL
                AND payment_reference = btrim(payment_reference)
                AND length(payment_reference) BETWEEN 1 AND 255
                AND settled_amount IS NOT NULL AND settled_amount > 0
                -- The settled amount is the exact approved amount rounded at
                -- the precision of the currency of the statement: the three
                -- decimals of KWD, BHD and OMR, the two of SAR, AED and QAR.
                -- A settlement may never settle another amount (P2-3 of the
                -- review of the station).
                AND settled_amount = round(total_amount, CASE WHEN currency IN ('KWD', 'BHD', 'OMR') THEN 3 ELSE 2 END)
                AND auto_posted IS NOT NULL
                AND (
                  (auto_posted AND posting_note IS NULL)
                  OR (
                    NOT auto_posted AND posting_note IS NOT NULL
                    AND posting_note = 'posting skipped: auto-post off'
                  )
                )
              )
            )
          )
        )
      );
  END IF;
END $$;
--> statement-breakpoint
-- The membership of a statement (data-model.md section 3): either the claim of an immutable
-- station 4.5 event or the claim of the carry of an earlier approved statement.
CREATE TABLE IF NOT EXISTS public.salon_statement_lines (
  tenant_id uuid NOT NULL,
  payout_id uuid NOT NULL,
  event_id uuid,
  carry_from_id uuid,
  claimed boolean NOT NULL DEFAULT false,
  CONSTRAINT salon_line_one_source_ck
    CHECK ((event_id IS NOT NULL) <> (carry_from_id IS NOT NULL)),
  CONSTRAINT salon_line_payout_fk FOREIGN KEY (tenant_id, payout_id)
    REFERENCES public.commission_payouts (tenant_id, id),
  CONSTRAINT salon_line_event_fk FOREIGN KEY (tenant_id, event_id)
    REFERENCES public.salon_commission_entries (tenant_id, id),
  CONSTRAINT salon_line_carry_fk FOREIGN KEY (tenant_id, carry_from_id)
    REFERENCES public.commission_payouts (tenant_id, id)
);
--> statement-breakpoint
-- The identity of a line inside its statement: the two partial keys replace a surrogate id.
CREATE UNIQUE INDEX IF NOT EXISTS salon_line_event_identity_uq
  ON public.salon_statement_lines (tenant_id, payout_id, event_id)
  WHERE event_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS salon_line_carry_identity_uq
  ON public.salon_statement_lines (tenant_id, payout_id, carry_from_id)
  WHERE carry_from_id IS NOT NULL;
--> statement-breakpoint
-- A claimed source is consumed once: the safeguard against a double recovery of an event and of
-- a carried balance.
CREATE UNIQUE INDEX IF NOT EXISTS salon_line_event_claim_uq
  ON public.salon_statement_lines (tenant_id, event_id)
  WHERE event_id IS NOT NULL AND claimed;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS salon_line_carry_claim_uq
  ON public.salon_statement_lines (tenant_id, carry_from_id)
  WHERE carry_from_id IS NOT NULL AND claimed;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS salon_line_by_payout
  ON public.salon_statement_lines (tenant_id, payout_id);
--> statement-breakpoint
-- The membership table is tenant data: a tenant session reads and writes its own rows only.
ALTER TABLE public.salon_statement_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.salon_statement_lines FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON public.salon_statement_lines;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.salon_statement_lines
  FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- 0073 grants the default SELECT/INSERT/UPDATE/DELETE on every future table; the membership
-- takes the privileges the preparation and the approval need and nothing more. The immutability
-- of a claimed line is enforced by the guard below, not by the absence of a privilege, because a
-- draft is refreshed inside its own transaction.
REVOKE ALL ON public.salon_statement_lines FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.salon_statement_lines TO app_user;
--> statement-breakpoint
-- The origin of a payout never changes, and the approved evidence of a salon statement is frozen
-- (data-model.md section 2.1): the amount, the identity, the edition, the employee snapshot and
-- the approval itself survive every later write. The payment columns are the only ones a
-- settlement writes.
--
-- A salon statement is CREATED as a draft: the lifecycle of the station is DRAFT, then APPROVED,
-- then PAID, and a row that starts at another state carries an approval and a settlement that
-- never happened (P2-4 of the third review). The guard reads the INSERT as well as the UPDATE.
--
-- The function runs as the caller (SECURITY INVOKER) with a pinned search_path.
CREATE OR REPLACE FUNCTION public.pospay_salon_payout_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $func$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.origin = 'salon' AND NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'A salon statement may not be created as a % row: it is created as a draft (statement %)', NEW.status, NEW.id
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.origin IS DISTINCT FROM OLD.origin THEN
    RAISE EXCEPTION 'The origin of a payout is immutable (payout %)', OLD.id
      USING ERRCODE = '42501';
  END IF;

  -- A draft is APPROVED before it is settled: a salon statement may
  -- never reach the paid state without an approval, whatever the evidence it
  -- carries (P2-3 of the review of the station).
  IF OLD.origin = 'salon' AND OLD.status = 'draft' AND NEW.status = 'paid' THEN
    RAISE EXCEPTION 'A salon statement is refused the state % without an approval (statement %)', NEW.status, OLD.id
      USING ERRCODE = '23514';
  END IF;

  IF OLD.origin <> 'salon' OR OLD.status = 'draft' THEN
    RETURN NEW;
  END IF;

  IF NEW.total_amount IS DISTINCT FROM OLD.total_amount
     OR NEW.commissions_count IS DISTINCT FROM OLD.commissions_count
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
     OR NEW.disposition IS DISTINCT FROM OLD.disposition
     OR NEW.employee_name IS DISTINCT FROM OLD.employee_name
     OR NEW.edition IS DISTINCT FROM OLD.edition
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.period_start IS DISTINCT FROM OLD.period_start
     OR NEW.period_end IS DISTINCT FROM OLD.period_end
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.payout_no IS DISTINCT FROM OLD.payout_no
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'The approved evidence of a salon statement is immutable (statement %)', OLD.id
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'paid' AND (
       NEW.settled_amount IS DISTINCT FROM OLD.settled_amount
       OR NEW.payment_reference IS DISTINCT FROM OLD.payment_reference
       OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
       OR NEW.paid_by IS DISTINCT FROM OLD.paid_by
       OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
       OR NEW.auto_posted IS DISTINCT FROM OLD.auto_posted
       OR NEW.posting_note IS DISTINCT FROM OLD.posting_note
     ) THEN
    RAISE EXCEPTION 'The settlement of a paid salon statement is frozen (statement %)', OLD.id
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'paid' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'A paid salon statement is immutable (statement %)', OLD.id
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'approved' AND NEW.status NOT IN ('approved', 'paid') THEN
    RAISE EXCEPTION 'An approved salon statement is refused the state % (statement %)', NEW.status, OLD.id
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
    WHERE tgname = 'salon_payout_guard_trigger'
      AND tgrelid = 'public.commission_payouts'::regclass
  ) THEN
    CREATE TRIGGER salon_payout_guard_trigger
      BEFORE INSERT OR UPDATE ON public.commission_payouts
      FOR EACH ROW EXECUTE FUNCTION public.pospay_salon_payout_guard();
  END IF;
END $$;
--> statement-breakpoint
-- A trigger function needs no EXECUTE privilege to fire: the privilege is taken from PUBLIC and
-- from the tenant role, so no tenant session can call the function by itself.
REVOKE EXECUTE ON FUNCTION public.pospay_salon_payout_guard() FROM PUBLIC, app_user;
--> statement-breakpoint
-- The guard of a membership line (data-model.md sections 3.2 and 3.3).
--
-- A claimed line is evidence: it is never updated and it is never deleted by an ordinary
-- session. Only the controlled tenant erasure, which runs on the privileged login that bypasses
-- RLS, removes it. A draft line may be refreshed, and an approval claims the lines of its
-- statement.
--
-- A line belongs to a salon statement, and a carried source is an approved salon statement with
-- the carry_forward disposition, of the same employee and currency, and strictly earlier than
-- its destination.
CREATE OR REPLACE FUNCTION public.pospay_salon_statement_line_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $func$
DECLARE
  destination public.commission_payouts%ROWTYPE;
  source public.commission_payouts%ROWTYPE;
  destination_status text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- A claimed line is EVIDENCE: it is written by the APPROVAL of its
    -- statement, which claims the lines of the draft it approves. An
    -- ordinary session never inserts a claimed line.
    --
    -- The privileged path (the login that bypasses RLS) is the one the
    -- controlled erasure of the tenant uses, and it is the one the DELETE
    -- branch of this guard exempts: it is the only one that may write a
    -- claimed line by hand.
    IF NEW.claimed AND NOT EXISTS (
      SELECT 1 FROM pg_roles
      WHERE rolname = current_user AND (rolsuper OR rolbypassrls)
    ) THEN
      RAISE EXCEPTION 'A claimed statement line is refused: it is written by the approval of its statement, never inserted (payout %)', NEW.payout_id
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_roles
      WHERE rolname = current_user AND (rolsuper OR rolbypassrls)
    ) THEN
      IF OLD.claimed THEN
        RAISE EXCEPTION 'A claimed statement line is immutable: only the tenant erasure removes it (payout %)', OLD.payout_id
          USING ERRCODE = '42501';
      END IF;

      -- The membership of a DRAFT is refreshed by the preparation of the
      -- statement. The membership of an approved statement is evidence, and
      -- only the controlled erasure removes it (P1-4 of the fourth review).
      SELECT p.status INTO destination_status
        FROM public.commission_payouts p
       WHERE p.tenant_id = OLD.tenant_id AND p.id = OLD.payout_id;
      IF FOUND AND destination_status <> 'draft' THEN
        RAISE EXCEPTION 'The membership of an approved statement is evidence: only the tenant erasure removes it (payout %)', OLD.payout_id
          USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.claimed THEN
      RAISE EXCEPTION 'A claimed statement line is immutable (payout %)', OLD.payout_id
        USING ERRCODE = '42501';
    END IF;

    IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.payout_id IS DISTINCT FROM OLD.payout_id
       OR NEW.event_id IS DISTINCT FROM OLD.event_id
       OR NEW.carry_from_id IS DISTINCT FROM OLD.carry_from_id THEN
      RAISE EXCEPTION 'The source of a statement line is immutable (payout %)', OLD.payout_id
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- A destination that does not exist is refused by the foreign key of the table.
  SELECT * INTO destination
    FROM public.commission_payouts p
   WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.payout_id;

  IF FOUND THEN
    IF destination.origin <> 'salon' THEN
      RAISE EXCEPTION 'A statement line is refused on a payout that is not a salon statement (payout %)', NEW.payout_id
        USING ERRCODE = '23514';
    END IF;

    -- A line belongs to a DRAFT: the membership of an approved statement is
    -- evidence, and it is never extended by an insert (the approval claims
    -- the lines of a draft, it never adds one).
    --
    -- The rule holds for every session, the privileged path of the erasure
    -- included: the evidence of an approved statement is frozen.
    IF TG_OP = 'INSERT' AND destination.status <> 'draft' THEN
      RAISE EXCEPTION 'A statement line is refused on a statement that is not a draft: the membership of an approved statement is evidence (payout %)', NEW.payout_id
        USING ERRCODE = '42501';
    END IF;

    -- The claim of a line is written by the APPROVAL of its statement, and
    -- the approval writes the header of the statement first (P1-4 of the
    -- fourth review). A line of a statement that was never approved is
    -- never claimed.
    IF TG_OP = 'UPDATE' AND NEW.claimed AND NOT OLD.claimed
       AND destination.status <> 'approved' THEN
      RAISE EXCEPTION 'A statement line is claimed only by the approval of its statement (payout %)', NEW.payout_id
        USING ERRCODE = '23514';
    END IF;

    IF NEW.carry_from_id IS NOT NULL THEN
      IF NEW.carry_from_id = NEW.payout_id THEN
        RAISE EXCEPTION 'A statement is refused as the source of its own carry (statement %)', NEW.payout_id
          USING ERRCODE = '23514';
      END IF;

      SELECT * INTO source
        FROM public.commission_payouts p
       WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.carry_from_id;

      IF FOUND THEN
        IF source.origin <> 'salon' OR source.status <> 'approved'
           OR source.disposition IS DISTINCT FROM 'carry_forward' THEN
          RAISE EXCEPTION 'A carried source is refused: it must be an approved salon statement with the carry_forward disposition (source %)', NEW.carry_from_id
            USING ERRCODE = '23514';
        END IF;

        IF source.user_id <> destination.user_id OR source.currency IS DISTINCT FROM destination.currency THEN
          RAISE EXCEPTION 'A carried source is refused: it must belong to the same employee and currency (source %)', NEW.carry_from_id
            USING ERRCODE = '23514';
        END IF;

        IF (source.period_start, source.edition) >= (destination.period_start, destination.edition) THEN
          RAISE EXCEPTION 'A carried source is refused: it must be earlier than its destination (source %)', NEW.carry_from_id
            USING ERRCODE = '23514';
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$func$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'salon_statement_line_guard_trigger'
      AND tgrelid = 'public.salon_statement_lines'::regclass
  ) THEN
    CREATE TRIGGER salon_statement_line_guard_trigger
      BEFORE INSERT OR UPDATE OR DELETE ON public.salon_statement_lines
      FOR EACH ROW EXECUTE FUNCTION public.pospay_salon_statement_line_guard();
  END IF;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.pospay_salon_statement_line_guard() FROM PUBLIC, app_user;

-- Station 4.5 (docs/pospay/specs/salon-4-5-plan.md, section 2): the automatic
-- salon commission.
--
-- The file is a DRAFT and stays unnumbered: it lives in docs/pospay/specs/ and
-- is applied by hand on top of the journaled migrations, statement by
-- statement. The number is assigned by the PM after the deployment window of
-- section 2.1 is accepted, and the numbered migration carries the journal
-- entry and the snapshot.
--
-- This file holds the slice of section 2.2 that step 1 of the plan delivers:
-- the scope of the lines a plan pays a commission on (decision A). The rest
-- of section 2 (the parent keys, the activation records, the source marks,
-- the periods, the immutable entries, the isolation and the privileges)
-- arrives with step 3 of the plan.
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

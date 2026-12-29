-- 037 mobile (T022): the narrow coordination registry for mobile writes that
-- must stay answerable after a lost response. One row per operation binds the
-- initiating membership to a stable scoped work reference (sale draft, order
-- or bill identity, return intent plus original invoice), the accepted
-- revision, the fingerprint of the reviewed terms, the confirmation
-- generation and the terminal outcome. The sale, return, collection or
-- kitchen action itself stays the authority for committed effects; this
-- registry never stores a commercial payload, and no historical business
-- data is rewritten.
--
-- Scope: every reference is composite with tenant_id, so a cross-tenant id
-- cannot satisfy a foreign key, and the RLS policies below narrow the rows
-- again for app_user. Exactly one UNRESOLVED operation (reserved,
-- in_progress or manual_review) may exist per branch, kind and work
-- reference across all cashiers; terminal rows (committed, closed_no_effect)
-- sit outside that rule so a fresh explicit confirmation after closure can
-- start a new attempt under a new operation identity. Terminal markers are
-- never overwritten: the guard trigger freezes identity, the accepted
-- revision and terms fingerprint, the generation and the terminal state, so
-- a late confirm cannot revive a closed generation. result_ref records the
-- canonical result only at commit: a committed operation always carries one
-- and no earlier state may carry one.
CREATE TABLE mobile_operations (
  tenant_id uuid NOT NULL,
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  branch_id uuid NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL,
  work_ref text NOT NULL,
  revision integer NOT NULL,
  terms_fingerprint varchar(64) NOT NULL,
  generation integer DEFAULT 1 NOT NULL,
  state text DEFAULT 'reserved' NOT NULL,
  result_ref uuid,
  payment_attempt_id uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT mobile_operations_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT mobile_operations_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  CONSTRAINT mobile_operations_user_fk FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id),
  CONSTRAINT mobile_operations_payment_attempt_fk FOREIGN KEY (tenant_id, payment_attempt_id) REFERENCES pos_payment_attempts (tenant_id, id),
  CONSTRAINT mobile_operations_kind_check CHECK (
    kind IN ('sale', 'return')
  ),
  CONSTRAINT mobile_operations_terms_check CHECK (
    revision > 0 AND generation > 0 AND btrim(work_ref) <> ''
    AND terms_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT mobile_operations_state_check CHECK (
    state IN ('reserved', 'in_progress', 'committed', 'closed_no_effect', 'manual_review')
    AND (state = 'committed') = (result_ref IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE INDEX mobile_operations_work_idx ON mobile_operations (tenant_id, branch_id, kind, work_ref);
--> statement-breakpoint
CREATE INDEX mobile_operations_branch_state_idx ON mobile_operations (tenant_id, branch_id, state);
--> statement-breakpoint
CREATE INDEX mobile_operations_payment_attempt_idx ON mobile_operations (tenant_id, payment_attempt_id);
--> statement-breakpoint
CREATE UNIQUE INDEX mobile_operations_pending_work_key ON mobile_operations (tenant_id, branch_id, kind, work_ref)
  WHERE state IN ('reserved', 'in_progress', 'manual_review');
--> statement-breakpoint
-- The accepted reservation is frozen: scope, initiator, work binding,
-- revision, terms fingerprint, generation and creation time can never be
-- rewritten on an existing row. A committed or closed_no_effect row is a
-- terminal marker: its state can never leave, so a late confirm cannot
-- revive a closed generation and no cleanup can recycle the identity.
-- manual_review settles once, into committed success or a proven
-- closed_no_effect disposition recorded by an authorized reviewer.
CREATE FUNCTION mobile_operation_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF ROW(NEW.tenant_id, NEW.id, NEW.branch_id, NEW.user_id, NEW.kind, NEW.work_ref, NEW.revision,
      NEW.terms_fingerprint, NEW.generation, NEW.created_at)
    IS DISTINCT FROM
    ROW(OLD.tenant_id, OLD.id, OLD.branch_id, OLD.user_id, OLD.kind, OLD.work_ref, OLD.revision,
      OLD.terms_fingerprint, OLD.generation, OLD.created_at) THEN
    RAISE EXCEPTION 'MOBILE_OPERATION_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF OLD.state IN ('committed', 'closed_no_effect') AND NEW.state <> OLD.state THEN
    RAISE EXCEPTION 'MOBILE_OPERATION_TERMINAL' USING ERRCODE = '23514';
  END IF;
  IF NOT (
    (OLD.state = 'reserved' AND NEW.state IN ('reserved', 'in_progress', 'committed', 'closed_no_effect', 'manual_review'))
    OR (OLD.state = 'in_progress' AND NEW.state IN ('in_progress', 'committed', 'closed_no_effect', 'manual_review'))
    OR (OLD.state = 'manual_review' AND NEW.state IN ('manual_review', 'committed', 'closed_no_effect'))
  ) THEN
    RAISE EXCEPTION 'MOBILE_OPERATION_TRANSITION' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER mobile_operation_guard BEFORE UPDATE ON mobile_operations
  FOR EACH ROW EXECUTE FUNCTION mobile_operation_guard();
--> statement-breakpoint
ALTER TABLE mobile_operations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE mobile_operations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON mobile_operations FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- The operation belongs to the branch it was reserved in: a person who is
-- limited to some branches may not read, write or resolve an operation of
-- another branch. The policy is RESTRICTIVE, so it narrows the permissive
-- tenant policy above (the same shape as pos_payment_attempts).
CREATE POLICY branch_scope_policy ON mobile_operations AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON TABLE mobile_operations FROM PUBLIC, app_user;
--> statement-breakpoint
-- Only the workflow columns are writable: identity, the accepted revision,
-- terms fingerprint and generation are sealed by the guard and stay outside
-- app_user's update grant.
GRANT SELECT, INSERT, UPDATE (state, result_ref, payment_attempt_id, updated_at)
  ON TABLE mobile_operations TO app_user;

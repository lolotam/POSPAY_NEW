-- 037 mobile (T044, FR-020): the tenant- and branch-scoped print routing of
-- the mobile station. A destination registers one approved output target of a
-- branch for one document kind: the automatic or manual mode, the transport
-- (LAN, Bluetooth, system print or PDF), the 58/80 mm paper profile with its
-- printable dot width and a capability revision that the operator bumps
-- whenever transport, paper or target changes. target_ref is the registered
-- transport reference held by the server: a raw endpoint or device credential
-- is never accepted from the page, and no job ever carries printer commands.
--
-- mobile_print_jobs is persisted inside the business transaction of the
-- authoritative write (the fenced sale confirmation for receipts, the kitchen
-- send for the station portions) with one original per tenant, branch,
-- document kind, document identity, revision and destination. The claim locks
-- the row FOR UPDATE first; the partial unique index below is the final fence.
-- State follows the delivery vocabulary of data-model.md: unclaimed, claimed,
-- not_sent when proven, accepted when known and uncertain after a possible
-- delivery; an uncertain outcome suppresses any automatic duplicate. A
-- stranded claim is uncertain unless non-delivery can be proved. A marked
-- copy is a separate row that reads the existing document only and never
-- creates a sale, tender, stock movement, kitchen order or portion.
--
-- Scope: every reference is composite with tenant_id, and the RLS policies
-- narrow the rows again for app_user exactly like mobile_operations
-- (drizzle/0194): a permissive tenant policy plus a RESTRICTIVE branch-scope
-- policy.
CREATE TABLE mobile_print_destinations (
  tenant_id uuid NOT NULL,
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  branch_id uuid NOT NULL,
  name varchar(100) NOT NULL,
  document_kind text NOT NULL,
  mode text DEFAULT 'automatic' NOT NULL,
  transport text NOT NULL,
  paper_mm integer,
  printable_dots integer,
  target_ref varchar(200) NOT NULL,
  active boolean DEFAULT true NOT NULL,
  capability_revision integer DEFAULT 1 NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT mobile_print_destinations_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT mobile_print_destinations_branch_fk FOREIGN KEY (tenant_id, branch_id)
    REFERENCES branches (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT mobile_print_destinations_kind_check CHECK (
    document_kind IN ('receipt', 'kitchen')
  ),
  CONSTRAINT mobile_print_destinations_mode_check CHECK (
    mode IN ('automatic', 'manual')
  ),
  CONSTRAINT mobile_print_destinations_transport_check CHECK (
    transport IN ('lan', 'bluetooth', 'system', 'pdf')
  ),
  CONSTRAINT mobile_print_destinations_paper_check CHECK (
    paper_mm IS NULL OR paper_mm IN (58, 80)
  ),
  CONSTRAINT mobile_print_destinations_dots_check CHECK (
    printable_dots IS NULL OR printable_dots IN (384, 576)
  ),
  CONSTRAINT mobile_print_destinations_profile_check CHECK (
    (transport IN ('lan', 'bluetooth')) =
      (paper_mm IS NOT NULL AND printable_dots IS NOT NULL)
  ),
  CONSTRAINT mobile_print_destinations_registration_check CHECK (
    capability_revision >= 1 AND btrim(name) <> '' AND btrim(target_ref) <> ''
  )
);
--> statement-breakpoint
CREATE INDEX mobile_print_destinations_branch_kind_idx
  ON mobile_print_destinations (tenant_id, branch_id, document_kind, active);
--> statement-breakpoint
CREATE TABLE mobile_print_jobs (
  tenant_id uuid NOT NULL,
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  branch_id uuid NOT NULL,
  destination_id uuid NOT NULL,
  document_kind text NOT NULL,
  document_id uuid NOT NULL,
  document_revision integer DEFAULT 1 NOT NULL,
  copy boolean DEFAULT false NOT NULL,
  state text DEFAULT 'unclaimed' NOT NULL,
  claimed_by uuid,
  claimed_at timestamptz,
  outcome_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT mobile_print_jobs_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT mobile_print_jobs_branch_fk FOREIGN KEY (tenant_id, branch_id)
    REFERENCES branches (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT mobile_print_jobs_destination_fk FOREIGN KEY (tenant_id, destination_id)
    REFERENCES mobile_print_destinations (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT mobile_print_jobs_claimant_fk FOREIGN KEY (tenant_id, claimed_by) REFERENCES users (tenant_id, id),
  CONSTRAINT mobile_print_jobs_kind_check CHECK (
    document_kind IN ('receipt', 'kitchen')
  ),
  CONSTRAINT mobile_print_jobs_state_check CHECK (
    state IN ('unclaimed', 'claimed', 'not_sent', 'accepted', 'uncertain')
  ),
  CONSTRAINT mobile_print_jobs_claim_check CHECK (
    (state = 'unclaimed') = (claimed_by IS NULL AND claimed_at IS NULL)
    AND (state IN ('not_sent', 'accepted', 'uncertain')) = (outcome_at IS NOT NULL)
  ),
  CONSTRAINT mobile_print_jobs_revision_check CHECK (
    document_revision >= 1
  )
);
--> statement-breakpoint
-- One original per tenant, branch, destination, document kind, document
-- identity and revision. Marked copies (copy = true) sit outside the rule.
CREATE UNIQUE INDEX mobile_print_jobs_one_original
  ON mobile_print_jobs (tenant_id, branch_id, destination_id, document_kind, document_id, document_revision)
  WHERE copy = false;
--> statement-breakpoint
CREATE INDEX mobile_print_jobs_document_idx
  ON mobile_print_jobs (tenant_id, branch_id, document_kind, document_id, copy);
--> statement-breakpoint
-- The identity and scope of a job are frozen once written: only the claim
-- state machine below may rewrite the workflow columns, so a late writer
-- cannot redirect a document to another destination, revision or branch.
CREATE FUNCTION mobile_print_job_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF ROW(NEW.tenant_id, NEW.branch_id, NEW.destination_id, NEW.document_kind,
      NEW.document_id, NEW.document_revision, NEW.copy, NEW.created_at)
    IS DISTINCT FROM
    ROW(OLD.tenant_id, OLD.branch_id, OLD.destination_id, OLD.document_kind,
      OLD.document_id, OLD.document_revision, OLD.copy, OLD.created_at) THEN
    RAISE EXCEPTION 'MOBILE_PRINT_JOB_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF NOT (
    (OLD.state = 'unclaimed' AND NEW.state = 'claimed')
    OR (OLD.state = 'claimed' AND NEW.state IN ('not_sent', 'accepted', 'uncertain'))
    OR (OLD.state = 'not_sent' AND NEW.state = 'claimed')
  ) THEN
    RAISE EXCEPTION 'MOBILE_PRINT_JOB_TRANSITION' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER mobile_print_job_guard BEFORE UPDATE ON mobile_print_jobs
  FOR EACH ROW EXECUTE FUNCTION mobile_print_job_guard();
--> statement-breakpoint
ALTER TABLE mobile_print_destinations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE mobile_print_destinations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON mobile_print_destinations FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- A destination belongs to the branch that registered it: a person limited to
-- some branches may not read the destinations of another branch. RESTRICTIVE,
-- so it narrows the permissive tenant policy above (the same shape as
-- mobile_operations).
CREATE POLICY branch_scope_policy ON mobile_print_destinations AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON TABLE mobile_print_destinations FROM PUBLIC, app_user;
--> statement-breakpoint
-- The registration is maintained by the privileged deploy tooling, not by the
-- tenant session: app_user only reads the approved destinations.
GRANT SELECT ON TABLE mobile_print_destinations TO app_user;
--> statement-breakpoint
ALTER TABLE mobile_print_jobs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE mobile_print_jobs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON mobile_print_jobs FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON mobile_print_jobs AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON TABLE mobile_print_jobs FROM PUBLIC, app_user;
--> statement-breakpoint
-- Only the workflow columns are writable through the session: identity,
-- scope, document binding and copy are sealed by the guard and stay outside
-- app_user's update grant.
GRANT SELECT, INSERT, UPDATE (state, claimed_by, claimed_at, outcome_at, updated_at)
  ON TABLE mobile_print_jobs TO app_user;

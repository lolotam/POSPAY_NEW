-- 037 mobile (037-F T038–T040): the daily management bridge wires the four
-- review/confirm actions (stockCount, stockAdjust, stockTransfer, collect)
-- onto the same mobile_operations registry the sale and return operations
-- already use, and adds the scoped durable evidence a committed result
-- replays from.
--
-- The kind constraint widens for exactly those four kinds; the existing
-- sale/return access keeps its own kinds and stays isolated from them. The
-- registry row still never carries a commercial payload: it binds the
-- initiating membership, the branch, the operation identity, the accepted
-- revision, the fingerprint of the reviewed terms and snapshot and — only at
-- commit — a result reference. The guard trigger of 0194 keeps that
-- identity, the revision, the fingerprint and the terminal state immutable.
--
-- mobile_management_results is that scoped durable evidence: one row per
-- management operation, sealed at the reservation with the frozen reviewed
-- terms, the live snapshot and the fingerprint of the re-presented body,
-- then sealed again at the commit — inside the confirming transaction — with
-- the canonical committed answer and its durable record reference. The
-- replay of a lost confirmation and the read-only outcome return that answer
-- verbatim, byte for byte, after a fresh authorization. The business effects
-- themselves stay in the shared records the writers already use
-- (stock_takes, stock_movements, stock_transfers, payments, customers,
-- customer_credit_transactions); the evidence row is the frozen answer of
-- the operation, not a second ledger. It carries forced RLS with a
-- restrictive branch-scope policy, exactly like mobile_operations.
ALTER TABLE mobile_operations DROP CONSTRAINT mobile_operations_kind_check;
--> statement-breakpoint
ALTER TABLE mobile_operations ADD CONSTRAINT mobile_operations_kind_check CHECK (
  kind IN ('sale', 'return', 'stockCount', 'stockAdjust', 'stockTransfer', 'collect')
);
--> statement-breakpoint
CREATE TABLE mobile_management_results (
  tenant_id uuid NOT NULL,
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  branch_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  kind text NOT NULL,
  input_fingerprint varchar(64) NOT NULL,
  terms jsonb NOT NULL,
  snapshot jsonb NOT NULL,
  record_ref varchar(255),
  result jsonb,
  created_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT mobile_management_results_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT mobile_management_results_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  CONSTRAINT mobile_management_results_operation_fk FOREIGN KEY (tenant_id, operation_id) REFERENCES mobile_operations (tenant_id, id),
  CONSTRAINT mobile_management_results_kind_check CHECK (
    kind IN ('stockCount', 'stockAdjust', 'stockTransfer', 'collect')
  ),
  CONSTRAINT mobile_management_results_commit_check CHECK (
    (record_ref IS NULL) = (result IS NULL)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX mobile_management_results_operation_key ON mobile_management_results (tenant_id, operation_id);
--> statement-breakpoint
ALTER TABLE mobile_management_results ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE mobile_management_results FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON mobile_management_results FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- The evidence belongs to the branch the operation was reserved in: a
-- person who is limited to some branches may not read or confirm the
-- reservation or the committed answer of an operation of another branch. The
-- policy is RESTRICTIVE, so it narrows the permissive tenant policy above
-- (the same shape as mobile_operations).
CREATE POLICY branch_scope_policy ON mobile_management_results AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON TABLE mobile_management_results FROM PUBLIC, app_user;
--> statement-breakpoint
-- The identity, kind and frozen reservation columns are sealed: only the
-- commit may fill the record reference and the committed answer, and no
-- update may ever change the frozen terms or snapshot.
GRANT SELECT, INSERT, UPDATE (record_ref, result) ON TABLE mobile_management_results TO app_user;

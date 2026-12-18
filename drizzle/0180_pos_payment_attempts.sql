CREATE TABLE pos_payment_attempts (
  tenant_id uuid NOT NULL,
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  branch_id uuid NOT NULL,
  attempt_key uuid NOT NULL,
  actor uuid NOT NULL,
  terms jsonb NOT NULL,
  amount numeric(14,3) NOT NULL,
  currency text NOT NULL,
  state text NOT NULL,
  results jsonb DEFAULT '{}'::jsonb NOT NULL,
  sale_id uuid,
  resolved_by uuid,
  resolved_at timestamptz,
  version integer DEFAULT 1 NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT pos_payment_attempts_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT pos_payment_attempts_attempt_key UNIQUE (tenant_id, attempt_key),
  CONSTRAINT pos_payment_attempts_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  CONSTRAINT pos_payment_attempts_sale_fk FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  CONSTRAINT pos_payment_attempts_state_check CHECK (
    state IN ('pending', 'review', 'approved', 'declined', 'compensated', 'settled')
    AND (state = 'settled') = (sale_id IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE INDEX pos_payment_attempts_open_branch_idx ON pos_payment_attempts (tenant_id, branch_id)
  WHERE state IN ('pending', 'review', 'approved');
--> statement-breakpoint
CREATE FUNCTION pos_payment_attempt_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF ROW(NEW.tenant_id, NEW.id, NEW.branch_id, NEW.attempt_key, NEW.actor, NEW.terms, NEW.amount, NEW.currency, NEW.created_at)
    IS DISTINCT FROM
    ROW(OLD.tenant_id, OLD.id, OLD.branch_id, OLD.attempt_key, OLD.actor, OLD.terms, OLD.amount, OLD.currency, OLD.created_at) THEN
    RAISE EXCEPTION 'POS_ATTEMPT_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF NOT (
    (OLD.state = 'pending' AND NEW.state IN ('pending', 'review', 'approved', 'declined', 'compensated'))
    OR (OLD.state = 'review' AND NEW.state IN ('review', 'approved', 'declined', 'compensated'))
    OR (OLD.state = 'approved' AND NEW.state IN ('approved', 'review', 'compensated', 'settled'))
  ) THEN
    RAISE EXCEPTION 'POS_ATTEMPT_TRANSITION' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER pos_payment_attempt_guard BEFORE UPDATE ON pos_payment_attempts
  FOR EACH ROW EXECUTE FUNCTION pos_payment_attempt_guard();
--> statement-breakpoint
ALTER TABLE pos_payment_attempts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pos_payment_attempts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON pos_payment_attempts FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- The attempt belongs to the branch of the shift it protects: a person who is
-- limited to some branches may not read, write or protect an attempt of
-- another branch. The policy is RESTRICTIVE, so it narrows the permissive
-- tenant policy above (station 1.9b part iii, B29).
CREATE POLICY branch_scope_policy ON pos_payment_attempts AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON TABLE pos_payment_attempts FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (state, results, sale_id, resolved_by, resolved_at, updated_at, version)
  ON TABLE pos_payment_attempts TO app_user;
--> statement-breakpoint
-- Extend the existing payment guard to share the terminal-reference index.
CREATE FUNCTION pos_terminal_payment_write_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  invoice sales%ROWTYPE;
BEGIN
  SELECT * INTO invoice FROM sales WHERE tenant_id = NEW.tenant_id AND id = NEW.sale_id;
  IF (invoice.restaurant_bill_part_id IS NULL AND (
      NEW.split_collection_unassigned OR (NEW.terminal_id IS NOT NULL AND (
        invoice.is_return OR invoice.branch_id IS DISTINCT FROM NEW.branch_id OR NOT EXISTS (
          SELECT 1 FROM pos_payment_attempts a
          CROSS JOIN LATERAL jsonb_array_elements(a.terms->'payments') WITH ORDINALITY AS leg(data, n)
          WHERE a.tenant_id = NEW.tenant_id AND a.branch_id = NEW.branch_id
            AND a.sale_id = NEW.sale_id AND a.state = 'settled'
            AND leg.data->>'method' = NEW.method::text AND (leg.data->>'amount')::numeric = NEW.amount
            AND leg.data->>'terminalId' = NEW.terminal_id
            AND (leg.data->>'businessDate')::date = NEW.terminal_business_date
            AND a.results->'evidence'->((leg.n - 1)::text)->>'reference' = NEW.reference
        )
      ))
    )) OR (invoice.restaurant_bill_part_id IS NOT NULL AND (
      invoice.branch_id IS DISTINCT FROM NEW.branch_id OR
      (invoice.is_return AND (NEW.amount >= 0 OR NEW.split_collection_unassigned OR NEW.terminal_id IS NOT NULL))
    )) THEN
    RAISE EXCEPTION 'SPLIT_PAYMENT_MISMATCH' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER split_invoice_check ON payments;
--> statement-breakpoint
CREATE TRIGGER split_invoice_check BEFORE INSERT OR UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION pos_terminal_payment_write_guard();

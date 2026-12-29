-- Android demo POS sale tables (037 T4). Deployed by bootstrap.mjs after
-- provision.sql, on the standalone pospay_android_demo database only. Every
-- statement is idempotent: a container restart re-applies the file safely.
-- The synthetic catalog and customers are seeded lazily by the API for new
-- and existing demo stores; nothing here provisions business rows.

CREATE TABLE IF NOT EXISTS mobile_demo.demo_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  user_id uuid NOT NULL,
  opening_cash numeric(14,3) NOT NULL,
  expected_cash numeric(14,3) NOT NULL DEFAULT 0,
  status varchar(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  counted_cash numeric(14,3),
  variance numeric(14,3),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS demo_shifts_one_open
  ON mobile_demo.demo_shifts (tenant_id, branch_id, user_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS demo_shifts_tenant_branch_opened
  ON mobile_demo.demo_shifts (tenant_id, branch_id, opened_at);

CREATE TABLE IF NOT EXISTS mobile_demo.demo_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  name varchar(120) NOT NULL,
  price numeric(14,3) NOT NULL,
  stock integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS demo_items_branch_name
  ON mobile_demo.demo_items (tenant_id, branch_id, name);
CREATE INDEX IF NOT EXISTS demo_items_tenant_branch_active
  ON mobile_demo.demo_items (tenant_id, branch_id, is_active);

CREATE TABLE IF NOT EXISTS mobile_demo.demo_customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  name varchar(120) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS demo_customers_branch_name
  ON mobile_demo.demo_customers (tenant_id, branch_id, name);
CREATE INDEX IF NOT EXISTS demo_customers_tenant_branch_active
  ON mobile_demo.demo_customers (tenant_id, branch_id, is_active);

CREATE TABLE IF NOT EXISTS mobile_demo.demo_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  user_id uuid NOT NULL,
  shift_id uuid NOT NULL REFERENCES mobile_demo.demo_shifts (id),
  customer_id uuid REFERENCES mobile_demo.demo_customers (id),
  receipt_no varchar(24) NOT NULL,
  idempotency_key uuid NOT NULL,
  fingerprint varchar(64) NOT NULL,
  total numeric(14,3) NOT NULL,
  payment varchar(12) NOT NULL DEFAULT 'simulated',
  created_at timestamptz NOT NULL DEFAULT now()
);
-- One confirmation per Idempotency-Key: the first commit wins, a retry of the
-- same key replays the stored receipt, a different cart under the same key is
-- refused.
CREATE UNIQUE INDEX IF NOT EXISTS demo_sales_tenant_idempotency
  ON mobile_demo.demo_sales (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS demo_sales_tenant_branch_created
  ON mobile_demo.demo_sales (tenant_id, branch_id, created_at);
CREATE INDEX IF NOT EXISTS demo_sales_shift
  ON mobile_demo.demo_sales (shift_id);

CREATE TABLE IF NOT EXISTS mobile_demo.demo_sale_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  sale_id uuid NOT NULL REFERENCES mobile_demo.demo_sales (id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES mobile_demo.demo_items (id),
  name varchar(120) NOT NULL,
  quantity integer NOT NULL CHECK (quantity >= 1),
  unit_price numeric(14,3) NOT NULL,
  subtotal numeric(14,3) NOT NULL
);
CREATE INDEX IF NOT EXISTS demo_sale_lines_sale
  ON mobile_demo.demo_sale_lines (tenant_id, sale_id);

-- The sale writer runs as app_user inside withTenant: tenant RLS is the only
-- database fence. Branch containment (the branch of the binding) is enforced
-- by the writer's explicit tenant/branch/user filters after
-- requireBranchAccess, the same application-layer rule the NON_RLS branch
-- tables use.
-- provision.sql revoked the schema from PUBLIC, so the application role needs
-- an explicit USAGE grant before any table grant of this file can be reached.
GRANT USAGE ON SCHEMA mobile_demo TO app_user;

ALTER TABLE mobile_demo.demo_shifts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mobile_demo.demo_shifts FROM PUBLIC, app_user;
DROP POLICY IF EXISTS tenant_isolation_policy ON mobile_demo.demo_shifts;
CREATE POLICY tenant_isolation_policy ON mobile_demo.demo_shifts FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON TABLE mobile_demo.demo_shifts TO app_user;

ALTER TABLE mobile_demo.demo_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mobile_demo.demo_items FROM PUBLIC, app_user;
DROP POLICY IF EXISTS tenant_isolation_policy ON mobile_demo.demo_items;
CREATE POLICY tenant_isolation_policy ON mobile_demo.demo_items FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON TABLE mobile_demo.demo_items TO app_user;

ALTER TABLE mobile_demo.demo_customers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mobile_demo.demo_customers FROM PUBLIC, app_user;
DROP POLICY IF EXISTS tenant_isolation_policy ON mobile_demo.demo_customers;
CREATE POLICY tenant_isolation_policy ON mobile_demo.demo_customers FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT ON TABLE mobile_demo.demo_customers TO app_user;

ALTER TABLE mobile_demo.demo_sales ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mobile_demo.demo_sales FROM PUBLIC, app_user;
DROP POLICY IF EXISTS tenant_isolation_policy ON mobile_demo.demo_sales;
CREATE POLICY tenant_isolation_policy ON mobile_demo.demo_sales FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT ON TABLE mobile_demo.demo_sales TO app_user;

ALTER TABLE mobile_demo.demo_sale_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mobile_demo.demo_sale_lines FROM PUBLIC, app_user;
DROP POLICY IF EXISTS tenant_isolation_policy ON mobile_demo.demo_sale_lines;
CREATE POLICY tenant_isolation_policy ON mobile_demo.demo_sale_lines FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT ON TABLE mobile_demo.demo_sale_lines TO app_user;

-- 037-D T025: the durable on-account receivable of one demo customer. A
-- credit (on-account) tender of a confirmed sale adds its amount here in the
-- same transaction as the sale, so the debt survives restarts and is
-- re-readable on every later confirm of the same store. The column is
-- additive: an existing demo store gains it on the next bootstrap run.
ALTER TABLE mobile_demo.demo_customers
  ADD COLUMN IF NOT EXISTS receivable numeric(14,3) NOT NULL DEFAULT 0;
GRANT UPDATE (receivable) ON TABLE mobile_demo.demo_customers TO app_user;

-- 037-D T025: the simulated tenders of one confirmed sale. One row per
-- tender leg the confirmation committed; the cash rows carry the change that
-- went back to the customer, so the cash actually kept (amount - change) is
-- the only figure that moves the expected drawer of the shift. The rows are
-- written in the same transaction as the sale itself and are never rewritten.
CREATE TABLE IF NOT EXISTS mobile_demo.demo_sale_tenders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  sale_id uuid NOT NULL REFERENCES mobile_demo.demo_sales (id) ON DELETE CASCADE,
  method varchar(12) NOT NULL CHECK (method IN ('cash', 'knet', 'card', 'credit')),
  amount numeric(14,3) NOT NULL CHECK (amount >= 0),
  change numeric(14,3) NOT NULL DEFAULT 0 CHECK (change >= 0),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT demo_sale_tenders_cash_change_check CHECK (method = 'cash' OR change = 0),
  CONSTRAINT demo_sale_tenders_change_bounds_check CHECK (method <> 'cash' OR change <= amount)
);
CREATE INDEX IF NOT EXISTS demo_sale_tenders_sale
  ON mobile_demo.demo_sale_tenders (tenant_id, sale_id);

ALTER TABLE mobile_demo.demo_sale_tenders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mobile_demo.demo_sale_tenders FROM PUBLIC, app_user;
DROP POLICY IF EXISTS tenant_isolation_policy ON mobile_demo.demo_sale_tenders;
CREATE POLICY tenant_isolation_policy ON mobile_demo.demo_sale_tenders FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT ON TABLE mobile_demo.demo_sale_tenders TO app_user;

-- 037-D T025: the deduplicated output intent of one confirmed sale. One
-- original receipt intent per tenant, branch, document kind, document and
-- revision: the confirming transaction inserts it once with
-- onConflictDoNothing, so a lost response that replays the confirmation can
-- never queue a second automatic copy. The delivery states follow the print
-- routing vocabulary of the mobile data model; the demo only ever writes the
-- initial `unclaimed` state.
CREATE TABLE IF NOT EXISTS mobile_demo.demo_output_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  document_kind varchar(20) NOT NULL CHECK (document_kind = 'receipt'),
  document_id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  state varchar(12) NOT NULL DEFAULT 'unclaimed'
    CHECK (state IN ('unclaimed', 'claimed', 'not_sent', 'accepted', 'uncertain')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS demo_output_intents_one_original
  ON mobile_demo.demo_output_intents (tenant_id, branch_id, document_kind, document_id, revision);
CREATE INDEX IF NOT EXISTS demo_output_intents_document
  ON mobile_demo.demo_output_intents (tenant_id, branch_id, document_kind, document_id);

ALTER TABLE mobile_demo.demo_output_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mobile_demo.demo_output_intents FROM PUBLIC, app_user;
DROP POLICY IF EXISTS tenant_isolation_policy ON mobile_demo.demo_output_intents;
CREATE POLICY tenant_isolation_policy ON mobile_demo.demo_output_intents FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT ON TABLE mobile_demo.demo_output_intents TO app_user;

-- 037-D T029: the linked returns of one demo sale. One row per committed
-- return, the returned lines and the refund legs that took the money back
-- over the original tenders. The rows are written in the same transaction as
-- the operation result marker (mobile_operations kind 'return'), the stock
-- restock, the drawer movement and the receivable reduction, and are never
-- rewritten: a replayed confirmation reads them, a second partial return is a
-- fresh row under a fresh operation id. The remaining quantities and the
-- remaining refundable balances of the preview and the confirm are computed
-- from the original sale minus these rows.
CREATE TABLE IF NOT EXISTS mobile_demo.demo_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  shift_id uuid NOT NULL REFERENCES mobile_demo.demo_shifts (id),
  sale_id uuid NOT NULL REFERENCES mobile_demo.demo_sales (id) ON DELETE CASCADE,
  invoice_no varchar(24) NOT NULL,
  -- The idempotency key IS the mobile operation id: one operation commits one
  -- return, a replayed confirmation reads its stored row, and a second
  -- partial return runs under a fresh operation id.
  idempotency_key uuid NOT NULL,
  fingerprint varchar(64) NOT NULL,
  total numeric(14,3) NOT NULL CHECK (total > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT demo_returns_tenant_idempotency UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS demo_returns_tenant_branch_created
  ON mobile_demo.demo_returns (tenant_id, branch_id, created_at);
CREATE INDEX IF NOT EXISTS demo_returns_sale
  ON mobile_demo.demo_returns (tenant_id, sale_id);

CREATE TABLE IF NOT EXISTS mobile_demo.demo_return_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  return_id uuid NOT NULL REFERENCES mobile_demo.demo_returns (id) ON DELETE CASCADE,
  line_id uuid NOT NULL REFERENCES mobile_demo.demo_sale_lines (id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES mobile_demo.demo_items (id),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(14,3) NOT NULL,
  subtotal numeric(14,3) NOT NULL CHECK (subtotal > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS demo_return_lines_return
  ON mobile_demo.demo_return_lines (tenant_id, return_id);
CREATE INDEX IF NOT EXISTS demo_return_lines_line
  ON mobile_demo.demo_return_lines (tenant_id, line_id);

CREATE TABLE IF NOT EXISTS mobile_demo.demo_return_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  return_id uuid NOT NULL REFERENCES mobile_demo.demo_returns (id) ON DELETE CASCADE,
  tender_id uuid NOT NULL REFERENCES mobile_demo.demo_sale_tenders (id) ON DELETE CASCADE,
  method varchar(12) NOT NULL CHECK (method IN ('cash', 'knet', 'card', 'credit')),
  amount numeric(14,3) NOT NULL CHECK (amount > 0),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS demo_return_refunds_return
  ON mobile_demo.demo_return_refunds (tenant_id, return_id);
CREATE INDEX IF NOT EXISTS demo_return_refunds_tender
  ON mobile_demo.demo_return_refunds (tenant_id, tender_id);

ALTER TABLE mobile_demo.demo_returns ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mobile_demo.demo_returns FROM PUBLIC, app_user;
DROP POLICY IF EXISTS tenant_isolation_policy ON mobile_demo.demo_returns;
CREATE POLICY tenant_isolation_policy ON mobile_demo.demo_returns FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT ON TABLE mobile_demo.demo_returns TO app_user;

ALTER TABLE mobile_demo.demo_return_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mobile_demo.demo_return_lines FROM PUBLIC, app_user;
DROP POLICY IF EXISTS tenant_isolation_policy ON mobile_demo.demo_return_lines;
CREATE POLICY tenant_isolation_policy ON mobile_demo.demo_return_lines FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT ON TABLE mobile_demo.demo_return_lines TO app_user;

ALTER TABLE mobile_demo.demo_return_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mobile_demo.demo_return_refunds FROM PUBLIC, app_user;
DROP POLICY IF EXISTS tenant_isolation_policy ON mobile_demo.demo_return_refunds;
CREATE POLICY tenant_isolation_policy ON mobile_demo.demo_return_refunds FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT ON TABLE mobile_demo.demo_return_refunds TO app_user;

-- 037-G T044 (FR-020): the manual PDF and system print choices of the demo
-- branches. Only manual system/pdf destinations are provisioned, never a
-- hardware target: a LAN or Bluetooth printer is registered by the operator,
-- not by the demo bootstrap. The trigger covers every demo branch the
-- sandbox provisions after this file is applied; the guarded SELECT backfills
-- the branches that already exist at apply time. Every run is idempotent:
-- an existing destination of the same branch and transport keeps its rows.
CREATE OR REPLACE FUNCTION mobile_demo.seed_branch_print_destinations() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO mobile_print_destinations
    (tenant_id, branch_id, name, document_kind, mode, transport, paper_mm, printable_dots,
     target_ref, active, capability_revision)
  SELECT NEW.tenant_id, NEW.id, v.name, 'receipt', 'manual', v.transport, NULL, NULL,
         v.target_ref, true, 1
  FROM (VALUES
    ('Save as PDF', 'pdf', 'pdf:share'),
    ('System print', 'system', 'system:os')
  ) AS v(name, transport, target_ref)
  WHERE NOT EXISTS (
    SELECT 1 FROM mobile_print_destinations d
    WHERE d.tenant_id = NEW.tenant_id AND d.branch_id = NEW.id
      AND d.document_kind = 'receipt' AND d.transport = v.transport
  );
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS branch_print_destinations ON branches;
--> statement-breakpoint
CREATE TRIGGER branch_print_destinations AFTER INSERT ON branches
  FOR EACH ROW EXECUTE FUNCTION mobile_demo.seed_branch_print_destinations();
--> statement-breakpoint
INSERT INTO mobile_print_destinations
  (tenant_id, branch_id, name, document_kind, mode, transport, paper_mm, printable_dots,
   target_ref, active, capability_revision)
SELECT b.tenant_id, b.id, v.name, 'receipt', 'manual', v.transport, NULL, NULL,
       v.target_ref, true, 1
FROM branches b
CROSS JOIN (VALUES
  ('Save as PDF', 'pdf', 'pdf:share'),
  ('System print', 'system', 'system:os')
) AS v(name, transport, target_ref)
WHERE b.is_active AND NOT EXISTS (
  SELECT 1 FROM mobile_print_destinations d
  WHERE d.tenant_id = b.tenant_id AND d.branch_id = b.id
    AND d.document_kind = 'receipt' AND d.transport = v.transport
);

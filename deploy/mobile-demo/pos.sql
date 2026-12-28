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

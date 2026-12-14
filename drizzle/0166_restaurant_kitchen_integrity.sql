-- Station 5.0. Startup owns the transaction. Historical quantities remain unknown.
ALTER TABLE restaurant_orders
  ADD COLUMN IF NOT EXISTS discount_type discount_type,
  ADD COLUMN IF NOT EXISTS discount_value numeric(14,3),
  ADD COLUMN IF NOT EXISTS discount_amount numeric(14,3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_reason text;
ALTER TABLE restaurant_order_items ADD COLUMN IF NOT EXISTS performers jsonb;
ALTER TABLE kitchen_orders ADD COLUMN IF NOT EXISTS batch_no integer,
  ADD COLUMN IF NOT EXISTS left_screen_at timestamp;
ALTER TABLE kitchen_order_items ADD COLUMN IF NOT EXISTS submitted_quantity integer,
  ADD COLUMN IF NOT EXISTS legacy_baseline_quantity integer;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS restaurant_order_no varchar(50),
  ADD COLUMN IF NOT EXISTS restaurant_order_type order_type,
  ADD COLUMN IF NOT EXISTS restaurant_table_name varchar(50),
  ADD COLUMN IF NOT EXISTS restaurant_server_name text;
ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS restaurant_order_item_id uuid,
  ADD COLUMN IF NOT EXISTS restaurant_modifiers jsonb, ADD COLUMN IF NOT EXISTS restaurant_notes text;
--> statement-breakpoint
DO $$
DECLARE duplicate record;
        offender record;
BEGIN
  SELECT * INTO offender FROM (
    SELECT k.tenant_id,k.restaurant_order_id AS order_id FROM kitchen_order_items i
    JOIN kitchen_orders k ON k.id=i.kitchen_order_id
    JOIN restaurant_order_items l ON l.id=i.restaurant_order_item_id
    WHERE i.tenant_id<>k.tenant_id OR i.tenant_id<>l.tenant_id OR k.restaurant_order_id<>l.order_id
    ORDER BY 1,2
  ) conflicts LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Inconsistent kitchen ancestry: tenant_id=%, order_id=%', offender.tenant_id, offender.order_id;
  END IF;
  SELECT * INTO offender FROM (
    SELECT o.tenant_id,o.id AS order_id FROM restaurant_orders o
    LEFT JOIN sales s ON s.id=o.sale_id
    LEFT JOIN customers c ON c.id=o.customer_id
    LEFT JOIN users u ON u.id=o.server_id
    WHERE s.tenant_id<>o.tenant_id OR s.branch_id<>o.branch_id OR s.restaurant_order_id<>o.id
       OR c.tenant_id<>o.tenant_id OR u.tenant_id<>o.tenant_id
    UNION ALL
    SELECT o.tenant_id,o.id AS order_id FROM sales s JOIN restaurant_orders o ON o.id=s.restaurant_order_id
    WHERE s.tenant_id<>o.tenant_id OR s.branch_id<>o.branch_id
       OR (NOT s.is_return AND s.status<>'void' AND o.sale_id<>s.id)
    ORDER BY 1,2
  ) conflicts LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Contradictory restaurant references: tenant_id=%, order_id=%', offender.tenant_id, offender.order_id;
  END IF;
  SELECT * INTO offender FROM (
    SELECT t.tenant_id,t.id AS table_id FROM restaurant_orders o JOIN restaurant_tables t ON t.id=o.table_id
    WHERE o.tenant_id<>t.tenant_id OR (o.status IN ('open','closed') AND
      (o.order_type<>'dine_in' OR t.status<>'occupied' OR t.current_order_id<>o.id OR
       NOT EXISTS (SELECT 1 FROM restaurant_order_items l
         WHERE l.tenant_id=o.tenant_id AND l.order_id=o.id AND l.quantity>0)))
    UNION ALL
    SELECT t.tenant_id,t.id AS table_id FROM restaurant_tables t JOIN restaurant_orders o ON o.id=t.current_order_id
    WHERE t.tenant_id<>o.tenant_id OR o.table_id IS DISTINCT FROM t.id OR t.status<>'occupied'
       OR o.status NOT IN ('open','closed') OR o.order_type<>'dine_in'
    UNION ALL
    SELECT tenant_id,table_id FROM restaurant_orders WHERE status IN ('open','closed') AND table_id IS NOT NULL
    GROUP BY tenant_id, table_id HAVING count(*)>1
    ORDER BY 1,2
  ) conflicts LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Ambiguous or unsafe restaurant table assignment: tenant_id=%, table_id=%', offender.tenant_id, offender.table_id;
  END IF;
  FOR duplicate IN
    SELECT i.tenant_id, count(*) - count(DISTINCT i.restaurant_order_item_id) AS extras
    FROM kitchen_order_items i
    JOIN kitchen_orders k ON k.tenant_id=i.tenant_id AND k.id=i.kitchen_order_id
    JOIN restaurant_orders o ON o.tenant_id=k.tenant_id AND o.id=k.restaurant_order_id
    WHERE o.status IN ('open','closed') AND i.submitted_quantity IS NULL
    GROUP BY i.tenant_id HAVING count(*) > count(DISTINCT i.restaurant_order_item_id)
    ORDER BY i.tenant_id
  LOOP
    RAISE NOTICE '% %', duplicate.tenant_id, duplicate.extras;
  END LOOP;
END $$;
--> statement-breakpoint
UPDATE restaurant_tables t SET current_order_id=o.id
FROM restaurant_orders o
WHERE t.tenant_id=o.tenant_id AND t.id=o.table_id AND t.status='occupied' AND t.current_order_id IS NULL
  AND o.order_type='dine_in' AND o.status IN ('open','closed')
  AND EXISTS (SELECT 1 FROM restaurant_order_items l WHERE l.tenant_id=o.tenant_id AND l.order_id=o.id AND l.quantity>0);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ro_running_table ON restaurant_orders(tenant_id,table_id)
  WHERE table_id IS NOT NULL AND order_type='dine_in' AND status IN ('open','closed');
CREATE UNIQUE INDEX IF NOT EXISTS sale_live_order ON sales(tenant_id,restaurant_order_id)
  WHERE restaurant_order_id IS NOT NULL AND status<>'void' AND is_return=false;
CREATE UNIQUE INDEX IF NOT EXISTS koi_verified_line ON kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id)
  WHERE submitted_quantity IS NOT NULL;
CREATE INDEX IF NOT EXISTS roi_order ON restaurant_order_items(tenant_id,order_id);
CREATE INDEX IF NOT EXISTS ko_reconcile ON kitchen_orders(tenant_id,updated_at,id);
CREATE INDEX IF NOT EXISTS koi_line ON kitchen_order_items(tenant_id,restaurant_order_item_id);
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='restaurant_orders'::regclass AND conname='ro_branch_key') THEN
    ALTER TABLE restaurant_tables ADD CONSTRAINT "restaurantTables_tenant_id_id_key" UNIQUE (tenant_id,id);
    ALTER TABLE restaurant_orders ADD CONSTRAINT "restaurantOrders_tenant_id_id_key" UNIQUE (tenant_id,id),
      ADD CONSTRAINT ro_branch_key UNIQUE (tenant_id,branch_id,id),
      ADD CONSTRAINT ro_discount_valid CHECK (discount_amount>=0 AND discount_value>=0),
      ADD CONSTRAINT ro_table_fk FOREIGN KEY (tenant_id,table_id) REFERENCES restaurant_tables(tenant_id,id);
    ALTER TABLE restaurant_order_items ADD CONSTRAINT "restaurantOrderItems_tenant_id_id_key" UNIQUE (tenant_id,id),
      ADD CONSTRAINT roi_amounts CHECK (quantity>=0 AND unit_price>=0);
    ALTER TABLE kitchen_orders ADD CONSTRAINT "kitchenOrders_tenant_id_id_key" UNIQUE (tenant_id,id),
      ADD CONSTRAINT ko_number CHECK (batch_no>0),
      ADD CONSTRAINT ko_batch UNIQUE (tenant_id,restaurant_order_id,batch_no);
    ALTER TABLE kitchen_order_items ADD CONSTRAINT "kitchenOrderItems_tenant_id_id_key" UNIQUE (tenant_id,id),
      ADD CONSTRAINT koi_quantities CHECK (submitted_quantity>0 AND legacy_baseline_quantity>=0
        AND num_nonnulls(submitted_quantity,legacy_baseline_quantity)<=1);
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS restaurant_order_item_voids (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL,
  correction_id uuid NOT NULL,
  restaurant_order_id uuid NOT NULL,
  restaurant_order_item_id uuid NOT NULL,
  kitchen_order_item_id uuid NOT NULL,
  quantity integer NOT NULL,
  unit_price numeric(14,3) NOT NULL,
  value numeric(16,3) NOT NULL,
  reason text NOT NULL,
  voided_by uuid NOT NULL,
  voided_at timestamptz NOT NULL,
  pos_opening_entry_id uuid,
  acknowledged_by uuid,
  acknowledged_at timestamptz,
  CONSTRAINT void_correction UNIQUE (tenant_id,correction_id,kitchen_order_item_id),
  CONSTRAINT void_amount CHECK (quantity>0 AND unit_price>=0 AND value=unit_price*quantity),
  CONSTRAINT void_ack CHECK ((acknowledged_at IS NULL)=(acknowledged_by IS NULL)),
  FOREIGN KEY (tenant_id,branch_id,restaurant_order_id) REFERENCES restaurant_orders(tenant_id,branch_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,restaurant_order_item_id) REFERENCES restaurant_order_items(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,kitchen_order_item_id) REFERENCES kitchen_order_items(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,voided_by) REFERENCES users(tenant_id,id),
  FOREIGN KEY (tenant_id,acknowledged_by) REFERENCES users(tenant_id,id),
  FOREIGN KEY (tenant_id,branch_id,pos_opening_entry_id)
    REFERENCES pos_opening_entries(tenant_id,branch_id,id) ON DELETE SET NULL (pos_opening_entry_id)
);
CREATE INDEX IF NOT EXISTS void_allocation ON restaurant_order_item_voids(tenant_id,kitchen_order_item_id);
CREATE INDEX IF NOT EXISTS void_daily ON restaurant_order_item_voids(tenant_id,branch_id,voided_at,voided_by);
CREATE INDEX IF NOT EXISTS void_shift ON restaurant_order_item_voids(tenant_id,pos_opening_entry_id,voided_by);
CREATE INDEX IF NOT EXISTS void_outstanding ON restaurant_order_item_voids(tenant_id,branch_id,voided_at)
  WHERE acknowledged_at IS NULL;
ALTER TABLE restaurant_order_item_voids ENABLE ROW LEVEL SECURITY;
ALTER TABLE restaurant_order_item_voids FORCE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,DELETE ON restaurant_order_item_voids TO app_user;
DROP POLICY IF EXISTS tenant_isolation_policy ON restaurant_order_item_voids;
CREATE POLICY tenant_isolation_policy ON restaurant_order_item_voids FOR ALL TO app_user
  USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
DROP POLICY IF EXISTS branch_scope_policy ON restaurant_order_item_voids;
CREATE POLICY branch_scope_policy ON restaurant_order_item_voids AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
-- Replace the original immediate references, including the truncated generated allocation key.
DO $$
DECLARE old_key record;
BEGIN
  FOR old_key IN
    SELECT conrelid::regclass AS rel, conname FROM pg_constraint
    WHERE contype='f' AND cardinality(conkey)=1 AND (conrelid,confrelid) IN (
      ('restaurant_tables'::regclass,'restaurant_orders'::regclass),
      ('restaurant_order_items'::regclass,'restaurant_orders'::regclass),
      ('kitchen_orders'::regclass,'restaurant_orders'::regclass),
      ('kitchen_order_items'::regclass,'kitchen_orders'::regclass),
      ('kitchen_order_items'::regclass,'restaurant_order_items'::regclass),
      ('sales'::regclass,'restaurant_orders'::regclass))
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',old_key.rel,old_key.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='restaurant_order_items'::regclass AND conname='roi_order_fk') THEN
    ALTER TABLE restaurant_tables ADD CONSTRAINT restaurant_tables_current_order_id_fkey
      FOREIGN KEY (tenant_id,current_order_id) REFERENCES restaurant_orders(tenant_id,id) ON DELETE SET NULL (current_order_id);
    ALTER TABLE restaurant_order_items ADD CONSTRAINT roi_order_fk
      FOREIGN KEY (tenant_id,order_id) REFERENCES restaurant_orders(tenant_id,id) ON DELETE CASCADE;
    ALTER TABLE kitchen_orders ADD CONSTRAINT ko_order_fk
      FOREIGN KEY (tenant_id,restaurant_order_id) REFERENCES restaurant_orders(tenant_id,id) ON DELETE CASCADE;
    ALTER TABLE kitchen_order_items ADD CONSTRAINT koi_batch_fk
      FOREIGN KEY (tenant_id,kitchen_order_id) REFERENCES kitchen_orders(tenant_id,id) ON DELETE CASCADE,
      ADD CONSTRAINT koi_line_fk FOREIGN KEY (tenant_id,restaurant_order_item_id)
      REFERENCES restaurant_order_items(tenant_id,id) ON DELETE CASCADE;
    ALTER TABLE sales ADD CONSTRAINT sales_restaurant_order_id_fkey
      FOREIGN KEY (tenant_id,restaurant_order_id) REFERENCES restaurant_orders(tenant_id,id) DEFERRABLE INITIALLY DEFERRED;
    ALTER TABLE sale_items ADD CONSTRAINT sale_line_order_fk
      FOREIGN KEY (tenant_id,restaurant_order_item_id) REFERENCES restaurant_order_items(tenant_id,id) DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;

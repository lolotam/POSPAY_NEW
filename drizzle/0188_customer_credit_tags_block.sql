-- Data change: constant defaults only. Existing limits and commitments stay untouched.
ALTER TABLE customers
  ADD COLUMN block_status text NOT NULL DEFAULT 'active',
  ADD COLUMN display_reason text,
  ADD COLUMN policy_version bigint NOT NULL DEFAULT 0,
  ADD CONSTRAINT customers_policy_version_nonnegative CHECK (policy_version >= 0),
  ADD CONSTRAINT customers_block_status_shape CHECK ((block_status='active' AND display_reason IS NULL) OR
    (block_status IN ('full','credit_only') AND coalesce(display_reason,'') IN ('contact_management','payment_review'))),
  ADD CONSTRAINT customer_limit_range CHECK (credit_limit >= 0 AND credit_limit < 'NaN'::numeric) NOT VALID;

CREATE FUNCTION customer_policy_valid(p jsonb, v bigint) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_typeof(p)='object'
    AND p - ARRAY['creditLimit','blockStatus','displayReason','policyVersion'] = '{}'
    AND p->'policyVersion'=to_jsonb(v::text)
    AND (p->'creditLimit'='null' OR (jsonb_typeof(p->'creditLimit')='string'
      AND p->>'creditLimit' ~ '^[0-9]{1,11}[.][0-9]{3}$'))
    AND ((p->>'blockStatus'='active' AND p->'displayReason'='null') OR
      (p->>'blockStatus' IN ('full','credit_only') AND p->>'displayReason' IN ('contact_management','payment_review'))),false)
$$;

CREATE TABLE customer_policy_events (
  tenant_id uuid NOT NULL, customer_id uuid NOT NULL,
  version bigint NOT NULL, actor_id uuid NOT NULL, request_key uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(), reason text NOT NULL,
  "before" jsonb NOT NULL, "after" jsonb NOT NULL, response jsonb NOT NULL,
  CONSTRAINT customer_policy_events_tenant_id_tenants_id_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id),
  CONSTRAINT customer_policy_events_customer_fk FOREIGN KEY(tenant_id,customer_id) REFERENCES customers(tenant_id,id),
  CONSTRAINT customer_policy_events_actor_fk FOREIGN KEY(tenant_id,actor_id) REFERENCES users(tenant_id,id),
  CONSTRAINT customer_policy_events_tenant_id_customer_id_version_pk PRIMARY KEY(tenant_id,customer_id,version),
  CONSTRAINT customer_policy_events_actor_request_key UNIQUE(tenant_id,actor_id,request_key),
  CONSTRAINT customer_policy_events_version_positive CHECK(version>0),
  CONSTRAINT customer_policy_events_reason_length CHECK(length(reason) BETWEEN 1 AND 500 AND reason !~ '^[[:space:]]|[[:space:]]$'),
  CONSTRAINT customer_policy_events_valid_transition CHECK(customer_policy_valid("before",version-1)
    AND customer_policy_valid("after",version) AND "before"-'policyVersion' <> "after"-'policyVersion'),
  CONSTRAINT customer_policy_events_response_matches CHECK(response="after"
    OR response=("after" || '{"warning":"CREDIT_EXPOSURE_ABOVE_LIMIT"}'::jsonb))
);

CREATE TABLE customer_tags (
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL, name_key text NOT NULL,
  CONSTRAINT customer_tags_tenant_id_tenants_id_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id),
  CONSTRAINT customer_tags_tenant_id_id_pk PRIMARY KEY(tenant_id,id),
  CONSTRAINT customer_tags_tenant_id_name_key_key UNIQUE(tenant_id,name_key),
  CONSTRAINT customer_tags_name_valid CHECK(length(name) BETWEEN 1 AND 64 AND name IS NFC NORMALIZED
    AND name=btrim(name) AND name !~ '[[:cntrl:]]|^[[:space:]]|[[:space:]]$'),
  CONSTRAINT customer_tags_name_key_matches CHECK(name_key=normalize(casefold(name COLLATE "pg_unicode_fast"),NFC))
);

CREATE TABLE customer_tag_links (
  tenant_id uuid NOT NULL, customer_id uuid NOT NULL, tag_id uuid NOT NULL,
  CONSTRAINT customer_tag_links_tenant_id_tenants_id_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id),
  CONSTRAINT customer_tag_links_customer_fk FOREIGN KEY(tenant_id,customer_id) REFERENCES customers(tenant_id,id),
  CONSTRAINT customer_tag_links_tag_fk FOREIGN KEY(tenant_id,tag_id) REFERENCES customer_tags(tenant_id,id),
  CONSTRAINT customer_tag_links_tenant_id_customer_id_tag_id_pk PRIMARY KEY(tenant_id,customer_id,tag_id)
);
CREATE INDEX customer_tag_search ON customer_tag_links(tenant_id,tag_id,customer_id);

CREATE TABLE customer_order_operations (
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, actor_id uuid NOT NULL,
  request_key uuid NOT NULL, kind text NOT NULL, source_id uuid NOT NULL, customer_id uuid,
  revision bigint NOT NULL, binding jsonb NOT NULL, result jsonb NOT NULL,
  invoice_id uuid, inverse_of uuid,
  CONSTRAINT customer_order_operations_tenant_id_tenants_id_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id),
  CONSTRAINT customer_order_operations_inverse_fk FOREIGN KEY(tenant_id,kind,source_id,inverse_of)
    REFERENCES customer_order_operations(tenant_id,kind,source_id,invoice_id),
  CONSTRAINT customer_order_operations_invoice_fk FOREIGN KEY(tenant_id,branch_id,invoice_id) REFERENCES sales(tenant_id,branch_id,id),
  CONSTRAINT customer_order_operations_customer_fk FOREIGN KEY(tenant_id,customer_id) REFERENCES customers(tenant_id,id),
  CONSTRAINT customer_order_operations_actor_fk FOREIGN KEY(tenant_id,actor_id) REFERENCES users(tenant_id,id),
  CONSTRAINT customer_order_operations_branch_fk FOREIGN KEY(tenant_id,branch_id) REFERENCES branches(tenant_id,id),
  CONSTRAINT customer_order_operations_tenant_id_actor_id_request_key_pk PRIMARY KEY(tenant_id,actor_id,request_key),
  CONSTRAINT customer_order_operations_source_revision_key UNIQUE(tenant_id,kind,source_id,revision),
  CONSTRAINT customer_order_operations_invoice_key UNIQUE(tenant_id,invoice_id),
  CONSTRAINT customer_order_operations_inverse_key UNIQUE(tenant_id,inverse_of),
  CONSTRAINT customer_order_operations_source_invoice_key UNIQUE(tenant_id,kind,source_id,invoice_id),
  CONSTRAINT customer_order_operations_kind_valid CHECK(kind IN ('sales-orders', 'work-orders')),
  CONSTRAINT customer_order_operations_revision_positive CHECK(revision > 0),
  CONSTRAINT customer_order_operations_link_exclusive CHECK(num_nonnulls(invoice_id, inverse_of) <= 1),
  CONSTRAINT customer_order_operations_binding_shape CHECK(jsonb_typeof(binding) = 'object'
    AND binding ?& ARRAY['operation', 'expectedRevision', 'fingerprint']
    AND binding @> jsonb_build_object('expectedRevision', (revision - 1)::text)),
  CONSTRAINT customer_order_operations_result_shape CHECK(jsonb_typeof(result) = 'object'
    AND result ?& ARRAY['status', 'body', 'intervals', 'before', 'after', 'currency', 'deferred', 'stock']
    AND result @> jsonb_build_object('revision', revision::text))
);

CREATE TABLE customer_source_reviews (
  tenant_id uuid NOT NULL, branch_id uuid, actor_id uuid NOT NULL, request_key uuid NOT NULL,
  kind text NOT NULL, source_id uuid NOT NULL, customer_id uuid NOT NULL, event_version bigint NOT NULL,
  reason text NOT NULL, decision text NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(),
  expected_revision bigint NOT NULL, revision bigint NOT NULL,
  payload jsonb NOT NULL, response jsonb NOT NULL,
  CONSTRAINT customer_source_reviews_tenant_id_tenants_id_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id),
  CONSTRAINT customer_source_reviews_actor_fk FOREIGN KEY(tenant_id,actor_id) REFERENCES users(tenant_id,id),
  CONSTRAINT customer_source_reviews_branch_fk FOREIGN KEY(tenant_id,branch_id) REFERENCES branches(tenant_id,id),
  CONSTRAINT customer_source_reviews_policy_event_fk FOREIGN KEY(tenant_id,customer_id,event_version)
    REFERENCES customer_policy_events(tenant_id,customer_id,version),
  CONSTRAINT customer_source_reviews_tenant_id_actor_id_request_key_pk PRIMARY KEY(tenant_id,actor_id,request_key),
  CONSTRAINT customer_source_reviews_source_event_key UNIQUE(tenant_id,kind,source_id,customer_id,event_version),
  CONSTRAINT customer_source_reviews_kind_valid CHECK(kind IN ('sales-orders', 'work-orders', 'held-sales', 'restaurant-orders', 'appointments', 'service-appointments', 'waitlist', 'layaways', 'reservations')),
  CONSTRAINT customer_source_reviews_reason_length CHECK(length(reason) BETWEEN 1 AND 500 AND reason !~ '^[[:space:]]|[[:space:]]$'),
  CONSTRAINT customer_source_reviews_decision_valid CHECK(decision IN ('resume', 'cancel')),
  CONSTRAINT customer_source_reviews_expected_revision_valid CHECK(expected_revision >= 0),
  CONSTRAINT customer_source_reviews_revision_step CHECK(revision = expected_revision + 1),
  CONSTRAINT customer_source_reviews_payload_object CHECK(jsonb_typeof(payload) = 'object'),
  CONSTRAINT customer_source_reviews_response_object CHECK(jsonb_typeof(response) = 'object')
);

-- Retain the source even after a permitted reassignment. Verify its buyer and branch at insertion only.
DO $$
DECLARE src text; k text; evidence text; rev text;
BEGIN
  FOREACH src IN ARRAY ARRAY['sales_orders','work_orders','held_sales','restaurant_orders','appointments',
      'service_appointments','service_waitlist_entries','layaways','reservations'] LOOP
    k := CASE WHEN src='service_waitlist_entries' THEN 'waitlist' ELSE replace(src,'_','-') END;
    rev := CASE WHEN src IN ('sales_orders','work_orders') THEN 'credit_revision' ELSE 'policy_revision' END;
    EXECUTE format('ALTER TABLE %I ADD COLUMN policy_cursor bigint NOT NULL DEFAULT 0,
      ADD CONSTRAINT %I CHECK(policy_cursor>=0),
      ADD COLUMN %I bigint NOT NULL DEFAULT 0,
      ADD CONSTRAINT %I CHECK(%I>=0)',src,src||'_policy_cursor_valid',rev,src||'_'||rev||'_valid',rev);
    EXECUTE format('CREATE UNIQUE INDEX %I ON %I(tenant_id,id)','policy_owner_'||src,src);
    IF rev='credit_revision' THEN
      EXECUTE format('ALTER TABLE %I ADD COLUMN credit_held numeric(14,3) NOT NULL DEFAULT 0,
        ADD COLUMN credit_currency text,
        ADD CONSTRAINT %I CHECK(credit_held>=0 AND credit_held<''NaN''::numeric
          AND (credit_held=0 OR (customer_id IS NOT NULL AND credit_currency IS NOT NULL))
          AND (credit_currency IS NULL OR (credit_currency IN (''KWD'',''BHD'',''OMR'',''SAR'',''AED'',''QAR'')
            AND (credit_currency IN (''KWD'',''BHD'',''OMR'') OR credit_held=round(credit_held,2))
            AND %s)))',src,src||'_credit_held_valid',CASE WHEN src='sales_orders' THEN
              'status IN (''confirmed'',''partially_fulfilled'')' ELSE
              'status IN (''confirmed'',''in_progress'',''completed'') AND sale_id IS NULL' END);
      EXECUTE format('CREATE INDEX %I ON %I(tenant_id,customer_id) WHERE credit_held>0','held_'||src,src);
    END IF;
    FOREACH evidence IN ARRAY ARRAY['customer_order_operations','customer_source_reviews'] LOOP
      CONTINUE WHEN evidence='customer_order_operations' AND rev<>'credit_revision';
      EXECUTE format('ALTER TABLE %I ADD COLUMN %I uuid GENERATED ALWAYS AS
        (CASE WHEN kind=%L THEN source_id END) STORED,
        ADD CONSTRAINT %I FOREIGN KEY(tenant_id,%I) REFERENCES %I(tenant_id,id)',
        evidence,src||'_id',k,evidence||'_'||src||'_fk',src||'_id',src);
    END LOOP;
  END LOOP;
END $$;
GRANT UPDATE(policy_revision,policy_cursor) ON service_waitlist_entries,service_appointments TO app_user;

CREATE FUNCTION check_customer_source() RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE src text; buyer uuid; site uuid;
BEGIN
  src := CASE WHEN NEW.kind='waitlist' THEN 'service_waitlist_entries' ELSE replace(NEW.kind,'-','_') END;
  IF src='sales_orders' THEN
    SELECT s.customer_id,w.branch_id INTO buyer,site FROM sales_orders s
      JOIN warehouses w ON w.tenant_id=s.tenant_id AND w.id=s.warehouse_id
      WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.source_id;
  ELSE
    EXECUTE format('SELECT customer_id,%s FROM %I WHERE tenant_id=$1 AND id=$2',
      CASE WHEN src IN ('layaways','reservations') THEN 'NULL::uuid' ELSE 'branch_id' END,src)
      INTO buyer,site USING NEW.tenant_id,NEW.source_id;
  END IF;
  IF buyer IS DISTINCT FROM NEW.customer_id OR site IS DISTINCT FROM NEW.branch_id THEN
    RAISE EXCEPTION 'CUSTOMER_SOURCE_MISMATCH' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_operation BEFORE INSERT ON customer_order_operations FOR EACH ROW EXECUTE FUNCTION check_customer_source();
CREATE TRIGGER check_review BEFORE INSERT ON customer_source_reviews FOR EACH ROW EXECUTE FUNCTION check_customer_source();

CREATE UNIQUE INDEX policy_grant_key ON pos_offline_credit_allocations
  (tenant_id,branch_id,device_id,generation_id,customer_id,grant_id);
CREATE TABLE pos_offline_policy_receipts (
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, device_id uuid NOT NULL,
  generation_id uuid NOT NULL, customer_id uuid NOT NULL, grant_id uuid NOT NULL,
  policy_version bigint NOT NULL, high_water bigint NOT NULL,
  receipt jsonb NOT NULL,
  CONSTRAINT pos_offline_policy_receipts_tenant_id_tenants_id_fk FOREIGN KEY(tenant_id) REFERENCES tenants(id),
  CONSTRAINT pos_offline_policy_receipts_allocation_fk FOREIGN KEY(tenant_id,branch_id,device_id,generation_id,customer_id,grant_id)
    REFERENCES pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,customer_id,grant_id),
  CONSTRAINT pos_offline_policy_receipts_owner_pk PRIMARY KEY(tenant_id,device_id,generation_id,customer_id,policy_version),
  CONSTRAINT pos_offline_policy_receipts_policy_version_valid CHECK(policy_version >= 0),
  CONSTRAINT pos_offline_policy_receipts_high_water_valid CHECK(high_water >= 0),
  CONSTRAINT pos_offline_policy_receipts_receipt_shape CHECK(jsonb_typeof(receipt) = 'object'
    AND receipt ?& ARRAY['snapshot', 'prefixDigest', 'previous', 'acknowledgment'])
);
CREATE UNIQUE INDEX customer_alert_once ON pos_offline_action_events(tenant_id,action_id)
  WHERE event_type='customer_block_sale_honored';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customer_policy_events','customer_order_operations','customer_source_reviews',
    'pos_offline_policy_receipts','customer_tags','customer_tag_links'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY tenant_isolation_policy ON %I FOR ALL TO app_user
      USING (tenant_id=nullif(current_setting(''app.tenant_id'',true),'''')::uuid)
      WITH CHECK (tenant_id=nullif(current_setting(''app.tenant_id'',true),'''')::uuid)',t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC,app_user',t);
    EXECUTE format('GRANT SELECT,INSERT ON %I TO app_user',t);
    EXECUTE format('CREATE TRIGGER track_storage AFTER INSERT OR DELETE ON %I
      FOR EACH ROW EXECUTE FUNCTION track_storage_bytes()',t);
  END LOOP;
END $$;
CREATE POLICY branch_scope_policy ON customer_order_operations AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
CREATE POLICY branch_scope_policy ON customer_source_reviews AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
CREATE POLICY branch_scope_policy ON pos_offline_policy_receipts AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
GRANT DELETE ON customer_tag_links TO app_user;

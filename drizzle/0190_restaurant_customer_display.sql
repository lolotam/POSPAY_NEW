ALTER TABLE kitchen_order_items ADD CONSTRAINT cd_allocation_key
  UNIQUE (tenant_id,kitchen_order_id,restaurant_order_item_id,id);
--> statement-breakpoint
CREATE TABLE restaurant_customer_display_policies (
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false, order_types text[] NOT NULL DEFAULT ARRAY['takeaway']::text[],
  revision bigint NOT NULL DEFAULT 1, authorization_generation bigint NOT NULL DEFAULT 1,
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cd_policy_pk PRIMARY KEY (tenant_id,branch_id),
  CONSTRAINT cd_policy_branch FOREIGN KEY (tenant_id,branch_id) REFERENCES branches(tenant_id,id),
  CONSTRAINT cd_policy_actor FOREIGN KEY (tenant_id,updated_by) REFERENCES users(tenant_id,id),
  CONSTRAINT cd_policy_versions CHECK (revision > 0 AND authorization_generation > 0),
  CONSTRAINT cd_types CHECK (CASE WHEN cardinality(order_types) = 0 THEN NOT enabled
    WHEN array_ndims(order_types) <> 1 THEN false ELSE cardinality(order_types) = num_nonnulls(
      array_position(order_types,'dine_in'),array_position(order_types,'takeaway'),
      array_position(order_types,'delivery'),array_position(order_types,'drive_through')) END)
);
--> statement-breakpoint
CREATE TABLE restaurant_customer_displays (
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label varchar(80) NOT NULL, authorization_generation bigint NOT NULL, device_revision bigint NOT NULL DEFAULT 1,
  credential_digest text, pairing_digest text, pairing_expires_at timestamptz, paired_at timestamptz,
  expires_at timestamptz, revoked_at timestamptz, created_by uuid NOT NULL, revoked_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cd_device_policy FOREIGN KEY (tenant_id,branch_id) REFERENCES restaurant_customer_display_policies(tenant_id,branch_id),
  CONSTRAINT cd_creator FOREIGN KEY (tenant_id,created_by) REFERENCES users(tenant_id,id),
  CONSTRAINT cd_revoker FOREIGN KEY (tenant_id,revoked_by) REFERENCES users(tenant_id,id),
  CONSTRAINT cd_device CHECK (label = btrim(label) AND label <> '' AND label !~ '[[:cntrl:]]' AND authorization_generation > 0 AND device_revision > 0),
  CONSTRAINT cd_state CHECK (num_nonnulls(credential_digest,pairing_digest,revoked_at) = 1
    AND (revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_at IS NULL OR isfinite(revoked_at))),
  CONSTRAINT cd_pending CHECK ((pairing_digest IS NULL) = (pairing_expires_at IS NULL)
    AND (pairing_digest IS NULL OR (pairing_digest ~ '^[0-9a-f]{64}$' AND isfinite(pairing_expires_at) AND pairing_expires_at > created_at))),
  CONSTRAINT cd_active CHECK ((credential_digest IS NULL AND paired_at IS NULL AND expires_at IS NULL)
    OR (credential_digest IS NOT NULL AND credential_digest ~ '^[0-9a-f]{64}$' AND paired_at IS NOT NULL
      AND expires_at IS NOT NULL AND isfinite(paired_at) AND isfinite(expires_at) AND expires_at > paired_at))
);
CREATE INDEX cd_devices ON restaurant_customer_displays(tenant_id,branch_id,revoked_at,id);
CREATE UNIQUE INDEX cd_credential ON restaurant_customer_displays(credential_digest) WHERE credential_digest IS NOT NULL;
CREATE UNIQUE INDEX cd_pairing ON restaurant_customer_displays(pairing_digest) WHERE pairing_digest IS NOT NULL;
--> statement-breakpoint
CREATE TABLE restaurant_customer_display_readiness (
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, order_id uuid NOT NULL,
  preparation_revision bigint NOT NULL DEFAULT 1, ready_cycle bigint NOT NULL DEFAULT 0,
  ready_since timestamptz, evaluated_at timestamptz NOT NULL DEFAULT now(), coverage_digest text NOT NULL,
  CONSTRAINT cd_ready_pk PRIMARY KEY (tenant_id,branch_id,order_id),
  CONSTRAINT cd_ready_order FOREIGN KEY (tenant_id,branch_id,order_id) REFERENCES restaurant_orders(tenant_id,branch_id,id),
  CONSTRAINT cd_ready CHECK (preparation_revision > 0 AND ready_cycle >= 0
    AND (ready_since IS NULL OR (ready_cycle > 0 AND isfinite(ready_since))) AND coverage_digest ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE restaurant_customer_collections (
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL, handed_by uuid NOT NULL, handed_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL, coverage_digest text NOT NULL, preparation_revision bigint NOT NULL, payment_checked boolean,
  created_at timestamptz NOT NULL DEFAULT now(), inserted_xact text NOT NULL DEFAULT pg_current_xact_id()::text,
  CONSTRAINT cd_collection_order FOREIGN KEY (tenant_id,branch_id,order_id) REFERENCES restaurant_orders(tenant_id,branch_id,id),
  CONSTRAINT cd_actor FOREIGN KEY (tenant_id,handed_by) REFERENCES users(tenant_id,id),
  CONSTRAINT cd_header UNIQUE (tenant_id,branch_id,order_id,id),
  CONSTRAINT cd_once UNIQUE (tenant_id,branch_id,order_id,coverage_digest),
  CONSTRAINT cd_collection CHECK (preparation_revision > 0 AND coverage_digest ~ '^[0-9a-f]{64}$'
    AND isfinite(handed_at) AND (source = 'kds' OR (source = 'cashier' AND payment_checked IS TRUE)))
);
CREATE INDEX cd_order_time ON restaurant_customer_collections(tenant_id,branch_id,order_id,handed_at);
CREATE INDEX cd_actor_time ON restaurant_customer_collections(tenant_id,branch_id,handed_by,handed_at);
--> statement-breakpoint
CREATE TABLE restaurant_customer_collection_items (
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, order_id uuid NOT NULL, collection_id uuid NOT NULL,
  kitchen_order_id uuid NOT NULL, kitchen_order_item_id uuid NOT NULL, restaurant_order_item_id uuid NOT NULL,
  covered_quantity integer NOT NULL,
  CONSTRAINT cd_allocation_pk PRIMARY KEY (tenant_id,kitchen_order_item_id),
  CONSTRAINT cd_quantity CHECK (covered_quantity > 0),
  CONSTRAINT cd_parent FOREIGN KEY (tenant_id,branch_id,order_id,collection_id)
    REFERENCES restaurant_customer_collections(tenant_id,branch_id,order_id,id),
  CONSTRAINT cd_batch FOREIGN KEY (tenant_id,order_id,kitchen_order_id)
    REFERENCES kitchen_orders(tenant_id,restaurant_order_id,id),
  CONSTRAINT cd_line FOREIGN KEY (tenant_id,order_id,restaurant_order_item_id)
    REFERENCES restaurant_order_items(tenant_id,order_id,id),
  CONSTRAINT cd_allocation FOREIGN KEY (tenant_id,kitchen_order_id,restaurant_order_item_id,kitchen_order_item_id)
    REFERENCES kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,id)
);
CREATE INDEX cd_by_header ON restaurant_customer_collection_items(tenant_id,branch_id,order_id,collection_id);
--> statement-breakpoint
CREATE FUNCTION cd_policy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.revision = 1 AND NEW.authorization_generation = 1 THEN RETURN NEW; END IF;
  ELSIF NEW.revision = OLD.revision + 1 AND NEW.authorization_generation =
      OLD.authorization_generation + (OLD.enabled AND NOT NEW.enabled)::int THEN
    NEW.updated_at := statement_timestamp();
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid display policy revision' USING ERRCODE='23514';
END; $$;
CREATE TRIGGER cd_policy_guard BEFORE INSERT OR UPDATE ON restaurant_customer_display_policies
  FOR EACH ROW EXECUTE FUNCTION cd_policy_guard();
--> statement-breakpoint
CREATE FUNCTION cd_device_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.pairing_expires_at <= statement_timestamp() OR NEW.expires_at <= statement_timestamp() THEN
    RAISE EXCEPTION 'Expired pairing' USING ERRCODE='23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.device_revision <> 1 OR NEW.pairing_digest IS NULL THEN RAISE EXCEPTION 'Invalid device revision' USING ERRCODE='23514'; END IF;
  ELSE
    IF OLD.revoked_at IS NOT NULL OR NEW.device_revision <> OLD.device_revision + 1
      OR ((NEW.branch_id, NEW.authorization_generation) <> (OLD.branch_id, OLD.authorization_generation)
        AND (NEW.pairing_digest IS NULL OR NEW.pairing_digest IS NOT DISTINCT FROM OLD.pairing_digest))
      OR (NEW.credential_digest IS NOT NULL AND NEW.credential_digest IS DISTINCT FROM OLD.credential_digest
        AND (OLD.pairing_digest IS NULL OR OLD.pairing_expires_at <= statement_timestamp()))
      OR (NEW.credential_digest IS NOT NULL AND NEW.credential_digest = OLD.credential_digest
        AND (NEW.paired_at,NEW.expires_at) IS DISTINCT FROM (OLD.paired_at,OLD.expires_at)) THEN
      RAISE EXCEPTION 'Invalid display transition' USING ERRCODE='23514';
    END IF;
    NEW.updated_at := statement_timestamp();
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER cd_device_guard BEFORE INSERT OR UPDATE ON restaurant_customer_displays
  FOR EACH ROW EXECUTE FUNCTION cd_device_guard();
--> statement-breakpoint
CREATE FUNCTION cd_readiness_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.preparation_revision = 1 AND NEW.ready_cycle = (NEW.ready_since IS NOT NULL)::int THEN RETURN NEW; END IF;
  ELSIF NEW.preparation_revision = OLD.preparation_revision + (NEW.coverage_digest <> OLD.coverage_digest)::int
    AND NEW.ready_cycle = OLD.ready_cycle + (OLD.ready_since IS NULL AND NEW.ready_since IS NOT NULL)::int
    AND (OLD.ready_since IS NULL OR NEW.ready_since IS NULL OR NEW.ready_since = OLD.ready_since) THEN
    NEW.evaluated_at := statement_timestamp();
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid preparation transition' USING ERRCODE='23514';
END; $$;
CREATE TRIGGER cd_readiness_guard BEFORE INSERT OR UPDATE ON restaurant_customer_display_readiness
  FOR EACH ROW EXECUTE FUNCTION cd_readiness_guard();
--> statement-breakpoint
CREATE FUNCTION cd_stamp() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.inserted_xact := pg_current_xact_id()::text;
  NEW.handed_at := statement_timestamp();
  NEW.created_at := NEW.handed_at;
  RETURN NEW;
END; $$;
CREATE TRIGGER cd_stamp BEFORE INSERT ON restaurant_customer_collections
  FOR EACH ROW EXECUTE FUNCTION cd_stamp();
CREATE FUNCTION cd_check_coverage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'restaurant_customer_collections' THEN
    IF EXISTS (SELECT FROM restaurant_customer_collection_items i WHERE i.tenant_id=NEW.tenant_id
      AND i.branch_id=NEW.branch_id AND i.order_id=NEW.order_id AND i.collection_id=NEW.id) THEN RETURN NEW; END IF;
  ELSIF EXISTS (SELECT FROM restaurant_customer_collections c WHERE c.tenant_id=NEW.tenant_id
    AND c.branch_id=NEW.branch_id AND c.order_id=NEW.order_id AND c.id=NEW.collection_id
    AND c.inserted_xact=pg_current_xact_id()::text) THEN RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Collection and coverage must be inserted together' USING ERRCODE='23514';
END; $$;
CREATE CONSTRAINT TRIGGER cd_nonempty AFTER INSERT ON restaurant_customer_collections
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cd_check_coverage();
CREATE TRIGGER cd_same_transaction BEFORE INSERT ON restaurant_customer_collection_items
  FOR EACH ROW EXECUTE FUNCTION cd_check_coverage();
--> statement-breakpoint
ALTER TABLE public.restaurant_customer_display_policies ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.restaurant_customer_display_policies FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.restaurant_customer_display_policies FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.restaurant_customer_display_policies FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.restaurant_customer_display_policies AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
ALTER TABLE public.restaurant_customer_displays ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.restaurant_customer_displays FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.restaurant_customer_displays FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.restaurant_customer_displays FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.restaurant_customer_displays AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
ALTER TABLE public.restaurant_customer_display_readiness ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.restaurant_customer_display_readiness FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.restaurant_customer_display_readiness FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.restaurant_customer_display_readiness FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.restaurant_customer_display_readiness AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
ALTER TABLE public.restaurant_customer_collections ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.restaurant_customer_collections FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.restaurant_customer_collections FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.restaurant_customer_collections FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.restaurant_customer_collections AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
ALTER TABLE public.restaurant_customer_collection_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.restaurant_customer_collection_items FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.restaurant_customer_collection_items FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.restaurant_customer_collection_items FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.restaurant_customer_collection_items AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (enabled,order_types,revision,authorization_generation,updated_by,updated_at)
  ON restaurant_customer_display_policies TO app_user;
GRANT SELECT, INSERT, UPDATE (branch_id,label,authorization_generation,device_revision,credential_digest,
  pairing_digest,pairing_expires_at,paired_at,expires_at,revoked_at,revoked_by,updated_at)
  ON restaurant_customer_displays TO app_user;
GRANT SELECT, INSERT, UPDATE (preparation_revision,ready_cycle,ready_since,evaluated_at,coverage_digest)
  ON restaurant_customer_display_readiness TO app_user;
GRANT SELECT, INSERT ON restaurant_customer_collections TO app_user;
GRANT SELECT, INSERT ON restaurant_customer_collection_items TO app_user;

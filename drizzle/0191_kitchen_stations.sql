ALTER TABLE branches ADD COLUMN kitchen_stations_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN kitchen_station_revision integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT branches_kitchen_revision CHECK (kitchen_station_revision >= 0);
ALTER TABLE categories ADD CONSTRAINT categories_tenant_id_id_key UNIQUE (tenant_id,id);
ALTER TABLE kitchen_orders ADD COLUMN routing_version integer NOT NULL DEFAULT 0,
  DROP CONSTRAINT ko_offline_state,
  ADD CONSTRAINT ko_offline_state CHECK (CASE WHEN routing_version = 1 THEN batch_no IS NOT NULL AND num_nonnulls(printed_at,printed_by,offline_handoff,offline_handoff_revision,offline_handoff_digest,offline_handoff_at,offline_handoff_by) = 0 AND (offline_submitted_at IS NOT NULL OR NOT offline_delivery_required) ELSE routing_version = 0 AND ((offline_submitted_at IS NULL AND offline_handoff IS NULL AND offline_handoff_revision IS NULL AND offline_handoff_digest IS NULL AND offline_handoff_at IS NULL AND offline_handoff_by IS NULL AND NOT offline_delivery_required) OR (offline_submitted_at IS NOT NULL AND offline_handoff IS NOT NULL AND offline_handoff IN ('unspecified','handed','not_handed','uncertain','resolved') AND offline_handoff_revision IS NOT NULL AND offline_handoff_revision > 0 AND offline_handoff_digest IS NOT NULL AND offline_handoff_digest ~ '^[a-f0-9]{64}$' AND offline_handoff_at IS NOT NULL AND offline_handoff_by IS NOT NULL AND offline_delivery_required = (offline_handoff IN ('unspecified','not_handed','uncertain')))) END);
--> statement-breakpoint
CREATE TABLE kitchen_stations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, branch_id uuid NOT NULL,
  name varchar(100) NOT NULL, name_ar varchar(100) NOT NULL,
  is_general boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ks_branch FOREIGN KEY (tenant_id,branch_id) REFERENCES branches(tenant_id,id),
  CONSTRAINT ks_scope UNIQUE (tenant_id,branch_id,id),
  CONSTRAINT ks_names CHECK (name <> '' AND name_ar <> '' AND name !~ '^[[:space:]]|[[:space:]]$' AND name_ar !~ '^[[:space:]]|[[:space:]]$'),
  CONSTRAINT ks_general_active CHECK (NOT is_general OR is_active)
);
CREATE UNIQUE INDEX ks_general ON kitchen_stations(tenant_id,branch_id) WHERE is_general;
CREATE UNIQUE INDEX ks_en ON kitchen_stations(tenant_id,branch_id,lower(btrim(name)));
CREATE UNIQUE INDEX ks_ar ON kitchen_stations(tenant_id,branch_id,lower(btrim(name_ar)));
CREATE INDEX ks_active ON kitchen_stations(tenant_id,branch_id,is_active,id);
--> statement-breakpoint
CREATE TABLE kitchen_station_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, branch_id uuid NOT NULL,
  station_id uuid NOT NULL, item_id uuid, category_id uuid, updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ksa_station FOREIGN KEY (tenant_id,branch_id,station_id) REFERENCES kitchen_stations(tenant_id,branch_id,id),
  CONSTRAINT ksa_item FOREIGN KEY (tenant_id,item_id) REFERENCES items(tenant_id,id) ON DELETE CASCADE,
  CONSTRAINT ksa_category FOREIGN KEY (tenant_id,category_id) REFERENCES categories(tenant_id,id) ON DELETE CASCADE,
  CONSTRAINT ksa_subject CHECK (num_nonnulls(item_id,category_id) = 1)
);
CREATE UNIQUE INDEX ksa_by_item ON kitchen_station_assignments(tenant_id,branch_id,item_id) WHERE item_id IS NOT NULL;
CREATE UNIQUE INDEX ksa_by_category ON kitchen_station_assignments(tenant_id,branch_id,category_id) WHERE category_id IS NOT NULL;
CREATE INDEX ksa_impact ON kitchen_station_assignments(tenant_id,branch_id,station_id);
--> statement-breakpoint
CREATE TABLE kitchen_station_portions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, branch_id uuid NOT NULL,
  restaurant_order_id uuid NOT NULL, kitchen_order_id uuid NOT NULL, station_id uuid NOT NULL,
  station_name varchar(100) NOT NULL, station_name_ar varchar(100) NOT NULL,
  routing_revision integer NOT NULL, routing_source_version integer NOT NULL DEFAULT 1,
  left_screen_at timestamptz, departure_reason text,
  handoff_state text, handoff_revision integer, handoff_at timestamptz, handoff_by uuid, handoff_digest text,
  delivery_required boolean NOT NULL DEFAULT false, dispatched_at timestamptz, dispatch_source text,
  resolved_at timestamptz, resolved_by uuid, resolution_reason text, resolution_outcome text,
  printed_at timestamptz, printed_by uuid, print_origin text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ksp_destination UNIQUE (tenant_id,kitchen_order_id,station_id),
  CONSTRAINT ksp_member UNIQUE (tenant_id,kitchen_order_id,id),
  CONSTRAINT ksp_order FOREIGN KEY (tenant_id,branch_id,restaurant_order_id) REFERENCES restaurant_orders(tenant_id,branch_id,id),
  CONSTRAINT ksp_batch FOREIGN KEY (tenant_id,restaurant_order_id,kitchen_order_id) REFERENCES kitchen_orders(tenant_id,restaurant_order_id,id) ON DELETE CASCADE,
  CONSTRAINT ksp_station FOREIGN KEY (tenant_id,branch_id,station_id) REFERENCES kitchen_stations(tenant_id,branch_id,id),
  CONSTRAINT ksp_actor FOREIGN KEY (tenant_id,handoff_by) REFERENCES users(tenant_id,id),
  CONSTRAINT ksp_resolver FOREIGN KEY (tenant_id,resolved_by) REFERENCES users(tenant_id,id),
  CONSTRAINT ksp_printer FOREIGN KEY (tenant_id,printed_by) REFERENCES users(tenant_id,id),
  CONSTRAINT ksp_route CHECK (routing_source_version = 1 AND routing_revision >= 0 AND btrim(station_name) <> '' AND btrim(station_name_ar) <> ''),
  CONSTRAINT ksp_departure CHECK ((left_screen_at IS NULL) = (departure_reason IS NULL) AND departure_reason IN ('served','cancelled','withdrawn','dismissed','settled')),
  CONSTRAINT ksp_receipt CHECK (CASE WHEN handoff_state IS NULL THEN num_nonnulls(handoff_revision,handoff_at,handoff_by,handoff_digest) = 0 AND NOT delivery_required ELSE handoff_state IN ('unspecified','uncertain','handed','not_handed','resolved') AND num_nonnulls(handoff_revision,handoff_at,handoff_by,handoff_digest) = 4 AND handoff_revision > 0 AND handoff_digest ~ '^[a-f0-9]{64}$' AND delivery_required = (handoff_state IN ('unspecified','uncertain') OR (handoff_state = 'not_handed' AND dispatched_at IS NULL)) END),
  CONSTRAINT ksp_resolution CHECK (CASE WHEN handoff_state = 'resolved' THEN num_nonnulls(resolved_at,resolved_by,resolution_reason,resolution_outcome) = 4 AND btrim(resolution_reason) <> '' AND resolution_outcome IN ('received','not_received') AND (resolution_outcome = 'not_received') = (dispatched_at IS NOT NULL) ELSE num_nonnulls(resolved_at,resolved_by,resolution_reason,resolution_outcome) = 0 END),
  CONSTRAINT ksp_dispatch CHECK (CASE WHEN dispatched_at IS NULL THEN dispatch_source IS NULL ELSE dispatch_source IS NOT NULL AND CASE WHEN handoff_state IS NULL THEN dispatch_source = 'online' ELSE dispatch_source = 'recovery' AND (handoff_state = 'not_handed' OR (handoff_state = 'resolved' AND resolution_outcome = 'not_received')) END END),
  CONSTRAINT ksp_print CHECK (num_nonnulls(printed_at,printed_by,print_origin) IN (0,3) AND print_origin IN ('online','offline','inherited'))
);
CREATE INDEX ksp_cursor ON kitchen_station_portions(tenant_id,branch_id,station_id,updated_at,id);
CREATE INDEX ksp_live ON kitchen_station_portions(tenant_id,branch_id,station_id) WHERE left_screen_at IS NULL;
CREATE INDEX ksp_delivery ON kitchen_station_portions(tenant_id,branch_id,station_id,updated_at) WHERE delivery_required;
CREATE INDEX ksp_projection ON kitchen_station_portions(tenant_id,restaurant_order_id,kitchen_order_id);
ALTER TABLE kitchen_order_items ADD COLUMN station_portion_id uuid,
  ADD CONSTRAINT koi_portion FOREIGN KEY (tenant_id,kitchen_order_id,station_portion_id)
  REFERENCES kitchen_station_portions(tenant_id,kitchen_order_id,id);
--> statement-breakpoint
CREATE FUNCTION ks_require_general() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kitchen_stations_enabled AND NOT EXISTS (
    SELECT FROM kitchen_stations WHERE tenant_id=NEW.tenant_id AND branch_id=NEW.id AND is_general AND is_active
  ) THEN RAISE check_violation USING MESSAGE='KITCHEN_DEFAULT_STATION_REQUIRED'; END IF;
  IF TG_OP='UPDATE' AND NEW.kitchen_station_revision < OLD.kitchen_station_revision THEN
    RAISE check_violation USING MESSAGE='Kitchen revision decreased';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ks_enable BEFORE INSERT OR UPDATE OF kitchen_stations_enabled,kitchen_station_revision
  ON branches FOR EACH ROW EXECUTE FUNCTION ks_require_general();

CREATE FUNCTION ks_keep_general() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.is_general AND EXISTS (SELECT FROM branches WHERE tenant_id=OLD.tenant_id AND id=OLD.branch_id
      AND kitchen_stations_enabled) THEN RAISE check_violation USING MESSAGE='KITCHEN_DEFAULT_STATION_REQUIRED'; END IF;
    RETURN OLD;
  END IF;
  IF (NEW.tenant_id,NEW.branch_id,NEW.id,NEW.is_general) IS DISTINCT FROM
     (OLD.tenant_id,OLD.branch_id,OLD.id,OLD.is_general) THEN
    RAISE check_violation USING MESSAGE='Station identity is permanent';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ks_identity BEFORE UPDATE OR DELETE ON kitchen_stations FOR EACH ROW EXECUTE FUNCTION ks_keep_general();
--> statement-breakpoint
CREATE FUNCTION ks_membership() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE version integer; parent_id uuid;
BEGIN
  IF TG_TABLE_NAME='kitchen_orders' THEN
    IF OLD.routing_version <> NEW.routing_version THEN RAISE check_violation USING MESSAGE='Immutable routing version'; END IF;
    RETURN NEW;
  END IF;
  SELECT routing_version,restaurant_order_id INTO version,parent_id FROM kitchen_orders WHERE tenant_id=NEW.tenant_id AND id=NEW.kitchen_order_id;
  IF NOT FOUND THEN RAISE foreign_key_violation USING MESSAGE='Missing kitchen batch'; END IF;
  IF TG_TABLE_NAME='kitchen_station_portions' THEN
    IF version <> 1 THEN RAISE check_violation USING MESSAGE='Legacy batch'; END IF;
  ELSIF (version=1) <> (NEW.station_portion_id IS NOT NULL) OR (version=1 AND NEW.submitted_quantity IS NULL) THEN
    RAISE check_violation USING MESSAGE='Invalid allocation membership';
  ELSIF NOT EXISTS (SELECT FROM restaurant_order_items WHERE tenant_id=NEW.tenant_id
    AND id=NEW.restaurant_order_item_id AND (version <> 1 OR order_id=parent_id)) THEN
    RAISE foreign_key_violation USING MESSAGE='Allocation outside order';
  ELSIF TG_OP='UPDATE' AND (OLD.station_portion_id,OLD.kitchen_order_id,OLD.tenant_id,OLD.restaurant_order_item_id)
    IS DISTINCT FROM (NEW.station_portion_id,NEW.kitchen_order_id,NEW.tenant_id,NEW.restaurant_order_item_id) THEN
    RAISE check_violation USING MESSAGE='Immutable allocation membership';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ko_version BEFORE UPDATE OF routing_version ON kitchen_orders FOR EACH ROW EXECUTE FUNCTION ks_membership();
CREATE TRIGGER ksp_version BEFORE INSERT ON kitchen_station_portions FOR EACH ROW EXECUTE FUNCTION ks_membership();
CREATE TRIGGER koi_membership BEFORE INSERT OR UPDATE OF tenant_id,kitchen_order_id,restaurant_order_item_id,station_portion_id,submitted_quantity
  ON kitchen_order_items FOR EACH ROW EXECUTE FUNCTION ks_membership();
--> statement-breakpoint
CREATE FUNCTION ksp_preserve() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.id,OLD.tenant_id,OLD.branch_id,OLD.restaurant_order_id,OLD.kitchen_order_id,OLD.station_id,
      OLD.station_name,OLD.station_name_ar,OLD.routing_revision,OLD.routing_source_version) IS DISTINCT FROM
     (NEW.id,NEW.tenant_id,NEW.branch_id,NEW.restaurant_order_id,NEW.kitchen_order_id,NEW.station_id,
      NEW.station_name,NEW.station_name_ar,NEW.routing_revision,NEW.routing_source_version)
    OR (OLD.printed_at IS NOT NULL AND (OLD.printed_at,OLD.printed_by,OLD.print_origin)
      IS DISTINCT FROM (NEW.printed_at,NEW.printed_by,NEW.print_origin))
    OR (OLD.dispatched_at IS NOT NULL AND (OLD.dispatched_at,OLD.dispatch_source)
      IS DISTINCT FROM (NEW.dispatched_at,NEW.dispatch_source))
    OR (OLD.left_screen_at IS NOT NULL AND (OLD.left_screen_at,OLD.departure_reason)
      IS DISTINCT FROM (NEW.left_screen_at,NEW.departure_reason))
    OR (OLD.resolved_at IS NOT NULL AND (OLD.resolved_at,OLD.resolved_by,OLD.resolution_reason,OLD.resolution_outcome)
      IS DISTINCT FROM (NEW.resolved_at,NEW.resolved_by,NEW.resolution_reason,NEW.resolution_outcome))
    OR (OLD.handoff_revision IS NOT NULL AND
      (OLD.handoff_revision,OLD.handoff_state,OLD.handoff_at,OLD.handoff_by,OLD.handoff_digest)
      IS DISTINCT FROM (NEW.handoff_revision,NEW.handoff_state,NEW.handoff_at,NEW.handoff_by,NEW.handoff_digest)
      AND (NEW.handoff_revision IS NULL OR NEW.handoff_revision <= OLD.handoff_revision
        OR OLD.handoff_state IN ('handed','resolved') OR OLD.dispatched_at IS NOT NULL))
  THEN RAISE check_violation USING MESSAGE='Immutable station evidence'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ksp_history BEFORE UPDATE ON kitchen_station_portions FOR EACH ROW EXECUTE FUNCTION ksp_preserve();
--> statement-breakpoint
CREATE FUNCTION ksp_delivery_summary() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE kitchen_orders SET updated_at=clock_timestamp(), offline_delivery_required=EXISTS (
    SELECT FROM kitchen_station_portions WHERE tenant_id=NEW.tenant_id
      AND kitchen_order_id=NEW.kitchen_order_id AND delivery_required
  ) WHERE tenant_id=NEW.tenant_id AND id=NEW.kitchen_order_id AND routing_version=1;
  RETURN NEW;
END $$;
CREATE TRIGGER ksp_summary AFTER INSERT OR UPDATE OF delivery_required ON kitchen_station_portions
  FOR EACH ROW EXECUTE FUNCTION ksp_delivery_summary();
--> statement-breakpoint
ALTER TABLE public.kitchen_stations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.kitchen_stations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.kitchen_stations FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.kitchen_stations FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.kitchen_stations AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE public.kitchen_stations TO app_user;
--> statement-breakpoint
ALTER TABLE public.kitchen_station_assignments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.kitchen_station_assignments FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.kitchen_station_assignments FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.kitchen_station_assignments FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.kitchen_station_assignments AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.kitchen_station_assignments TO app_user;
--> statement-breakpoint
ALTER TABLE public.kitchen_station_portions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.kitchen_station_portions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.kitchen_station_portions FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.kitchen_station_portions FOR ALL TO app_user
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON public.kitchen_station_portions AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE public.kitchen_station_portions TO app_user;

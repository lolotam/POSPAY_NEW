-- The tenant owns the enrollment. Restaurant eligibility is checked against
-- branches.activity_id and activities.business_type. Actors are users.id.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM settings WHERE tenant_id IS NOT NULL AND key IN
    ('pos_offline_idle_minutes','pos_offline_customer_cap','pos_offline_device_cap')
    GROUP BY tenant_id,key HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Duplicate offline settings require explicit reconciliation';
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE tenants ADD COLUMN pos_offline_settings_revision bigint NOT NULL DEFAULT 0 CONSTRAINT tenants_offline_revision_check CHECK (pos_offline_settings_revision>=0);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_setting ON settings(tenant_id,key)
  WHERE key IN ('pos_offline_idle_minutes','pos_offline_customer_cap','pos_offline_device_cap');
--> statement-breakpoint
CREATE UNIQUE INDEX offline_profile_parent ON pos_profiles(tenant_id,branch_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_activity_parent ON branches(tenant_id,activity_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_membership_parent ON account_tenants(tenant_id,id);
--> statement-breakpoint

CREATE TABLE pos_offline_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  installation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  activity_id uuid NOT NULL,
  pos_profile_id uuid NOT NULL,
  label varchar(100) NOT NULL CONSTRAINT pos_offline_devices_rule_0 CHECK (btrim(label)<>''),
  receipt_prefix varchar(8) NOT NULL CONSTRAINT pos_offline_devices_rule_1 CHECK (receipt_prefix ~ '^[0-9A-F]{8}$'),
  public_key jsonb NOT NULL,
  key_thumbprint varchar(64) NOT NULL CONSTRAINT pos_offline_devices_rule_2 CHECK (key_thumbprint ~ '^[a-f0-9]{64}$'),
  grant_version integer NOT NULL DEFAULT 1 CONSTRAINT pos_offline_devices_rule_3 CHECK (grant_version>0),
  last_received_sequence bigint NOT NULL DEFAULT 0 CONSTRAINT pos_offline_devices_rule_4 CHECK (last_received_sequence>=0),
  last_receipt_sequence bigint NOT NULL DEFAULT 0 CONSTRAINT pos_offline_devices_rule_5 CHECK (last_receipt_sequence>=0),
  last_sync_at timestamptz,
  storage_gap jsonb,
  enrolled_by uuid NOT NULL,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid,
  revoked_at timestamptz,
  revocation_reason text,
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,branch_id,id),
  UNIQUE (tenant_id,receipt_prefix),
  CONSTRAINT pos_offline_devices_rule_6 CHECK ((revoked_at IS NULL AND revoked_by IS NULL AND revocation_reason IS NULL) OR
    (revoked_at IS NOT NULL AND revoked_by IS NOT NULL AND nullif(btrim(revocation_reason),'') IS NOT NULL)),
  FOREIGN KEY (tenant_id,activity_id) REFERENCES activities(tenant_id,id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id,activity_id,branch_id) REFERENCES branches(tenant_id,activity_id,id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id,branch_id,pos_profile_id) REFERENCES pos_profiles(tenant_id,branch_id,id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id,enrolled_by) REFERENCES users(tenant_id,id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id,revoked_by) REFERENCES users(tenant_id,id) DEFERRABLE INITIALLY DEFERRED
);
--> statement-breakpoint
ALTER TABLE pos_offline_devices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pos_offline_devices FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON pos_offline_devices FOR ALL TO app_user
  USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON pos_offline_devices AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON pos_offline_devices FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (label,grant_version,last_received_sequence,last_receipt_sequence,last_sync_at,storage_gap,revoked_at,revoked_by,revocation_reason) ON pos_offline_devices TO app_user;
--> statement-breakpoint

CREATE TABLE pos_offline_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  device_id uuid NOT NULL,
  user_id uuid NOT NULL,
  credential_id text NOT NULL,
  public_key bytea NOT NULL,
  algorithm integer NOT NULL CONSTRAINT pos_offline_credentials_rule_0 CHECK (algorithm=-7),
  user_handle text NOT NULL,
  rp_id text NOT NULL,
  origin text NOT NULL,
  sign_count bigint NOT NULL DEFAULT 0 CONSTRAINT pos_offline_credentials_rule_1 CHECK (sign_count>=0),
  version integer NOT NULL DEFAULT 1 CONSTRAINT pos_offline_credentials_rule_2 CHECK (version>0),
  registered_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,branch_id,id),
  FOREIGN KEY (tenant_id,branch_id,device_id) REFERENCES pos_offline_devices(tenant_id,branch_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) DEFERRABLE INITIALLY DEFERRED,
  UNIQUE (tenant_id,branch_id,device_id,user_id,id)
);
--> statement-breakpoint
ALTER TABLE pos_offline_credentials ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pos_offline_credentials FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON pos_offline_credentials FOR ALL TO app_user
  USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON pos_offline_credentials AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON pos_offline_credentials FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (sign_count,revoked_at) ON pos_offline_credentials TO app_user;
--> statement-breakpoint

CREATE TABLE pos_offline_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  device_id uuid NOT NULL,
  user_id uuid NOT NULL,
  membership_id uuid,
  credential_id uuid NOT NULL,
  credential_version integer NOT NULL CONSTRAINT pos_offline_grants_rule_0 CHECK (credential_version>0),
  grant_version integer NOT NULL CONSTRAINT pos_offline_grants_rule_1 CHECK (grant_version>0),
  signing_key_id varchar(64) NOT NULL,
  grant_digest varchar(64) NOT NULL CONSTRAINT pos_offline_grants_rule_2 CHECK (grant_digest ~ '^[a-f0-9]{64}$'),
  permissions jsonb NOT NULL,
  idle_minutes integer NOT NULL CONSTRAINT pos_offline_grants_rule_3 CHECK (idle_minutes>0),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revocation_reason text,
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,branch_id,id),
  FOREIGN KEY (tenant_id,branch_id,device_id) REFERENCES pos_offline_devices(tenant_id,branch_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT pos_offline_grants_rule_4 CHECK (expires_at>issued_at AND expires_at<=issued_at+interval '24 hours'),
  CONSTRAINT pos_offline_grants_rule_5 CHECK ((revoked_at IS NULL AND revocation_reason IS NULL) OR
    (revoked_at IS NOT NULL AND nullif(btrim(revocation_reason),'') IS NOT NULL)),
  FOREIGN KEY (tenant_id,membership_id) REFERENCES account_tenants(tenant_id,id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id,branch_id,device_id,user_id,credential_id)
    REFERENCES pos_offline_credentials(tenant_id,branch_id,device_id,user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE pos_offline_grants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pos_offline_grants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON pos_offline_grants FOR ALL TO app_user
  USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON pos_offline_grants AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON pos_offline_grants FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (revoked_at,revocation_reason) ON pos_offline_grants TO app_user;
--> statement-breakpoint

CREATE TABLE pos_offline_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  user_id uuid NOT NULL,
  device_id uuid,
  purpose varchar(32) NOT NULL,
  challenge_digest varchar(64) NOT NULL CONSTRAINT pos_offline_challenges_rule_0 CHECK (challenge_digest ~ '^[a-f0-9]{64}$'),
  session_digest varchar(64) CONSTRAINT pos_offline_challenges_rule_1 CHECK (session_digest ~ '^[a-f0-9]{64}$'),
  binding jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,branch_id,id),
  FOREIGN KEY (tenant_id,branch_id,device_id) REFERENCES pos_offline_devices(tenant_id,branch_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE,
  CONSTRAINT pos_offline_challenges_rule_2 CHECK ((device_id IS NULL)=(purpose='enroll')),
  CONSTRAINT pos_offline_challenges_rule_3 CHECK ((purpose IN ('enroll','credential_register','credential_assert','grant_issue','prepare','sync') AND session_digest IS NOT NULL)
    OR (purpose IN ('quarantine_upload','quarantine_ack') AND session_digest IS NULL
      AND binding ?& ARRAY['grantDigest','installationId','keyThumbprint','requestDigest'])),
  FOREIGN KEY (tenant_id,branch_id) REFERENCES branches(tenant_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE pos_offline_challenges ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pos_offline_challenges FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON pos_offline_challenges FOR ALL TO app_user
  USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON pos_offline_challenges AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON pos_offline_challenges FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (consumed_at) ON pos_offline_challenges TO app_user;
--> statement-breakpoint
CREATE UNIQUE INDEX offline_active_installation ON pos_offline_devices(tenant_id,installation_id) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX offline_active_key ON pos_offline_devices(tenant_id,key_thumbprint) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX offline_personal_binding ON pos_offline_credentials(tenant_id,device_id,user_id) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX offline_active_credential ON pos_offline_credentials(rp_id,credential_id) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE INDEX offline_challenge_expiry ON pos_offline_challenges(expires_at);
--> statement-breakpoint
ALTER TABLE restaurant_orders ADD COLUMN client_order_id uuid, ADD COLUMN origin_device_id uuid, ADD CONSTRAINT offline_order_origin FOREIGN KEY(tenant_id,branch_id,origin_device_id) REFERENCES pos_offline_devices(tenant_id,branch_id,id) ON DELETE SET NULL (origin_device_id);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_warehouses_parent ON warehouses(tenant_id,branch_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_restaurant_orders_parent ON restaurant_orders(tenant_id,branch_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_client_order ON restaurant_orders(tenant_id,client_order_id) WHERE client_order_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE kitchen_orders
  ADD COLUMN offline_submitted_at timestamptz,
  ADD COLUMN offline_handoff varchar(24),
  ADD COLUMN offline_handoff_revision integer,
  ADD COLUMN offline_handoff_digest varchar(64),
  ADD COLUMN offline_handoff_at timestamptz,
  ADD COLUMN offline_handoff_by uuid,
  ADD COLUMN offline_delivery_required boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT ko_offline_owner UNIQUE (tenant_id,restaurant_order_id,id),
  ADD CONSTRAINT ko_offline_actor FOREIGN KEY (tenant_id,offline_handoff_by) REFERENCES users(tenant_id,id) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT ko_offline_state CHECK ((offline_submitted_at IS NULL AND offline_handoff IS NULL AND offline_handoff_revision IS NULL AND offline_handoff_digest IS NULL AND offline_handoff_at IS NULL AND offline_handoff_by IS NULL AND NOT offline_delivery_required) OR (offline_submitted_at IS NOT NULL AND offline_handoff IS NOT NULL AND offline_handoff IN ('unspecified','handed','not_handed','uncertain','resolved') AND offline_handoff_revision IS NOT NULL AND offline_handoff_revision > 0 AND offline_handoff_digest IS NOT NULL AND offline_handoff_digest ~ '^[a-f0-9]{64}$' AND offline_handoff_at IS NOT NULL AND offline_handoff_by IS NOT NULL AND offline_delivery_required = (offline_handoff IN ('unspecified','not_handed','uncertain'))));
--> statement-breakpoint
CREATE INDEX ko_offline_delivery ON kitchen_orders(tenant_id,restaurant_order_id,id) WHERE offline_delivery_required;
--> statement-breakpoint
CREATE TABLE pos_offline_actions (
  kitchen_order_id uuid,
  CONSTRAINT offline_action_batch FOREIGN KEY (tenant_id,restaurant_order_id,kitchen_order_id) REFERENCES kitchen_orders(tenant_id,restaurant_order_id,id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT offline_batch_parent CHECK (kitchen_order_id IS NULL OR restaurant_order_id IS NOT NULL),
  id uuid NOT NULL PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  device_id uuid NOT NULL,
  grant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  membership_id uuid,
  pos_profile_id uuid NOT NULL,
  pos_opening_entry_id uuid NOT NULL,
  warehouse_id uuid NOT NULL,
  client_order_id uuid NOT NULL,
  restaurant_order_id uuid,
  device_sequence bigint NOT NULL,
  idempotency_key uuid NOT NULL,
  operation varchar(50) NOT NULL,
  origin varchar(12) NOT NULL,
  command_digest varchar(64) NOT NULL,
  request_hash varchar(64),
  request_body jsonb NOT NULL,
  depends_on jsonb NOT NULL,
  snapshot_id uuid NOT NULL,
  base_version timestamptz,
  captured_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  state varchar(32) NOT NULL,
  reason_code varchar(80),
  result jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_offline_actions_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT pos_offline_actions_device_fk FOREIGN KEY (tenant_id,branch_id,device_id) REFERENCES pos_offline_devices(tenant_id,branch_id,id) ON DELETE CASCADE,
  CONSTRAINT pos_offline_actions_grant_fk FOREIGN KEY (tenant_id,branch_id,grant_id) REFERENCES pos_offline_grants(tenant_id,branch_id,id) ON DELETE CASCADE,
  CONSTRAINT pos_offline_actions_user_fk FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT pos_offline_actions_membership_fk FOREIGN KEY (tenant_id,membership_id) REFERENCES account_tenants(tenant_id,id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT pos_offline_actions_profile_fk FOREIGN KEY (tenant_id,branch_id,pos_profile_id) REFERENCES pos_profiles(tenant_id,branch_id,id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT pos_offline_actions_opening_fk FOREIGN KEY (tenant_id,branch_id,pos_opening_entry_id) REFERENCES pos_opening_entries(tenant_id,branch_id,id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT pos_offline_actions_warehouse_fk FOREIGN KEY (tenant_id,branch_id,warehouse_id) REFERENCES warehouses(tenant_id,branch_id,id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT pos_offline_actions_order_fk FOREIGN KEY (tenant_id,branch_id,restaurant_order_id) REFERENCES restaurant_orders(tenant_id,branch_id,id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT pos_offline_actions_rule_0 CHECK (device_sequence > 0),
  CONSTRAINT pos_offline_actions_rule_1 CHECK (operation IN ('order.create','order.update','line.add','line.update','line.remove','kitchen.send','kitchen.handoff','sale.create','order.complete')),
  CONSTRAINT pos_offline_actions_rule_2 CHECK (origin IN ('online','offline')),
  CONSTRAINT pos_offline_actions_rule_3 CHECK (command_digest ~ '^[0-9a-f]{64}$' AND (request_hash IS NULL OR request_hash ~ '^[0-9a-f]{64}$')),
  CONSTRAINT pos_offline_actions_rule_4 CHECK (jsonb_typeof(depends_on)='array' AND jsonb_typeof(request_body)='object'),
  CONSTRAINT pos_offline_actions_rule_5 CHECK (state IN ('queued','uploading','unknown','blocked','conflict','rejected','quarantined','confirmed','resolved','prepared_uncertain'))
);
--> statement-breakpoint
ALTER TABLE pos_offline_actions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pos_offline_actions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON pos_offline_actions FOR ALL TO app_user
  USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON pos_offline_actions AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON pos_offline_actions FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (kitchen_order_id,restaurant_order_id,confirmed_at,state,reason_code,result,updated_at) ON pos_offline_actions TO app_user;
--> statement-breakpoint
CREATE UNIQUE INDEX offline_action_tenant ON pos_offline_actions(tenant_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_action_parent ON pos_offline_actions(tenant_id,branch_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_command_key ON pos_offline_actions(tenant_id,idempotency_key);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_sequence ON pos_offline_actions(tenant_id,device_id,device_sequence);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_create_once ON pos_offline_actions(tenant_id,client_order_id) WHERE operation = 'order.create' AND state = 'confirmed';
--> statement-breakpoint
CREATE INDEX offline_by_state ON pos_offline_actions(tenant_id,branch_id,state,received_at,id);
--> statement-breakpoint
CREATE INDEX offline_by_pos_opening_entry_id ON pos_offline_actions(tenant_id,branch_id,pos_opening_entry_id,received_at,id);
--> statement-breakpoint
CREATE INDEX offline_by_user_id ON pos_offline_actions(tenant_id,branch_id,user_id,received_at,id);
--> statement-breakpoint
CREATE INDEX offline_by_client_order_id ON pos_offline_actions(tenant_id,branch_id,client_order_id,received_at,id);
--> statement-breakpoint
CREATE TABLE pos_offline_reviews (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  action_id uuid NOT NULL,
  category varchar(32) NOT NULL,
  reason_code varchar(80) NOT NULL,
  state varchar(40) NOT NULL,
  revision bigint NOT NULL DEFAULT 1,
  chain_digest varchar(64),
  opened_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  confirmed_snapshot jsonb,
  resolved_by uuid,
  resolved_at timestamptz,
  resolution varchar(40),
  resolution_reason text,
  CONSTRAINT pos_offline_reviews_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT pos_offline_reviews_action_fk FOREIGN KEY (tenant_id,branch_id,action_id) REFERENCES pos_offline_actions(tenant_id,branch_id,id) ON DELETE CASCADE,
  CONSTRAINT pos_offline_reviews_user_fk FOREIGN KEY (tenant_id,resolved_by) REFERENCES users(tenant_id,id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT pos_offline_reviews_rule_0 CHECK (category IN ('conflict','quarantine','stock','delivery','late_sale')),
  CONSTRAINT pos_offline_reviews_rule_1 CHECK (revision > 0),
  CONSTRAINT pos_offline_reviews_rule_2 CHECK (chain_digest IS NULL OR chain_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT pos_offline_reviews_rule_3 CHECK ((resolved_at IS NULL AND resolved_by IS NULL AND resolution IS NULL AND resolution_reason IS NULL) OR (resolved_at IS NOT NULL AND resolved_by IS NOT NULL AND resolution IS NOT NULL AND nullif(btrim(resolution_reason),'') IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE pos_offline_reviews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pos_offline_reviews FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON pos_offline_reviews FOR ALL TO app_user
  USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON pos_offline_reviews AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON pos_offline_reviews FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (state,revision,updated_at,confirmed_snapshot,resolved_at,resolved_by,resolution,resolution_reason,chain_digest) ON pos_offline_reviews TO app_user;
--> statement-breakpoint
CREATE UNIQUE INDEX offline_case_action ON pos_offline_reviews(tenant_id,action_id);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_case_parent ON pos_offline_reviews(tenant_id,branch_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_case_owner ON pos_offline_reviews(tenant_id,branch_id,id,action_id);
--> statement-breakpoint
CREATE INDEX offline_open_cases ON pos_offline_reviews(tenant_id,branch_id,state,opened_at,id);
--> statement-breakpoint
CREATE TABLE pos_offline_action_events (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  action_id uuid NOT NULL,
  review_id uuid,
  event_type varchar(50) NOT NULL,
  actor_user_id uuid,
  decision_id uuid,
  decision_hash varchar(64),
  decision_result jsonb,
  review_revision bigint,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  details jsonb NOT NULL,
  CONSTRAINT pos_offline_action_events_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT pos_offline_action_events_action_fk FOREIGN KEY (tenant_id,branch_id,action_id) REFERENCES pos_offline_actions(tenant_id,branch_id,id) ON DELETE CASCADE,
  CONSTRAINT pos_offline_action_events_review_fk FOREIGN KEY (tenant_id,branch_id,review_id,action_id) REFERENCES pos_offline_reviews(tenant_id,branch_id,id,action_id) ON DELETE CASCADE,
  CONSTRAINT pos_offline_action_events_user_fk FOREIGN KEY (tenant_id,actor_user_id) REFERENCES users(tenant_id,id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT pos_offline_action_events_rule_0 CHECK (review_revision IS NULL OR review_revision > 0),
  CONSTRAINT pos_offline_action_events_rule_1 CHECK ((decision_id IS NULL AND decision_hash IS NULL AND decision_result IS NULL) OR (decision_id IS NOT NULL AND decision_hash IS NOT NULL AND decision_hash ~ '^[0-9a-f]{64}$' AND decision_result IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE pos_offline_action_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pos_offline_action_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON pos_offline_action_events FOR ALL TO app_user
  USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY branch_scope_policy ON pos_offline_action_events AS RESTRICTIVE FOR ALL TO app_user
  USING (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()))
  WITH CHECK (pospay_branch_scope_all() OR branch_id=ANY(pospay_branch_scope_ids()));
--> statement-breakpoint
REVOKE ALL ON pos_offline_action_events FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON pos_offline_action_events TO app_user;
--> statement-breakpoint
CREATE UNIQUE INDEX offline_decision_once ON pos_offline_action_events(tenant_id,decision_id) WHERE decision_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX offline_history ON pos_offline_action_events(tenant_id,branch_id,action_id,recorded_at,id);
--> statement-breakpoint
CREATE FUNCTION offline_guard_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='pos_offline_actions' THEN
    IF (to_jsonb(OLD) - ARRAY['sale_id','kitchen_order_id','restaurant_order_id','confirmed_at','state','reason_code','result','updated_at'])
       = (to_jsonb(NEW) - ARRAY['sale_id','kitchen_order_id','restaurant_order_id','confirmed_at','state','reason_code','result','updated_at'])
       AND OLD.state NOT IN ('confirmed','resolved') THEN RETURN NEW; END IF;
  ELSIF TG_TABLE_NAME='pos_offline_reviews' THEN
    IF NEW.revision=OLD.revision+1 AND OLD.resolved_at IS NULL THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Immutable offline evidence or stale revision' USING ERRCODE='23514';
END $$;
--> statement-breakpoint
CREATE TRIGGER offline_history_update BEFORE UPDATE ON pos_offline_actions FOR EACH ROW EXECUTE FUNCTION offline_guard_history();
--> statement-breakpoint
CREATE TRIGGER offline_history_update BEFORE UPDATE ON pos_offline_reviews FOR EACH ROW EXECUTE FUNCTION offline_guard_history();
--> statement-breakpoint
CREATE TRIGGER offline_history_update BEFORE UPDATE ON pos_offline_action_events FOR EACH ROW EXECUTE FUNCTION offline_guard_history();

--> statement-breakpoint
GRANT UPDATE (expires_at) ON pos_offline_challenges TO app_user;
--> statement-breakpoint
-- Preserve recent consumed assertions until the five-minute issuance window closes.
-- Only an insert into this register's branch can schedule expiry work.
-- app_user has neither DELETE on the table nor EXECUTE on this trigger.
CREATE FUNCTION public.cleanup_offline_challenges() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off AS $$
BEGIN
  DELETE FROM public.pos_offline_challenges c
  USING (
    SELECT tenant_id, id FROM public.pos_offline_challenges
    WHERE tenant_id = NEW.tenant_id AND branch_id = NEW.branch_id
      AND expires_at <= now() AND (consumed_at IS NULL OR consumed_at <= now() - interval '5 minutes')
    ORDER BY expires_at LIMIT 256 FOR UPDATE SKIP LOCKED
  ) expired
  WHERE c.tenant_id = expired.tenant_id AND c.id = expired.id;
  RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cleanup_offline_challenges() FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE TRIGGER offline_challenge_expiry_cleanup
AFTER INSERT ON public.pos_offline_challenges
FOR EACH ROW EXECUTE FUNCTION public.cleanup_offline_challenges();

--> statement-breakpoint
ALTER TABLE sales ADD COLUMN offline_receipt_no varchar(64);
--> statement-breakpoint
ALTER TABLE sales ADD CONSTRAINT offline_sale_format CHECK (offline_receipt_no IS NULL OR offline_receipt_no ~ '^OFF-[A-F0-9]{8}-[0-9]{8,}$');
--> statement-breakpoint
CREATE UNIQUE INDEX offline_sale_receipt ON sales(tenant_id,offline_receipt_no) WHERE offline_receipt_no IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX offline_cash_invoice ON sales(tenant_id,branch_id,restaurant_order_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_cash_association ON sales(tenant_id,id,offline_receipt_no);

--> statement-breakpoint
ALTER TABLE pos_offline_actions ADD COLUMN offline_receipt_no varchar(64);
--> statement-breakpoint
ALTER TABLE pos_offline_actions ADD COLUMN sale_id uuid;
--> statement-breakpoint
ALTER TABLE pos_offline_actions ADD COLUMN currency varchar(3);
--> statement-breakpoint
ALTER TABLE pos_offline_actions ADD COLUMN amount numeric(14,3);
--> statement-breakpoint
ALTER TABLE pos_offline_actions ADD COLUMN cash_retained numeric(14,3);
--> statement-breakpoint
ALTER TABLE pos_offline_actions ADD CONSTRAINT offline_action_format CHECK (offline_receipt_no IS NULL OR offline_receipt_no ~ '^OFF-[A-F0-9]{8}-[0-9]{8,}$');
--> statement-breakpoint
ALTER TABLE pos_offline_actions ADD CONSTRAINT offline_action_money CHECK ((operation <> 'sale.create' AND amount IS NULL AND currency IS NULL AND cash_retained IS NULL AND offline_receipt_no IS NULL) OR (operation = 'sale.create' AND currency IS NOT NULL AND currency ~ '^[A-Z]{3}$' AND amount IS NOT NULL AND amount >= 0 AND cash_retained IS NOT NULL AND cash_retained BETWEEN 0 AND amount));
--> statement-breakpoint
ALTER TABLE pos_offline_actions ADD CONSTRAINT offline_action_invoice CHECK (sale_id IS NULL OR (restaurant_order_id IS NOT NULL AND operation IN ('sale.create','order.complete')));
--> statement-breakpoint
CREATE UNIQUE INDEX offline_cash_parent ON pos_offline_actions(tenant_id,branch_id,restaurant_order_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX offline_action_receipt ON pos_offline_actions(tenant_id,offline_receipt_no) WHERE offline_receipt_no IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX offline_cash_source ON pos_offline_actions(tenant_id,branch_id,id,pos_opening_entry_id,sale_id);
--> statement-breakpoint
ALTER TABLE pos_offline_actions ADD CONSTRAINT offline_cash_sale_fk FOREIGN KEY (tenant_id,branch_id,restaurant_order_id,sale_id) REFERENCES sales(tenant_id,branch_id,restaurant_order_id,id) DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE pos_offline_actions ADD CONSTRAINT offline_cash_receipt_fk FOREIGN KEY (tenant_id,sale_id,offline_receipt_no) REFERENCES sales(tenant_id,id,offline_receipt_no) DEFERRABLE INITIALLY DEFERRED;

--> statement-breakpoint
ALTER TABLE restaurant_orders ADD COLUMN pending_offline_action_id uuid;
--> statement-breakpoint
ALTER TABLE restaurant_orders ADD CONSTRAINT offline_cash_guard_fk FOREIGN KEY (tenant_id,branch_id,id,pending_offline_action_id) REFERENCES pos_offline_actions(tenant_id,branch_id,restaurant_order_id,id) DEFERRABLE INITIALLY DEFERRED;

--> statement-breakpoint
ALTER TABLE pos_offline_reviews ADD COLUMN original_amount numeric(14,3);
--> statement-breakpoint
ALTER TABLE pos_offline_reviews ADD COLUMN unresolved_amount numeric(14,3);
--> statement-breakpoint
ALTER TABLE pos_offline_reviews ADD COLUMN currency varchar(3);
--> statement-breakpoint
ALTER TABLE pos_offline_reviews ADD COLUMN result_sale_id uuid;
--> statement-breakpoint
ALTER TABLE pos_offline_reviews ADD COLUMN reconciliation_reference varchar(255);
--> statement-breakpoint
ALTER TABLE pos_offline_reviews ADD CONSTRAINT offline_exposure CHECK ((original_amount IS NULL AND unresolved_amount IS NULL AND currency IS NULL) OR (original_amount IS NOT NULL AND unresolved_amount IS NOT NULL AND currency IS NOT NULL AND currency ~ '^[A-Z]{3}$' AND unresolved_amount BETWEEN 0 AND original_amount AND (resolved_at IS NULL OR unresolved_amount=0)));
--> statement-breakpoint
ALTER TABLE pos_offline_reviews ADD CONSTRAINT offline_cash_review_fk FOREIGN KEY (tenant_id,branch_id,result_sale_id) REFERENCES sales(tenant_id,branch_id,id) DEFERRABLE INITIALLY DEFERRED;

--> statement-breakpoint
CREATE UNIQUE INDEX offline_cash_closing ON pos_closing_entries(tenant_id,branch_id,opening_entry_id,id);

--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD COLUMN opening_entry_id uuid;
--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD COLUMN closing_entry_id uuid;
--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD COLUMN sale_id uuid;
--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD COLUMN currency varchar(3);
--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD COLUMN sale_amount numeric(14,3);
--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD COLUMN cash_retained numeric(14,3);
--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD COLUMN cash_already_counted numeric(14,3);
--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD COLUMN cash_received_separately numeric(14,3);
--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD COLUMN auto_post_sales boolean;
--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD COLUMN adjustment_voucher_id uuid;
--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD CONSTRAINT offline_late_evidence CHECK ((event_type <> 'late_sale_reconciled' AND opening_entry_id IS NULL AND closing_entry_id IS NULL AND sale_id IS NULL AND currency IS NULL AND sale_amount IS NULL AND cash_retained IS NULL AND cash_already_counted IS NULL AND cash_received_separately IS NULL AND auto_post_sales IS NULL AND adjustment_voucher_id IS NULL) OR (event_type = 'late_sale_reconciled' AND opening_entry_id IS NOT NULL AND closing_entry_id IS NOT NULL AND sale_id IS NOT NULL AND currency IS NOT NULL AND sale_amount IS NOT NULL AND cash_retained IS NOT NULL AND cash_already_counted IS NOT NULL AND cash_received_separately IS NOT NULL AND auto_post_sales IS NOT NULL AND actor_user_id IS NOT NULL AND decision_id IS NOT NULL AND action_id IS NOT NULL AND review_id IS NOT NULL AND review_revision IS NOT NULL AND currency ~ '^[A-Z]{3}$' AND cash_already_counted>=0 AND cash_received_separately>=0 AND cash_retained=cash_already_counted+cash_received_separately AND cash_retained<=sale_amount AND (adjustment_voucher_id IS NOT NULL)=(auto_post_sales AND cash_already_counted>0)));
--> statement-breakpoint
CREATE UNIQUE INDEX offline_late_once ON pos_offline_action_events(tenant_id,sale_id) WHERE event_type = 'late_sale_reconciled';
--> statement-breakpoint
CREATE UNIQUE INDEX offline_adjustment_once ON pos_offline_action_events(tenant_id,adjustment_voucher_id) WHERE adjustment_voucher_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD CONSTRAINT offline_cash_close_fk FOREIGN KEY (tenant_id,branch_id,opening_entry_id,closing_entry_id) REFERENCES pos_closing_entries(tenant_id,branch_id,opening_entry_id,id) DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE pos_offline_action_events ADD CONSTRAINT offline_cash_event_fk FOREIGN KEY (tenant_id,branch_id,action_id,opening_entry_id,sale_id) REFERENCES pos_offline_actions(tenant_id,branch_id,id,pos_opening_entry_id,sale_id) DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
GRANT UPDATE (sale_id) ON pos_offline_actions TO app_user;
--> statement-breakpoint
GRANT UPDATE (unresolved_amount,result_sale_id,reconciliation_reference) ON pos_offline_reviews TO app_user;

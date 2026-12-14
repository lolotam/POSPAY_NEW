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
ALTER TABLE tenants ADD COLUMN pos_offline_settings_revision bigint NOT NULL DEFAULT 0 CHECK (pos_offline_settings_revision>=0);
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
  label varchar(100) NOT NULL CHECK (btrim(label)<>''),
  receipt_prefix varchar(8) NOT NULL CHECK (receipt_prefix ~ '^[0-9A-F]{8}$'),
  public_key jsonb NOT NULL,
  key_thumbprint varchar(64) NOT NULL CHECK (key_thumbprint ~ '^[a-f0-9]{64}$'),
  grant_version integer NOT NULL DEFAULT 1 CHECK (grant_version>0),
  last_received_sequence bigint NOT NULL DEFAULT 0 CHECK (last_received_sequence>=0),
  last_receipt_sequence bigint NOT NULL DEFAULT 0 CHECK (last_receipt_sequence>=0),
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
  CHECK ((revoked_at IS NULL AND revoked_by IS NULL AND revocation_reason IS NULL) OR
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
  algorithm integer NOT NULL CHECK (algorithm=-7),
  user_handle text NOT NULL,
  rp_id text NOT NULL,
  origin text NOT NULL,
  sign_count bigint NOT NULL DEFAULT 0 CHECK (sign_count>=0),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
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
  credential_version integer NOT NULL CHECK (credential_version>0),
  grant_version integer NOT NULL CHECK (grant_version>0),
  signing_key_id varchar(64) NOT NULL,
  grant_digest varchar(64) NOT NULL CHECK (grant_digest ~ '^[a-f0-9]{64}$'),
  permissions jsonb NOT NULL,
  idle_minutes integer NOT NULL CHECK (idle_minutes>0),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revocation_reason text,
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,branch_id,id),
  FOREIGN KEY (tenant_id,branch_id,device_id) REFERENCES pos_offline_devices(tenant_id,branch_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (expires_at>issued_at AND expires_at<=issued_at+interval '24 hours'),
  CHECK ((revoked_at IS NULL AND revocation_reason IS NULL) OR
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
  challenge_digest varchar(64) NOT NULL CHECK (challenge_digest ~ '^[a-f0-9]{64}$'),
  session_digest varchar(64) CHECK (session_digest ~ '^[a-f0-9]{64}$'),
  binding jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,branch_id,id),
  FOREIGN KEY (tenant_id,branch_id,device_id) REFERENCES pos_offline_devices(tenant_id,branch_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE,
  CHECK ((device_id IS NULL)=(purpose='enroll')),
  CHECK ((purpose IN ('enroll','credential_register','credential_assert','grant_issue','prepare','sync') AND session_digest IS NOT NULL)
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

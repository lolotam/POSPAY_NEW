-- Only the standalone Android sandbox installs this function.
CREATE SCHEMA IF NOT EXISTS mobile_demo;
REVOKE ALL ON SCHEMA mobile_demo FROM PUBLIC;

CREATE OR REPLACE FUNCTION mobile_demo.provision_owner(new_account uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  person accounts%ROWTYPE;
  shop uuid := gen_random_uuid();
  activity uuid := gen_random_uuid();
BEGIN
  SELECT * INTO STRICT person FROM accounts WHERE id = new_account FOR UPDATE;
  IF EXISTS (SELECT FROM account_tenants WHERE account_id = person.id) THEN RETURN; END IF;

  INSERT INTO tenants (id, name, slug, email, country, currency, business_type, plan_expires_at)
    VALUES (shop, 'PosPay Demo', 'demo-' || replace(shop::text, '-', ''), person.email,
            'KW', 'KWD', 'retail', now() + interval '1 year');
  INSERT INTO activities (id, tenant_id, name, name_ar, business_type, is_default)
    VALUES (activity, shop, 'Retail', 'تجزئة', 'retail', true);
  INSERT INTO branches (tenant_id, activity_id, name, name_ar, code, is_default, is_active)
    VALUES (shop, activity, 'Demo Store', 'المتجر التجريبي', 'MAIN', true, true);
  INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at)
    VALUES (person.id, shop, 'owner', true, now());
  INSERT INTO users (account_id, tenant_id, email, password_hash, full_name, role, access_mode)
    VALUES (person.id, shop, person.email, '', person.full_name, 'owner', 'company');
END $$;
REVOKE ALL ON FUNCTION mobile_demo.provision_owner(uuid) FROM PUBLIC;

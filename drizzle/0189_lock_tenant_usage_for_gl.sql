-- Station 0189: the row of the usage of a company, locked before the accounts
-- of the ledger.
--
-- The row of `tenant_usage` is the row the storage trigger updates on every
-- insert into a tracked table, so a writer of the ledger and a writer of a
-- tracked table met on the two rows in the opposite order: the writer of the
-- ledger held the accounts of `chart_of_accounts` and asked for the row of
-- the usage, while the writer of the tracked table held the row of the usage
-- and asked for the accounts (40P01). The row of the usage is slot 12 of
-- docs/pospay/LOCK_ORDER.md and the accounts are slot 13: a writer of the
-- ledger that takes the row of the usage before the accounts removes the cycle.
--
-- The lock is taken by a SECURITY DEFINER function, because the row of the
-- usage is the row of the platform counters and the tenant role has SELECT
-- only (0138:13) and may not take FOR NO KEY UPDATE on it. The function
-- therefore refuses a company that is not the company of the
-- session: it takes the row of the usage of the company of the caller and
-- never the row of another company. The refusal is the code 42501, the code of
-- an insufficient privilege.
--
-- The file is the numbered migration 0189: drizzle-kit migrate applies it with
-- the journaled migrations, inside the ONE transaction it opens for the
-- pending files. The file carries no BEGIN, no COMMIT, no SET LOCAL and no
-- session-level lock_timeout of its own.
--
-- Every statement is rerun-safe: a second run creates nothing twice and fails
-- on nothing.
CREATE OR REPLACE FUNCTION public.lock_tenant_usage_for_gl(p_tenant_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $func$
DECLARE
  v_setting text;
  v_expected_tenant_id uuid;
BEGIN
  -- A lock of no company: the caller asked for a row that belongs to nobody.
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'tenant context mismatch' USING ERRCODE = '42501';
  END IF;

  -- The company of the session. An empty setting is no setting.
  v_setting := NULLIF(current_setting('app.tenant_id', true), '');

  IF v_setting IS NOT NULL THEN
    -- A setting that is not an identifier is not the company of a session:
    -- it is refused with the same code as a company that does not match.
    BEGIN
      v_expected_tenant_id := v_setting::uuid;
    EXCEPTION
      WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'tenant context mismatch' USING ERRCODE = '42501';
    END;
  ELSE
    -- A session with no company in it is the privileged login itself, and it
    -- asks for the row of the company it names. The test is the one the
    -- helper of 0158 uses (pospay_salon_rule_posted): the role of the
    -- session is not set and the session is a superuser or bypasses the row
    -- security of the tables. Any other session with no company in it is
    -- refused.
    v_expected_tenant_id := CASE
      WHEN current_setting('role', true) = 'none'
           AND EXISTS (
             SELECT 1
               FROM pg_catalog.pg_roles
              WHERE rolname = session_user
                AND (rolsuper OR rolbypassrls)
           )
      THEN p_tenant_id
    END;
  END IF;

  -- The company of the session and the company of the row must be one
  -- company.
  IF v_expected_tenant_id IS DISTINCT FROM p_tenant_id THEN
    RAISE EXCEPTION 'tenant context mismatch' USING ERRCODE = '42501';
  END IF;

  -- The row of the usage of the company, locked for the rest of the
  -- transaction. The lock is a NO KEY UPDATE: it moves the counters of the
  -- row, but it never changes its key, so a foreign key that names the row
  -- may take its KEY SHARE lock at the same time.
  PERFORM 1 FROM public.tenant_usage WHERE tenant_id = p_tenant_id FOR NO KEY UPDATE;
END;
$func$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lock_tenant_usage_for_gl(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.lock_tenant_usage_for_gl(uuid) TO app_user;

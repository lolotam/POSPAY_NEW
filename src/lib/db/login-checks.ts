import type { PoolClient } from 'pg'
import { getSharedPool, getTenantPool } from './pool'

// WSR-004. Every role the tenant login can become, itself included: none may be a superuser
// or have BYPASSRLS, and none may own a table in public (an owner skips RLS on tables without
// FORCE). MEMBER is used on purpose, not SET or USAGE: on PG16+ a membership granted
// WITH ADMIN TRUE, SET FALSE, INHERIT FALSE passes neither SET nor USAGE, yet the member can
// re-grant itself SET TRUE and then SET ROLE. MEMBER can only make the check refuse, never pass.
export const TENANT_LOGIN_CHECK = `SELECT
  coalesce(bool_or(r.rolsuper OR r.rolbypassrls), true) AS escalates,
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND pg_has_role(session_user, c.relowner, 'MEMBER')
  ) AS reaches_owner
FROM pg_catalog.pg_roles r WHERE pg_has_role(session_user, r.oid, 'MEMBER')`

const PRIVILEGED_LOGIN_CHECK = `SELECT session_user AS login, (r.rolsuper OR r.rolbypassrls) AS bypasses_rls
FROM pg_catalog.pg_roles r WHERE r.rolname = session_user`

/** Throws unless the connection's login cannot leave RLS. */
export async function assertUnprivilegedLogin(client: Pick<PoolClient, 'query'>): Promise<void> {
  const { rows } = await client.query<{ escalates: boolean; reaches_owner: boolean }>(TENANT_LOGIN_CHECK)
  const [login] = rows
  if (!login || login.escalates !== false || login.reaches_owner !== false) {
    throw new Error(
      'The DATABASE_URL login can become a superuser, a BYPASSRLS role or a table owner, so RLS would not hold. Use the pospay_tenant login (see .env.example).'
    )
  }
}

/**
 * Production startup check (WSR-004): the two URLs must be two different logins, the tenant
 * login must pass assertUnprivilegedLogin, and the privileged login must bypass RLS, because
 * withoutTenant reads tables under FORCE ROW LEVEL SECURITY. Compares the logins the database
 * reports, not the URL text. Does nothing outside production.
 */
export async function verifyDatabaseLogins(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') return

  const tenantClient = await getTenantPool().connect()
  let tenantLogin: string
  try {
    tenantLogin = (await tenantClient.query<{ login: string }>('SELECT session_user AS login')).rows[0].login
    await assertUnprivilegedLogin(tenantClient)
  } finally {
    tenantClient.release()
  }

  const privilegedClient = await getSharedPool().connect()
  try {
    const [privileged] = (await privilegedClient.query<{ login: string; bypasses_rls: boolean }>(PRIVILEGED_LOGIN_CHECK)).rows
    if (!privileged || privileged.bypasses_rls !== true) {
      throw new Error('The DATABASE_PRIVILEGED_URL login must be a superuser or have BYPASSRLS.')
    }
    if (privileged.login === tenantLogin) {
      throw new Error(`DATABASE_URL and DATABASE_PRIVILEGED_URL both log in as "${tenantLogin}"; they must be different logins.`)
    }
  } finally {
    privilegedClient.release()
  }
}

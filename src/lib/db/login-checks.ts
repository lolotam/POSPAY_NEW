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

// current_user is read as well: a connection that sets a role (connection option or
// ALTER ROLE ... SET role) runs as another role, so the checks below pass while the calls fail
// with 42501. The privileged connection must run as its own login.
export const PRIVILEGED_LOGIN_CHECK = `SELECT session_user AS login, current_user AS current_role, (r.rolsuper OR r.rolbypassrls) AS bypasses_rls,
  has_function_privilege(session_user, 'public.update_tenant_storage(uuid)', 'EXECUTE') AS can_run_storage_job
FROM pg_catalog.pg_roles r WHERE r.rolname = session_user`

// The tenant check runs the same setup a tenant transaction does, so it proves the login can
// actually enter the role the app uses. There is no tenant to scope to here, so the tenant id
// is the nil uuid: it only has to be a valid uuid for set_config.
const NIL_TENANT_ID = '00000000-0000-0000-0000-000000000000'

// Same rule as tenant-context: the role name is interpolated into SET LOCAL ROLE, so it is
// restricted to identifiers and to PostgreSQL's 63 byte role name limit.
const VALID_ROLE_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/
const MAX_ROLE_NAME_LENGTH = 63

/**
 * The state of the recount of the storage of the platform.
 *
 * Station 4.13, P2-1 (decision of the platform lead, 2026-12-14): a missing
 * EXECUTE on the function of the job does NOT stop the application. The
 * startup check writes the error down, the recount of the storage is
 * disabled, and the application keeps running: the route of the job answers
 * a clear error, and nothing else of the platform is touched.
 */
let storageRecountDisabled = false
let storageRecountReason: string | null = null

/**
 * Disables the recount of the storage, with the reason that is written down.
 *
 * @param reason - The error that disables the recount
 */
export function disableStorageRecount(reason: string): void {
  storageRecountDisabled = true
  storageRecountReason = reason
}

/**
 * Enables the recount of the storage again.
 */
export function enableStorageRecount(): void {
  storageRecountDisabled = false
  storageRecountReason = null
}

/**
 * Whether the recount of the storage is disabled.
 */
export function isStorageRecountDisabled(): boolean {
  return storageRecountDisabled
}

/**
 * The reason why the recount of the storage is disabled, or null.
 */
export function storageRecountDisableReason(): string | null {
  return storageRecountReason
}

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
 * withoutTenant reads tables under FORCE ROW LEVEL SECURITY.
 *
 * The tenant check runs the same setup a tenant transaction does (BEGIN, app.tenant_id,
 * SET LOCAL ROLE DATABASE_APP_ROLE) and rolls it back, so the login is proven to work under
 * the role the app actually uses, not only to look unprivileged from the outside.
 *
 * The privileged check also requires the login to be allowed to run
 * update_tenant_storage(uuid), the function the storage job calls for every company, because
 * EXECUTE on that function was revoked from PUBLIC and app_user in migration 0138. The
 * global recount (update_all_tenant_storage()) is not called by the job anymore: the job
 * walks the companies one at a time, each one in its own short transaction.
 *
 * Compares the logins the database reports, not the URL text. Does nothing outside production.
 */
export async function verifyDatabaseLogins(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') return

  const tenantClient = await getTenantPool().connect()
  let tenantLogin: string
  try {
    await tenantClient.query('BEGIN')
    await tenantClient.query(`SELECT set_config('app.tenant_id', $1, true)`, [NIL_TENANT_ID])
    // K2: the branch scope of the transaction, next to the tenant scope.
    await tenantClient.query(`SELECT set_config('app.branch_ids', $1, true)`, ['*'])

    const appRole = process.env.DATABASE_APP_ROLE
    if (!appRole) {
      throw new Error('DATABASE_APP_ROLE must be set in production')
    }
    if (!VALID_ROLE_PATTERN.test(appRole) || appRole.length > MAX_ROLE_NAME_LENGTH) {
      throw new Error(`Invalid DATABASE_APP_ROLE: "${appRole}". Must be alphanumeric/underscores only.`)
    }
    await tenantClient.query(`SET LOCAL ROLE ${appRole}`)

    tenantLogin = (await tenantClient.query<{ login: string }>('SELECT session_user AS login')).rows[0].login
    await assertUnprivilegedLogin(tenantClient)
  } finally {
    let rolledBack = true
    try {
      await tenantClient.query('ROLLBACK')
    } catch {
      rolledBack = false
    }
    // A client that could not roll back is destroyed instead of going back to the pool.
    tenantClient.release(!rolledBack)
  }

  const privilegedClient = await getSharedPool().connect()
  try {
    const [privileged] = (
      await privilegedClient.query<{ login: string; current_role: string; bypasses_rls: boolean; can_run_storage_job: boolean }>(
        PRIVILEGED_LOGIN_CHECK
      )
    ).rows
    if (privileged && privileged.current_role && privileged.current_role !== privileged.login) {
      throw new Error(
        `DATABASE_PRIVILEGED_URL connection runs as role ${privileged.current_role}, not its login ${privileged.login}; remove the role setting.`
      )
    }
    if (!privileged || privileged.bypasses_rls !== true) {
      throw new Error('The DATABASE_PRIVILEGED_URL login must be a superuser or have BYPASSRLS.')
    }
    if (privileged.login === tenantLogin) {
      throw new Error(`DATABASE_URL and DATABASE_PRIVILEGED_URL both log in as "${tenantLogin}"; they must be different logins.`)
    }
    if (privileged.can_run_storage_job !== true) {
      // Station 4.13, P2-1 (decision of the platform lead, 2026-12-14): the
      // application does NOT stop. A missing EXECUTE on the function of the
      // job is written down with the command that fixes it, the recount of
      // the storage is DISABLED, and the application keeps running.
      const message =
        `The DATABASE_PRIVILEGED_URL login "${privileged.login}" cannot run update_tenant_storage(uuid), so the storage job would fail. ` +
        `Run: GRANT EXECUTE ON FUNCTION public.update_tenant_storage(uuid) TO ${privileged.login};`
      disableStorageRecount(message)
      console.error(message)
      return
    }
  } finally {
    privilegedClient.release()
  }
}

import { PoolClient } from 'pg'
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres'
import * as schema from './schema'
import { getSharedPool, getTenantPool } from './pool'

// Use a more flexible type that works with both Pool and PoolClient
export type TenantDb = NodePgDatabase<typeof schema>


/**
 * Get the application role name for RLS enforcement.
 * When set, withTenant/withTenantTransaction will SET LOCAL ROLE to this role,
 * causing PostgreSQL to enforce RLS policies (superusers bypass RLS by default).
 * If not set outside production, RLS enforcement via role switching is skipped.
 * In production it is mandatory. Evaluated at call time, never at module load,
 * because `next build` runs with NODE_ENV=production without runtime env vars.
 */
function resolveAppRole(): string | undefined {
  const role = process.env.DATABASE_APP_ROLE || undefined
  if (!role && process.env.NODE_ENV === 'production') {
    throw new Error(
      'DATABASE_APP_ROLE must be set in production: without it tenant queries run on the login role and RLS is not enforced.'
    )
  }
  return role
}

// Validate role name to prevent SQL injection (only alphanumeric and underscores)
const VALID_ROLE_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/

function validateRoleName(role: string): boolean {
  return VALID_ROLE_PATTERN.test(role) && role.length <= 63
}

// Only a successful check is remembered, so a misconfigured role keeps failing
// every call instead of being waved through after the first attempt.
let verifiedAppRole: string | undefined

/** Test-only: forget the cached production role check. */
export function __resetAppRoleCheckForTests(): void {
  verifiedAppRole = undefined
}

/**
 * Switch the current transaction to the app role and, in production, refuse to
 * continue if that role would bypass RLS (superuser or BYPASSRLS): the policies
 * would still exist but silently match nothing. Lazy on purpose, `next build`
 * runs with NODE_ENV=production and no database.
 */
// Every role the tenant login can become, itself included. In production none of them may
// be a superuser or have BYPASSRLS, and none may own a table in public (an owner skips RLS on
// tables without FORCE), so an injected RESET ROLE or SET ROLE cannot leave RLS (WSR-004).
const TENANT_LOGIN_CHECK = `SELECT
  coalesce(bool_or(r.rolsuper OR r.rolbypassrls), true) AS escalates,
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND pg_has_role(session_user, c.relowner, 'MEMBER')
  ) AS reaches_owner
FROM pg_catalog.pg_roles r WHERE pg_has_role(session_user, r.oid, 'MEMBER')`

async function assertUnprivilegedLogin(client: PoolClient): Promise<void> {
  const { rows } = await client.query<{ escalates: boolean; reaches_owner: boolean }>(TENANT_LOGIN_CHECK)
  const [login] = rows
  if (!login || login.escalates !== false || login.reaches_owner !== false) {
    throw new Error(
      'The DATABASE_URL login can become a superuser, a BYPASSRLS role or a table owner, so RLS would not hold. Use the pospay_tenant login (see .env.example).'
    )
  }
}

async function switchToAppRole(client: PoolClient, appRole: string): Promise<void> {
  if (!validateRoleName(appRole)) {
    throw new Error(`Invalid DATABASE_APP_ROLE: "${appRole}". Must be alphanumeric/underscores only.`)
  }
  await client.query(`SET LOCAL ROLE ${appRole}`)

  if (process.env.NODE_ENV !== 'production' || verifiedAppRole === appRole) return

  const { rows } = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
    'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user'
  )
  const [privileges] = rows
  if (!privileges) {
    throw new Error(
      `DATABASE_APP_ROLE "${appRole}" was not found in pg_roles, so RLS enforcement cannot be verified and would not be guaranteed.`
    )
  }
  if (privileges.rolsuper || privileges.rolbypassrls) {
    throw new Error(
      `DATABASE_APP_ROLE "${appRole}" is a superuser or has BYPASSRLS, so RLS would not be enforced. Use a plain role.`
    )
  }
  await assertUnprivilegedLogin(client)
  verifiedAppRole = appRole
}

/**
 * Run `callback` inside ONE drizzle-owned transaction on `client`.
 *
 * Callers do `db.transaction(...)` on the db we hand them. On a plain drizzle
 * database that sends `begin` (a no-op warning inside an open transaction) and
 * then a real `commit`/`rollback`, which would end the outer tenant transaction
 * and drop the SET LOCAL role and app.tenant_id, so later statements would run
 * as the login role without tenant context (RLS bypass). A drizzle transaction
 * object nests with SAVEPOINTs instead, so the outer transaction is never ended
 * early. Drizzle itself sends the single begin and the final commit/rollback.
 */
async function runInTransaction<T>(
  client: PoolClient,
  setup: () => Promise<void>,
  callback: (db: TenantDb) => Promise<T>
): Promise<T> {
  return drizzle(client, { schema }).transaction(async (tx) => {
    await setup()
    // tx is a NodePgTransaction: same query API as NodePgDatabase, minus
    // $client/$cache, which no caller uses. Cast keeps every TenantDb user compiling.
    return callback(tx as unknown as TenantDb)
  })
}

/**
 * Execute database operations with tenant context for RLS.
 * Sets app.tenant_id session variable before running the callback.
 *
 * @param tenantId - The tenant UUID for RLS filtering
 * @param callback - Function receiving a tenant-scoped Drizzle instance
 * @returns The result of the callback
 *
 * @example
 * const items = await withTenant(session.user.tenantId, async (db) => {
 *   return db.query.items.findMany() // RLS auto-filters by tenant
 * })
 */
export async function withTenant<T>(
  tenantId: string,
  callback: (db: TenantDb) => Promise<T>
): Promise<T> {
  const appRole = resolveAppRole()
  const client = await getTenantPool().connect()

  try {
    return await runInTransaction(
      client,
      async () => {
        // Set the tenant context - RLS policies use this value
        // Use set_config() instead of SET LOCAL because SET doesn't support parameterized queries
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId])

        // Switch to non-superuser role so RLS policies are enforced.
        // Superusers bypass RLS by default - SET LOCAL ROLE makes the session
        // act as the app role for this transaction only.
        if (appRole) {
          await switchToAppRole(client, appRole)
        }
      },
      callback
    )
  } finally {
    client.release()
  }
}

/**
 * Execute database operations with tenant context inside an explicit transaction.
 * Use when you need access to the raw client for advanced operations.
 *
 * @param tenantId - The tenant UUID for RLS filtering
 * @param callback - Function receiving tenant-scoped db and raw client
 * @returns The result of the callback
 *
 * @example
 * const result = await withTenantTransaction(tenantId, async (db, client) => {
 *   const [item] = await db.select().from(items).where(eq(items.id, id)).for('update')
 *   // ... more operations
 *   return item
 * })
 */
export async function withTenantTransaction<T>(
  tenantId: string,
  callback: (db: TenantDb, client: PoolClient) => Promise<T>
): Promise<T> {
  const appRole = resolveAppRole()
  const client = await getTenantPool().connect()

  try {
    return await runInTransaction(
      client,
      async () => {
        // Use set_config() instead of SET LOCAL because SET doesn't support parameterized queries
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId])

        // Switch to non-superuser role so RLS policies are enforced.
        // SET LOCAL ROLE is automatically reset at transaction end.
        if (appRole) {
          await switchToAppRole(client, appRole)
        }
      },
      (db) => callback(db, client)
    )
  } finally {
    client.release()
  }
}

/**
 * Execute database operations WITHOUT tenant context (bypasses RLS), on the
 * privileged login (DATABASE_PRIVILEGED_URL).
 *
 * USE ONLY FOR:
 * - Super admin operations (sys-control routes)
 * - Cross-tenant queries
 * - Account mode (no tenant selected)
 * - Authentication flows (tenant lookup)
 * - Background jobs processing multiple tenants
 *
 * @param callback - Function receiving an unrestricted Drizzle instance
 * @returns The result of the callback
 *
 * @example
 * // Super admin listing all tenants
 * const tenants = await withoutTenant(async (db) => {
 *   return db.query.tenants.findMany()
 * })
 */
/**
 * Close all database pools (for graceful shutdown).
 * Pool is now shared - close via pool.ts
 */
export async function closeAllPools(): Promise<void> {
  const { closeSharedPool } = await import('./pool')
  await closeSharedPool()
}

export async function withoutTenant<T>(
  callback: (db: TenantDb) => Promise<T>
): Promise<T> {
  const client = await getSharedPool().connect()

  try {
    return await runInTransaction(
      client,
      async () => {
        // The privileged pool (DATABASE_PRIVILEGED_URL) bypasses RLS as the owner login.
        // RESET ROLE also undoes a role leaked by a previous transaction on this
        // connection (outside production both pools can be the same one).
        await client.query('RESET ROLE')
        await client.query(`RESET app.tenant_id`)
      },
      callback
    )
  } finally {
    client.release()
  }
}

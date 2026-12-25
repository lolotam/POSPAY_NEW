import { PoolClient } from 'pg'
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres'
import * as schema from './schema'
import { accountTenants, users } from './schema'
import { and, eq, sql } from 'drizzle-orm'
import { getSharedPool, getTenantPool } from './pool'
import { assertUnprivilegedLogin } from './login-checks'
import { branchScopeSetting, COMPANY_SCOPE, getRequestScope, loadBranchScope, setRequestScope, type BranchScope } from '@/lib/branches/scope'
import type { ScopeElevationClient } from '@/lib/branches/scope'
import { isSystemTenant, tenantIdOf, type SystemTenant } from './system-tenant'
import { displayScope, openDisplayCredential, type DisplayLocator } from '@/lib/restaurant/customer-display/authorization'

// Use a more flexible type that works with both Pool and PoolClient
export type TenantDb = NodePgDatabase<typeof schema>

/**
 * The minimum a session must carry to be a tenant context: the person and the tenant
 * of the company. A `CompanySession` satisfies it.
 */
export interface TenantSessionContext {
  user: {
    id: string
    tenantId: string
    /** The account of the person, when the session carries the account id. */
    accountId?: string | null
  }
}

/**
 * The context of a tenant transaction (station 1.9, K1).
 *
 * It is either a person (the company session, whose branch scope is loaded inside the
 * transaction) or the system (`systemTenant(tenantId, reason)`, which sees every
 * branch). There is no bare tenant id: a call site states who acts.
 */
export type TenantContext = TenantSessionContext | SystemTenant

// The transaction behind a select-only customer-display handle. The guest
// boundary exposes only `select`, and this private map lets the evidence
// loader reach the transaction handle for the one read-only scope elevation
// without adding a key to the handle itself.
const displayElevationClients = new WeakMap<object, ScopeElevationClient>()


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
// every call instead of being waved through after the first attempt. It is remembered for
// a short time only, so a role change made while the app runs is noticed within that time.
const LOGIN_CHECK_TTL_MS = 5 * 60 * 1000
let verifiedAppRole: string | undefined
let verifiedUntil = 0

/** Test-only: forget the cached production role check. */
export function __resetAppRoleCheckForTests(): void {
  verifiedAppRole = undefined
  verifiedUntil = 0
}

/**
 * Switch the current transaction to the app role and, in production, refuse to
 * continue if that role would bypass RLS (superuser or BYPASSRLS): the policies
 * would still exist but silently match nothing. Lazy on purpose, `next build`
 * runs with NODE_ENV=production and no database.
 */
async function switchToAppRole(client: PoolClient, appRole: string): Promise<void> {
  if (!validateRoleName(appRole)) {
    throw new Error(`Invalid DATABASE_APP_ROLE: "${appRole}". Must be alphanumeric/underscores only.`)
  }
  await client.query(`SET LOCAL ROLE ${appRole}`)

  if (process.env.NODE_ENV !== 'production' || (verifiedAppRole === appRole && Date.now() < verifiedUntil)) return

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
  verifiedUntil = Date.now() + LOGIN_CHECK_TTL_MS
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
  setup: (tx: TenantDb) => Promise<void>,
  callback: (db: TenantDb) => Promise<T>,
  snapshot = false
): Promise<T> {
  return drizzle(client, { schema }).transaction(async (tx) => {
    await client.query("SET LOCAL TIME ZONE 'UTC'")
    await setup(tx as unknown as TenantDb)
    // tx is a NodePgTransaction: same query API as NodePgDatabase, minus
    // $client/$cache, which no caller uses. Cast keeps every TenantDb user compiling.
    return callback(tx as unknown as TenantDb)
  }, snapshot ? { isolationLevel: 'repeatable read', accessMode: 'read only' } : undefined)
}

/**
 * The value of `app.branch_ids` for the context, and the scope it comes from.
 *
 * A system context sees every branch of the tenant. A person sees the branches of
 * their scope, and the scope is kept on the session object, so the routes that need
 * it read the same scope the transaction ran with.
 */
async function resolveBranchScope(tx: TenantDb, ctx: TenantContext): Promise<string> {
  if (isSystemTenant(ctx)) return '*'

  // The scope of the request is kept on the session: the second transaction of the
  // same request reads the scope the first one loaded.
  const known = getRequestScope(ctx)
  if (known) return branchScopeSetting(known)

  const scope = await loadScopeOfPerson(tx, ctx)
  setRequestScope(ctx, scope)
  return branchScopeSetting(scope)
}
/**
 * The scope of the person of a session.
 *
 * The session may carry an account id instead of a tenant user id
 * (src/lib/auth/resolve-user.ts): the person is then the member of the
 * account in this company. The scope belongs to that tenant user, so it is
 * resolved before the scope is loaded.
 *
 * When the tenant user does not exist yet, the route provisions it when it
 * needs an actor (resolveUserIdRequired). A provisioned row is a member of
 * the company with the company access mode, so the scope of the request is
 * the scope of the company.
 *
 * A member of the company WITHOUT a row of its own has no branch at all: the
 * scope belongs to that row, and the row does not exist yet. The only member
 * that is company scope without a row is the owner of the company (K12).
 * Without an active membership there is no person at all, and the scope stays
 * empty: the scope never opens by itself.
 */
async function loadScopeOfPerson(tx: TenantDb, ctx: TenantSessionContext): Promise<BranchScope> {
  const tenantId = ctx.user.tenantId
  const accountId = ctx.user.accountId ?? null

  const [byId] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, ctx.user.id)))
    .limit(1)
  if (byId) return loadBranchScope(tx, tenantId, byId.id)

  if (!accountId) {
    // An unknown person: no branch at all (the loader is fail closed).
    return loadBranchScope(tx, tenantId, ctx.user.id)
  }

  const [byAccount] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.accountId, accountId)))
    .limit(1)
  if (byAccount) return loadBranchScope(tx, tenantId, byAccount.id)

  const [membership] = await tx
    .select({
      id: accountTenants.id,
      role: accountTenants.role,
      isOwner: accountTenants.isOwner,
    })
    .from(accountTenants)
    .where(and(
      eq(accountTenants.tenantId, tenantId),
      eq(accountTenants.accountId, accountId),
      eq(accountTenants.isActive, true),
    ))
    .limit(1)

  // Station 1.9, fail closed: a membership alone never opens the company.
  // The owner of the company is company scope (K12); every other member
  // without a row of its own in `users` has no branch at all, because its
  // scope is the scope of that row and the row does not exist yet.
  if (membership && (membership.role === 'owner' || membership.isOwner)) {
    return COMPANY_SCOPE
  }

  return loadBranchScope(tx, tenantId, ctx.user.id)
}

/**
 * Execute database operations with tenant context for RLS.
 * Sets app.tenant_id and app.branch_ids before running the callback.
 *
 * @param ctx - The company session of the person, or a system tenant context
 * @param callback - Function receiving a tenant-scoped Drizzle instance
 * @returns The result of the callback
 *
 * @example
 * const items = await withTenant(session, async (db) => {
 *   return db.query.items.findMany() // RLS auto-filters by tenant
 * })
 */
export async function withTenant<T>(
  ctx: TenantContext,
  callback: (db: TenantDb) => Promise<T>
): Promise<T> {
  const appRole = resolveAppRole()
  const client = await getTenantPool().connect()

  try {
    return await runInTransaction(
      client,
      async (tx) => {
        // Set the tenant context - RLS policies use this value
        // Use set_config() instead of SET LOCAL because SET doesn't support parameterized queries
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantIdOf(ctx)])

        // The branch scope of the transaction: every branch for the system, the
        // branches of the scope of the person otherwise.
        await client.query(`SELECT set_config('app.branch_ids', $1, true)`, [await resolveBranchScope(tx, ctx)])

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
 * The application role for the customer-display boundaries, or a refusal.
 *
 * Guest pairing redemption and snapshot reads run without a staff session, so
 * unlike `withTenant` there is no login role to fall back to: without the role
 * the transaction would run unsandboxed. Both boundaries therefore refuse with
 * the neutral `CUSTOMER_DISPLAY_UNAVAILABLE` instead of silently reading
 * unscoped (plan §7.5).
 */
export function requireDisplayAppRole(): string {
  const role = resolveAppRole()
  if (!role) throw new Error('CUSTOMER_DISPLAY_UNAVAILABLE')
  return role
}

// No tenant argument, staff identity, scope cache or privileged pool on this path.
export async function withCustomerDisplay<T>(
  credential: string,
  read: (db: Pick<TenantDb, 'select'>, scope: NonNullable<Awaited<ReturnType<typeof displayScope>>>) => Promise<T>,
): Promise<T | null> {
  const proof = openDisplayCredential(credential)
  if (!proof) return null
  const role = requireDisplayAppRole()
  const client = await getTenantPool().connect()
  try {
    return await runInTransaction(client, async () => {
      await switchToAppRole(client, role)
      const branch = branchScopeSetting({ mode: 'scoped', branchIds: [proof.branchId] })
      await client.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids',$2,true)",
        [proof.tenantId, branch])
    }, async tx => {
      const scope = await displayScope(tx, proof)
      if (!scope) return null
      const selectOnly: Pick<TenantDb, 'select'> = { select: tx.select.bind(tx) }
      displayElevationClients.set(selectOnly, tx as unknown as ScopeElevationClient)
      try {
        return await read(selectOnly, scope)
      } finally {
        displayElevationClients.delete(selectOnly)
      }
    }, true)
  } finally {
    client.release()
  }
}

/**
 * The elevation handle behind a read-only customer-display handle, or null
 * when the handle cannot lift its branch scope. A select-only handle opened by
 * `withCustomerDisplay` resolves to its transaction; a transaction handle
 * passed directly to the evidence loader resolves to itself.
 */
export function customerDisplayElevationClient(db: Pick<TenantDb, 'select'>): ScopeElevationClient | null {
  const mapped = displayElevationClients.get(db)
  if (mapped) return mapped
  if (typeof (db as Partial<ScopeElevationClient>).execute === 'function') {
    return db as unknown as ScopeElevationClient
  }
  return null
}

/**
 * Run the one-time pairing redemption of a customer display in its own
 * read-write transaction (station 021, T026).
 *
 * This is the writing counterpart of `withCustomerDisplay`: the locator was
 * sealed by this application, so it names the tenant and the one branch
 * itself, and the browser never chooses either through a request parameter
 * (plan §7.5). The scope is the single branch, the role is the normal
 * application role and RLS is forced — no `withoutTenant`, no system tenant,
 * no staff identity is constructed.
 *
 * The transaction must write — the pairing is consumed and the browser
 * credential is bound in the same statement — which the read-only repeatable
 * read of `withCustomerDisplay` cannot do, so this helper exists next to it
 * instead of weakening the snapshot path.
 *
 * @param locator  The display locator recovered from a sealed pairing token
 * @param activate The redemption work, on the tenant-scoped transaction
 */
export async function withCustomerDisplayActivation<T>(
  locator: DisplayLocator,
  activate: (db: TenantDb) => Promise<T>,
): Promise<T> {
  const role = requireDisplayAppRole()
  const client = await getTenantPool().connect()
  try {
    return await runInTransaction(client, async () => {
      await switchToAppRole(client, role)
      const branch = branchScopeSetting({ mode: 'scoped', branchIds: [locator.branchId] })
      await client.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids',$2,true)",
        [locator.tenantId, branch])
    }, activate)
  } finally {
    client.release()
  }
}

/**
 * Execute database operations with tenant context inside an explicit transaction.
 * Use when you need access to the raw client for advanced operations.
 *
 * @param ctx - The company session of the person, or a system tenant context
 * @param callback - Function receiving tenant-scoped db and raw client
 * @returns The result of the callback
 *
 * @example
 * const result = await withTenantTransaction(session, async (db, client) => {
 *   const [item] = await db.select().from(items).where(eq(items.id, id)).for('update')
 *   // ... more operations
 *   return item
 * })
 */
export async function withTenantTransaction<T>(
  ctx: TenantContext,
  callback: (db: TenantDb, client: PoolClient) => Promise<T>,
  options?: { readSnapshot: true }
): Promise<T> {
  const appRole = resolveAppRole()
  const client = await getTenantPool().connect()

  try {
    return await runInTransaction(
      client,
      async (tx) => {
        // Use set_config() instead of SET LOCAL because SET doesn't support parameterized queries
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantIdOf(ctx)])

        // The branch scope of the transaction: every branch for the system, the
        // branches of the scope of the person otherwise.
        await client.query(`SELECT set_config('app.branch_ids', $1, true)`, [await resolveBranchScope(tx, ctx)])

        // Switch to non-superuser role so RLS policies are enforced.
        // SET LOCAL ROLE is automatically reset at transaction end.
        if (appRole) {
          await switchToAppRole(client, appRole)
        }
      },
      (db) => callback(db, client),
      options?.readSnapshot
    )
  } finally {
    client.release()
  }
}

/**
 * Sets the tenant context inside a transaction that ALREADY EXISTS
 * (station 4.13, T072).
 *
 * The permanent erasure of a company runs in a transaction of its own, and it
 * has to read and to write the rows of the company that is going away: the
 * rows of the staff file are protected by a FORCED policy, so a statement
 * without the context of the company removes nothing and says nothing about
 * it.
 *
 * The form is deliberately narrow:
 *
 *   - it opens NO transaction and takes NO connection: the work runs in the
 *     transaction that the caller already owns;
 *   - it sets the context of the company as a LOCAL value, so the context
 *     dies with the transaction;
 *   - the branch scope is the system one, because the erasure of a company is
 *     not the work of a person limited to some branches.
 *
 * @param tx - The transaction that the caller already owns
 * @param tenantId - The company whose context is set
 */
export async function setTenantContextInTransaction(
  tx: TenantDb,
  tenantId: string,
): Promise<void> {
  await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`)
  await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)
}

/**
 * Runs work with the tenant context inside a transaction that ALREADY EXISTS
 * (station 4.13, T072).
 *
 * @param tx - The transaction that the caller already owns
 * @param tenantId - The company whose context is set
 * @param callback - The work, on the same transaction
 */
export async function withTenantContextInTransaction<T>(
  tx: TenantDb,
  tenantId: string,
  callback: (tx: TenantDb) => Promise<T>,
): Promise<T> {
  await setTenantContextInTransaction(tx, tenantId)
  return callback(tx)
}

/**
 * Sets the tenant context on a raw client whose transaction ALREADY EXISTS
 * (station 4.13, T073).
 *
 * The erasure of a company from the account area runs on the privileged
 * client, and it removes the rows of the staff file before the generic sweep:
 * the context of the company is set first, so the rows of the company are the
 * rows the statements see.
 *
 * @param client - The client whose transaction the caller already owns
 * @param tenantId - The company whose context is set
 */
export async function setTenantContextOnClient(
  client: PoolClient,
  tenantId: string,
): Promise<void> {
  await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId])
  await client.query(`SELECT set_config('app.branch_ids', $1, true)`, ['*'])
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
        await client.query(`RESET app.branch_ids`)
      },
      callback
    )
  } finally {
    client.release()
  }
}

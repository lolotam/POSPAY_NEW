import { and, inArray, isNotNull, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import { BranchRowNotFoundError, BranchScopeError } from './errors'
import type { TenantDb } from '@/lib/db/tenant-context'

// The branch scope of a person (station 1.9, spec section 2 and 3).
//
// A company user sees the whole company. A scoped user sees only the branches of
// the grants: an activity grant covers every branch of that activity (present and
// future, active or inactive), a branch grant covers that branch, and the effective
// set is the union of both.
//
// The scope is fail closed: an unknown user, an inactive user, a loader error or an
// empty grant set gives no branch access, never company access.

/** The branches a person may act in. */
export type BranchScope =
  | { mode: 'company' }
  | { mode: 'scoped'; branchIds: string[] }

/** A company user: every branch of the company. */
export const COMPANY_SCOPE: BranchScope = { mode: 'company' }

/** A scoped user without any branch: no branch is visible and no branch is writable. */
export function emptyScope(): BranchScope {
  return { mode: 'scoped', branchIds: [] }
}

/** The db handle the loader needs: the transaction of the caller. */
type ScopeDb = Pick<TenantDb, 'execute'>

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The scope of one person, read inside the transaction of the caller.
 *
 * The query reads the user row and the grants in one statement: the grants of a
 * branch and the branches of an activity are joined to the branches table, so an
 * activity grant expands to all its branches whatever their status is.
 *
 * The role is read from the database, not from the session (K12): only
 * `users.role = 'owner'` is company scope, whatever the session or a custom role
 * says.
 *
 * @param tx - The transaction handle of the caller
 * @param tenantId - The tenant the person belongs to
 * @param userId - The person the scope is loaded for
 */
export async function loadBranchScope(
  tx: ScopeDb,
  tenantId: string,
  userId: string
): Promise<BranchScope> {
  const result = await tx.execute(sql`
    WITH u AS (
      SELECT u."role" AS "role", u."access_mode" AS "access_mode", u."is_active" AS "is_active"
      FROM "users" u
      WHERE u."tenant_id" = ${tenantId} AND u."id" = ${userId}
    ), g AS (
      SELECT DISTINCT b."id" AS "branch_id"
      FROM "user_scopes" s
      JOIN "branches" b
        ON b."tenant_id" = s."tenant_id"
       AND (b."id" = s."branch_id" OR b."activity_id" = s."activity_id")
      WHERE s."tenant_id" = ${tenantId} AND s."user_id" = ${userId}
    )
    SELECT u."role" AS "role", u."access_mode" AS "access_mode", u."is_active" AS "is_active", g."branch_id" AS "branch_id"
    FROM u LEFT JOIN g ON true
    ORDER BY g."branch_id" NULLS FIRST
  `)

  const rows = (result as { rows?: Array<Record<string, unknown>> } | undefined)?.rows ?? []
  const [first] = rows
  if (!first) return emptyScope()

  // An inactive person has no access at all.
  if (first.is_active !== true) return emptyScope()

  // K12: the owner is company scope, whatever the rows say.
  if (first.role === 'owner') return COMPANY_SCOPE

  // A company user ignores the grant rows.
  if (first.access_mode === 'company') return COMPANY_SCOPE

  const branchIds: string[] = []
  for (const row of rows) {
    const branchId = row.branch_id
    if (typeof branchId === 'string' && !branchIds.includes(branchId)) branchIds.push(branchId)
  }
  return { mode: 'scoped', branchIds }
}

/**
 * The value of `app.branch_ids` for a scope: `'*'` for the company, the csv of the
 * branch ids for a scoped user.
 *
 * Every id is validated before it reaches the database: a malformed value would make
 * the SQL function raise and fail the statement, so it is refused here instead.
 *
 * @throws When a branch id is not a uuid
 */
export function branchScopeSetting(scope: BranchScope): string {
  if (scope.mode === 'company') return '*'

  for (const branchId of scope.branchIds) {
    if (!UUID_PATTERN.test(branchId)) {
      throw new Error(`Invalid branch id in the scope: "${branchId}".`)
    }
  }
  return scope.branchIds.join(',')
}

/**
 * Refuses a branch that is outside the scope of the person.
 *
 * @throws BranchScopeError with the reason BRANCH_OUT_OF_SCOPE
 */
export function requireBranchAccess(
  scope: BranchScope,
  branchId: string | null | undefined
): void {
  if (scope.mode === 'company') return
  if (branchId && scope.branchIds.includes(branchId)) return

  throw new BranchScopeError(
    'BRANCH_OUT_OF_SCOPE',
    `This branch is outside your scope: ${branchId ?? 'no branch'}.`
  )
}

/**
 * Refuses a write that only a company-wide person may do.
 *
 * Creating a resource in a branch, moving a resource between branches and the
 * administration of the hierarchy stay company scope (section 4 of the spec),
 * so a scoped person is refused even when the branch of the resource is
 * inside their scope.
 *
 * @throws BranchScopeError with the reason BRANCH_OUT_OF_SCOPE
 */
export function requireCompanyScope(scope: BranchScope): void {
  if (scope.mode === 'company') return

  throw new BranchScopeError(
    'BRANCH_OUT_OF_SCOPE',
    'This action is reserved for company-wide users.'
  )
}

/**
 * Refuses a screen that has no branch dimension at all (station 1.9b, disposition C).
 *
 * A scoped person may not open a screen that reads the company as a whole: the
 * screen has no branch to filter, so there is nothing to narrow and the answer
 * would be the data of the other branches. The refusal carries its own reason
 * (OD-4), so the UI can say "this screen needs company-wide access" instead of
 * "this record belongs to another branch".
 *
 * The check runs before any read and before any cache lookup (B7).
 *
 * @throws BranchScopeError with the reason COMPANY_SCOPE_REQUIRED
 */
export function requireCompanyScreen(scope: BranchScope): void {
  if (scope.mode === 'company') return

  throw new BranchScopeError(
    'COMPANY_SCOPE_REQUIRED',
    'This screen is only available to company-wide users.'
  )
}

/**
 * The filter a read must apply for a scoped user: nothing for a company user, the
 * branch ids for a scoped user, and a predicate that matches no row when the scope is
 * empty.
 */
export function branchFilter(
  scope: BranchScope,
  column: SQLWrapper
): SQL | undefined {
  if (scope.mode === 'company') return undefined
  if (scope.branchIds.length === 0) return sql`false`
  return inArray(column, scope.branchIds)
}

/**
 * The filter of a two-ended document (station 1.9b, B3).
 *
 * A stock transfer belongs to the branch it leaves from and to the branch it
 * goes to. A scoped person sees the transfer when ONE of the two ends is
 * inside their scope, so the filter is the union of both columns. A company
 * person gets no filter at all.
 *
 * @param scope - The scope of the person
 * @param columns - The branch columns of the two ends
 */
export function branchFilterAny(
  scope: BranchScope,
  ...columns: SQLWrapper[]
): SQL | undefined {
  if (scope.mode === 'company') return undefined
  if (scope.branchIds.length === 0) return sql`false`
  if (columns.length === 0) return sql`false`

  const predicates = columns.map((column) => inArray(column, scope.branchIds))
  if (predicates.length === 1) return predicates[0]
  return or(...predicates) ?? sql`false`
}

/**
 * The filter of a row that carries a warehouse and no branch stamp (B1a).
 *
 * The caller joins `warehouses` and passes `warehouses.branchId` here. For a
 * company person the helper returns nothing, so the query keeps its shape and
 * a row whose `warehouse_id` is NULL stays visible. For a scoped person the
 * predicate on the joined column turns the join into an inner join: a row
 * without a warehouse has no branch, and a row of a warehouse of another
 * branch is not visible. No route writes this rule by hand.
 *
 * @param scope - The scope of the person
 * @param column - `warehouses.branchId` of the joined warehouses table
 */
export function warehouseBranchFilter(
  scope: BranchScope,
  column: SQLWrapper
): SQL | undefined {
  if (scope.mode === 'company') return undefined
  if (scope.branchIds.length === 0) return sql`false`
  return and(isNotNull(column), inArray(column, scope.branchIds)) ?? sql`false`
}

// The scope of the request is kept on the session object, so the routes that need it
// (for a write check) read the same scope the transaction ran with. The map is weak,
// so it does not keep the session alive.
const requestScopes = new WeakMap<object, BranchScope>()

/** Remembers the scope of the session for the rest of the request. */
export function setRequestScope(session: object, scope: BranchScope): void {
  requestScopes.set(session, scope)
}

/** The scope of the session, when the request already loaded it. */
export function getRequestScope(session: object): BranchScope | undefined {
  return requestScopes.get(session)
}

/**
 * The scope of the request, read from the session.
 *
 * The scope is loaded inside the transaction of `withTenant(session, ...)` and
 * kept on the session, so a writer that runs inside that transaction reads the
 * same scope the transaction ran with.
 *
 * The check is fail closed: a session that carries no scope is not a person,
 * it is a request that never loaded its scope (a rebuilt session object, a
 * session of another call, a tenant transaction that was replaced in a test).
 * Such a request fails instead of acting for the company.
 *
 * @param session - The session of the request (the object passed to `withTenant`)
 * @throws When the request never loaded a scope, or when the session is not an object
 */
export function scopeOf(session: object): BranchScope {
  if (typeof session !== 'object' || session === null) {
    throw new Error(
      'The branch scope of this request was not loaded: the session is not an object.'
    )
  }

  const scope = requestScopes.get(session)
  if (!scope) {
    throw new Error(
      'The branch scope of this request was not loaded. Run the check inside withTenant(session, ...).'
    )
  }
  return scope
}

/** A row that carries the branch it belongs to. */
export interface BranchScopedRow {
  branchId?: string | null
}

/**
 * True when the row belongs to a branch the person may act in.
 *
 * A company user may act in every branch. A scoped user may act in the
 * branches of their scope. A row without a branch stamp is outside the scope
 * of a scoped user: an unknown branch is never a branch of the scope.
 *
 * A row that does not exist is in scope: there is nothing to hide, and the
 * route answers its own not-found.
 */
export function isRowInScope(
  scope: BranchScope,
  row: BranchScopedRow | null | undefined
): boolean {
  if (scope.mode === 'company') return true
  if (!row) return true
  const branchId = row.branchId
  if (typeof branchId !== 'string') return false
  return scope.branchIds.includes(branchId)
}

/**
 * Refuses the write when none of the branches is inside the scope of the person.
 *
 * A stock transfer has two ends: the write is allowed when the person may act
 * in one of them (the cancellation of a transfer, for example, needs the
 * branch it comes from or the branch it goes to).
 *
 * @throws BranchScopeError with the reason BRANCH_OUT_OF_SCOPE
 */
export function requireAnyBranchAccess(
  scope: BranchScope,
  ...branchIds: Array<string | null | undefined>
): void {
  if (scope.mode === 'company') return

  for (const branchId of branchIds) {
    if (branchId && scope.branchIds.includes(branchId)) return
  }

  throw new BranchScopeError(
    'BRANCH_OUT_OF_SCOPE',
    'None of the branches of this operation is inside your scope.'
  )
}

/**
 * The row when the person may see it, and null when it is outside their scope.
 *
 * This is the answer of a detail read by id: a row of another branch is
 * answered like a row that does not exist, so the answer never tells the
 * reader that the row is there.
 */
export function visibleRow<T extends BranchScopedRow>(
  scope: BranchScope,
  row: T | null | undefined
): T | null {
  if (isRowInScope(scope, row)) return row ?? null
  return null
}

/**
 * Refuses a row of a branch outside the scope of the person.
 *
 * This is the check of a write that touches a row of a table without RLS
 * backing: the row is read with its branch stamp and the stamp is checked
 * here. The answer is a 403 with the reason BRANCH_OUT_OF_SCOPE.
 *
 * @throws BranchScopeError with the reason BRANCH_OUT_OF_SCOPE
 */
export function assertRowInScope(
  scope: BranchScope,
  row: BranchScopedRow | null | undefined
): void {
  if (isRowInScope(scope, row)) return

  throw new BranchScopeError(
    'BRANCH_OUT_OF_SCOPE',
    'This record belongs to a branch outside your scope.'
  )
}

/**
 * The strict form of the row check: the row has to exist AND to be inside
 * the scope of the person.
 *
 * On the five money tables the rows of the other branches are hidden by the
 * RLS policies, so a read returns nothing for a row of another branch. A
 * missing row and a hidden row are the same thing there, and a check that
 * accepts a missing row lets the write continue: the update touches no row
 * and the document is written as if it had been paid. This check refuses the
 * missing row, so the write never runs on a row the person may not see.
 *
 * A missing row is answered as a row that does not exist (404), never as a
 * 403: the answer must not tell the reader that the row exists somewhere
 * (section 11, K4). A row that exists and sits outside the scope is a 403.
 *
 * @throws BranchRowNotFoundError when the row is missing
 * @throws BranchScopeError with the reason BRANCH_OUT_OF_SCOPE
 */
export function assertRowFoundInScope<T extends BranchScopedRow | null | undefined>(
  scope: BranchScope,
  row: T
): asserts row is NonNullable<T> {
  if (!row) {
    throw new BranchRowNotFoundError(
      'This record does not exist or is outside your scope.'
    )
  }

  assertRowInScope(scope, row)
}

/**
 * The handle the elevation needs: the transaction of the caller.
 *
 * The elevation runs its own statements on the connection of the transaction,
 * so the setting it changes is the setting of that transaction.
 */
export interface ScopeElevationClient {
  execute(query: SQL): Promise<{ rows?: Array<Record<string, unknown>> }>
}

/**
 * Runs `fn` with the branch scope of the transaction lifted to every branch.
 *
 * The five money tables hide the rows of the other branches from a scoped
 * user, so a write that has to read the original of a return (and the returns
 * already posted against it) cannot read them under the scope of the person.
 * The elevation lifts the scope of the transaction for the time of `fn` and
 * restores the scope of the transaction afterwards, also when `fn` throws.
 *
 * The scope of the transaction is restored with the value it had before, so
 * every write that follows the elevation runs under the scope of the person
 * again.
 *
 * The branch-writer ratchet inventories the bounded reads that may use this helper.
 */
export async function withScopeElevated<T>(
  client: ScopeElevationClient,
  fn: () => Promise<T>
): Promise<T> {
  const current = await client.execute(
    sql`SELECT current_setting('app.branch_ids', true) AS "value"`
  )
  const previous = current.rows?.[0]?.value
  const restore = typeof previous === 'string' ? previous : ''

  await client.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)

  let readFailed = false
  try {
    return await fn()
  } catch (error) {
    readFailed = true
    throw error
  } finally {
    // The restore may fail: when the transaction is already aborted, every
    // statement fails with 25P02. That failure must not replace the error
    // that caused it, so it is swallowed and the original error travels on.
    try {
      await client.execute(sql`SELECT set_config('app.branch_ids', ${restore}, true)`)
    } catch (error) {
      // A successful read cannot continue if the scope could not be restored.
      if (!readFailed) throw error
    }
  }
}

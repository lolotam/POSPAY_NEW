import { inArray, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import { BranchScopeError } from './errors'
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

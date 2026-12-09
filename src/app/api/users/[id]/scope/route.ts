import { NextRequest, NextResponse } from 'next/server'
import { and, eq, inArray } from 'drizzle-orm'
import { authWithCompany, type CompanySession } from '@/lib/auth'
import { canModifyUser, hasPermission, requirePermission } from '@/lib/auth/roles'
import { withTenantTransaction, type TenantDb } from '@/lib/db'
import { activities, branches, userScopes, users } from '@/lib/db/schema'
import { loadBranchScope } from '@/lib/branches/scope'
import { SCOPED_MODE_AVAILABLE } from '@/lib/branches/scope-coverage'
import { logActivityTx } from '@/lib/utils/activity-log'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { updateUserScopeSchema } from '@/lib/validation/schemas/users'

// The scope of a person (station 1.9, section 6 of the spec).
//
// GET returns the mode of the person and its grants. PUT replaces them.
//
// The rules of the write:
// - the caller needs the permission to manage the staff;
// - the caller must be a company-wide person, and its scope is read from the
//   database inside the transaction of the write (never from the session);
// - the owner is always company scope (K12): its role is read in the
//   transaction, not from the session;
// - nobody changes their own scope;
// - the scoped mode is refused while the coverage gate is closed (K10);
// - every activity and every branch of a grant belongs to the tenant;
// - the grants and the mode are written in one transaction, with an activity
//   log row, and the change is broadcast after the commit.

/** The mode of the scope of a person. */
type AccessMode = 'company' | 'scoped'

/** One grant: an activity grant or a branch grant, never both. */
type ScopeGrant = { activityId: string } | { branchId: string }

/** The answer of the route: the mode of the person and its grants. */
interface ScopePayload {
  accessMode: AccessMode
  grants: ScopeGrant[]
}

/** The refusals of the route, with the reason the UI translates. */
type ScopeFailure = {
  kind: 'error'
  status: number
  error: string
  reason: string
}

/** The answer of the transaction: either the payload or a refusal. */
type ScopeOutcome = { kind: 'ok'; payload: ScopePayload } | ScopeFailure

/** The error of the route, with the stable reason of the refusal. */
function failure(status: number, error: string, reason: string): ScopeFailure {
  return { kind: 'error', status, error, reason }
}

/**
 * The mode of a person, as the loader sees it.
 *
 * The owner is company scope whatever the rows say (K12), and a mode that is
 * not 'scoped' is the company mode.
 */
function effectiveAccessMode(target: { role: string; accessMode: string }): AccessMode {
  if (target.role === 'owner') return 'company'
  return target.accessMode === 'scoped' ? 'scoped' : 'company'
}

/**
 * The row of the person in the company, read with the tenant of the caller.
 *
 * The query filters on the tenant (WSR-012), so a person of another company
 * is never found.
 */
async function readTarget(
  db: TenantDb,
  tenantId: string,
  userId: string
): Promise<{
  id: string
  role: string
  accessMode: string
  customRoleId: string | null
} | null> {
  const [target] = await db
    .select({
      id: users.id,
      role: users.role,
      accessMode: users.accessMode,
      customRoleId: users.customRoleId,
    })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
    .limit(1)
  return target ?? null
}

/** The grants of a person, read with the tenant of the caller. */
async function readGrants(db: TenantDb, tenantId: string, userId: string): Promise<ScopeGrant[]> {
  const rows = await db
    .select({ activityId: userScopes.activityId, branchId: userScopes.branchId })
    .from(userScopes)
    .where(and(eq(userScopes.tenantId, tenantId), eq(userScopes.userId, userId)))

  return rows.map((row) =>
    row.activityId ? { activityId: row.activityId } : { branchId: row.branchId as string }
  )
}

/**
 * The row of the caller in the company.
 *
 * The session may carry the id of the account instead of the id of the person
 * of the company (src/lib/auth/resolve-user.ts), so the row is looked up by
 * the id first and by the account after it.
 */
async function resolveActorUserId(db: TenantDb, session: CompanySession): Promise<string | null> {
  const tenantId = session.user.tenantId

  const [byId] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, session.user.id)))
    .limit(1)
  if (byId) return byId.id

  const accountId = session.user.accountId
  if (!accountId) return null

  const [byAccount] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.accountId, accountId)))
    .limit(1)
  return byAccount?.id ?? null
}

/**
 * True when every activity and every branch of the grants belongs to the
 * tenant of the caller.
 */
async function grantsBelongToTenant(
  db: TenantDb,
  tenantId: string,
  activityIds: string[],
  branchIds: string[]
): Promise<boolean> {
  if (activityIds.length > 0) {
    const found = await db
      .select({ id: activities.id })
      .from(activities)
      .where(and(eq(activities.tenantId, tenantId), inArray(activities.id, activityIds)))
    if (found.length !== activityIds.length) return false
  }

  if (branchIds.length > 0) {
    const found = await db
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.tenantId, tenantId), inArray(branches.id, branchIds)))
    if (found.length !== branchIds.length) return false
  }

  return true
}

/** GET the scope of a person: the mode and the grants. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageUsers')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: userId } = paramsParsed.data

    const outcome = await withTenantTransaction(session, async (db) => {
      const tenantId = session.user.tenantId

      // The caller must be a company-wide person, exactly like the write.
      // Its scope is read from the database, in this transaction, and never
      // from the session.
      const actorId = await resolveActorUserId(db, session)
      if (!actorId) {
        return failure(
          403,
          'Only a company-wide user can read the scope of another user.',
          'SCOPE_EDIT_REQUIRES_COMPANY'
        )
      }
      const actorScope = await loadBranchScope(db, tenantId, actorId)
      if (actorScope.mode !== 'company') {
        return failure(
          403,
          'Only a company-wide user can read the scope of another user.',
          'SCOPE_EDIT_REQUIRES_COMPANY'
        )
      }

      const target = await readTarget(db, tenantId, userId)
      if (!target) {
        return failure(404, 'User not found', 'USER_NOT_FOUND')
      }

      const grants = await readGrants(db, tenantId, userId)
      return {
        kind: 'ok' as const,
        payload: { accessMode: effectiveAccessMode(target), grants },
      }
    })

    if (outcome.kind === 'error') {
      return NextResponse.json(
        { error: outcome.error, reason: outcome.reason },
        { status: outcome.status }
      )
    }

    return NextResponse.json(outcome.payload)
  } catch (error) {
    logError('api/users/[id]/scope', error)
    return NextResponse.json(
      { error: 'Failed to fetch the scope of the user', reason: 'SCOPE_READ_FAILED' },
      { status: 500 }
    )
  }
}

/** PUT the scope of a person: the mode and the grants are replaced. */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageUsers')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: userId } = paramsParsed.data

    const parsed = await validateBody(request, updateUserScopeSchema)
    if (!parsed.success) return parsed.response
    const { accessMode } = parsed.data

    // The same grant twice is one grant: the list is compared with the rows
    // of the table, so it is deduplicated before it is written.
    const activityIds = [...new Set(parsed.data.activityIds)]
    const branchIds = [...new Set(parsed.data.branchIds)]

    const outcome = await withTenantTransaction(session, async (db): Promise<ScopeOutcome> => {
      const tenantId = session.user.tenantId

      // The caller must be a company-wide person. Its scope is read from the
      // database, in this transaction, and never from the session.
      const actorId = await resolveActorUserId(db, session)
      if (!actorId) {
        return failure(
          403,
          'Only a company-wide user can change the scope of another user.',
          'SCOPE_EDIT_REQUIRES_COMPANY'
        )
      }
      const actorScope = await loadBranchScope(db, tenantId, actorId)
      if (actorScope.mode !== 'company') {
        return failure(
          403,
          'Only a company-wide user can change the scope of another user.',
          'SCOPE_EDIT_REQUIRES_COMPANY'
        )
      }

      // The person whose scope is changed.
      const target = await readTarget(db, tenantId, userId)
      if (!target) {
        return failure(404, 'User not found', 'USER_NOT_FOUND')
      }

      // The owner is always company scope (K12).
      if (target.role === 'owner') {
        return failure(
          409,
          'The owner always works in every branch of the company.',
          'OWNER_ALWAYS_COMPANY'
        )
      }

      // A holder of manageTenant manages the whole company, so it is never
      // limited to some branches (section 2 of the spec).
      if (hasPermission(target.role, 'manageTenant', tenantId, target.customRoleId)) {
        return failure(
          409,
          'A manager of the company always works in every branch of the company.',
          'MANAGE_TENANT_ALWAYS_COMPANY'
        )
      }

      // The role hierarchy: nobody changes the scope of a person of their
      // own rank or above.
      if (!canModifyUser(session.user.role, target.role)) {
        return failure(
          403,
          'You do not have permission to change the scope of this user.',
          'SCOPE_TARGET_NOT_MODIFIABLE'
        )
      }

      // Nobody changes their own scope.
      if (target.id === actorId) {
        return failure(
          409,
          'You cannot change the scope of your own account.',
          'CANNOT_CHANGE_OWN_SCOPE'
        )
      }

      // The scoped mode is refused while the coverage gate is closed (K10).
      if (accessMode === 'scoped' && !SCOPED_MODE_AVAILABLE) {
        return failure(
          409,
          'Branch limits are not switched on yet.',
          'SCOPED_MODE_UNAVAILABLE'
        )
      }

      // Every grant belongs to the tenant of the caller.
      const belongs = await grantsBelongToTenant(db, tenantId, activityIds, branchIds)
      if (!belongs) {
        return failure(
          404,
          'One or more of the selected activities or branches does not exist.',
          'SCOPE_GRANT_NOT_FOUND'
        )
      }

      // The grants are replaced and the mode is set, in this transaction.
      await db
        .delete(userScopes)
        .where(and(eq(userScopes.tenantId, tenantId), eq(userScopes.userId, userId)))

      // The grants belong to the scoped mode only: a company-wide person
      // ignores the grant rows, so writing them would leave rows that say
      // nothing and that a later switch to the scoped mode would pick up.
      const grantRows: Array<typeof userScopes.$inferInsert> =
        accessMode === 'scoped'
          ? [
              ...activityIds.map((activityId) => ({
                tenantId,
                userId,
                activityId,
                branchId: null,
                createdBy: actorId,
              })),
              ...branchIds.map((branchId) => ({
                tenantId,
                userId,
                activityId: null,
                branchId,
                createdBy: actorId,
              })),
            ]
          : []
      if (grantRows.length > 0) {
        await db.insert(userScopes).values(grantRows)
      }

      await db
        .update(users)
        .set({ accessMode, updatedAt: new Date() })
        .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))

      // The row of the activity log belongs to the write: it is awaited, so a
      // write without it is never committed.
      await logActivityTx(db, {
        tenantId,
        userId: actorId,
        action: 'update',
        entityType: 'user_scope',
        entityId: userId,
        description:
          accessMode === 'scoped'
            ? 'Changed the branch scope of the user to chosen activities and branches'
            : 'Changed the branch scope of the user to the whole company',
        metadata: { accessMode, activityIds, branchIds },
      })

      return {
        kind: 'ok' as const,
        payload: {
          accessMode,
          grants: [
            ...activityIds.map((activityId): ScopeGrant => ({ activityId })),
            ...branchIds.map((branchId): ScopeGrant => ({ branchId })),
          ],
        },
      }
    })

    if (outcome.kind === 'error') {
      return NextResponse.json(
        { error: outcome.error, reason: outcome.reason },
        { status: outcome.status }
      )
    }

    // The broadcast comes after the commit.
    logAndBroadcast(session.user.tenantId, 'user', 'updated', userId)

    return NextResponse.json(outcome.payload)
  } catch (error) {
    logError('api/users/[id]/scope', error)
    return NextResponse.json(
      { error: 'Failed to update the scope of the user', reason: 'SCOPE_WRITE_FAILED' },
      { status: 500 }
    )
  }
}

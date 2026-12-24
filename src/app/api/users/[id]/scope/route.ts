import { NextRequest, NextResponse } from 'next/server'
import { and, eq, inArray, or, sql } from 'drizzle-orm'
import { authWithCompany, type CompanySession } from '@/lib/auth'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { canModifyUser, arePermissionOverridesUnavailable, hasPermission, requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction, type TenantDb } from '@/lib/db'
import { activities, branches, userScopes, users } from '@/lib/db/schema'
import { hasBookingConstraint } from '@/lib/appointments/booking/http'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { loadBranchScope, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { logActivityTx } from '@/lib/utils/activity-log'
import { logAndBroadcast, notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema, uuidSchema } from '@/lib/validation/schemas/common'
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
// - the scoped mode is open since station 1.9b part iii (B30);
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
  updatedAt?: string
}

/** The refusals of the route, with the reason the UI translates. */
type ScopeFailure = {
  kind: 'error'
  status: number
  error: string
  reason: string
}

/** The answer of the transaction: either the payload or a refusal. */
type ScopeOutcome =
  | { kind: 'ok'; payload: ScopePayload }
  | ScopeFailure
  | { kind: 'response'; response: NextResponse }

/**
 * The answer of the write: the payload, a refusal, and the person whose scope
 * changed (the broadcast that follows the commit needs it).
 */
type ScopeWriteOutcome =
  | { kind: 'ok'; payload: ScopePayload; userId: string }
  | ScopeFailure
  | { kind: 'response'; response: NextResponse }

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
 * The row of the caller in the company.
 *
 * The session may carry the id of the account instead of the id of the person
 * of the company (src/lib/auth/resolve-user.ts), so the row is looked up by
 * the id first and by the account after it.
 *
 * The role is read from the database and not from the session: the session
 * carries the role the JWT was signed with, which can be older than the role
 * of the person (station 1.9, fix round 2, item 7).
 */
async function resolveActorUserId(
  db: TenantDb,
  session: CompanySession
): Promise<{ id: string; role: string } | null> {
  const tenantId = session.user.tenantId

  const [byId] = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, session.user.id)))
    .limit(1)
  if (byId) return { id: byId.id, role: byId.role }

  const accountId = session.user.accountId
  if (!accountId) return null

  const [byAccount] = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.accountId, accountId)))
    .limit(1)
  return byAccount ? { id: byAccount.id, role: byAccount.role } : null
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

    const outcome = await withTenant(session, async (db): Promise<ScopeOutcome> => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return { kind: 'response' as const, response: paramsParsed.response }
      const { id: userId } = paramsParsed.data

      const tenantId = session.user.tenantId

      // The caller must be a company-wide person, exactly like the write.
      // Its scope is read from the database, in this transaction, and never
      // from the session.
      const accountId = session.user.accountId ?? null
      const sessionUserId = uuidSchema.safeParse(session.user.id).success
        ? session.user.id
        : null
      const validAccountId = accountId && uuidSchema.safeParse(accountId).success ? accountId : null
      if (!sessionUserId && !validAccountId) {
        return failure(
          403,
          'Only a company-wide user can read the scope of another user.',
          'SCOPE_EDIT_REQUIRES_COMPANY'
        )
      }
      const actorWhere = sessionUserId
        ? validAccountId
          ? or(eq(users.id, sessionUserId), eq(users.accountId, validAccountId))
          : eq(users.id, sessionUserId)
        : eq(users.accountId, validAccountId ?? '')
      const actorRows = await db
        .select({ id: users.id, role: users.role, accountId: users.accountId })
        .from(users)
        .where(and(eq(users.tenantId, tenantId), actorWhere))
      const normalizedUserId = sessionUserId?.toLowerCase() ?? null
      const normalizedAccountId = validAccountId?.toLowerCase() ?? null
      const actor =
        (normalizedUserId
          ? actorRows.find((row) => row.id.toLowerCase() === normalizedUserId)
          : undefined) ??
        (normalizedAccountId
          ? actorRows.find((row) => row.accountId?.toLowerCase() === normalizedAccountId)
          : undefined) ??
        null
      if (!actor) {
        return failure(
          403,
          'Only a company-wide user can read the scope of another user.',
          'SCOPE_EDIT_REQUIRES_COMPANY'
        )
      }
      const actorScope = await loadBranchScope(db, tenantId, actor.id)
      if (actorScope.mode !== 'company') {
        return failure(
          403,
          'Only a company-wide user can read the scope of another user.',
          'SCOPE_EDIT_REQUIRES_COMPANY'
        )
      }

      const targetRows = await db
        .select({
          id: users.id,
          role: users.role,
          accessMode: users.accessMode,
          activityId: userScopes.activityId,
          branchId: userScopes.branchId,
        })
        .from(users)
        .leftJoin(
          userScopes,
          and(
            eq(userScopes.tenantId, tenantId),
            eq(userScopes.userId, users.id)
          )
        )
        .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))

      if (targetRows.length === 0) {
        return failure(404, 'User not found', 'USER_NOT_FOUND')
      }

      const target = targetRows[0]
      const grants: ScopeGrant[] = []
      for (const row of targetRows) {
        if (row.activityId) grants.push({ activityId: row.activityId })
        else if (row.branchId) grants.push({ branchId: row.branchId })
      }
      return {
        kind: 'ok' as const,
        payload: { accessMode: effectiveAccessMode(target), grants },
      }
    })

    if (outcome.kind === 'response') return outcome.response

    if (outcome.kind === 'error') {
      return NextResponse.json(
        { error: outcome.error, reason: outcome.reason },
        { status: outcome.status }
      )
    }

    return NextResponse.json(outcome.payload)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/users/[id]/scope', error)
    return NextResponse.json(
      { error: 'Failed to fetch the scope of the user', reason: 'SCOPE_READ_FAILED' },
      { status: 500 }
    )
  }
}

async function lockScopeUsers(db: TenantDb, tenantId: string, actorId: string, targetId: string) {
  const ids = [...new Set([actorId.toLowerCase(), targetId.toLowerCase()])]
  // SALON-410-SCOPE-RACE: Booking takes advisory locks before user rows.
  // Scope writes take the user rows in the same ascending ID order and never
  // request the advisory locks, so this lock order cannot form a cycle.
  return db
    .select({
      id: users.id,
      role: users.role,
      customRoleId: users.customRoleId,
      isActive: users.isActive,
      sessionVersion: users.sessionVersion,
      updatedAt: users.updatedAt,
    })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, ids)))
    .orderBy(users.id)
    .for('no key update')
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

    const outcome = await withTenantTransaction(session, async (db): Promise<ScopeWriteOutcome> => {
      await db.execute(sql`SET LOCAL lock_timeout = '5s'`)

      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return { kind: 'response', response: paramsParsed.response }
      const { id: userId } = paramsParsed.data

      const parsed = await validateBody(request, updateUserScopeSchema)
      if (!parsed.success) return { kind: 'response', response: parsed.response }
      const { accessMode } = parsed.data

      // The same grant twice is one grant: the list is compared with the rows
      // of the table, so it is deduplicated before it is written.
      const activityIds = [...new Set(parsed.data.activityIds)]
      const branchIds = [...new Set(parsed.data.branchIds)]

      const tenantId = session.user.tenantId

      // The caller must be a company-wide person. Its scope is read from the
      // database, in this transaction, and never from the session.
      const companyScopeRequired = failure(
        403,
        'Only a company-wide user can change the scope of another user.',
        'SCOPE_EDIT_REQUIRES_COMPANY'
      )
      const resolvedActor = await resolveActorUserId(db, session)
      if (!resolvedActor) return companyScopeRequired

      const lockedUsers = await lockScopeUsers(db, tenantId, resolvedActor.id, userId)
      const actor = lockedUsers.find((user) => user.id === resolvedActor.id.toLowerCase())
      if (!actor?.isActive) return companyScopeRequired

      // A session ended while this call waited for the lock is no session (S-07).
      const sessionVersion = typeof session.user.sessionVersion === 'number' ? session.user.sessionVersion : 0
      if (Number(actor.sessionVersion) !== sessionVersion) {
        return { kind: 'response', response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
      }

      // The JWT role can be stale. Check manageUsers for the locked actor.
      const dependsOnOverrides = actor.role !== 'owner' || Boolean(actor.customRoleId)
      const permissionsUnavailable = failure(503, 'Permissions are temporarily unavailable.', 'PERMISSIONS_UNAVAILABLE')
      if (dependsOnOverrides && arePermissionOverridesUnavailable(tenantId)) return permissionsUnavailable

      const permission = await requireFreshPermission(db, {
        permission: 'manageUsers',
        userId: actor.id,
      })
      if (dependsOnOverrides && arePermissionOverridesUnavailable(tenantId)) return permissionsUnavailable
      if (permission.kind === 'refused') {
        if (permission.code === 'PERMISSION_UNREADABLE') return permissionsUnavailable
        return failure(403, 'Insufficient permissions', 'SCOPE_EDIT_FORBIDDEN')
      }

      const actorScope = await loadBranchScope(db, tenantId, actor.id)
      if (actorScope.mode !== 'company') return companyScopeRequired

      // The person whose scope is changed.
      const target = lockedUsers.find((user) => user.id === userId.toLowerCase())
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
      // limited to some branches (section 2 of the spec). The refusal only
      // applies when the request wants to limit the person: giving the
      // company scope back to such a holder is always allowed
      // (station 1.9, fix round 2, item 7).
      // SEC-PERM-2: here a refused permission would ADMIT the change (a
      // manager of the company scoped to branches), so unknown overrides
      // refuse the change instead of answering false.
      if (accessMode === 'scoped' && arePermissionOverridesUnavailable(tenantId)) {
        return failure(503, 'Permissions are temporarily unavailable.', 'PERMISSIONS_UNAVAILABLE')
      }
      const holdsManageTenant =
        accessMode === 'scoped' &&
        hasPermission(target.role, 'manageTenant', tenantId, target.customRoleId)
      // The entry can cross the stale cap during the call, and a false here
      // admits the change: look again after it (round 4).
      if (accessMode === 'scoped' && arePermissionOverridesUnavailable(tenantId)) {
        return failure(503, 'Permissions are temporarily unavailable.', 'PERMISSIONS_UNAVAILABLE')
      }
      if (holdsManageTenant) {
        return failure(
          409,
          'A manager of the company always works in every branch of the company.',
          'MANAGE_TENANT_ALWAYS_COMPANY'
        )
      }

      // The role hierarchy: the role of the caller is the one of the
      // database and not the one of the session, so a caller that was demoted
      // after its token was signed cannot act with its old rank. The target
      // must not be of a higher rank than the caller.
      if (!canModifyUser(actor.role, target.role)) {
        return failure(
          403,
          'You do not have permission to change the scope of this user.',
          'SCOPE_TARGET_NOT_MODIFIABLE'
        )
      }

      // Nobody changes their own scope.
      if (target.id === actor.id) {
        return failure(
          409,
          'You cannot change the scope of your own account.',
          'CANNOT_CHANGE_OWN_SCOPE'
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

      if (parsed.data.expectedUpdatedAt) {
        const clientTime = new Date(parsed.data.expectedUpdatedAt).getTime()
        const serverTime = target.updatedAt ? new Date(target.updatedAt).getTime() : 0
        if (serverTime !== clientTime) {
          return failure(
            409,
            'User was modified by another user. Refresh and try again.',
            'USER_CONFLICT'
          )
        }
      }

      // The grants are replaced and the mode is set, in this transaction.
      await db
        .delete(userScopes)
        .where(and(eq(userScopes.tenantId, tenantId), eq(userScopes.userId, userId)))

      // The grants belong to the scoped mode only: a company-wide person
      // ignores the grant rows, so writing them would leave rows that say
      // nothing and that a later switch to the scoped mode would pick up.
      // In the company mode the request grants nothing: they are not
      // written, not logged and not answered (station 1.9, fix round 2,
      // item 7).
      const grantedActivityIds = accessMode === 'scoped' ? activityIds : []
      const grantedBranchIds = accessMode === 'scoped' ? branchIds : []
      const grantRows: Array<typeof userScopes.$inferInsert> = [
        ...grantedActivityIds.map((activityId) => ({
          tenantId,
          userId,
          activityId,
          branchId: null,
          createdBy: actor.id,
        })),
        ...grantedBranchIds.map((branchId) => ({
          tenantId,
          userId,
          activityId: null,
          branchId,
          createdBy: actor.id,
        })),
      ]
      if (grantRows.length > 0) {
        await db.insert(userScopes).values(grantRows)
      }

      const [updatedUser] = await db
        .update(users)
        .set({ accessMode, updatedAt: new Date() })
        .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
        .returning({ updatedAt: users.updatedAt })

      // The row of the activity log belongs to the write: it is awaited, so a
      // write without it is never committed.
      await logActivityTx(db, {
        tenantId,
        userId: actor.id,
        action: 'update',
        entityType: 'user_scope',
        entityId: userId,
        description:
          accessMode === 'scoped'
            ? 'Changed the branch scope of the user to chosen activities and branches'
            : 'Changed the branch scope of the user to the whole company',
        metadata: { accessMode, activityIds: grantedActivityIds, branchIds: grantedBranchIds },
      })

      return {
        kind: 'ok' as const,
        payload: {
          accessMode,
          grants: [
            ...grantedActivityIds.map((activityId): ScopeGrant => ({ activityId })),
            ...grantedBranchIds.map((branchId): ScopeGrant => ({ branchId })),
          ],
          updatedAt: updatedUser.updatedAt.toISOString(),
        },
        userId,
      }
    })

    if (outcome.kind === 'response') return outcome.response

    if (outcome.kind === 'error') {
      return NextResponse.json(
        { error: outcome.error, reason: outcome.reason },
        { status: outcome.status }
      )
    }

    // The broadcast comes after the commit.
    logAndBroadcast(session.user.tenantId, 'user', 'updated', outcome.userId)

    // B22: the live connections of the person apply the new scope at once, without
    // a reconnect. The call never fails the PUT: the scope is already committed.
    notifyUserScopeChanged(session.user.tenantId, outcome.userId, 'refresh')

    return NextResponse.json(outcome.payload)
  } catch (error) {
    if (hasBookingConstraint(error, '55P03')) {
      return NextResponse.json(
        { error: 'The user is busy, try again.', reason: 'SCOPE_WRITE_BUSY' },
        { status: 503 }
      )
    }

    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/users/[id]/scope', error)
    return NextResponse.json(
      { error: 'Failed to update the scope of the user', reason: 'SCOPE_WRITE_FAILED' },
      { status: 500 }
    )
  }
}

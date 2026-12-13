import { NextRequest, NextResponse } from 'next/server'
import { and, eq, sql } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { canModifyUser, checkRoleGrant } from '@/lib/auth/roles'
import { resolveActiveActor, grantActorOf, actorPermissionRefusal } from '@/lib/auth/actor'
import { logAndBroadcast, notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation'
import { validateParams } from '@/lib/validation/helpers'
import { anyJsonBodySchema, idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

/**
 * POST /api/users/[id]/revoke-sessions — end every company session of a person
 * of the company.
 *
 * The guards are the ones of the user edit route (PUT /api/users/[id]): the
 * screen is company-only, the permission and the rank are read from the ACTIVE
 * row of the caller in this company, and the target is a row of the tenant of
 * the session. The version of the sessions of the target rises by one, so every
 * token of that person is refused at its next refresh, whatever its `iat`.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // QA-021: the guard of the operation and the grant check read the ACTIVE
      // row of the caller in this company, never the role of the JWT.
      const actor = await resolveActiveActor(db, session)
      if (!actor) {
        return NextResponse.json(
          { error: 'Only a staff user of the company may revoke the sessions of a user' },
          { status: 403 }
        )
      }
      const permError = actorPermissionRefusal(actor, session.user.tenantId, 'manageUsers')
      if (permError) return permError

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const parsed = await validateBody(request, anyJsonBodySchema)
      if (!parsed.success) return parsed.response

      // Explicit tenant predicate (WSR-012): a person of another company is
      // answered like a person that does not exist.
      const [target] = await db
        .select({ id: users.id, role: users.role, customRoleId: users.customRoleId })
        .from(users)
        .where(and(eq(users.tenantId, session.user.tenantId), eq(users.id, id)))
        .limit(1)

      if (!target) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 })
      }

      // Role hierarchy: a person may not touch a person at or above their rank;
      // an owner is only touched by another owner.
      if (!canModifyUser(actor.role, target.role)) {
        return NextResponse.json(
          { error: 'You do not have permission to revoke the sessions of this user' },
          { status: 403 }
        )
      }

      // QA-021: ending the sessions of a person is a way into the account of
      // that person, so the actor may not touch a person who holds a permission
      // the actor does not hold. The owner is covered by the rank check above.
      if (target.role !== 'owner') {
        const grant = checkRoleGrant(grantActorOf(actor, session.user.tenantId), {
          role: target.role,
          customRoleId: target.customRoleId,
        })
        if (!grant.allowed) {
          return NextResponse.json({ error: grant.message, code: grant.code }, { status: 403 })
        }
      }

      const [bumped] = await db
        .update(users)
        .set({ sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: new Date() })
        .where(and(eq(users.tenantId, session.user.tenantId), eq(users.id, id)))
        .returning({ id: users.id })

      if (!bumped) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 })
      }

      logAndBroadcast(session.user.tenantId, 'user', 'updated', id, {
        userId: actor.id,
        description: 'Revoked the sessions of the user',
      })

      // The live connections of the person are closed at once, like for a
      // deactivated person: the token they carry is already dead.
      notifyUserScopeChanged(session.user.tenantId, id, 'disconnect')

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/users/[id]/revoke-sessions', error)
    return NextResponse.json({ error: 'Failed to revoke the sessions of the user' }, { status: 500 })
  }
}

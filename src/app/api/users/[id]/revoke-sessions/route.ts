import { NextRequest, NextResponse } from 'next/server'
import { and, eq, isNull, ne, sql } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { canModifyUser, checkRoleGrant, ROLE_ESCALATION_DENIED } from '@/lib/auth/roles'
import { resolveActiveActor, grantActorOf, actorPermissionRefusal } from '@/lib/auth/actor'
import { consumeRateLimitAttempt, REVOKE_SESSIONS_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { logAndBroadcast, notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation'
import { validateParams } from '@/lib/validation/helpers'
import { anyJsonBodySchema, idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

/**
 * The refusal every check of this route answers with. It names no role and no
 * permission, so the answer never tells which privilege the actor is missing or
 * which role the target holds (S-09).
 */
const GENERIC_REFUSAL = {
  error: 'You do not have permission to revoke the sessions of this user',
  code: ROLE_ESCALATION_DENIED,
}

/**
 * POST /api/users/[id]/revoke-sessions — end every company session of a person
 * of the company.
 *
 * The guards are the ones of the user edit route (PUT /api/users/[id]): the
 * screen is company-only, the permission and the rank are read from the ACTIVE
 * row of the caller in this company, and the target is a row of the tenant of
 * the session. The version of the sessions of the target rises by one, so every
 * token of that person is refused at its next refresh, whatever its `iat`.
 *
 * The attempt is counted before anything is read or written, the row of the
 * actor is locked, and the statement that raises the version carries the
 * conditions the checks read: a change that lands between a check and the write
 * cannot slip through.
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

    // The attempt is consumed atomically, before anything is read or written, so
    // concurrent calls of the same actor cannot pass the cap together.
    const rateLimit = await consumeRateLimitAttempt(
      `revoke-sessions:${session.user.tenantId}:${session.user.id}`,
      REVOKE_SESSIONS_RATE_LIMIT
    )
    if (rateLimit.limited) {
      return NextResponse.json(
        { error: 'Too many attempts. Please try again later.' },
        { status: 429 }
      )
    }

    const outcome = await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // QA-021: the guard of the operation and the grant check read the ACTIVE
      // row of the caller in this company, never the role of the JWT. The row is
      // locked here, so nothing else can change it before the write below.
      const actor = await resolveActiveActor(db, session, { lock: true })
      if (!actor) {
        return {
          kind: 'refused' as const,
          response: NextResponse.json(
            { error: 'Only a staff user of the company may revoke the sessions of a user' },
            { status: 403 }
          ),
        }
      }
      const permError = actorPermissionRefusal(actor, session.user.tenantId, 'manageUsers')
      if (permError) return { kind: 'refused' as const, response: permError }

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return { kind: 'refused' as const, response: paramsParsed.response }
      const { id } = paramsParsed.data

      const parsed = await validateBody(request, anyJsonBodySchema)
      if (!parsed.success) return { kind: 'refused' as const, response: parsed.response }

      // Explicit tenant predicate (WSR-012): a person of another company is
      // answered like a person that does not exist. The row is locked, so the
      // role the checks below read is the role the statement writes against.
      const [target] = await db
        .select({ id: users.id, role: users.role, customRoleId: users.customRoleId })
        .from(users)
        .where(and(eq(users.tenantId, session.user.tenantId), eq(users.id, id)))
        .limit(1)
        .for('update')

      if (!target) {
        return {
          kind: 'refused' as const,
          response: NextResponse.json({ error: 'User not found' }, { status: 404 }),
        }
      }

      // Role hierarchy: a person may not touch a person at or above their rank;
      // an owner is only touched by another owner.
      if (!canModifyUser(actor.role, target.role)) {
        return {
          kind: 'refused' as const,
          response: NextResponse.json(GENERIC_REFUSAL, { status: 403 }),
        }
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
          return {
            kind: 'refused' as const,
            response: NextResponse.json(GENERIC_REFUSAL, { status: 403 }),
          }
        }
      }

      // The conditions the checks above read are part of the statement: the role
      // and the custom role of the target are still the ones that were checked,
      // the target is still no owner for an actor that is none, and the actor is
      // still active with the role the permission was read from. A change that
      // lands between a check and this write updates no row.
      const [bumped] = await db
        .update(users)
        .set({ sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: new Date() })
        .where(and(
          eq(users.tenantId, session.user.tenantId),
          eq(users.id, id),
          eq(users.role, target.role),
          target.customRoleId === null
            ? isNull(users.customRoleId)
            : eq(users.customRoleId, target.customRoleId),
          actor.role === 'owner' ? undefined : ne(users.role, 'owner'),
          sql`EXISTS (
            SELECT 1 FROM users actor
            WHERE actor.id = ${actor.id}
              AND actor.tenant_id = ${session.user.tenantId}
              AND actor.is_active = true
              AND actor.role = ${actor.role}
          )`,
        ))
        .returning({ id: users.id })

      if (!bumped) {
        // The row changed under the checks: the answer is the same refusal, and
        // nothing was raised.
        return {
          kind: 'refused' as const,
          response: NextResponse.json(GENERIC_REFUSAL, { status: 403 }),
        }
      }

      return { kind: 'revoked' as const, id, actorId: actor.id }
    })

    if (outcome.kind === 'refused') return outcome.response

    // The live connections of the person are closed at once, like for a
    // deactivated person: the token they carry is already dead. The notice goes
    // out after the commit of the revoke, so a connection is never closed for a
    // write that was rolled back.
    logAndBroadcast(session.user.tenantId, 'user', 'updated', outcome.id, {
      userId: outcome.actorId,
      description: 'Revoked the sessions of the user',
    })
    notifyUserScopeChanged(session.user.tenantId, outcome.id, 'disconnect')

    return NextResponse.json({ success: true })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/users/[id]/revoke-sessions', error)
    return NextResponse.json({ error: 'Failed to revoke the sessions of the user' }, { status: 500 })
  }
}

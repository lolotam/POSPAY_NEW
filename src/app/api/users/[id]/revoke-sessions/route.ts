import { NextRequest, NextResponse } from 'next/server'
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { canModifyUser, ROLE_ESCALATION_DENIED } from '@/lib/auth/roles'
import { checkFreshRoleGrant } from '@/lib/auth/fresh-role-grant'
import { resolveActiveActor, grantActorOf } from '@/lib/auth/actor'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { consumeRateLimitAttempt, REVOKE_SESSIONS_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { logAndBroadcast, notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation'
import { validateParams } from '@/lib/validation/helpers'
import { anyJsonBodySchema, idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { loadBranchScope, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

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
 * The attempt is counted before anything is read or written; the screen is
 * refused for a scoped person before the request is read; the parameters and the
 * body are validated before the transaction of the revoke is opened, so no lock
 * and no connection of the pool waits for the request; the row of the actor and
 * the row of the target are locked by ONE statement, ordered by id; and the
 * permission of the actor and the version of the sessions of the actor are read
 * again inside that lock.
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

    // Station 1.9b: a screen with no branch dimension is a company screen: a
    // scoped person is refused before the request is read (B7, OD-3). The guard
    // runs in a transaction of its own that takes no lock and writes nothing,
    // and it is over before the body is read.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    // S-14: the parameters and the body are validated BEFORE the transaction of
    // the revoke is opened. A request that cannot be carried out takes no lock on
    // the row of anybody, and no connection of the pool waits for the request.
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    const parsed = await validateBody(request, anyJsonBodySchema)
    if (!parsed.success) return parsed.response

    const outcome = await withTenant(session, async (db) => {
      // The scope of the request is the one the guard above loaded: a person who
      // is already scoped is refused here, before any lock is taken. The decision
      // itself is taken again under the lock, on a fresh read (S-07, round 3).
      requireCompanyScreen(scopeOf(session))

      // QA-021: the guard of the operation and the grant check read the ACTIVE
      // row of the caller in this company, never the role of the JWT. This first
      // read takes no lock: it only says which row the single lock below has to
      // take, and every decision below is taken on the locked row.
      const actorRef = await resolveActiveActor(db, session)
      if (!actorRef) {
        return {
          kind: 'refused' as const,
          response: NextResponse.json(
            { error: 'Only a staff user of the company may revoke the sessions of a user' },
            { status: 403 }
          ),
        }
      }

      // S-15: ONE statement locks the row of the actor and the row of the target,
      // ordered by id. Two statements in two different orders are how two
      // transactions of the same company wait for each other for ever.
      const locked = await db
        .select({
          id: users.id,
          role: users.role,
          customRoleId: users.customRoleId,
          isActive: users.isActive,
          sessionVersion: users.sessionVersion,
        })
        .from(users)
        .where(and(
          eq(users.tenantId, session.user.tenantId),
          inArray(users.id, [actorRef.id, id]),
        ))
        .orderBy(users.id)
        .for('update')

      const actor = locked.find((row) => row.id === actorRef.id)
      const target = locked.find((row) => row.id === id)

      if (!actor || !actor.isActive) {
        return {
          kind: 'refused' as const,
          response: NextResponse.json(
            { error: 'Only a staff user of the company may revoke the sessions of a user' },
            { status: 403 }
          ),
        }
      }

      // S-07 (round 3): the scope of the branches is read again INSIDE the lock.
      // The guard above loaded it in a transaction of its own that took no lock
      // and kept it on the session, so a company that narrowed the actor to the
      // branches between that guard and this statement would still be answered
      // like a company-wide person. The row of the actor is locked here, so
      // nobody can change its access mode between this read and the write below.
      requireCompanyScreen(await loadBranchScope(db, session.user.tenantId, actor.id))

      // S-07: the session of the actor is checked against the locked row. A
      // session that was ended before this call is not a session of the actor,
      // so the call is refused like a call without a session.
      const sessionVersion =
        typeof session.user.sessionVersion === 'number' ? session.user.sessionVersion : 0
      if (Number(actor.sessionVersion) !== sessionVersion) {
        return {
          kind: 'refused' as const,
          response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
        }
      }

      // S-07: the permission is read from the rows of the company, inside the
      // lock, with no cache: a company that withdrew the permission from the role
      // of the actor refuses the call at once, not five minutes later.
      const permission = await requireFreshPermission(db, {
        permission: 'manageUsers',
        userId: actor.id,
      })
      if (permission.kind === 'refused') {
        return {
          kind: 'refused' as const,
          response: NextResponse.json(GENERIC_REFUSAL, { status: 403 }),
        }
      }

      // Explicit tenant predicate (WSR-012): a person of another company is
      // answered like a person that does not exist.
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
      //
      // S-07 (round 3): the overrides of the company are read from the rows of
      // this transaction, never from the cache of the application: a permission
      // the company granted to the role of the target after the cache was warmed
      // refuses the call at once, not five minutes later.
      if (target.role !== 'owner') {
        const grant = await checkFreshRoleGrant(db, grantActorOf(actor, session.user.tenantId), {
          role: target.role,
          customRoleId: target.customRoleId,
        })
        if (grant.kind !== 'allowed') {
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

import { NextRequest, NextResponse } from 'next/server'
import { and, eq, sql } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { resolveActiveActor } from '@/lib/auth/actor'
import { consumeRateLimitAttempt, LOGOUT_ALL_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { validateBody } from '@/lib/validation'
import { anyJsonBodySchema } from '@/lib/validation/schemas/common'
import { notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { errorResponse } from '@/lib/errors/response'

/**
 * POST /api/auth/logout-all — end every company session of the signed-in person.
 *
 * The version of the sessions of the caller's own row rises by one, so every
 * token of that person (this device and the others) is refused at its next
 * refresh, whatever its `iat`. The client signs out right after the answer.
 * Other people of the company are never touched.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // The action is limited per person, like every other auth route. The attempt
    // is consumed atomically, before anything is read or written, so concurrent
    // calls of the same person cannot pass the cap together.
    const key = `logout-all:${session.user.id}`
    const rateLimit = await consumeRateLimitAttempt(key, LOGOUT_ALL_RATE_LIMIT)
    if (rateLimit.limited) {
      return errorResponse(
        request,
        { error: 'Too many attempts. Please try again later.' },
        { status: 429, issue: { code: 'RATE_LIMITED' } }
      )
    }

    const parsed = await validateBody(request, anyJsonBodySchema)
    if (!parsed.success) return parsed.response

    const outcome = await withTenant(session, async (db) => {
      // The row of the caller in THIS company: the session may carry the id of
      // the account instead of the id of the person (src/lib/auth/resolve-user.ts).
      const actor = await resolveActiveActor(db, session)
      if (!actor) {
        return {
          kind: 'refused' as const,
          response: NextResponse.json(
            { error: 'Only an active user of the company may sign out of all devices' },
            { status: 403 }
          ),
        }
      }

      const [bumped] = await db
        .update(users)
        .set({ sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: new Date() })
        .where(and(eq(users.tenantId, session.user.tenantId), eq(users.id, actor.id)))
        .returning({ id: users.id })

      if (!bumped) {
        return {
          kind: 'refused' as const,
          response: NextResponse.json({ error: 'User not found' }, { status: 404 }),
        }
      }

      return { kind: 'signedOut' as const, userId: actor.id }
    })

    if (outcome.kind === 'refused') return outcome.response

    // The live connections of this person are closed at once, like for a
    // deactivated person: the token they carry is already dead. The notice goes
    // out after the commit, so a connection is never closed for a write that was
    // rolled back.
    notifyUserScopeChanged(session.user.tenantId, outcome.userId, 'disconnect')

    return NextResponse.json({ success: true })
  } catch (error) {
    logError('api/auth/logout-all', error)
    return NextResponse.json(
      { error: 'Failed to sign out of all devices. Please try again.' },
      { status: 500 }
    )
  }
}

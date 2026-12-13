import { NextRequest, NextResponse } from 'next/server'
import { and, eq, sql } from 'drizzle-orm'
import { withAuthTenant } from '@/lib/db/with-auth-tenant'
import { users } from '@/lib/db/schema'
import { resolveActiveActor } from '@/lib/auth/actor'
import { checkRateLimit, recordRateLimitAttempt, LOGOUT_ALL_RATE_LIMIT } from '@/lib/auth/rate-limit'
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
    const result = await withAuthTenant(async (session, db) => {
      // The action is limited per person, like every other auth route.
      const key = `logout-all:${session.user.id}`
      const rateLimit = await checkRateLimit(key, LOGOUT_ALL_RATE_LIMIT)
      if (rateLimit.limited) {
        return errorResponse(
          request,
          { error: 'Too many attempts. Please try again later.' },
          { status: 429, issue: { code: 'RATE_LIMITED' } }
        )
      }
      await recordRateLimitAttempt(key, LOGOUT_ALL_RATE_LIMIT)

      const parsed = await validateBody(request, anyJsonBodySchema)
      if (!parsed.success) return parsed.response

      // The row of the caller in THIS company: the session may carry the id of
      // the account instead of the id of the person (src/lib/auth/resolve-user.ts).
      const actor = await resolveActiveActor(db, session)
      if (!actor) {
        return NextResponse.json(
          { error: 'Only an active user of the company may sign out of all devices' },
          { status: 403 }
        )
      }

      const [bumped] = await db
        .update(users)
        .set({ sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: new Date() })
        .where(and(eq(users.tenantId, session.user.tenantId), eq(users.id, actor.id)))
        .returning({ id: users.id })

      if (!bumped) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 })
      }

      // The live connections of this person are closed at once, like for a
      // deactivated person: the token they carry is already dead.
      notifyUserScopeChanged(session.user.tenantId, actor.id, 'disconnect')

      return NextResponse.json({ success: true })
    })

    if (result === null) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return result
  } catch (error) {
    logError('api/auth/logout-all', error)
    return NextResponse.json(
      { error: 'Failed to sign out of all devices. Please try again.' },
      { status: 500 }
    )
  }
}

import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { accountAuth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import jwt from 'jsonwebtoken'
import { logError } from '@/lib/ai/error-logger'
import { resolveUserId } from '@/lib/auth/resolve-user'
import { passwordChangedSeconds, readAccountSessionState } from '@/lib/auth/account-session-version'
import { WS_AUDIENCE } from '@/lib/auth/token-audience'

export async function GET() {
  try {
    const secret = process.env.NEXTAUTH_SECRET
    if (!secret) {
      logError('api/auth/ws-token', new Error('NEXTAUTH_SECRET not configured'))
      return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    }

    // Try company auth first (tenant-mode token)
    const session = await auth()
    if (session?.user?.tenantId) {
      // B20: the token names the person of the company (`users.id`), resolved the way
      // the scope API resolves it — by id first, then by account. The server loads
      // the scope of that person at connect; the token itself carries no scope.
      const uid = await resolveUserId({
        user: session.user as unknown as {
          id: string
          accountId?: string | null
          email?: string | null
          name?: string | null
          role?: string | null
          tenantId: string
        },
      })

      // Fail closed: without a person of the company there is no scope to load, and
      // the connection would never receive an event of a branch entity type.
      if (!uid) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }

      const token = jwt.sign(
        {
          id: session.user.id,
          uid,
          name: session.user.name,
          tenantId: session.user.tenantId,
          tenantSlug: session.user.tenantSlug,
          role: session.user.role,
          mode: 'tenant',
          // The version of the sessions this token is minted with. The server
          // compares it with the row of the person at connect and at every
          // re-authentication, so a token minted before a revoke cannot open a
          // connection after it.
          sv: typeof session.user.sessionVersion === 'number' ? session.user.sessionVersion : 0,
        },
        secret,
        { expiresIn: '1h', audience: WS_AUDIENCE }
      )
      return NextResponse.json({ token })
    }

    // Fall back to account auth (account-mode token)
    const accountSession = await accountAuth()
    if (accountSession?.user?.id && accountSession.user.id !== '') {
      const accountId =
        (accountSession.user as unknown as { accountId?: string }).accountId || accountSession.user.id

      // S-03 (round 3): an account-mode token is bound to the state of the
      // sessions of the account, so it cannot open a connection after the
      // account was deactivated or after its password changed. An account that
      // is no longer active gets no token at all.
      const state = await readAccountSessionState(db, accountId)
      if (!state.active) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }

      const token = jwt.sign(
        {
          id: accountSession.user.id,
          accountId,
          name: accountSession.user.name,
          mode: 'account',
          sv: state.sessionVersion,
          pw: passwordChangedSeconds(state.passwordChangedAt),
        },
        secret,
        { expiresIn: '1h', audience: WS_AUDIENCE }
      )
      return NextResponse.json({ token })
    }

    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  } catch (error) {
    logError('api/auth/ws-token', error)
    return NextResponse.json({ error: 'Failed to generate token' }, { status: 500 })
  }
}

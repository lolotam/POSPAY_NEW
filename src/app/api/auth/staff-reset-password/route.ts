import { NextRequest, NextResponse } from 'next/server'
import { jwtVerify } from 'jose'
import bcrypt from 'bcryptjs'
import { withTenant } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { eq, and, or, isNull, lt } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { checkRateLimit, recordRateLimitAttempt, RESET_PASSWORD_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { getClientIp } from '@/lib/http/client-ip'
import { validateBody } from '@/lib/validation'
import { staffResetPasswordSchema } from '@/lib/validation/schemas/auth'
import { STAFF_PASSWORD_RESET_AUDIENCE } from '@/lib/auth/token-audience'
import { systemTenant } from '@/lib/db/system-tenant'
import { tenantSubdomain } from '@/lib/http/tenant-host'
import { DEFAULT_BASE_DOMAIN } from '@/lib/navigation/product-theme'
import { errorResponse } from '@/lib/errors/response'
import { raiseSessionVersion, notifySessionsEnded } from '@/lib/auth/session-bump'
import { invalidResetTokenResponse, isSameResetOrigin } from '@/lib/auth/reset-token-response'
import { clearResetTokenCookie, readResetTokenCookie, resetContext } from '@/lib/auth/reset-token-cookie'
import { sanitizeRecoveryError } from '@/lib/auth/recovery-error'

export async function POST(request: NextRequest) {
  const context = resetContext(request)
  if (!isSameResetOrigin(request, context)) {
    return errorResponse(request, { error: 'Access denied' }, { status: 403, issue: { code: 'FORBIDDEN' } })
  }

  try {
    const ip = getClientIp((name) => request.headers.get(name)) || 'unknown'

    // Database-backed rate limiting by IP
    const rateLimitResult = await checkRateLimit(ip, RESET_PASSWORD_RATE_LIMIT)
    if (rateLimitResult.limited) {
      return errorResponse(
        request,
        { error: 'Too many attempts. Please try again later.' },
        { status: 429, issue: { code: 'RATE_LIMITED' } }
      )
    }

    await recordRateLimitAttempt(ip, RESET_PASSWORD_RATE_LIMIT)

    const parsed = await validateBody(request, staffResetPasswordSchema)
    if (!parsed.success) return parsed.response

    const { newPassword } = parsed.data
    const token = readResetTokenCookie(request.cookies, context) || parsed.data.token
    if (!token) return invalidResetTokenResponse(request, context)

    // Verify the JWT token
    const secret = process.env.NEXTAUTH_SECRET
    if (!secret) {
      throw new Error('NEXTAUTH_SECRET not configured')
    }

    let payload: { userId?: string; email?: string; tenantId?: string; tenantSlug?: string; purpose?: string; iat?: number }
    try {
      const result = await jwtVerify(token, new TextEncoder().encode(secret), {
        audience: STAFF_PASSWORD_RESET_AUDIENCE,
        algorithms: ['HS256'],
      })
      payload = result.payload as typeof payload
    } catch {
      return invalidResetTokenResponse(request, context)
    }

    // Validate token purpose
    if (payload.purpose !== 'staff-password-reset' || !payload.userId || !payload.email || !payload.tenantId || typeof payload.tenantSlug !== 'string' || !payload.tenantSlug || typeof payload.iat !== 'number') {
      return clearResetTokenCookie(errorResponse(
        request,
        { error: 'Invalid reset link. Please request a new one.' },
        { status: 400, issue: { code: 'RESET_LINK_INVALID' } }
      ), context)
    }
    const baseDomain = context.local ? 'localhost' : (process.env.NEXT_PUBLIC_BASE_DOMAIN || DEFAULT_BASE_DOMAIN).toLowerCase()
    const hostSlug = tenantSubdomain(new URL(context.origin).host, baseDomain)
    const bodySlug = parsed.data.tenantSlug
    // Hosts that serve tenants under /c/<slug> (local dev, Railway dev) carry no
    // tenant subdomain; there the signed slug must match the page's slug.
    // Railway counts only when the server itself runs without a real base
    // domain (as the middleware does); a header can never select it in prod.
    const realBaseDomain = (process.env.NEXT_PUBLIC_BASE_DOMAIN || DEFAULT_BASE_DOMAIN).toLowerCase() !== 'localhost'
    const pathScopedHost = context.local || (!realBaseDomain && new URL(context.origin).hostname.endsWith('.up.railway.app'))
    const expectedSlug = pathScopedHost && !hostSlug ? bodySlug : hostSlug
    if (expectedSlug !== payload.tenantSlug || (bodySlug !== undefined && bodySlug !== payload.tenantSlug)) {
      return invalidResetTokenResponse(request, context)
    }
    const iat = payload.iat

    // Look up the user via RLS
    const user = await withTenant(systemTenant(payload.tenantId, 'the staff password reset takes the tenant from the payload'), async (tdb) => {
      return tdb.query.users.findFirst({
        where: and(
          eq(users.id, payload.userId!),
          eq(users.isActive, true)
        ),
      })
    })

    if (!user) {
      return clearResetTokenCookie(errorResponse(
        request,
        { error: 'User not found. Please request a new reset link.' },
        { status: 400, issue: { code: 'USER_NOT_FOUND' } }
      ), context)
    }

    // Verify the email matches
    if (user.email !== payload.email) {
      return clearResetTokenCookie(NextResponse.json(
        { error: 'Invalid reset link. Please request a new one.' },
        { status: 400 }
      ), context)
    }

    // A linked login's password belongs to the account; writing it here would drift from the account
    if (user.accountId) {
      return clearResetTokenCookie(errorResponse(
        request,
        { error: 'This login uses your account. Reset your password from the account "Forgot password" page (/forgot-password).' },
        { status: 400, issue: { code: 'LINKED_ACCOUNT_RESET' } }
      ), context)
    }

    // Reject links issued before the last password change (tokens are valid for 1h)
    if (user.passwordChangedAt && iat * 1000 <= user.passwordChangedAt.getTime()) {
      return clearResetTokenCookie(NextResponse.json(
        { error: 'Invalid or expired reset link. Please request a new one.' },
        { status: 400 }
      ), context)
    }

    // Hash the new password
    const passwordHash = await bcrypt.hash(newPassword, 12)

    // Single-use link: the update only applies if the password has not changed since this token
    // was issued (iat is in seconds, so compare against the exact issue instant). Concurrent
    // or repeated use of the same link matches zero rows.
    const updated = await withTenant(systemTenant(payload.tenantId, 'the staff password reset takes the tenant from the payload'), async (tdb) => {
      // The version of the sessions rises in the SAME statement as the password:
      // the jwt callback compares it for equality, so every session opened before
      // this reset ends at its next refresh, however often it refreshes.
      return tdb.update(users)
        .set({ passwordHash, passwordChangedAt: new Date(), sessionVersion: raiseSessionVersion })
        .where(and(
          eq(users.id, user.id),
          isNull(users.accountId),
          or(
            isNull(users.passwordChangedAt),
            lt(users.passwordChangedAt, new Date(iat * 1000))
          )
        ))
        .returning({ tenantId: users.tenantId, userId: users.id })
    })

    if (updated.length === 0) {
      return clearResetTokenCookie(NextResponse.json(
        { error: 'Invalid or expired reset link. Please request a new one.' },
        { status: 400 }
      ), context)
    }

    // The live connections of the person end after the commit, never inside it.
    notifySessionsEnded(updated)

    return clearResetTokenCookie(NextResponse.json({
      success: true,
      message: 'Password has been reset successfully. You can now sign in with your new password.',
    }), context)
  } catch (error) {
    logError('api/auth/staff-reset-password', sanitizeRecoveryError(error))
    return errorResponse(
      request,
      { error: 'Failed to reset password. Please try again.' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { logError } from '@/lib/ai/error-logger'
import { checkRateLimit, recordRateLimitAttempt, RESET_PASSWORD_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { getClientIp } from '@/lib/http/client-ip'
import { validateBody } from '@/lib/validation'
import { resetPasswordSchema } from '@/lib/validation/schemas/auth'
import { errorResponse } from '@/lib/errors/response'
import { invalidResetTokenResponse, isSameResetOrigin } from '@/lib/auth/reset-token-response'
import { clearResetTokenCookie, readResetTokenCookie, resetContext } from '@/lib/auth/reset-token-cookie'
import { sanitizeRecoveryError } from '@/lib/auth/recovery-error'
import { resetAccountPassword } from '@/lib/auth/reset-password'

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

    // Record this attempt
    await recordRateLimitAttempt(ip, RESET_PASSWORD_RATE_LIMIT)

    const parsed = await validateBody(request, resetPasswordSchema)
    if (!parsed.success) return parsed.response

    const { newPassword } = parsed.data
    const token = readResetTokenCookie(request.cookies, context) || parsed.data.token
    if (!token) return invalidResetTokenResponse(request, context)

    const outcome = await resetAccountPassword(token, newPassword)
    switch (outcome) {
      case 'invalid':
        return invalidResetTokenResponse(request, context)
      case 'bad_payload':
        return clearResetTokenCookie(errorResponse(
          request,
          { error: 'Invalid reset link. Please request a new one.' },
          { status: 400, issue: { code: 'RESET_LINK_INVALID' } }
        ), context)
      case 'missing_account':
        return clearResetTokenCookie(errorResponse(
          request,
          { error: 'Account not found. Please request a new reset link.' },
          { status: 400, issue: { code: 'ACCOUNT_NOT_FOUND' } }
        ), context)
      case 'email_mismatch':
        return clearResetTokenCookie(NextResponse.json(
          { error: 'Invalid reset link. Please request a new one.' },
          { status: 400 }
        ), context)
      case 'used':
        return clearResetTokenCookie(NextResponse.json(
          { error: 'Invalid or expired reset link. Please request a new one.' },
          { status: 400 }
        ), context)
    }

    return clearResetTokenCookie(NextResponse.json({
      success: true,
      message: 'Password has been reset successfully. You can now sign in with your new password.',
    }), context)
  } catch (error) {
    logError('api/auth/reset-password', sanitizeRecoveryError(error))
    return errorResponse(
      request,
      { error: 'Failed to reset password. Please try again.' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}

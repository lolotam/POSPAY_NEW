import type { NextRequest, NextResponse } from 'next/server'
import { errorResponse } from '@/lib/errors/response'
import { clearResetTokenCookie, type ResetContext } from './reset-token-cookie'

export function isSameResetOrigin(request: NextRequest, context: ResetContext): boolean {
  try {
    const expected = new URL(context.origin).origin
    const origin = request.headers.get('origin')
    if (origin !== null) return origin === expected

    const referer = request.headers.get('referer')
    return referer !== null && new URL(referer).origin === expected
  } catch {
    return false
  }
}

export function invalidResetTokenResponse(request: Request, context: ResetContext): NextResponse {
  return clearResetTokenCookie(errorResponse(
    request,
    { error: 'Invalid or expired reset link. Please request a new one.' },
    { status: 400, issue: { code: 'RESET_LINK_INVALID' } }
  ), context)
}

import { NextRequest, NextResponse } from 'next/server'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { schedulePasswordRecovery } from '@/lib/auth/schedule-password-recovery'
import { sanitizeRecoveryError } from '@/lib/auth/recovery-error'
import { staffForgotPasswordSchema } from '@/lib/validation/schemas/auth'
import { clearResetTokenCookie, resetContext } from '@/lib/auth/reset-token-cookie'

// Always return success to prevent email enumeration
const SUCCESS_RESPONSE = {
  success: true,
  message: 'If a staff account exists with that email, we\'ve sent password reset instructions.',
}

export async function POST(request: NextRequest) {
  const context = resetContext(request)
  try {
    const parsed = await validateBody(request, staffForgotPasswordSchema)
    if (!parsed.success) return parsed.response
    schedulePasswordRecovery(parsed.data)

    return clearResetTokenCookie(NextResponse.json(SUCCESS_RESPONSE), context)
  } catch (error) {
    logError('api/auth/staff-forgot-password', sanitizeRecoveryError(error))
    return clearResetTokenCookie(NextResponse.json(SUCCESS_RESPONSE), context)
  }
}

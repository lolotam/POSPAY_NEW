import { NextRequest, NextResponse } from 'next/server'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { schedulePasswordRecovery } from '@/lib/auth/schedule-password-recovery'
import { sanitizeRecoveryError } from '@/lib/auth/recovery-error'
import { forgotPasswordSchema } from '@/lib/validation/schemas/auth'

// Always return success to prevent email enumeration
const SUCCESS_RESPONSE = {
  success: true,
  message: 'If an account exists with that email, we\'ve sent password reset instructions.',
}

export async function POST(request: NextRequest) {
  try {
    const parsed = await validateBody(request, forgotPasswordSchema)
    if (!parsed.success) return parsed.response
    schedulePasswordRecovery(parsed.data)

    return NextResponse.json(SUCCESS_RESPONSE)
  } catch (error) {
    logError('api/auth/forgot-password', sanitizeRecoveryError(error))
    // Still return success to prevent information leakage
    return NextResponse.json(SUCCESS_RESPONSE)
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { logError } from '@/lib/ai/error-logger'
import { checkRateLimit, recordRateLimitAttempt, REGISTER_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { getClientIp } from '@/lib/http/client-ip'
import { validateBody } from '@/lib/validation'
import { registerSchema } from '@/lib/validation/schemas/auth'
import { DEFAULT_LOCALE, LOCALE_COOKIE, toAppLocale } from '@/i18n/config'
import { errorResponse } from '@/lib/errors/response'
import { registerAccount } from '@/lib/auth/register-account'

export async function POST(request: NextRequest) {
  try {
    // Database-backed rate limiting by IP
    const ip = getClientIp((name) => request.headers.get(name)) || 'unknown'

    const rateLimitResult = await checkRateLimit(ip, REGISTER_RATE_LIMIT)
    if (rateLimitResult.limited) {
      return errorResponse(
        request,
        { error: 'Too many registration attempts. Please try again later.' },
        { status: 429, issue: { code: 'RATE_LIMITED' } }
      )
    }

    await recordRateLimitAttempt(ip, REGISTER_RATE_LIMIT)

    const parsed = await validateBody(request, registerSchema)
    if (!parsed.success) return parsed.response

    const result = await registerAccount({
      ...parsed.data,
      language: toAppLocale(request.cookies.get(LOCALE_COOKIE)?.value) ?? DEFAULT_LOCALE,
    })
    if (result.code !== 'CREATED') {
      const messages = {
        COUNTRY_NOT_SUPPORTED: 'This country is not supported',
        EMAIL_ALREADY_REGISTERED: 'This email is already registered',
        MOBILE_ALREADY_REGISTERED: 'This mobile number is already registered',
      }
      return errorResponse(
        request,
        { error: messages[result.code], ...(result.code === 'COUNTRY_NOT_SUPPORTED' ? { code: result.code } : {}) },
        { status: 400, issue: { code: result.code } }
      )
    }

    return NextResponse.json({
      success: true,
      message: 'Account created successfully. Please sign in.',
      accountId: result.accountId,
    })
  } catch (error) {
    logError('api/register', error)
    return errorResponse(
      request,
      { error: 'Registration failed. Please try again.' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}

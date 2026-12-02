import { NextRequest, NextResponse } from 'next/server'
import { authenticateSuperAdmin, createAdminSession, withRateLimit, loginRateLimitKey, loginEmailRateLimitKey, LOGIN_LIMIT, LOGIN_EMAIL_LIMIT } from '@/lib/admin'
import { headers } from 'next/headers'
import { logError } from '@/lib/ai/error-logger'
import { getClientIp } from '@/lib/http/client-ip'
import { validateBody } from '@/lib/validation/helpers'
import { sysLoginSchema } from '@/lib/validation/schemas/sys-control'

export async function POST(request: NextRequest) {
  try {
    // The email is part of the rate-limit key, so the body is validated first
    const parsed = await validateBody(request, sysLoginSchema)
    if (!parsed.success) return parsed.response
    const { email, password } = parsed.data

    const headersList = await headers()
    const ipAddress = getClientIp((name) => headersList.get(name)) || undefined

    // Two limits, both answered with 429 and neither touching the account (no lockout):
    // per email+IP, so one office NAT cannot block every admin, and per email across all IPs,
    // so one admin's password cannot be guessed at from many IPs
    const rateLimited = await withRateLimit(
      loginRateLimitKey(email, ipAddress ?? null),
      '/api/sys-control/auth/login',
      LOGIN_LIMIT
    )
    if (rateLimited) return rateLimited

    const emailRateLimited = await withRateLimit(
      loginEmailRateLimitKey(email),
      '/api/sys-control/auth/login',
      LOGIN_EMAIL_LIMIT
    )
    if (emailRateLimited) return emailRateLimited

    // Authenticate super admin
    const result = await authenticateSuperAdmin(email, password, ipAddress)

    if (!result.success) {
      return NextResponse.json(
        { error: result.error },
        { status: 401 }
      )
    }

    // Create session
    await createAdminSession(result.admin!.id)

    return NextResponse.json({
      success: true,
      admin: {
        email: result.admin!.email,
        fullName: result.admin!.fullName,
      },
    })
  } catch (error) {
    logError('api/sys-control/auth/login', error)
    return NextResponse.json(
      { error: 'Login failed' },
      { status: 500 }
    )
  }
}

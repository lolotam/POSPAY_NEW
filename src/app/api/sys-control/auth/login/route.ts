import { NextRequest, NextResponse } from 'next/server'
import {
  authenticateSuperAdmin,
  createAdminSession,
  withRateLimit,
  loginRateLimitKey,
  loginEmailRateLimitKey,
  LOGIN_LIMIT,
  LOGIN_EMAIL_LIMIT,
  ADMIN_DEVICE_COOKIE_NAME,
  ADMIN_DEVICE_COOKIE_PATH,
  ADMIN_DEVICE_COOKIE_TTL_MS,
  isTrustedDeviceForEmail,
  signAdminDeviceCookie,
} from '@/lib/admin'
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

    // A device that logged in before carries a signed cookie, so the per-email limit is not
    // applied to it: without this, anybody who knows an admin's email could use up that
    // admin's 20 attempts per hour and lock the admin out. The per email+IP limit above still
    // applies, and a cookie for another email, a tampered one or an expired one is ignored.
    const deviceCookie = request.cookies.get(ADMIN_DEVICE_COOKIE_NAME)?.value
    const trustedDevice = isTrustedDeviceForEmail(deviceCookie, email)

    if (!trustedDevice) {
      const emailRateLimited = await withRateLimit(
        loginEmailRateLimitKey(email),
        '/api/sys-control/auth/login',
        LOGIN_EMAIL_LIMIT
      )
      if (emailRateLimited) return emailRateLimited
    }

    // Authenticate super admin
    const result = await authenticateSuperAdmin(email, password, ipAddress)

    if (!result.success) {
      return NextResponse.json(
        { error: result.error, code: 'INVALID_ADMIN_CREDENTIALS' },
        { status: 401 }
      )
    }

    // Create session
    await createAdminSession(result.admin!.id)

    const response = NextResponse.json({
      success: true,
      admin: {
        email: result.admin!.email,
        fullName: result.admin!.fullName,
      },
    })

    // The device is now trusted for this email, so the per-email limit is skipped for it
    const deviceValue = signAdminDeviceCookie({
      superAdminId: result.admin!.id,
      email: result.admin!.email,
    })
    if (deviceValue) {
      response.cookies.set({
        name: ADMIN_DEVICE_COOKIE_NAME,
        value: deviceValue,
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: ADMIN_DEVICE_COOKIE_PATH,
        maxAge: ADMIN_DEVICE_COOKIE_TTL_MS / 1000,
      })
    }

    return response
  } catch (error) {
    logError('api/sys-control/auth/login', error)
    return NextResponse.json(
      { error: 'Login failed', code: 'LOGIN_FAILED' },
      { status: 500 }
    )
  }
}

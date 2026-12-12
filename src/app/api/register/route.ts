import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { jwtVerify } from 'jose'
import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { eq, or } from 'drizzle-orm'
import { getCurrencyByCountry, isGccCountry } from '@/lib/utils/countries'
import { logError } from '@/lib/ai/error-logger'
import { checkRateLimit, recordRateLimitAttempt, REGISTER_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { getClientIp } from '@/lib/http/client-ip'
import { validateBody } from '@/lib/validation'
import { registerSchema } from '@/lib/validation/schemas/auth'
import { EMAIL_VERIFICATION_AUDIENCE } from '@/lib/auth/token-audience'
import { DEFAULT_LOCALE, LOCALE_COOKIE, toAppLocale } from '@/i18n/config'
import { isUniqueViolation } from '@/lib/branches/errors'
import { errorResponse } from '@/lib/errors/response'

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

    const { fullName, email, password, country, phone, verificationToken, tosAcceptedAt } = parsed.data

    // Only the six GCC countries are accepted
    if (!isGccCountry(country)) {
      return errorResponse(
        request,
        { error: 'This country is not supported', code: 'COUNTRY_NOT_SUPPORTED' },
        { status: 400, issue: { code: 'COUNTRY_NOT_SUPPORTED' } }
      )
    }

    // Check if email or phone already exists. A phone number belongs to one
    // account only; an account without one (a Google account) never matches.
    const existingAccount = await db.query.accounts.findFirst({
      where: or(
        eq(accounts.email, email.toLowerCase()),
        eq(accounts.phone, phone.trim()),
      ),
    })

    if (existingAccount) {
      if (existingAccount.email === email.toLowerCase()) {
        return errorResponse(
          request,
          { error: 'This email is already registered' },
          { status: 400, issue: { code: 'EMAIL_ALREADY_REGISTERED' } }
        )
      }
      return errorResponse(
        request,
        { error: 'This mobile number is already registered' },
        { status: 400, issue: { code: 'MOBILE_ALREADY_REGISTERED' } }
      )
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 12)

    // Create account in a transaction with re-verification
    const result = await db.transaction(async (tx) => {
      // Re-verify uniqueness inside transaction to prevent race conditions
      const existingInTx = await tx.query.accounts.findFirst({
        where: or(
          eq(accounts.email, email.toLowerCase()),
          eq(accounts.phone, phone.trim()),
        ),
      })
      if (existingInTx) {
        if (existingInTx.email === email.toLowerCase()) {
          throw new Error('DUPLICATE_EMAIL')
        }
        throw new Error('DUPLICATE_PHONE')
      }

      // Validate verification token if provided
      let emailVerified = false
      if (verificationToken) {
        try {
          const secret = process.env.NEXTAUTH_SECRET
          if (secret) {
            const { payload } = await jwtVerify(
              verificationToken,
              new TextEncoder().encode(secret),
              { audience: EMAIL_VERIFICATION_AUDIENCE, algorithms: ['HS256'] }
            )
            if (payload.email === email.toLowerCase() && payload.verified === true) {
              emailVerified = true
            }
          }
        } catch {
          // Token invalid/expired - account still created but not verified
        }
      }

      // Create account with country and currency
      const currency = getCurrencyByCountry(country)
      // The language the visitor was using when they registered.
      const language = toAppLocale(request.cookies.get(LOCALE_COOKIE)?.value) ?? DEFAULT_LOCALE
      const [newAccount] = await tx.insert(accounts).values({
        email: email.toLowerCase(),
        passwordHash,
        fullName,
        phone: phone.trim(),
        country,
        currency,
        language,
        emailVerified,
        tosAcceptedAt: tosAcceptedAt ? new Date(tosAcceptedAt) : null,
      }).returning()

      return newAccount
    })

    return NextResponse.json({
      success: true,
      message: 'Account created successfully. Please sign in.',
      accountId: result.id,
    })
  } catch (error) {
    logError('api/register', error)
    const message = error instanceof Error ? error.message : ''

    // Handle specific race condition errors
    if (message === 'DUPLICATE_EMAIL') {
      return errorResponse(
        request,
        { error: 'This email is already registered' },
        { status: 400, issue: { code: 'EMAIL_ALREADY_REGISTERED' } }
      )
    }
    // A concurrent registration took the same phone after the duplicate check
    if (message === 'DUPLICATE_PHONE' || isUniqueViolation(error, 'accounts_phone_unique_idx')) {
      return errorResponse(
        request,
        { error: 'This mobile number is already registered' },
        { status: 400, issue: { code: 'MOBILE_ALREADY_REGISTERED' } }
      )
    }

    return errorResponse(
      request,
      { error: 'Registration failed. Please try again.' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}

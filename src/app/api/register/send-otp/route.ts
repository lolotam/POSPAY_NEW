import { randomInt } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { db } from '@/lib/db'
import { emailVerificationOtps } from '@/lib/db/schema'
import { eq, and, gt, sql } from 'drizzle-orm'
import { EMAIL_OTP_EXPIRY_MINUTES } from '@/lib/auth/email-otp-policy'
import { sendOtpEmail } from '@/lib/email/system-email'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { sendOtpSchema } from '@/lib/validation/schemas/auth'
import { checkRateLimit, recordRateLimitAttempt, SEND_OTP_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { getClientIp } from '@/lib/http/client-ip'
import { errorResponse } from '@/lib/errors/response'
import { flowLocaleOf, resolveRecipientLocale } from '@/lib/notifications/recipient-locale'

export async function POST(request: NextRequest) {
  try {
    // Per-IP limit: this public endpoint sends mail to arbitrary addresses, so one client must not spray it
    const ip = getClientIp((name) => request.headers.get(name)) || 'unknown'

    const ipLimit = await checkRateLimit(ip, SEND_OTP_RATE_LIMIT)
    if (ipLimit.limited) {
      return errorResponse(
        request,
        { error: 'Too many requests. Please try again later.' },
        { status: 429, issue: { code: 'RATE_LIMITED' } }
      )
    }

    await recordRateLimitAttempt(ip, SEND_OTP_RATE_LIMIT)

    const parsed = await validateBody(request, sendOtpSchema)
    if (!parsed.success) return parsed.response
    const { email: normalizedEmail, type, locale } = parsed.data

    // The language of the message is the language of the flow that asked for
    // the code, and Arabic when the flow names no supported language. The
    // request never names an account, and no account is looked up: the answer
    // of this route says nothing about the accounts of the address.
    const recipientLocale = resolveRecipientLocale({ flow: flowLocaleOf(locale) })

    // Rate limit: max 5 OTPs per hour per email
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000)
    const recentOtps = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(emailVerificationOtps)
      .where(
        and(
          eq(emailVerificationOtps.email, normalizedEmail),
          eq(emailVerificationOtps.type, type),
          gt(emailVerificationOtps.createdAt, oneHourAgo)
        )
      )

    if (recentOtps[0]?.count >= 5) {
      return errorResponse(
        request,
        { error: 'Too many verification attempts. Please try again later.' },
        { status: 429, issue: { code: 'RATE_LIMITED' } }
      )
    }

    // Generate 5-digit OTP
    const otp = String(randomInt(10000, 99999))
    const otpHash = await bcrypt.hash(otp, 12)

    // Store OTP (expires in 10 minutes)
    await db.insert(emailVerificationOtps).values({
      email: normalizedEmail,
      otpHash,
      type,
      attempts: 0,
      expiresAt: new Date(Date.now() + EMAIL_OTP_EXPIRY_MINUTES * 60 * 1000),
    })

    // Send OTP email
    await sendOtpEmail(normalizedEmail, otp, recipientLocale)

    return NextResponse.json({ success: true, message: 'Verification code sent' })
  } catch (error) {
    logError('api/register/send-otp', error)
    return errorResponse(
      request,
      { error: 'Failed to send verification code. Please try again.' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}

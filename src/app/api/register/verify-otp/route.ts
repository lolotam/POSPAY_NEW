import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { SignJWT } from 'jose'
import { db } from '@/lib/db'
import { emailVerificationOtps } from '@/lib/db/schema'
import { eq, and, isNull, desc, lt, sql } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { verifyOtpSchema } from '@/lib/validation/schemas/auth'
import { EMAIL_VERIFICATION_AUDIENCE } from '@/lib/auth/token-audience'
import { errorResponse } from '@/lib/errors/response'

const MAX_OTP_ATTEMPTS = 5

export async function POST(request: NextRequest) {
  try {
    const parsed = await validateBody(request, verifyOtpSchema)
    if (!parsed.success) return parsed.response
    const { email: normalizedEmail, otp, type } = parsed.data

    // Find the most recent unverified OTP for this email
    const otpRecord = await db.query.emailVerificationOtps.findFirst({
      where: and(
        eq(emailVerificationOtps.email, normalizedEmail),
        eq(emailVerificationOtps.type, type),
        isNull(emailVerificationOtps.verifiedAt)
      ),
      orderBy: [desc(emailVerificationOtps.createdAt)],
    })

    if (!otpRecord) {
      return errorResponse(
        request,
        { error: 'No verification code found. Please request a new one.' },
        { status: 400, issue: { code: 'VERIFICATION_CODE_NOT_FOUND' } }
      )
    }

    // Check expiry
    if (new Date() > otpRecord.expiresAt) {
      return errorResponse(
        request,
        { error: 'Verification code has expired. Please request a new one.' },
        { status: 400, issue: { code: 'VERIFICATION_CODE_EXPIRED' } }
      )
    }

    // Atomically consume one attempt. The attempts < MAX guard lives in the WHERE clause so
    // concurrent requests cannot read the same counter and bypass the limit.
    const [attemptRow] = await db.update(emailVerificationOtps)
      .set({ attempts: sql`${emailVerificationOtps.attempts} + 1` })
      .where(and(
        eq(emailVerificationOtps.id, otpRecord.id),
        lt(emailVerificationOtps.attempts, MAX_OTP_ATTEMPTS)
      ))
      .returning({ attempts: emailVerificationOtps.attempts })

    if (!attemptRow) {
      return errorResponse(
        request,
        { error: 'Too many incorrect attempts. Please request a new code.' },
        { status: 400, issue: { code: 'VERIFICATION_ATTEMPTS_EXCEEDED' } }
      )
    }

    // Verify OTP
    const isValid = await bcrypt.compare(otp, otpRecord.otpHash)
    if (!isValid) {
      const remaining = MAX_OTP_ATTEMPTS - attemptRow.attempts
      return errorResponse(
        request,
        { error: `Incorrect code. ${remaining} attempt${remaining !== 1 ? 's' : ''} remaining.` },
        {
          status: 400,
          issue: { code: 'VERIFICATION_CODE_INCORRECT', params: { remaining } },
        }
      )
    }

    // Mark as verified
    await db.update(emailVerificationOtps)
      .set({ verifiedAt: new Date() })
      .where(eq(emailVerificationOtps.id, otpRecord.id))

    // Generate short-lived JWT token (15 minutes)
    const secret = process.env.NEXTAUTH_SECRET
    if (!secret) {
      throw new Error('NEXTAUTH_SECRET not configured')
    }

    const token = await new SignJWT({ email: normalizedEmail, type, verified: true })
      .setProtectedHeader({ alg: 'HS256' })
      .setAudience(EMAIL_VERIFICATION_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode(secret))

    return NextResponse.json({
      success: true,
      verificationToken: token,
    })
  } catch (error) {
    logError('api/register/verify-otp', error)
    return errorResponse(
      request,
      { error: 'Verification failed. Please try again.' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}

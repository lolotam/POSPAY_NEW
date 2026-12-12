import { NextRequest, NextResponse } from 'next/server'
import { SignJWT } from 'jose'
import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { composeAccountResetEmail, sendSystemEmail } from '@/lib/email/system-email'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { forgotPasswordSchema } from '@/lib/validation/schemas/auth'
import { PASSWORD_RESET_AUDIENCE } from '@/lib/auth/token-audience'
import { flowLocaleOf, recipientLocaleOf, resolveRecipientLocale } from '@/lib/notifications/recipient-locale'

// Rate limiting: max 3 requests per email per hour (in-memory)
const forgotAttempts = new Map<string, { count: number; resetAt: number }>()
const FORGOT_LIMIT = 3
const FORGOT_WINDOW = 60 * 60 * 1000 // 1 hour
let lastCleanup = Date.now()
const CLEANUP_INTERVAL = 5 * 60 * 1000 // 5 minutes

// Always return success to prevent email enumeration
const SUCCESS_RESPONSE = {
  success: true,
  message: 'If an account exists with that email, we\'ve sent password reset instructions.',
}

export async function POST(request: NextRequest) {
  try {
    const parsed = await validateBody(request, forgotPasswordSchema)
    if (!parsed.success) return parsed.response
    const { email: normalizedEmail, locale } = parsed.data

    const now = Date.now()

    // Periodically clean expired entries to prevent memory leaks
    if (now - lastCleanup > CLEANUP_INTERVAL) {
      lastCleanup = now
      for (const [key, entry] of forgotAttempts) {
        if (now > entry.resetAt) forgotAttempts.delete(key)
      }
    }

    // Rate limit by email
    const attempts = forgotAttempts.get(normalizedEmail)
    if (attempts) {
      if (now < attempts.resetAt) {
        if (attempts.count >= FORGOT_LIMIT) {
          // Still return success to prevent enumeration, but don't send email
          return NextResponse.json(SUCCESS_RESPONSE)
        }
        attempts.count++
      } else {
        forgotAttempts.set(normalizedEmail, { count: 1, resetAt: now + FORGOT_WINDOW })
      }
    } else {
      forgotAttempts.set(normalizedEmail, { count: 1, resetAt: now + FORGOT_WINDOW })
    }

    // Look up the account
    const account = await db.query.accounts.findFirst({
      where: eq(accounts.email, normalizedEmail),
    })

    // If no account found, return success anyway (prevent email enumeration)
    if (!account) {
      return NextResponse.json(SUCCESS_RESPONSE)
    }

    // Generate a JWT token for password reset
    const secret = process.env.NEXTAUTH_SECRET
    if (!secret) {
      throw new Error('NEXTAUTH_SECRET not configured')
    }

    const token = await new SignJWT({
      accountId: account.id,
      email: normalizedEmail,
      purpose: 'password-reset',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setAudience(PASSWORD_RESET_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(secret))

    // Build the reset URL
    const appUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
    const resetUrl = `${appUrl}/reset-password?token=${token}`

    // The language of the message: the saved language of the account that
    // owns this address, then the language of the recovery flow, then
    // Arabic. The account is the recipient, so its own preference is the
    // first source, and the row that was read above already carries it.
    const recipientLocale = resolveRecipientLocale({
      saved: recipientLocaleOf(account.language),
      flow: flowLocaleOf(locale),
    })

    // Send password reset email. The message is composed in the language of
    // the recipient, then handed to the system transport.
    await sendSystemEmail({
      to: normalizedEmail,
      ...composeAccountResetEmail({
        fullName: account.fullName || '',
        resetUrl,
        locale: recipientLocale,
      }),
    })

    return NextResponse.json(SUCCESS_RESPONSE)
  } catch (error) {
    logError('api/auth/forgot-password', error)
    // Still return success to prevent information leakage
    return NextResponse.json(SUCCESS_RESPONSE)
  }
}

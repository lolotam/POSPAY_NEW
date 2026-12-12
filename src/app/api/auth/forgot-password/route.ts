import { NextRequest, NextResponse, after } from 'next/server'
import { SignJWT } from 'jose'
import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { composeAccountResetEmail, sendSystemEmail } from '@/lib/email/system-email'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { forgotPasswordSchema } from '@/lib/validation/schemas/auth'
import { PASSWORD_RESET_AUDIENCE } from '@/lib/auth/token-audience'
import { createForgotPasswordAttempts } from '@/lib/auth/forgot-password-attempts'
import { sanitizeRecoveryError } from '@/lib/auth/recovery-error'
import { flowLocaleOf, recipientLocaleOf, resolveRecipientLocale } from '@/lib/notifications/recipient-locale'

// Rate limiting: max 3 requests per email per hour (in-memory).
// The allowance is counted before the answer is written, and the work it
// allows happens after the answer, so the answer of the route never depends
// on the account, on the signing or on the provider.
const forgotAttempts = createForgotPasswordAttempts()

// Always return success to prevent email enumeration
const SUCCESS_RESPONSE = {
  success: true,
  message: 'If an account exists with that email, we\'ve sent password reset instructions.',
}

/**
 * The recovery of one account.
 *
 * Everything that depends on the recipient lives here: the lookup of the
 * account, the signing of the token, the language of the message and the
 * message itself. The route calls it from the deferred work, so none of it
 * delays the answer.
 */
async function deliverAccountRecovery(
  normalizedEmail: string,
  locale: unknown,
): Promise<void> {
  // Look up the account
  const account = await db.query.accounts.findFirst({
    where: eq(accounts.email, normalizedEmail),
  })

  // If no account found, nothing is sent (prevent email enumeration)
  if (!account) return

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
}

export async function POST(request: NextRequest) {
  try {
    const parsed = await validateBody(request, forgotPasswordSchema)
    if (!parsed.success) return parsed.response
    const { email: normalizedEmail, locale } = parsed.data

    // The attempt is counted before the answer, synchronously, so that
    // concurrent requests cannot pass the allowance between them.
    const decision = forgotAttempts.reserve(normalizedEmail, Date.now())

    try {
      // Every valid request registers exactly one deferred task, the
      // refused ones included: the sweep of the expired entries runs there,
      // and nothing else happens for a refused request.
      after(async () => {
        try {
          forgotAttempts.cleanup(Date.now())
          if (!decision.allowed) return
          await deliverAccountRecovery(normalizedEmail, locale)
        } catch (error) {
          // A failure of the recovery never changes the answer, and it never
          // escapes the deferred work. The logged error keeps the kind of the
          // failure and none of its data: the message of a failure of the
          // query holds the address of the recipient.
          logError('api/auth/forgot-password', sanitizeRecoveryError(error))
        }
      })
    } catch (error) {
      // The registration of the deferred work can fail when the runtime has
      // no request scope. The answer is still the same one, and the work is
      // never run inside the request.
      logError('api/auth/forgot-password', error)
    }

    return NextResponse.json(SUCCESS_RESPONSE)
  } catch (error) {
    logError('api/auth/forgot-password', error)
    // Still return success to prevent information leakage
    return NextResponse.json(SUCCESS_RESPONSE)
  }
}

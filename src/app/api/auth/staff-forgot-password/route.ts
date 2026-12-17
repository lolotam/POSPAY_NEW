import { NextRequest, NextResponse, after } from 'next/server'
import { SignJWT } from 'jose'
import { db, withTenant } from '@/lib/db'
import { tenants, users } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import {
  composeLinkedAccountEmail,
  composeStaffResetEmail,
  sendSystemEmail,
} from '@/lib/email/system-email'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { staffForgotPasswordSchema } from '@/lib/validation/schemas/auth'
import { STAFF_PASSWORD_RESET_AUDIENCE } from '@/lib/auth/token-audience'
import { createForgotPasswordAttempts } from '@/lib/auth/forgot-password-attempts'
import { clearResetTokenCookie, resetContext } from '@/lib/auth/reset-token-cookie'
import { sanitizeRecoveryError } from '@/lib/auth/recovery-error'
import { systemTenant } from '@/lib/db/system-tenant'
import {
  flowLocaleOf,
  resolveRecipientLocale,
  savedLocaleOfLinkedAccount,
} from '@/lib/notifications/recipient-locale'

// Rate limiting: max 3 requests per email and company per hour (in-memory).
// The allowance is counted before the answer is written, and the work it
// allows happens after the answer, so the answer of the route never depends
// on the company, on the member, on the signing or on the provider.
const forgotAttempts = createForgotPasswordAttempts()

// Always return success to prevent email enumeration
const SUCCESS_RESPONSE = {
  success: true,
  message: 'If a staff account exists with that email, we\'ve sent password reset instructions.',
}

/**
 * The recovery of one member of a company.
 *
 * Everything that depends on the recipient lives here: the lookup of the
 * company, the lookup of the member, the signing of the token, the language
 * of the message and the message itself. The route calls it from the
 * deferred work, so none of it delays the answer.
 */
async function deliverStaffRecovery(
  normalizedEmail: string,
  tenantSlug: string,
  locale: unknown,
): Promise<void> {
  // The language of the recovery flow of this staff member. It is the
  // second source of the language of the message: the first is the saved
  // preference of a linked account that the address really belongs to.
  const flowLocale = flowLocaleOf(locale)

  // Find tenant
  const tenant = await db.query.tenants.findFirst({
    where: and(
      eq(tenants.slug, tenantSlug),
      eq(tenants.status, 'active')
    ),
  })

  if (!tenant) return

  // Find user in this tenant
  const user = await withTenant(systemTenant(tenant.id, 'the staff password reset finds the tenant by its token'), async (tdb) => {
    return tdb.query.users.findFirst({
      where: and(
        eq(users.email, normalizedEmail),
        eq(users.tenantId, tenant.id),
        eq(users.isActive, true)
      ),
    })
  })

  if (!user) return

  const appUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'

  if (user.accountId) {
    // The link to an account is not proof that the message goes to that
    // account: the address of the account must be the address the message
    // is sent to. When it is not, the flow language decides.
    const linkedLocale = await savedLocaleOfLinkedAccount(user.accountId, normalizedEmail)

    await sendSystemEmail({
      to: normalizedEmail,
      ...composeLinkedAccountEmail({
        fullName: user.fullName || '',
        companyName: tenant.name,
        accountResetUrl: `${appUrl}/forgot-password`,
        locale: resolveRecipientLocale({ saved: linkedLocale, flow: flowLocale }),
      }),
    })
    return
  }

  // Generate a JWT token for staff password reset
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) {
    throw new Error('NEXTAUTH_SECRET not configured')
  }

  const token = await new SignJWT({
    userId: user.id,
    email: normalizedEmail,
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    purpose: 'staff-password-reset',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setAudience(STAFF_PASSWORD_RESET_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(secret))

  // Build the reset URL (company-scoped)
  const resetUrl = `${appUrl}/c/${tenant.slug}/forgot-password?token=${token}`

  // Send password reset email. A staff member without a linked account has
  // no saved preference, so the language of the flow decides, and Arabic
  // comes last.
  await sendSystemEmail({
    to: normalizedEmail,
    ...composeStaffResetEmail({
      fullName: user.fullName || '',
      companyName: tenant.name,
      resetUrl,
      locale: resolveRecipientLocale({ flow: flowLocale }),
    }),
  })
}

export async function POST(request: NextRequest) {
  const context = resetContext(request)
  try {
    const parsed = await validateBody(request, staffForgotPasswordSchema)
    if (!parsed.success) return parsed.response
    const { email: normalizedEmail, tenantSlug, locale } = parsed.data

    // The attempt is counted before the answer, synchronously, so that
    // concurrent requests cannot pass the allowance between them.
    const decision = forgotAttempts.reserve(`${normalizedEmail}:${tenantSlug}`, Date.now())

    try {
      // Every valid request registers exactly one deferred task, the
      // refused ones included: the sweep of the expired entries runs there,
      // and nothing else happens for a refused request.
      after(async () => {
        try {
          forgotAttempts.cleanup(Date.now())
          if (!decision.allowed) return
          await deliverStaffRecovery(normalizedEmail, tenantSlug, locale)
        } catch (error) {
          // A failure of the recovery never changes the answer, and it never
          // escapes the deferred work. The logged error keeps the kind of the
          // failure and none of its data: the message of a failure of the
          // query holds the address of the recipient and the slug of the
          // company.
          logError('api/auth/staff-forgot-password', sanitizeRecoveryError(error))
        }
      })
    } catch (error) {
      // The registration of the deferred work can fail when the runtime has
      // no request scope. The answer is still the same one, and the work is
      // never run inside the request.
      logError('api/auth/staff-forgot-password', sanitizeRecoveryError(error))
    }

    return clearResetTokenCookie(NextResponse.json(SUCCESS_RESPONSE), context)
  } catch (error) {
    logError('api/auth/staff-forgot-password', sanitizeRecoveryError(error))
    return clearResetTokenCookie(NextResponse.json(SUCCESS_RESPONSE), context)
  }
}

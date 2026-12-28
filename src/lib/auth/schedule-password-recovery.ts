import { after } from 'next/server'
import { SignJWT } from 'jose'
import { and, eq } from 'drizzle-orm'
import { db, withTenant } from '@/lib/db'
import { accounts, tenants, users } from '@/lib/db/schema'
import { systemTenant } from '@/lib/db/system-tenant'
import { composeAccountResetEmail, composeLinkedAccountEmail, composeStaffResetEmail, sendSystemEmail } from '@/lib/email/system-email'
import { logError } from '@/lib/ai/error-logger'
import { PASSWORD_RESET_AUDIENCE, STAFF_PASSWORD_RESET_AUDIENCE } from '@/lib/auth/token-audience'
import { createForgotPasswordAttempts } from '@/lib/auth/forgot-password-attempts'
import { sanitizeRecoveryError } from '@/lib/auth/recovery-error'
import { flowLocaleOf, recipientLocaleOf, resolveRecipientLocale, savedLocaleOfLinkedAccount } from '@/lib/notifications/recipient-locale'

const accountAttempts = createForgotPasswordAttempts()
const staffAttempts = createForgotPasswordAttempts()

async function deliverAccountRecovery(
  normalizedEmail: string,
  locale: unknown,
  appUrl: string,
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

async function deliverStaffRecovery(
  normalizedEmail: string,
  tenantSlug: string,
  locale: unknown,
  appUrl: string,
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

export function schedulePasswordRecovery(
  input: { email: string; locale?: unknown; tenantSlug?: string },
  appUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000',
): void {
  const { email, locale, tenantSlug } = input
  const attempts = tenantSlug ? staffAttempts : accountAttempts
  const source = tenantSlug ? 'api/auth/staff-forgot-password' : 'api/auth/forgot-password'
  const decision = attempts.reserve(tenantSlug ? `${email}:${tenantSlug}` : email, Date.now())

  try {
    // Register the same deferred work even when throttled. The response never depends on account discovery or mail delivery.
    after(async () => {
      try {
        attempts.cleanup(Date.now())
        if (!decision.allowed) return
        if (tenantSlug) await deliverStaffRecovery(email, tenantSlug, locale, appUrl)
        else await deliverAccountRecovery(email, locale, appUrl)
      } catch (error) {
        logError(source, sanitizeRecoveryError(error))
      }
    })
  } catch (error) {
    logError(source, sanitizeRecoveryError(error))
  }
}

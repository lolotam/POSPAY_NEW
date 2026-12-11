import { NextRequest, NextResponse } from 'next/server'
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
import { systemTenant } from '@/lib/db/system-tenant'
import {
  flowLocaleOf,
  resolveRecipientLocale,
  savedLocaleOfLinkedAccount,
} from '@/lib/notifications/recipient-locale'

// Rate limiting: max 3 requests per email per hour (in-memory)
const forgotAttempts = new Map<string, { count: number; resetAt: number }>()
const FORGOT_LIMIT = 3
const FORGOT_WINDOW = 60 * 60 * 1000 // 1 hour
let lastCleanup = Date.now()
const CLEANUP_INTERVAL = 5 * 60 * 1000 // 5 minutes

// Always return success to prevent email enumeration
const SUCCESS_RESPONSE = {
  success: true,
  message: 'If a staff account exists with that email, we\'ve sent password reset instructions.',
}

export async function POST(request: NextRequest) {
  try {
    const parsed = await validateBody(request, staffForgotPasswordSchema)
    if (!parsed.success) return parsed.response
    const { email: normalizedEmail, tenantSlug, locale } = parsed.data

    // The language of the recovery flow of this staff member. It is the
    // second source of the language of the message: the first is the saved
    // preference of a linked account that the address really belongs to.
    const flowLocale = flowLocaleOf(locale)

    const now = Date.now()

    // Periodically clean expired entries to prevent memory leaks
    if (now - lastCleanup > CLEANUP_INTERVAL) {
      lastCleanup = now
      for (const [key, entry] of forgotAttempts) {
        if (now > entry.resetAt) forgotAttempts.delete(key)
      }
    }

    // Rate limit by email+slug
    const rateLimitKey = `${normalizedEmail}:${tenantSlug}`
    const attempts = forgotAttempts.get(rateLimitKey)
    if (attempts) {
      if (now < attempts.resetAt) {
        if (attempts.count >= FORGOT_LIMIT) {
          return NextResponse.json(SUCCESS_RESPONSE)
        }
        attempts.count++
      } else {
        forgotAttempts.set(rateLimitKey, { count: 1, resetAt: now + FORGOT_WINDOW })
      }
    } else {
      forgotAttempts.set(rateLimitKey, { count: 1, resetAt: now + FORGOT_WINDOW })
    }

    // Find tenant
    const tenant = await db.query.tenants.findFirst({
      where: and(
        eq(tenants.slug, tenantSlug),
        eq(tenants.status, 'active')
      ),
    })

    if (!tenant) {
      return NextResponse.json(SUCCESS_RESPONSE)
    }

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

    if (!user) {
      return NextResponse.json(SUCCESS_RESPONSE)
    }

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
      return NextResponse.json(SUCCESS_RESPONSE)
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

    return NextResponse.json(SUCCESS_RESPONSE)
  } catch (error) {
    logError('api/auth/staff-forgot-password', error)
    return NextResponse.json(SUCCESS_RESPONSE)
  }
}

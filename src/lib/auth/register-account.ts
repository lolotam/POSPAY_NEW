import bcrypt from 'bcryptjs'
import { jwtVerify } from 'jose'
import { eq, or } from 'drizzle-orm'
import { db, type TenantDb } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { getCurrencyByCountry, isGccCountry } from '@/lib/utils/countries'
import { EMAIL_VERIFICATION_AUDIENCE } from '@/lib/auth/token-audience'
import { isUniqueViolation } from '@/lib/branches/errors'
import type { AppLocale } from '@/i18n/config'

type RegistrationInput = {
  fullName: string
  email: string
  password: string
  country: string
  phone?: string
  verificationToken?: string
  tosAcceptedAt: string
  language: AppLocale
}

export async function registerAccount(
  input: RegistrationInput,
  afterInsert?: (tx: TenantDb, accountId: string) => Promise<void>,
) {
  const { fullName, email, password, country, phone, verificationToken, tosAcceptedAt, language } = input
  try {
    if (!isGccCountry(country)) return { code: 'COUNTRY_NOT_SUPPORTED' } as const

    const claims = or(eq(accounts.email, email.toLowerCase()), phone ? eq(accounts.phone, phone.trim()) : undefined)

    // Check if email or phone already exists. A phone number belongs to one
    // account only; an account without one (a Google account) never matches.
    const existingAccount = await db.query.accounts.findFirst({
      where: claims,
    })

    if (existingAccount) {
      return { code: existingAccount.email === email.toLowerCase() ? 'EMAIL_ALREADY_REGISTERED' : 'MOBILE_ALREADY_REGISTERED' } as const
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 12)

    // Create account in a transaction with re-verification
    const result = await db.transaction(async (tx) => {
      // Re-verify uniqueness inside transaction to prevent race conditions
      const existingInTx = await tx.query.accounts.findFirst({
        where: claims,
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
      const [newAccount] = await tx.insert(accounts).values({
        email: email.toLowerCase(),
        passwordHash,
        fullName,
        phone: phone?.trim() || null,
        country,
        currency,
        language,
        emailVerified,
        tosAcceptedAt: tosAcceptedAt ? new Date(tosAcceptedAt) : null,
      }).returning()

      if (afterInsert) await afterInsert(tx, newAccount.id)
      return newAccount
    })

    return { code: 'CREATED', accountId: result.id } as const
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message === 'DUPLICATE_EMAIL' || isUniqueViolation(error, 'accounts_email_unique')) {
      return { code: 'EMAIL_ALREADY_REGISTERED' } as const
    }
    if (message === 'DUPLICATE_PHONE' || isUniqueViolation(error, 'accounts_phone_unique_idx')) {
      return { code: 'MOBILE_ALREADY_REGISTERED' } as const
    }
    throw error
  }
}

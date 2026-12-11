import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { linkGoogleAndClearPassword } from '@/lib/auth/sync-account-password'
import { revokeAllSessions } from '@/lib/auth/session-manager'
import { resolveLocale } from '@/i18n/config'

/** An account row, as the sign-in needs it. */
export type AccountRow = typeof accounts.$inferSelect

export interface GoogleSignInRequest {
  /** The Google email of the visitor. */
  email: string
  /** The name Google reports, if any. */
  name?: string | null
  /** The Google account id, kept as the proof of the link. */
  providerAccountId: string
  /**
   * The `pp_locale` cookie of the sign-in request: the language the visitor
   * was using on the sign-in page.
   */
  localeCookieValue?: string | null
}

export type GoogleSignInResult =
  | { ok: true; account: AccountRow }
  | { ok: false; reason: 'deactivated' }

/**
 * The account behind a Google sign-in: the existing account is linked or
 * refreshed, a new one is created.
 *
 * A new account saves the language the visitor was using when they signed in,
 * so an explicit English choice stays saved even when the cookie does not
 * reach the company host later on. An existing account keeps the language it
 * already has: signing in never overwrites a stored preference.
 *
 * Deactivated accounts are refused before anything is linked or written.
 */
export async function signInWithGoogle(request: GoogleSignInRequest): Promise<GoogleSignInResult> {
  const email = request.email.toLowerCase()
  const existingAccount = await db.query.accounts.findFirst({
    where: eq(accounts.email, email),
  })

  // Deactivated accounts cannot sign in; refuse before linking, clearing the password or revoking sessions
  if (existingAccount && !existingAccount.isActive) {
    return { ok: false, reason: 'deactivated' }
  }

  if (existingAccount) {
    if (!existingAccount.googleId) {
      // Pre-hijack defence: an unverified account may have been registered by someone who
      // does not own the mailbox. Linking Google proves ownership, so drop the password
      // set at registration (authorize() rejects empty hashes) and revoke any sessions
      // that were opened with it. Verified accounts are left untouched.
      const wasUnverified = !existingAccount.emailVerified
      if (wasUnverified) {
        // Company user rows hold their own copy of the hash: clear them in the same transaction
        await linkGoogleAndClearPassword(
          existingAccount.id,
          request.providerAccountId,
          new Date()
        )
        // The new Google session record is created later in the jwt callback, so it is not revoked here.
        await revokeAllSessions(existingAccount.id, undefined, 'google_link_unverified')
      } else {
        await db.update(accounts)
          .set({
            googleId: request.providerAccountId,
            emailVerified: true,
            lastLoginAt: new Date(),
            lastActiveAt: new Date(),
          })
          .where(eq(accounts.id, existingAccount.id))
      }
    } else {
      await db.update(accounts)
        .set({ lastLoginAt: new Date(), lastActiveAt: new Date() })
        .where(eq(accounts.id, existingAccount.id))
    }

    return { ok: true, account: existingAccount }
  }

  // The language of the visit, with the product default (Arabic) as the fallback.
  const language = resolveLocale(request.localeCookieValue, null)

  const [newAccount] = await db.insert(accounts).values({
    email,
    passwordHash: '',
    fullName: request.name || request.email.split('@')[0],
    // A Google account has no phone number: it is stored as NULL, not as an empty
    // string, so more than one account may have no phone at all.
    phone: null,
    googleId: request.providerAccountId,
    emailVerified: true,
    isActive: true,
    country: 'KW',
    currency: DEFAULT_CURRENCY_CODE,
    language,
  }).returning()

  return { ok: true, account: newAccount }
}

import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { toAppLocale, type AppLocale } from '@/i18n/config'

/**
 * The saved language of an account.
 *
 * The `accounts` table is a global table: it has no tenant column and it
 * holds no row of a company, so the unscoped connection is the correct one
 * for it. Every read of it for a message lives in this module, and this
 * module is on the allowlist of the tenant isolation inventory with that
 * reason.
 *
 * The language of a message never decides whether the message goes out: a
 * preference that cannot be read leaves the message in Arabic.
 */

/**
 * The saved language of an account, when it names a supported one.
 *
 * @param accountId The account the preference belongs to.
 * @returns The saved language, or `null` when there is no such account or
 *   its preference names no supported language.
 */
export async function savedLocaleOfAccountId(
  accountId: string | null | undefined,
): Promise<AppLocale | null> {
  if (!accountId) return null

  try {
    const [row] = await db
      .select({ language: accounts.language })
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .limit(1)

    return toAppLocale(row?.language)
  } catch (error) {
    console.warn('[account-locale] the saved language of the account could not be read:', error)
    return null
  }
}

/**
 * The saved language of the account that owns a destination.
 *
 * The address is normalised the way the account table stores it, so the same
 * person is found whatever the case of the address in the request.
 *
 * @param email The address the message goes to.
 * @returns The saved language, or `null` when there is no such account or
 *   its preference names no supported language.
 */
export async function savedLocaleOfAccountEmail(email: string): Promise<AppLocale | null> {
  const normalized = email.trim().toLowerCase()
  if (!normalized) return null

  try {
    const [row] = await db
      .select({ language: accounts.language })
      .from(accounts)
      .where(eq(accounts.email, normalized))
      .limit(1)

    return toAppLocale(row?.language)
  } catch (error) {
    // The language of a message never decides whether the message goes out:
    // a preference that cannot be read leaves the message in Arabic.
    console.warn('[account-locale] the saved language could not be read:', error)
    return null
  }
}

/**
 * The saved language of a linked account, verified against the destination.
 *
 * The link of a staff member to an account is not proof that the message goes
 * to that account: the address of the account must be the address the message
 * is sent to. A link that names another address is ignored, and the message
 * falls back to the flow language and then to Arabic.
 */
export async function savedLocaleOfLinkedAccount(
  accountId: string | null | undefined,
  destination: string,
): Promise<AppLocale | null> {
  if (!accountId) return null

  const normalized = destination.trim().toLowerCase()

  try {
    const [row] = await db
      .select({ email: accounts.email, language: accounts.language })
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .limit(1)

    if (!row) return null
    if (row.email.trim().toLowerCase() !== normalized) return null

    return toAppLocale(row.language)
  } catch (error) {
    // The language of a message never decides whether the message goes out:
    // a preference that cannot be read leaves the message in Arabic.
    console.warn('[account-locale] the saved language of the linked account could not be read:', error)
    return null
  }
}

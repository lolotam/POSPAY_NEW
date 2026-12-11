import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { accounts, users } from '@/lib/db/schema'
import { DEFAULT_LOCALE, toAppLocale, type AppLocale } from '@/i18n/config'

/**
 * The language of a message to a recipient.
 *
 * This resolver is separate from `src/i18n/account-language.ts`: that one
 * selects the signed-in person for a screen, this one selects the person the
 * message is really sent to. The screen of the sender never decides the
 * language of the recipient.
 *
 * The order is the one of decision D3:
 *
 * 1. the saved preference of an account that is verified to be the recipient,
 * 2. the validated language of the flow the recipient is in (registration or
 *    recovery),
 * 3. Arabic, the product default.
 *
 * An invitation, a manual address and a background job have no operator
 * language to fall back on, so they end at Arabic.
 */

/** The language a record names, when it is a supported one. */
export function recipientLocaleOf(value: unknown): AppLocale | null {
  return toAppLocale(value)
}

/** The language of a self-service flow, when the request carries a supported one. */
export function flowLocaleOf(value: unknown): AppLocale | null {
  return recipientLocaleOf(value)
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

    return recipientLocaleOf(row?.language)
  } catch (error) {
    // The language of a message never decides whether the message goes out:
    // a preference that cannot be read leaves the message in Arabic.
    console.warn('[recipient-locale] the saved language could not be read:', error)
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

    return recipientLocaleOf(row.language)
  } catch (error) {
    // The language of a message never decides whether the message goes out:
    // a preference that cannot be read leaves the message in Arabic.
    console.warn('[recipient-locale] the saved language of the linked account could not be read:', error)
    return null
  }
}

/**
 * The saved language of the recipient of a message, when a relationship of the
 * company establishes that the recipient is the destination.
 *
 * The relationship is read from the company of the sender, and the address of
 * the relationship must be the address the message goes to. An id that names
 * no row of the company, a row of another company and a destination that the
 * row does not carry all give no language, so the message falls back to
 * Arabic.
 *
 * A customer carries no linked account, so a customer never has a saved
 * preference of their own.
 */
export async function savedLocaleOfRecipient(options: {
  tenantId: string
  type?: string | null
  id?: string | null
  contact: string
}): Promise<AppLocale | null> {
  const type = (options.type || '').toLowerCase()
  const id = options.id
  const contact = options.contact.trim().toLowerCase()

  if (!id || !contact) return null
  if (type !== 'staff') return null

  try {
    const [row] = await db
      .select({ email: users.email, accountId: users.accountId })
      .from(users)
      .where(and(eq(users.id, id), eq(users.tenantId, options.tenantId)))
      .limit(1)

    if (!row) return null
    if (row.email.trim().toLowerCase() !== contact) return null

    return savedLocaleOfLinkedAccount(row.accountId, options.contact)
  } catch (error) {
    // The language of a message never decides whether the message goes out:
    // a relationship that cannot be read leaves the message in Arabic.
    console.warn('[recipient-locale] the recipient of the message could not be read:', error)
    return null
  }
}

/**
 * The language of one message.
 *
 * @param saved The saved preference of a verified recipient, or `null`.
 * @param flow The validated language of the self-service flow, or `null`.
 */
export function resolveRecipientLocale(options: {
  saved?: AppLocale | null
  flow?: AppLocale | null
}): AppLocale {
  return options.saved ?? options.flow ?? DEFAULT_LOCALE
}

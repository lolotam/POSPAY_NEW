import { and, eq } from 'drizzle-orm'
import { withTenant } from '@/lib/db'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { customers, suppliers, users } from '@/lib/db/schema'
import { DEFAULT_LOCALE, toAppLocale, type AppLocale } from '@/i18n/config'
import { savedLocaleOfLinkedAccount } from './account-locale'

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
 *
 * The saved preference of an account lives in the global `accounts` table,
 * and it is read by `./account-locale`; the row of a staff member is a row
 * of the company, and it is read inside a tenant transaction below.
 */

export {
  savedLocaleOfAccountEmail,
  savedLocaleOfAccountId,
  savedLocaleOfLinkedAccount,
} from './account-locale'

/** The language a record names, when it is a supported one. */
export function recipientLocaleOf(value: unknown): AppLocale | null {
  return toAppLocale(value)
}

/** The language of a self-service flow, when the request carries a supported one. */
export function flowLocaleOf(value: unknown): AppLocale | null {
  return recipientLocaleOf(value)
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
  session: TenantSessionContext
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
    // The row of the staff member is a row of the company, so it is read
    // inside a tenant transaction: the policy of the table keeps the read
    // inside the company even if the filter of the query is wrong.
    const row = await withTenant(
      options.session,
      async (tx) => {
        const [found] = await tx
          .select({ email: users.email, accountId: users.accountId })
          .from(users)
          .where(and(eq(users.id, id), eq(users.tenantId, options.session.user.tenantId)))
          .limit(1)
        return found
      },
    )

    if (!row) return null
    if (row.email.trim().toLowerCase() !== contact) return null

    return await savedLocaleOfLinkedAccount(row.accountId, options.contact)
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

/** Validate an identified recipient inside the authorized company transaction. */
export async function recipientReference(
  tx: TenantDb,
  tenantId: string,
  recipient: { type?: string; id?: string },
): Promise<{ country?: string | null } | null> {
  if (!recipient.id) return {}
  const id = recipient.id
  switch (recipient.type) {
    case 'customer':
      return await tx.query.customers.findFirst({
        columns: { country: true },
        where: and(eq(customers.tenantId, tenantId), eq(customers.id, id)),
      }) ?? null
    case 'supplier':
      return await tx.query.suppliers.findFirst({
        columns: { id: true },
        where: and(eq(suppliers.tenantId, tenantId), eq(suppliers.id, id)),
      }) ? {} : null
    case 'staff':
      return await tx.query.users.findFirst({
        columns: { id: true },
        where: and(eq(users.tenantId, tenantId), eq(users.id, id)),
      }) ? {} : null
    default:
      return null
  }
}

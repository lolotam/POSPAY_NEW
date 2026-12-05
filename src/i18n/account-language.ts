import { cache } from 'react'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { auth } from '@/lib/auth'
import { accountAuth } from '@/lib/auth/account-auth'

/**
 * The saved language of the signed-in account, or `null`.
 *
 * Called only when the request carries no language cookie, so a signed-in
 * request reads the database at most once before the cookie is written.
 * `accounts` is a global table, so the unscoped connection is correct here.
 * Cached per request: the request config and the provider both ask.
 */
export const getSignedInAccountLanguage = cache(async (): Promise<string | null> => {
  try {
    const companySession = await auth().catch(() => null)
    const accountSession = companySession?.user?.accountId ? null : await accountAuth().catch(() => null)
    const accountId = companySession?.user?.accountId || accountSession?.user?.accountId
    if (!accountId) return null

    const [row] = await db
      .select({ language: accounts.language })
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .limit(1)
    return row?.language ?? null
  } catch {
    return null
  }
})

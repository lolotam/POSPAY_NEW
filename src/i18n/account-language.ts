import { cache } from 'react'
import { headers } from 'next/headers'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { auth } from '@/lib/auth'
import { accountAuth } from '@/lib/auth/account-auth'

/**
 * The saved language of the account signed in to the area being shown, or
 * `null`.
 *
 * A company page reads only the company session and every other page only
 * the account session. One browser can hold both, and the language of one
 * must not leak into the other: after a company sign-out, the company login
 * page must not pick up the account session's language.
 *
 * Called only when the request carries no language cookie. `accounts` is a
 * global table, so the unscoped connection is correct here. Cached per
 * request: the request config and the provider both ask.
 */
export const getSignedInAccountLanguage = cache(async (): Promise<string | null> => {
  try {
    const pathname = (await headers()).get('x-pathname') || ''
    const isCompanyPage = pathname.startsWith('/c/')
    const session = isCompanyPage ? await auth() : await accountAuth()
    const accountId = session?.user?.accountId
    if (!accountId) return null
    return await accountLanguageById(accountId)
  } catch {
    return null
  }
})

/**
 * The saved language of one account, or `null`. An API route already holds
 * the session of its own area, so it asks by the account of that session.
 */
export async function accountLanguageById(accountId: string): Promise<string | null> {
  const [row] = await db
    .select({ language: accounts.language })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .limit(1)
  return row?.language ?? null
}

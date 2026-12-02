import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'

/**
 * Whether the account exists and has not been deactivated by a super admin.
 * Uses the global `db` handle because `accounts` is a global table; it must not
 * be called from inside a withTenant callback.
 */
export async function isAccountActive(accountId: string): Promise<boolean> {
  const account = await db.query.accounts.findFirst({
    where: eq(accounts.id, accountId),
    columns: { isActive: true },
  })
  return account?.isActive === true
}

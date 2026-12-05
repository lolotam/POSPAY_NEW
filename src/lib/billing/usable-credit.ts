import { and, eq, isNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { accountSubscriptionCredits } from '@/lib/db/schema'
import { isUsableCredit } from '@/lib/billing/deletion-credit'

/** Whether the account holds an unspent credit that still carries time. */
export async function hasUsableCredit(accountId: string, now: Date): Promise<boolean> {
  const credits = await db
    .select({ type: accountSubscriptionCredits.type, originalEnd: accountSubscriptionCredits.originalEnd })
    .from(accountSubscriptionCredits)
    .where(and(eq(accountSubscriptionCredits.accountId, accountId), isNull(accountSubscriptionCredits.usedAt)))
  return credits.some((credit) => isUsableCredit(credit, now))
}

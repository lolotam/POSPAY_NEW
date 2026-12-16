import { and, eq } from 'drizzle-orm'
import { localUser } from '@/lib/attendance/access'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { accounts, leaveDecisionNotices } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

export async function publishDecision(tx: TenantDb, tenantId: string, userId: string, eventId: string,
  scope: BranchScope, decisionBranchId: string) {
  // The locked parent retains its submitted branch even when approval moved.
  requireBranchAccess(scope, decisionBranchId)
  const subject = await localUser(tx, tenantId, userId)
  if (!subject?.accountId || !subject.membershipId) return
  // A disabled global account cannot receive the trigger's inbox publication.
  const [recipient] = await tx.select({ id: accounts.id }).from(accounts)
    .where(and(eq(accounts.id, subject.accountId), eq(accounts.isActive, true)))
  if (!recipient) return
  await tx.insert(leaveDecisionNotices).values({ tenantId, userId, eventId, recipientAccountId: subject.accountId })
}

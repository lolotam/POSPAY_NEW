import { localUser } from '@/lib/attendance/access'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { leaveDecisionNotices } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

export async function publishDecision(tx: TenantDb, tenantId: string, userId: string, eventId: string,
  scope: BranchScope, decisionBranchId: string) {
  // The locked parent retains its submitted branch even when approval moved.
  requireBranchAccess(scope, decisionBranchId)
  const subject = await localUser(tx, tenantId, userId)
  if (!subject) throw Error('SUBJECT_UNAVAILABLE')
  if (!subject.accountId || !subject.membershipId) return
  await tx.insert(leaveDecisionNotices).values({ tenantId, userId, eventId, recipientAccountId: subject.accountId })
}

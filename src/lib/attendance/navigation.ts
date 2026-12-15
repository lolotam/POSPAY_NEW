import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import type { BranchScope } from '@/lib/branches/scope'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { activeProfile, resolveActor } from './access'
import { eligibleBranches } from './history'
import { isAttendanceEnabledFor } from './enablement'

export async function attendanceNavigation(tx: TenantDb, session: TenantSessionContext, scope: BranchScope) {
  const { tenantId } = session.user
  if (!isAttendanceEnabledFor({ tenantId })) return
  const actor = await resolveActor(tx, session)
  if (!actor) return
  const personal = await activeProfile(tx, tenantId, actor.id)
  const inScope = (await eligibleBranches(tx, tenantId, scope)).length > 0
  const allowed = async (permission: 'manageEmployees' | 'displayAttendanceQr') => inScope &&
    (await requireFreshPermission(tx, { permission, userId: actor.id, accountId: actor.accountId })).kind === 'granted'
  return { personal, display: await allowed('displayAttendanceQr'), correction: await allowed('manageEmployees') }
}

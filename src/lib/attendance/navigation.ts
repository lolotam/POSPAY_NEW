import { companyHR } from '@/lib/leave/access'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { loadBranchScope, type BranchScope } from '@/lib/branches/scope'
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
  const allowed = async (permission: 'manageEmployees' | 'displayAttendanceQr' | 'correctPastAttendance' | 'approveLeaveOvertime') =>
    (await requireFreshPermission(tx, { permission, userId: actor.id, accountId: actor.accountId })).kind === 'granted'
  const manager = (inScope || scope.mode === 'company') && await allowed('manageEmployees')
  const approveLeave = await allowed('approveLeaveOvertime')
  // Match historicalAccess(..., 'review') in results.ts so /leave/period stays
  // reachable in navigation when all scoped branches are inactive.
  const leavePeriod = approveLeave
    && (await eligibleBranches(tx, tenantId, await loadBranchScope(tx, tenantId, actor.id), scope, true)).length > 0
  return {
    personal, display: inScope && await allowed('displayAttendanceQr'), correction: inScope && manager,
    settings: manager, personalRoster: personal && inScope,
    leaveAllowances: scope.mode === 'company' && !!await companyHR(tx, session),
    myLeave: personal && inScope,
    leaveRequests: inScope && approveLeave,
    leavePeriod,
    management: inScope && manager, past: inScope && await allowed('correctPastAttendance'),
  }
}

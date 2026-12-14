import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction, type TenantSessionContext } from '@/lib/db/tenant-context'
import { activeProfile, resolveActor } from './access'
import { eligibleBranches } from './history'
import { isAttendanceEnabledFor } from './enablement'

export async function attendanceNavigation(session: TenantSessionContext) {
  const { tenantId } = session.user
  if (!isAttendanceEnabledFor({ tenantId })) return
  try {
    return await withTenantTransaction(session, async tx => {
      const actor = await resolveActor(tx, session)
      if (!actor) return
      const personal = await activeProfile(tx, tenantId, actor.id)
      const inScope = (await eligibleBranches(tx, tenantId, scopeOf(session))).length > 0
      const allowed = async (permission: 'manageEmployees' | 'displayAttendanceQr') => inScope &&
        (await requireFreshPermission(tx, { permission, userId: actor.id, accountId: actor.accountId })).kind === 'granted'
      return { personal, display: await allowed('displayAttendanceQr'), correction: await allowed('manageEmployees') }
    })
  } catch {
    // A failed attendance lookup must not grant links or block unrelated modules.
    return undefined
  }
}

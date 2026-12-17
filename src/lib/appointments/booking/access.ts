import { and, eq } from 'drizzle-orm'
import { localUser, type Identity } from '@/lib/attendance/access'
import { eligibleIds } from '@/lib/attendance/roster'
import { checkStaffAllowedInBranch } from '@/lib/branches/staff'
import { loadBranchScope, requireBranchAccess } from '@/lib/branches/scope'
import { branches, serviceAppointments, tenants } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { isServiceBookingEnabledFor } from './enablement'

export type BookingPermission = (tx: TenantDb, actor: Identity) => Promise<boolean>

export function createBookingAccess(hasPermission: BookingPermission = async () => false) {
  return async (tx: TenantDb, session: TenantSessionContext, branchId: string) => {
    const { tenantId, id, accountId } = session.user
    const [tenant] = await tx.select({ id: tenants.id }).from(tenants)
      .where(and(eq(tenants.id, tenantId), eq(tenants.status, 'active')))
    const actor = tenant && await localUser(tx, tenantId, id, accountId)
    if (!actor || !await hasPermission(tx, actor)) return null

    const scope = await loadBranchScope(tx, tenantId, actor.id)
    try {
      requireBranchAccess(scope, branchId)
    } catch {
      return null
    }
    const [branch] = await tx.select({ activityId: branches.activityId }).from(branches).where(and(
      eq(branches.tenantId, tenantId), eq(branches.id, branchId), eq(branches.isActive, true),
    ))
    if (!branch) return null
    const { active, hasService } = await isServiceBookingEnabledFor(tx, tenantId, branch.activityId)
    if (!active) return null
    if (!hasService) {
      const [history] = await tx.select({ id: serviceAppointments.id }).from(serviceAppointments).where(and(
        eq(serviceAppointments.tenantId, tenantId), eq(serviceAppointments.branchId, branchId),
      )).limit(1)
      if (!history) return null
    }
    return { actor, scope, canCreate: hasService }
  }
}

export const authorizeBooking = createBookingAccess()

export async function canPerformBooking(tx: TenantDb, tenantId: string, branchId: string, staffUserId: string) {
  const [branch] = await tx.select({ activityId: branches.activityId }).from(branches).where(and(
    eq(branches.tenantId, tenantId), eq(branches.id, branchId), eq(branches.isActive, true),
  ))
  if (!branch || !(await isServiceBookingEnabledFor(tx, tenantId, branch.activityId)).active) return false
  const staff = await checkStaffAllowedInBranch(tx, tenantId, branchId, [staffUserId])
  return staff.ok && (await eligibleIds(tx, tenantId, [staffUserId])).has(staffUserId)
}

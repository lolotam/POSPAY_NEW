import { and, eq, inArray } from 'drizzle-orm'
import { activities, branches, serviceAppointments, users } from '@/lib/db/schema'
import { lockAttendancePeriods } from '@/lib/attendance/period-protection'
import type { TenantDb } from '@/lib/db/tenant-context'

export async function lockBookingRows(tx: TenantDb, tenantId: string, hint: {
  actorId: string; requestedStaffId?: string; appointment?: { id: string; staffUserId: string }; branchIds: string[]
}) {
  await lockAttendancePeriods(tx, tenantId)
  const ids = [...new Set([hint.actorId, hint.requestedStaffId, hint.appointment?.staffUserId]
    .filter((id): id is string => id !== undefined))]
  const locked = await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, ids))).orderBy(users.id).for('no key update')
  if (locked.length !== ids.length) return null

  let current: typeof serviceAppointments.$inferSelect | undefined
  if (hint.appointment) {
    const where = and(eq(serviceAppointments.tenantId, tenantId), eq(serviceAppointments.id, hint.appointment.id))
    await tx.select({ id: serviceAppointments.id }).from(serviceAppointments).where(where).for('update')
    const [row] = await tx.select().from(serviceAppointments).where(where)
    current = row
    if (!current || !ids.includes(current.staffUserId)) return null
  }

  const branchIds = [...new Set([...hint.branchIds, ...(current ? [current.branchId] : [])])]
  if (branchIds.length === 0) return null
  const branchWhere = and(eq(branches.tenantId, tenantId), inArray(branches.id, branchIds))
  const branchLocks = await tx.select({ id: branches.id }).from(branches).where(branchWhere).orderBy(branches.id).for('share')
  if (branchLocks.length !== branchIds.length) return null
  const branchRows = await tx.select().from(branches).where(branchWhere)

  const activityIds = [...new Set(branchRows.map(branch => branch.activityId))]
  const activityWhere = and(eq(activities.tenantId, tenantId), inArray(activities.id, activityIds))
  const activityLocks = await tx.select({ id: activities.id }).from(activities).where(activityWhere).orderBy(activities.id).for('share')
  if (activityLocks.length !== activityIds.length) return null
  const activityRows = await tx.select().from(activities).where(activityWhere)
  if (branchRows.some(branch => !branch.isActive) || activityRows.some(activity => !activity.isActive)) return null
  return { current, branches: branchRows }
}

type Interval = { staffUserId: string; startsAt: Date; blockedUntil: Date; workingMonths: readonly string[] }
export type BookingClosePolicy = (tx: TenantDb, input: {
  tenantId: string
  action: 'create' | 'move' | 'confirm' | 'arrive' | 'complete' | 'cancel'
  original?: Interval
  proposed?: Interval
}) => Promise<boolean>

// The receipt callback invokes this after the common period barrier and locks.
export const bookingClosePolicy: BookingClosePolicy = async () => false

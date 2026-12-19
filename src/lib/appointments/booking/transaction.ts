import { and, eq, inArray, sql } from 'drizzle-orm'
import { activities, branches, serviceAppointments, users } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

export async function lockBookingUsers(tx: TenantDb, tenantId: string, userIds: string[]) {
  const ids = [...new Set(userIds.map(id => id.toLowerCase()))]
  const locked = await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, ids))).orderBy(users.id).for('no key update')
  return locked.length === ids.length ? new Set(locked.map(row => row.id)) : null
}

export async function lockBookingStaffKey(tx: TenantDb, tenantId: string, staffId: string) {
  const key = `service-booking-staff:${tenantId.toLowerCase()}:${staffId.toLowerCase()}`
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
}

export async function lockBookingRows(tx: TenantDb, tenantId: string, hint: {
  actorId: string; requestedStaffId?: string; appointment?: { id: string; staffUserId: string }; branchIds: string[]
}, beforeUserLocks?: () => Promise<void>) {
  const staffIds = [...new Set([hint.requestedStaffId, hint.appointment?.staffUserId]
    .flatMap(id => id ? [id.toLowerCase()] : []))].sort()
  // Acquire staff keys before user rows so other booking writers wait on the same resource.
  for (const staffId of staffIds) {
    await lockBookingStaffKey(tx, tenantId, staffId)
  }
  await beforeUserLocks?.()
  const lockedUsers = await lockBookingUsers(tx, tenantId, [hint.actorId, ...staffIds])
  if (!lockedUsers) return null

  let current: typeof serviceAppointments.$inferSelect | undefined
  if (hint.appointment) {
    const where = and(eq(serviceAppointments.tenantId, tenantId), eq(serviceAppointments.id, hint.appointment.id))
    await tx.select({ id: serviceAppointments.id }).from(serviceAppointments).where(where).for('update')
    const [row] = await tx.select().from(serviceAppointments).where(where)
    current = row
    if (!current || !staffIds.includes(current.staffUserId)) return null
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
  action: 'create' | 'move' | 'confirm' | 'arrive' | 'complete' | 'cancel' | 'no_show'
  original?: Interval
  proposed?: Interval
}) => Promise<boolean>

// Booking is operational. Payroll close protects its own facts independently.
export const bookingClosePolicy: BookingClosePolicy = async () => true

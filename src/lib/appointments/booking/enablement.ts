import { and, eq, exists, or, type SQLWrapper } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { activities, items, serviceAppointments, serviceAppointmentEvents } from '@/lib/db/schema'
import { bookableService } from './services'

export function activeBookingActivity(tenantId: string, activityId: string | SQLWrapper) {
  return and(eq(activities.tenantId, tenantId), eq(activities.id, activityId), eq(activities.isActive, true))
}

export function bookingServiceExists(tx: TenantDb, tenantId: string) {
  return exists(tx.select({ id: items.id }).from(items).where(bookableService(tenantId)))
}

export function bookingHistoryExists(tx: TenantDb, tenantId: string, branchId: string | SQLWrapper) {
  return or(
    exists(tx.select({ id: serviceAppointments.id }).from(serviceAppointments)
      .where(and(eq(serviceAppointments.tenantId, tenantId), eq(serviceAppointments.branchId, branchId)))),
    exists(tx.select({ id: serviceAppointmentEvents.appointmentId }).from(serviceAppointmentEvents)
      .where(and(eq(serviceAppointmentEvents.tenantId, tenantId), eq(serviceAppointmentEvents.branchId, branchId)))),
  )
}

export async function isServiceBookingEnabledFor(tx: TenantDb, tenantId: string, activityId: string) {
  const [activity] = await tx.select({ hasService: bookingServiceExists(tx, tenantId).mapWith(Boolean) })
    .from(activities).where(activeBookingActivity(tenantId, activityId)).limit(1)
  return { active: Boolean(activity), hasService: activity?.hasService ?? false }
}

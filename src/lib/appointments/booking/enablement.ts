import { and, eq } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { activities, items } from '@/lib/db/schema'
import { bookableService } from './services'

export async function isServiceBookingEnabledFor(tx: TenantDb, tenantId: string, activityId: string) {
  const [activity] = await tx.select({ id: activities.id }).from(activities).where(and(
    eq(activities.tenantId, tenantId), eq(activities.id, activityId), eq(activities.isActive, true),
  )).limit(1)
  if (!activity) return { active: false, hasService: false }

  const [service] = await tx.select({ id: items.id }).from(items).where(bookableService(tenantId)).limit(1)
  return { active: true, hasService: !!service }
}

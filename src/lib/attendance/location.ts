import { and, eq } from 'drizzle-orm'
import { branchFilter, type BranchScope } from '@/lib/branches/scope'
import { attendanceAreas as areas } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { readingSchema, type Reading } from '@/lib/validation/schemas/attendance'
import { LOCATION_MAX_CLOCK_AHEAD_MS, LOCATION_MAX_READING_AGE_MS } from '@/lib/attendance/limits'

type Area = Pick<typeof areas.$inferSelect, 'latitude' | 'longitude' | 'radiusM' | 'version'>

// The caller already holds the branch settings lock for a write.
export async function loadArea(tx: TenantDb, tenantId: string, branchId: string, scope?: BranchScope): Promise<Area | undefined> {
  const [area] = await tx.select({ latitude: areas.latitude, longitude: areas.longitude,
    radiusM: areas.radiusM, version: areas.version }).from(areas)
    .where(and(eq(areas.tenantId, tenantId), eq(areas.branchId, branchId), scope && branchFilter(scope, areas.branchId)))
  return area
}

const radians = (degrees: number) => degrees * Math.PI / 180

export function checkLocation(area: Area | undefined, reading: Reading | undefined, recordedAt: Date) {
  if (!reading) return 'LOCATION_REQUIRED'
  if (!readingSchema.safeParse(reading).success) return 'LOCATION_INVALID'
  if (reading.accuracyM <= 0 || reading.accuracyM > 150) return 'LOCATION_ACCURACY'
  const age = recordedAt.getTime() - Date.parse(reading.observedAt)
  if (!Number.isFinite(age) || age < -LOCATION_MAX_CLOCK_AHEAD_MS || age > LOCATION_MAX_READING_AGE_MS) {
    return 'LOCATION_TIME'
  }
  if (!area || !Number.isInteger(area.version) || area.version <= 0 ||
    !(Math.abs(area.latitude) <= 90 && Math.abs(area.longitude) <= 180 && area.radiusM >= 25 && area.radiusM <= 500)) {
    return 'AREA_UNSET'
  }

  const lat = radians(area.latitude)
  const delta = Math.abs(reading.longitude - area.longitude)
  const lonDelta = radians(Math.min(delta, 360 - delta))
  const h = Math.sin(radians(reading.latitude - area.latitude) / 2) ** 2 +
    Math.cos(lat) * Math.cos(radians(reading.latitude)) * Math.sin(lonDelta / 2) ** 2
  const distance = 2 * 6371008.8 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))))
  if (distance > area.radiusM) return 'OUTSIDE_AREA'
  if (reading.accuracyM > 50 && distance + reading.accuracyM > area.radiusM) return 'LOCATION_ACCURACY'
  return null
}

import { and, eq, isNull, sql } from 'drizzle-orm'
import { attendanceQrSettings as settings, attendanceRecords, branches, tenants } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

export type AttendanceWindow = {
  windowStart: number
  windowEnd: number
  windowSeconds: 30 | 45 | 60
}

function duration(seconds: number): AttendanceWindow['windowSeconds'] {
  if (seconds !== 30 && seconds !== 45 && seconds !== 60) throw new Error('CLOCK_UNAVAILABLE')
  return seconds
}

// Call after locking the tenant default. A first window has no row or start
// to lock yet, and a rotation change must serialize on the same branch key.
export async function lockBranchSettings(tx: TenantDb, tenantId: string, branchId: string, establish: boolean) {
  const key = `attendance-window:${tenantId}:${branchId}`
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
  if (establish) {
    await tx.insert(settings).values({ tenantId, branchId }).onConflictDoNothing()
  }
  const [branch] = await tx.select().from(settings)
    .where(and(eq(settings.tenantId, tenantId), eq(settings.branchId, branchId))).for('update')
  return branch
}

async function lockWindow(tx: TenantDb, tenantId: string, branchId: string, establish: boolean, subjectId?: string) {
  if (establish) {
    await tx.insert(settings).values({ tenantId, rotationSeconds: 30 }).onConflictDoNothing()
  }
  const [defaults] = await tx.select({ seconds: settings.rotationSeconds }).from(settings)
    .where(and(eq(settings.tenantId, tenantId), isNull(settings.branchId))).for('share')
  const branch = await lockBranchSettings(tx, tenantId, branchId, establish)
  if (!branch) throw new Error('QR_NOT_CURRENT')
  if (subjectId) {
    // The user lock serializes new intervals. Lock an existing interval only
    // after branch coordination and before capturing the recording instant.
    await tx.select({ id: attendanceRecords.id }).from(attendanceRecords)
      .where(and(eq(attendanceRecords.tenantId, tenantId), eq(attendanceRecords.userId, subjectId),
        isNull(attendanceRecords.clockOutAt))).for('update')
  }
  const [zones] = await tx.select({ branchTimeZone: branches.timezone, tenantTimeZone: tenants.timezone })
    .from(branches).innerJoin(tenants, eq(tenants.id, branches.tenantId))
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
  if (!zones) throw new Error('BRANCH_UNAVAILABLE')
  const result = await tx.execute<{ instant: string }>(sql`SELECT clock_timestamp()::text AS instant`)
  const recordedAt = new Date(result.rows[0]?.instant)
  const now = recordedAt.getTime() / 1000
  const start = branch.currentWindowStart ? new Date(branch.currentWindowStart).getTime() / 1000 : null
  if (!Number.isFinite(now) || (start !== null && now < start)) throw new Error('CLOCK_UNAVAILABLE')
  const retained = start !== null && branch.currentWindowSeconds !== null ? {
    windowStart: start, windowSeconds: duration(branch.currentWindowSeconds),
    windowEnd: start + branch.currentWindowSeconds,
  } : null
  return { retained, now, recordedAt, zones, seconds: duration(branch.rotationSeconds ?? defaults?.seconds ?? 30) }
}

// Both authorized callers share the same anchor. Configuration timestamps,
// operators and overrides belong exclusively to the settings writer.
export async function coordinateWindow(tx: TenantDb, tenantId: string, branchId: string,
  source: 'display' | 'manual', subjectId?: string) {
  const { retained, now, recordedAt, zones, seconds } =
    await lockWindow(tx, tenantId, branchId, true, source === 'manual' ? subjectId : undefined)
  if (retained && now < retained.windowEnd) return { ...retained, recordedAt, zones }
  const anchor = retained?.windowEnd ?? 0
  const start = anchor + Math.floor((now - anchor) / seconds) * seconds
  await tx.update(settings).set({ currentWindowStart: new Date(start * 1000), currentWindowSeconds: seconds })
    .where(and(eq(settings.tenantId, tenantId), eq(settings.branchId, branchId)))
  return { windowStart: start, windowEnd: start + seconds, windowSeconds: seconds, recordedAt, zones }
}

// Scans never create a missing window or advance an expired one.
export async function validateWindow(tx: TenantDb, tenantId: string, branchId: string,
  signed: AttendanceWindow, subjectId?: string) {
  const { retained, now, recordedAt, zones } = await lockWindow(tx, tenantId, branchId, false, subjectId)
  if (!retained) throw new Error('QR_NOT_CURRENT')
  if (now >= signed.windowEnd) throw new Error('QR_EXPIRED')
  if (now < signed.windowStart || retained.windowStart !== signed.windowStart ||
    retained.windowSeconds !== signed.windowSeconds || retained.windowEnd !== signed.windowEnd) {
    throw new Error('QR_NOT_CURRENT')
  }
  return { ...retained, recordedAt, zones }
}

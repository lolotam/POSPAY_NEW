import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { branchFilter, loadBranchScope, type BranchScope } from '@/lib/branches/scope'
import { activities, branches, employeeProfiles, attendanceRecords as records, attendanceWindowConsumptions as endpoints } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { resolveActor, refuse } from './access'
import { isAttendanceEnabledFor } from './enablement'

export const branchFields = { id: branches.id, name: branches.name, nameAr: branches.nameAr, code: branches.code }

export async function eligibleBranches(tx: TenantDb, tenantId: string, scope: BranchScope, requestScope?: BranchScope) {
  const rows = await tx.select({ branch: branchFields, activityId: activities.id }).from(branches)
    .innerJoin(activities, and(eq(activities.tenantId, tenantId), eq(activities.id, branches.activityId)))
    .where(and(eq(branches.tenantId, tenantId), eq(branches.isActive, true), eq(activities.isActive, true),
      branchFilter(scope, branches.id), requestScope && branchFilter(requestScope, branches.id))).orderBy(branches.code, branches.id)
  return rows.filter(row => isAttendanceEnabledFor({ tenantId, activityId: row.activityId })).map(row => row.branch)
}

export async function openInterval(tx: TenantDb, tenantId: string, userId: string) {
  const [open] = await tx.select().from(records).where(and(eq(records.tenantId, tenantId),
    eq(records.userId, userId), isNull(records.clockOutAt))).limit(1)
  return open
}

function wall(time: string) {
  const [seconds, fraction = ''] = time.split('.')
  return seconds + '.' + fraction.padEnd(3, '0')
}

function calendar(row: typeof records.$inferSelect, start: boolean) {
  return start ? {
    localDate: row.clockInLocalDate, localTime: wall(row.clockInLocalTime),
    timeZone: row.clockInTimezone, offsetMinutes: row.clockInOffsetMinutes,
  } : {
    localDate: row.clockOutLocalDate, localTime: wall(row.clockOutLocalTime!),
    timeZone: row.clockOutTimezone, offsetMinutes: row.clockOutOffsetMinutes,
  }
}

export async function personalStatus(tx: TenantDb, session: TenantSessionContext, requestScope: BranchScope) {
  const { tenantId } = session.user
  const actor = await resolveActor(tx, session)
  if (!actor) return refuse('ATTENDANCE_INELIGIBLE', 403)
  const userId = actor.id
  const [profile] = await tx.select({ id: employeeProfiles.id }).from(employeeProfiles)
    .where(and(eq(employeeProfiles.tenantId, tenantId), eq(employeeProfiles.userId, userId), eq(employeeProfiles.employmentStatus, 'active')))
  if (!profile) return refuse('ATTENDANCE_INELIGIBLE', 403)
  const scope = await loadBranchScope(tx, tenantId, userId)
  const open = await openInterval(tx, tenantId, userId)
  const options = await eligibleBranches(tx, tenantId, scope, requestScope)
  const branch = options.find(b => b.id === open?.branchId)
  if (open && !branch) return {
    ok: true as const, body: {
      status: 'assistance_required', reason: 'OPEN_ATTENDANCE_UNAVAILABLE',
      openAttendance: null, latestAction: null, eligibleBranches: [], allowedActions: [],
    }
  }
  const [last] = options.length ? await tx.select({ action: endpoints.action, at: endpoints.occurredAt, row: records })
    .from(endpoints).innerJoin(records, and(eq(records.tenantId, tenantId), eq(records.id, endpoints.attendanceId),
      eq(records.userId, userId), eq(records.branchId, endpoints.branchId)))
    .where(and(eq(endpoints.tenantId, tenantId), eq(endpoints.userId, userId), inArray(endpoints.branchId, options.map(b => b.id))))
    .orderBy(desc(endpoints.occurredAt), desc(endpoints.recordedAt), desc(endpoints.id)).limit(1) : []
  const origin = options.find(b => b.id === last?.row.branchId)
  return {
    ok: true as const, body: {
      status: open ? 'clocked_in' : 'clocked_out',
      openAttendance: open ? { id: open.id, branch, clockInAt: open.clockInAt, ...calendar(open, true) } : null,
      latestAction: last && origin ? {
        action: last.action, attendanceId: last.row.id, recordedAt: last.at, branchId: origin.id,
        branchCode: origin.code, branchName: origin.name, branchNameAr: origin.nameAr, ...calendar(last.row, last.action === 'clock_in'),
      } : null,
      eligibleBranches: options, allowedActions: open ? ['clock_out'] : options.length ? ['clock_in'] : [],
    }
  }
}

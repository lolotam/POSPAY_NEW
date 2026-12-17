import { and, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm'
import { branchFilter, loadBranchScope, type BranchScope } from '@/lib/branches/scope'
import { activities, branches, attendanceRecords as records, attendanceWindowConsumptions as endpoints } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { activeProfile, resolveActor, refuse } from './access'
import { isAttendanceEnabledFor } from './enablement'
import type { Assignment, Visit } from './results'

export const branchFields = { id: branches.id, name: branches.name, nameAr: branches.nameAr, code: branches.code }

export async function laterWork(tx: TenantDb, tenantId: string, userId: string, at: Date) {
  const result = await tx.execute(sql`
    SELECT id FROM attendance_past_corrections
    WHERE tenant_id = ${tenantId} AND user_id = ${userId} AND kind = 'visit' AND end_at > ${at.toISOString()}
    UNION ALL
    SELECT id FROM attendance_records
    WHERE tenant_id = ${tenantId} AND user_id = ${userId} AND clock_out_at > ${at.toISOString()}
    LIMIT 1`)
  return result.rows.length > 0
}

export async function eligibleBranches(tx: TenantDb, tenantId: string, scope: BranchScope, requestScope?: BranchScope, historical = false) {
  const rows = await tx.select({ branch: branchFields, activityId: activities.id }).from(branches)
    .innerJoin(activities, and(eq(activities.tenantId, tenantId), eq(activities.id, branches.activityId)))
    .where(and(eq(branches.tenantId, tenantId), historical ? undefined : eq(branches.isActive, true), historical ? undefined : eq(activities.isActive, true),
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
  if (!await activeProfile(tx, tenantId, userId)) return refuse('ATTENDANCE_INELIGIBLE', 403)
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

type ResultHistory = {
  userId: string
  employeeName: string
  employeeProfileId: string
  branchId: string
  assignments: Assignment[]
  visits: Visit[]
}

// Keep the six fractional digits before the pg driver can coerce instants to JS dates.
const instant = (value: SQL) => sql`to_char(${value} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`

function endpoint(side: 'in' | 'out') {
  const prefix = side === 'in' ? 'r.clock_in_' : 'r.clock_out_'
  const evidence = side === 'in' ? 'arrival.' : 'departure.'
  const field = (name: string) => sql.raw(prefix + name)
  const source = (name: string) => sql.raw(evidence + name)
  return sql`jsonb_build_object(
    'at', ${instant(field('at'))}, 'timeZone', ${field('timezone')}, 'localDate', ${field('local_date')},
    'localTime', ${field('local_time')}, 'offsetMinutes', ${field('offset_minutes')},
    'id', ${source('id')}, 'source', ${source('source')}, 'areaVersion', ${source('area_version')},
    'occurredAt', ${instant(source('occurred_at'))}, 'recordedAt', ${instant(source('recorded_at'))},
    'correctionId', ${side === 'in' ? sql`ci.id` : sql`co.id`},
    'check', CASE WHEN ${source('source')} = 'manual' THEN 'manual'
      WHEN ${source('source')} = 'qr' THEN CASE WHEN ${source('area_version')} IS NULL THEN 'legacy' ELSE 'checked' END END)`
}

function adjustment(side: 'start' | 'end') {
  const field = (name: string) => sql.raw('c.' + side + '_' + name)
  return sql`jsonb_build_object(
    'at', ${instant(field('at'))}, 'timeZone', ${field('timezone')}, 'localDate', ${field('local_date')},
    'localTime', ${field('local_time')}, 'offsetMinutes', ${field('offset_minutes')},
    'id', c.id, 'source', 'manual', 'areaVersion', null, 'check', 'manual', 'correctionId', c.id,
    'occurredAt', ${instant(field('at'))}, 'recordedAt', ${instant(sql`c.recorded_at`)})`
}

export type AttendanceScopeMode = 'current' | 'recorded' | 'historical'

// One statement snapshot across both stores. Expand outwards from requested working
// dates to whole visits and then all competing assignments before projecting any row.
export async function resultHistory(tx: TenantDb, tenantId: string, branchIds: string[],
  { from, to, userId }: { from: string; to: string; userId?: string }, asOf: string, mode: AttendanceScopeMode = 'current') {
  if (!branchIds.length) return []
  const scope = sql`tenant_id = ${tenantId} AND branch_id = ANY(${sql.param(branchIds)}::uuid[])
    ${userId ? sql`AND user_id = ${userId}` : sql``}`
  const dates = sql`BETWEEN ${from}::date AND ${to}::date`
  const intersects = (start: SQL, end: SQL) => sql`
    ${start} < o.ends_at AND coalesce(${end}, ${asOf}::timestamptz) >= o.starts_at`
  const relevant = (start: SQL, end: SQL) => sql`EXISTS (
    SELECT 1 FROM target o WHERE o.branch_id = v.branch_id AND o.user_id = v.user_id
      AND o.cancelled_at IS NULL AND ${intersects(start, end)})`
  const history = await tx.execute<ResultHistory>(sql`
    WITH target AS (
      SELECT * FROM attendance_occurrences WHERE ${scope} AND working_date ${dates}
    ), spans AS (
      SELECT id, user_id, branch_id, 'interval' AS kind, clock_in_at AS arrival, clock_out_at AS departure
      FROM attendance_records v WHERE ${scope}
        AND (clock_in_local_date ${dates} OR ${relevant(sql`v.clock_in_at`, sql`v.clock_out_at`)})
      UNION ALL
      SELECT id, user_id, branch_id, 'visit', start_at, end_at
      FROM attendance_past_corrections v WHERE ${scope} AND kind = 'visit'
        AND (start_local_date ${dates} OR ${relevant(sql`v.start_at`, sql`v.end_at`)})
    ), candidates AS (
      SELECT * FROM target
      UNION ALL
      SELECT o.* FROM attendance_occurrences o WHERE ${scope} AND o.cancelled_at IS NULL
        AND NOT (o.working_date ${dates}) AND EXISTS (
          SELECT 1 FROM spans v WHERE v.user_id = o.user_id AND v.branch_id = o.branch_id
            AND ${intersects(sql`v.arrival`, sql`v.departure`)})
    ), facts AS (
      SELECT o.user_id, o.branch_id, true AS scheduled, jsonb_build_object(
        'id', o.id, 'name', o.name, 'graceMinutes', o.grace_minutes, 'policyVersion', o.policy_version,
        'definitionId', o.definition_id, 'definitionVersion', o.definition_version, 'cancelledAt', ${instant(sql`o.cancelled_at`)},
        'start', jsonb_build_object('at', ${instant(sql`o.starts_at`)}, 'localDate', o.working_date,
          'localTime', o.start_time, 'timeZone', o.time_zone, 'offsetMinutes', o.start_offset_minutes),
        'end', jsonb_build_object('at', ${instant(sql`o.ends_at`)}, 'localDate', o.end_date,
          'localTime', o.end_time, 'timeZone', o.time_zone, 'offsetMinutes', o.end_offset_minutes)) AS fact
      FROM candidates o
      UNION ALL
      SELECT r.user_id, r.branch_id, false, jsonb_build_object('kind','interval','id',r.id,
        'start', ${endpoint('in')}, 'end', CASE WHEN r.clock_out_at IS NOT NULL THEN ${endpoint('out')} END)
      FROM spans v JOIN attendance_records r ON r.tenant_id = ${tenantId} AND v.kind = 'interval' AND r.id = v.id
      LEFT JOIN attendance_window_consumptions arrival ON arrival.tenant_id = ${tenantId}
        AND arrival.attendance_id = r.id AND arrival.user_id = r.user_id AND arrival.branch_id = r.branch_id AND arrival.action = 'clock_in'
      LEFT JOIN attendance_window_consumptions departure ON departure.tenant_id = ${tenantId}
        AND departure.attendance_id = r.id AND departure.user_id = r.user_id AND departure.branch_id = r.branch_id AND departure.action = 'clock_out'
      LEFT JOIN attendance_past_corrections ci ON ci.tenant_id = ${tenantId} AND ci.attendance_id = r.id
        AND ci.user_id = r.user_id AND ci.branch_id = r.branch_id AND ci.kind = 'clock_in'
      LEFT JOIN attendance_past_corrections co ON co.tenant_id = ${tenantId} AND co.attendance_id = r.id
        AND co.user_id = r.user_id AND co.branch_id = r.branch_id AND co.kind = 'clock_out'
      UNION ALL
      SELECT c.user_id, c.branch_id, false, jsonb_build_object('kind','visit','id',c.id,
        'start', ${adjustment('start')}, 'end', ${adjustment('end')})
      FROM spans v JOIN attendance_past_corrections c ON c.tenant_id = ${tenantId}
        AND v.kind = 'visit' AND c.kind = 'visit' AND c.id = v.id
    )
    SELECT f.user_id AS "userId", f.branch_id AS "branchId", p.id AS "employeeProfileId", u.full_name AS "employeeName",
      coalesce(jsonb_agg(f.fact) FILTER (WHERE scheduled), '[]') AS assignments,
      coalesce(jsonb_agg(f.fact) FILTER (WHERE NOT scheduled), '[]') AS visits
    FROM facts f
    JOIN users u ON u.tenant_id = ${tenantId} AND u.id = f.user_id
    JOIN employee_profiles p ON p.tenant_id = ${tenantId} AND p.user_id = u.id
    JOIN branches b ON b.tenant_id = ${tenantId} AND b.id = f.branch_id
    WHERE ${mode === 'historical' ? sql`
      (SELECT count(*) FROM employee_profiles ep WHERE ep.tenant_id=${tenantId} AND ep.user_id=f.user_id)=1
      AND (u.account_id IS NULL OR (SELECT count(*) FROM users linked
        WHERE linked.tenant_id=${tenantId} AND linked.account_id=u.account_id)=1)`
      : sql`u.is_active AND p.employment_status='active' AND b.is_active
      ${mode === 'recorded' ? sql`` : sql`AND (u.role = 'owner' OR u.access_mode = 'company' OR EXISTS (
      SELECT 1 FROM user_scopes s WHERE s.tenant_id = ${tenantId} AND s.user_id = f.user_id
        AND (s.branch_id = f.branch_id OR s.activity_id = b.activity_id)))`}
      AND (u.account_id IS NULL OR (
        (SELECT count(*) FROM users linked WHERE linked.tenant_id = ${tenantId} AND linked.account_id = u.account_id) = 1
        AND (SELECT count(*) = 1 AND bool_and(m.is_active) FROM account_tenants m
          WHERE m.tenant_id = ${tenantId} AND m.account_id = u.account_id)))`}
    GROUP BY f.user_id, f.branch_id, p.id, u.full_name`)
  return history.rows
}

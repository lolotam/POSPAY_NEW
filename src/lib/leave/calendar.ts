import { and, between, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { exceedsRosterDays } from '@/lib/attendance/limits'
import type { readAttendanceFacts } from '@/lib/attendance/results'
import { attendanceOccurrences as shifts, leaveDates, branches, tenants } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { hashRequest } from '@/lib/idempotency/server'
import { resolveEffectiveTimeZone } from '@/lib/utils/date-format'
type Range = { from: string; to: string }
export function affectedRanges(days: Range[], occurrences: { workingDate: string; endDate: string }[], endpoints: string[]) {
  const ranges = [...days, ...occurrences.map(o => ({ from: o.workingDate, to: o.endDate })),
  ...endpoints.map(day => ({ from: day, to: day }))]
  return Array.from(new Map(ranges.map(r => [r.from + '/' + r.to, r])).values())
}

type Pair = { userId: string; workingDate: string }
export async function approvedCoverage(tx: TenantDb, tenantId: string, pairs: Pair[]) {
  if (!pairs.length) return []
  const keys = pairs.map(p => ({ subject: p.userId, day: p.workingDate }))
  const { rows } = await tx.execute<Pair & { branchId: string }>(sql`
    SELECT DISTINCT d.user_id AS "userId", d.day::text AS "workingDate", d.branch_id AS "branchId"
    FROM leave_dates d JOIN leave_requests r ON r.tenant_id=d.tenant_id AND r.id=d.request_id
    JOIN jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) AS k(subject uuid,day date)
      ON k.subject=d.user_id AND k.day=d.day
    WHERE d.tenant_id=${tenantId} AND d.active AND r.state='approved'`)
  return rows
}

export function calendarDays(from: string, to: string) {
  if (exceedsRosterDays({ from, to })) throw new Error('ROSTER_DAY_LIMIT')
  const days: string[] = []
  for (const date = new Date(from); date.getTime() <= Date.parse(to); date.setUTCDate(date.getUTCDate() + 1)) {
    days.push(date.toISOString().slice(0, 10))
  }
  return days
}

export function localCalendar(now: string, branchTimeZone: string | null, tenantTimeZone: string) {
  const timeZone = resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone, calendar: 'gregory', numberingSystem: 'latn' }).format(new Date(now))
  const earliest = new Date(today)
  earliest.setUTCDate(earliest.getUTCDate() - 7)
  return { timeZone, today, earliest: earliest.toISOString().slice(0, 10) }
}

export async function branchCalendar(tx: TenantDb, tenantId: string, branchId: string, instant?: string) {
  const [zone] = await tx.select({ branch: branches.timezone, tenant: tenants.timezone, now: sql<string>`clock_timestamp()::text` })
    .from(branches).innerJoin(tenants, eq(tenants.id, branches.tenantId))
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
  return localCalendar(instant ?? zone.now, zone.branch, zone.tenant)
}

const bindingFields = {
  id: shifts.id, definitionId: shifts.definitionId, definitionVersion: shifts.definitionVersion,
  workingDate: shifts.workingDate, endDate: shifts.endDate, timeZone: shifts.timeZone,
  startOffsetMinutes: shifts.startOffsetMinutes, endOffsetMinutes: shifts.endOffsetMinutes,
  startsAt: shifts.startsAt, endsAt: shifts.endsAt, cancelledAt: shifts.cancelledAt,
}
type Shift = Pick<typeof shifts.$inferSelect, keyof typeof bindingFields>
export function bindDays(days: string[], rows: Shift[]) {
  const roster = new Map(rows.map(row => [row.workingDate, row]))
  return days.map(day => {
    const row = roster.get(day)
    const snapshot = row && {
      ...row, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(),
      cancelledAt: row.cancelledAt?.toISOString() ?? null
    }
    return { day, occurrenceId: row?.id ?? null, bindingRevision: hashRequest('leave.binding.v1', { day }, snapshot ?? null) }
  })
}

export type Coverage = { tenantId: string; userId: string; branchId: string; startDate: string; endDate: string }
export const rangeOf = (c: Coverage) => ({ from: c.startDate, to: c.endDate })
export async function rosterEvidence(tx: TenantDb, c: Coverage, previous: string[] = [], requestId?: string) {
  const { tenantId, userId, branchId, startDate, endDate } = c
  const subject = and(eq(shifts.tenantId, tenantId), eq(shifts.userId, userId))
  const current = await tx.select({ ...bindingFields, branchId: shifts.branchId }).from(shifts).where(and(subject,
    between(shifts.workingDate, startDate, endDate), isNull(shifts.cancelledAt)))
  const old = previous.length ? await tx.select(bindingFields).from(shifts).where(and(subject, inArray(shifts.id, previous))) : []
  // Pending bindings may still reference a replaced overnight occurrence.
  const overlaps = sql`exists (
    select 1 from attendance_occurrences bound
    join attendance_occurrences proposed on proposed.tenant_id=bound.tenant_id and proposed.user_id=bound.user_id
      and proposed.cancelled_at is null and proposed.working_date between ${startDate} and ${endDate}
      and proposed.starts_at<bound.ends_at and bound.starts_at<proposed.ends_at
    where bound.tenant_id=${tenantId} and bound.user_id=${userId} and bound.id=${leaveDates.occurrenceId})`
  const clashes = await tx.select({ id: leaveDates.id }).from(leaveDates).where(and(eq(leaveDates.tenantId, tenantId),
    eq(leaveDates.userId, userId), eq(leaveDates.active, true),
    sql`(${leaveDates.day} between ${startDate} and ${endDate} or ${overlaps})`,
    requestId ? ne(leaveDates.requestId, requestId) : undefined)).limit(1)
  const dates = bindDays(calendarDays(startDate, endDate), current.map(({ branchId: _branch, ...row }) => row))
  return {
    dates, occurrences: [...old, ...current], conflict: clashes.length ? 'DATE_CONFLICT' :
      current.some(row => row.branchId !== branchId) ? 'ROSTER_CHANGED' : null
  }
}

export async function coverageRanges(tx: TenantDb, c: Coverage, roster: Awaited<ReturnType<typeof rosterEvidence>>,
  facts: Awaited<ReturnType<typeof readAttendanceFacts>>) {
  const endpoints = facts.flatMap(row => row.visits.flatMap(v => v.end ? [v.start.localDate, v.end.localDate] : [v.start.localDate]))
  // A transfer can hide the submitted branch from the live facts reader. Keep
  // endpoint protection independent of which punches the caller may inspect.
  const { rows } = await tx.execute<{ day: string }>(sql`
    WITH visits AS (
      SELECT clock_in_at AS arrival,clock_out_at AS departure,clock_in_local_date AS first_day,clock_out_local_date AS last_day
      FROM attendance_records WHERE tenant_id=${c.tenantId} AND user_id=${c.userId} AND branch_id=${c.branchId}
      UNION ALL
      SELECT start_at,end_at,start_local_date,end_local_date FROM attendance_past_corrections
      WHERE tenant_id=${c.tenantId} AND user_id=${c.userId} AND branch_id=${c.branchId} AND kind='visit'
    )
    SELECT DISTINCT e.day::text FROM visits v CROSS JOIN LATERAL (VALUES (v.first_day),(v.last_day)) e(day)
    WHERE e.day IS NOT NULL AND (v.first_day BETWEEN ${c.startDate} AND ${c.endDate}
      OR v.last_day BETWEEN ${c.startDate} AND ${c.endDate}
      OR EXISTS (SELECT 1 FROM attendance_occurrences o
        WHERE o.tenant_id=${c.tenantId} AND o.user_id=${c.userId} AND o.branch_id=${c.branchId}
          AND o.id=ANY(${sql.param(roster.occurrences.map(o => o.id))}::uuid[])
          AND v.arrival<o.ends_at AND coalesce(v.departure,clock_timestamp())>o.starts_at))`)
  return affectedRanges([rangeOf(c)], roster.occurrences, [...endpoints, ...rows.map(r => r.day)])
}

import 'server-only'
import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { loadBranchScope, type BranchScope } from '@/lib/branches/scope'
import { loadBranchStaff } from '@/lib/branches/staff'
import { attendancePolicies as policies, attendancePastCorrections as corrections } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { hashRequest, runIdempotentWrite } from '@/lib/idempotency/server'
import { logActivityTx } from '@/lib/utils/activity-log'
import { resolveEffectiveTimeZone } from '@/lib/utils/date-format'
import type { CorrectionInput, PastIntent, PastQuery } from '@/lib/validation/schemas/attendance'
import { authorizeAttendance, authorizeControl, covers, refuse, resolveActor, type Identity } from './access'
import { calendar, transition } from './clock'
import { eligibleBranches, laterWork, openInterval, resultHistory } from './history'
import { failure } from './http'
import { MAX_ATTENDANCE_PAGE_SIZE } from './limits'
import { lockAttendancePeriods, periodsProtected } from './period-protection'
import { pastBounds, validatePunch, type Evidence } from './punch-policy'
import { projectResults, type Visit } from './results'
import { eligibleIds } from './roster'

const operation = 'attendance.past.v1'
const denied = () => failure(refuse('CORRECTION_FORBIDDEN', 403))
const conflict = () => failure(refuse('ATTENDANCE_CONFLICT', 409))
const stale = () => failure(refuse('STALE_PREVIEW', 409))
const invalidCursor = () => failure(refuse('INVALID_CURSOR', 400))
const target = ({ branchId, userId }: { branchId: string; userId?: string }) =>
  ({ kind: 'past' as const, branchId, subjectId: userId })

async function now(tx: TenantDb) {
  const sample = await tx.execute<{ instant: string }>(sql`SELECT clock_timestamp()::text AS instant`)
  const date = new Date(sample.rows[0]?.instant)
  if (!Number.isFinite(date.getTime())) throw new Error('CLOCK_UNAVAILABLE')
  return date
}

export async function pastOptions(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, query?: PastQuery) {
  const { tenantId } = session.user
  if (!query) {
    // A recorder may have neither a personal profile nor management permission.
    const actor = await resolveActor(tx, session)
    if (!actor || (await requireFreshPermission(tx, { userId: actor.id, accountId: actor.accountId,
      permission: 'correctPastAttendance' })).kind !== 'granted') return denied()
    return NextResponse.json({ branches: await eligibleBranches(tx, tenantId,
      await loadBranchScope(tx, tenantId, actor.id), scope) })
  }
  const { cursor, ...filters } = query
  const { branchId, userId, from, to, pageSize = MAX_ATTENDANCE_PAGE_SIZE } = filters
  if (!covers(scope, branchId)) return denied()
  const access = await authorizeControl(tx, session, target(query))
  if (!access.ok) return failure(access)
  const { actor } = access
  const staff = (await loadBranchStaff(tx, tenantId, branchId)).filter(p => p.id !== actor.id)
  const eligible = await eligibleIds(tx, tenantId, staff.map(p => p.id))
  const employees = staff.filter(p => eligible.has(p.id)).map(({ id, fullName }) => ({ id, fullName }))
  const [policy] = await tx.select().from(policies).where(eq(policies.tenantId, tenantId))
  const timeZone = resolveEffectiveTimeZone(access)
  const bounds = pastBounds(await now(tx), timeZone, policy?.lookbackDays)
  const open = userId && await openInterval(tx, tenantId, userId)
  const encode = (id: string) => Buffer.from(id + hashRequest('attendance.past.page.v1',
    { tenantId, actor, filters }, id)).toString('base64url')
  const anchor = cursor && Buffer.from(cursor, 'base64url').toString().slice(0, 36)
  if (cursor && (!anchor || encode(anchor) !== cursor)) return invalidCursor()
  const day = sql<string>`coalesce(${corrections.startLocalDate},
    CASE WHEN ${corrections.kind} = 'clock_in' THEN r.clock_in_local_date ELSE r.clock_out_local_date END)`
  const rows = await tx.execute<{ id: string; userId: string; kind: string; reason: string; recordedAt: string;
    effectiveDate: string; effectiveTime: string; effectiveZone: string; endDate: string | null; endTime: string | null;
    startAt: string; endAt: string | null }>(sql`
    WITH history AS (
      SELECT ${corrections.id} AS id, ${corrections.userId} AS "userId", ${corrections.kind} AS kind,
        ${corrections.recordedAt} AS "recordedAt", ${corrections.reason} AS reason, ${day}::text AS "effectiveDate",
        coalesce(${corrections.startLocalTime}, CASE WHEN ${corrections.kind} = 'clock_in'
          THEN r.clock_in_local_time ELSE r.clock_out_local_time END)::text AS "effectiveTime",
        coalesce(${corrections.startTimezone}, CASE WHEN ${corrections.kind} = 'clock_in'
          THEN r.clock_in_timezone ELSE r.clock_out_timezone END) AS "effectiveZone",
        ${corrections.endLocalTime}::text AS "endTime",
        ${corrections.endLocalDate}::text AS "endDate", coalesce(${corrections.startAt}, e.occurred_at) AS "startAt",
        ${corrections.endAt} AS "endAt"
      FROM ${corrections}
      LEFT JOIN attendance_records r ON r.tenant_id = ${tenantId} AND r.id = ${corrections.attendanceId}
        AND r.user_id = ${corrections.userId} AND r.branch_id = ${branchId}
      LEFT JOIN attendance_window_consumptions e ON e.tenant_id = ${tenantId} AND e.attendance_id = r.id
        AND e.user_id = r.user_id AND e.branch_id = ${branchId} AND e.action = ${corrections.kind}
      WHERE ${corrections.tenantId} = ${tenantId} AND ${corrections.branchId} = ${branchId}
        AND ${corrections.userId} = ANY(${sql.param([...eligible])}::uuid[])
        ${userId ? sql`AND ${corrections.userId} = ${userId}` : sql``}
        ${from ? sql`AND coalesce(${corrections.endLocalDate}, ${day}) >= ${from}` : sql``}
        ${to ? sql`AND ${day} <= ${to}` : sql``}
    )
    SELECT * FROM history
    ${anchor ? sql`WHERE ("recordedAt", id) <= (SELECT "recordedAt", id FROM history WHERE id = ${anchor})` : sql``}
    ORDER BY "recordedAt" DESC, id DESC LIMIT ${pageSize + (anchor ? 2 : 1)}`)
  if (anchor && rows.rows.shift()?.id !== anchor) return invalidCursor()
  return NextResponse.json({ branchId, employees, ...bounds, timeZone,
    expectedAttendanceId: open && open.branchId === branchId ? open.id : null,
    history: rows.rows.slice(0, pageSize), nextCursor: rows.rows.length > pageSize ? encode(rows.rows[pageSize - 1].id) : null })
}

function point(value: string, timeZone: string) {
  const at = new Date(value)
  const local = calendar({ occurredAt: at, timeZone })
  const wall = local.localDate + 'T' + local.localTime
  if (Date.parse(wall + 'Z') !== Date.parse(value.replace(/(Z|[+-]\d\d:\d\d)$/, 'Z'))) return null
  return { ...local, at }
}

type Point = NonNullable<ReturnType<typeof point>>
type Ids = { id: string; attendanceId: string; endpointId: string }
const precise = (at: Date) => at.toISOString().replace('Z', '000Z')

function proposedVisit(input: PastIntent, first: Point, last: Point, recordedAt: Date, ids: Ids, visits: Visit[]): Visit {
  function punch({ at, localTime, ...local }: Point) {
    return { ...local, at: precise(at), localTime: localTime.replace(/0+$/, '').replace(/\.$/, ''),
      correctionId: ids.id, id: input.kind === 'visit' ? ids.id : ids.endpointId,
      occurredAt: precise(at), recordedAt: precise(recordedAt), check: 'manual' as const, source: 'manual' as const,
      areaVersion: null }
  }
  if (input.kind === 'visit') return { kind: 'visit', id: ids.id, start: punch(first), end: punch(last) }
  if (input.kind === 'clock_in') return { kind: 'interval', id: ids.attendanceId, start: punch(first), end: null }
  const current = visits.find(v => v.kind === 'interval' && v.id === ids.attendanceId)
  if (!current || current.end) throw new Error('ATTENDANCE_CHANGED')
  return { ...current, end: punch(last) }
}

type Rows = ReturnType<typeof projectResults>
function changed(rows: Rows, other: Rows) {
  const previous = new Map(other.map(r => [r.id, r.revision]))
  return rows.filter(r => previous.get(r.id) !== r.revision)
}

function summary(rows: Rows) {
  return rows.map(({ id, revision, workingDate, state, workedMinutes, workedUs, lateMinutes, earlyMinutes,
    unresolvedVisitIds, visits }) => ({ id, revision, workingDate, state, workedMinutes, workedUs, lateMinutes, earlyMinutes,
    unresolvedVisitIds, sources: visits.map(v => ({ id: v.id, kind: v.kind, start: v.start.id, end: v.end?.id ?? null,
      startCorrection: v.start.correctionId, endCorrection: v.end?.correctionId ?? null })) }))
}

// Include hidden neighbours in the digest, never in the response. Open work has no upper bound.
async function neighbours(tx: TenantDb, tenantId: string, input: PastIntent, start: Date, end: Date) {
  const where = sql`tenant_id = ${tenantId} AND user_id = ${input.userId}`
  const result = await tx.execute<{ previous: unknown; next: unknown; overlap: boolean }>(sql`
    WITH work AS (
      SELECT id, branch_id, clock_in_at AS arrival, clock_out_at AS departure FROM attendance_records
      WHERE ${where} ${input.kind === 'clock_out' ? sql`AND id <> ${input.expectedAttendanceId}` : sql``}
      UNION ALL
      SELECT id, branch_id, start_at, end_at FROM attendance_past_corrections WHERE ${where} AND kind = 'visit'
    )
    SELECT (SELECT to_jsonb(w) FROM work w WHERE departure <= ${start.toISOString()}
        ORDER BY departure DESC, id LIMIT 1) AS previous,
      (SELECT to_jsonb(w) FROM work w WHERE arrival >= ${end.toISOString()} ORDER BY arrival, id LIMIT 1) AS next,
      EXISTS(SELECT 1 FROM work WHERE arrival < ${end.toISOString()}
        AND (departure IS NULL OR departure > ${start.toISOString()})) AS overlap`)
  return result.rows[0]
}

type Commit = { actor: Identity; previewRevision: string; evidence?: Evidence }
async function evaluate(tx: TenantDb, session: TenantSessionContext, input: PastIntent,
  policy: typeof policies.$inferSelect | undefined, commit?: Commit) {
  const { tenantId } = session.user
  const { branchId, userId, kind, reason } = input
  const access = await authorizeControl(tx, session, target(input))
  if (!access.ok) return failure(access)
  const { actor } = access
  if (commit && (actor.id !== commit.actor.id || actor.membershipId !== commit.actor.membershipId)) return denied()
  const timeZone = resolveEffectiveTimeZone(access)
  const recordedAt = commit?.evidence?.recordedAt ?? await now(tx)
  if (commit?.evidence && timeZone !== commit.evidence.timeZone) return stale()
  const { businessDate, earliestDate } = pastBounds(recordedAt, timeZone, policy?.lookbackDays)
  if (!earliestDate || !policy) return failure(refuse('LOOKBACK_REQUIRED', 409))
  const first = point(input.kind === 'visit' ? input.startAt : input.occurredAt, timeZone)
  const last = input.kind === 'visit' ? point(input.endAt, timeZone) : first
  if (!first || !last) return failure(refuse('INVALID_OFFSET', 400))
  if ([first, last].some(p => p.localDate < earliestDate || p.localDate >= businessDate || p.at > recordedAt)) {
    return failure(refuse('OUTSIDE_LOOKBACK', 409))
  }
  const open = await openInterval(tx, tenantId, userId)
  if (input.kind === 'clock_out' && (!open || input.expectedAttendanceId !== open.id ||
    open.branchId !== branchId || open.clockInAt > first.at)) return conflict()
  if (kind === 'clock_in' && open || kind === 'visit' && first.at >= last.at) return conflict()
  const closing = kind === 'clock_out' ? open : undefined
  const start = closing?.clockInAt ?? first.at
  const adjacent = await neighbours(tx, tenantId, input, start, last.at)
  if (adjacent.overlap || (kind !== 'visit' && await laterWork(tx, tenantId, userId, last.at))) return conflict()

  // An earlier open interval can affect every shift through today, including
  // a previous month's overnight shift even when both new clocks are in this month.
  const through = kind === 'visit' ? last.at : recordedAt
  const shifts = await tx.execute<{ earliest: string | null; latest: string | null }>(sql`
    SELECT min(working_date)::text AS earliest, max(working_date)::text AS latest FROM attendance_occurrences
    WHERE tenant_id = ${tenantId} AND user_id = ${userId} AND branch_id = ${branchId}
      AND cancelled_at IS NULL AND starts_at <= ${through.toISOString()} AND ends_at > ${start.toISOString()}`)
  const { earliest, latest } = shifts.rows[0]
  const dates = [closing?.clockInLocalDate ?? first.localDate, last.localDate, earliest ?? first.localDate,
    latest ?? last.localDate].sort()
  const range = { userId, from: dates[0], to: dates[dates.length - 1] }
  const asOf = recordedAt.toISOString()
  async function history() {
    const [facts] = await resultHistory(tx, tenantId, [branchId], range, asOf)
    return facts ?? { assignments: [], visits: [] }
  }
  const { assignments, visits } = await history()
  const ids = { id: randomUUID(), attendanceId: closing?.id ?? randomUUID(), endpointId: randomUUID() }
  const proposed = proposedVisit(input, first, last, recordedAt, ids, visits)
  const before = projectResults(assignments, visits, asOf)
  const after = projectResults(assignments, [...visits.filter(v => !closing || v.kind !== 'interval' || v.id !== closing.id),
    proposed], asOf)
  const original = changed(before, after)
  const revised = changed(after, before)
  const beforeResults = summary(original)
  const afterResults = summary(revised)
  const periods = [{ from: dates[0], to: dates[dates.length - 1] }]
  for (const row of [...original, ...revised]) {
    if (row.start && row.end) periods.push({ from: row.start.localDate, to: row.end.localDate })
    for (const visit of row.visits) {
      const from = visit.start.localDate
      const to = visit.end?.localDate ?? businessDate
      periods.push(from <= to ? { from, to } : { from: to, to: from })
    }
  }
  if (await periodsProtected(tx, tenantId, userId, periods)) return failure(refuse('PERIOD_PROTECTED', 409))
  const impactedDates = [...new Set(periods.flatMap(p => [p.from, p.to]))].sort()
  const previewRevision = hashRequest('attendance.past.preview.v1', { tenantId, actor, input },
    { timeZone, businessDate, policyVersion: policy.version, earliestDate, adjacent, impactedDates, beforeResults,
      effects: revised.map(r => [r.workingDate, r.occurrenceId, r.state, r.workedUs, r.lateMinutes, r.earlyMinutes]) })
  if (!commit) return NextResponse.json({ previewRevision, impactedDates, beforeResults, afterResults,
    effective: kind === 'visit' ? [first, last] : [first] })
  if (commit.previewRevision !== previewRevision) return stale()
  const finalTime = await now(tx)
  if (pastBounds(finalTime, timeZone).businessDate !== businessDate ||
    (commit.evidence && finalTime.getTime() >= commit.evidence.windowEnd * 1000)) return stale()

  if (input.kind !== 'visit') {
    if (!commit.evidence) return failure(refuse('CLOCK_UNAVAILABLE', 503))
    const manual: CorrectionInput = { employeeUserId: userId, branchId, reason, occurredAt: input.occurredAt,
      ...(input.kind === 'clock_out' ? { action: input.kind, expectedAttendanceId: input.expectedAttendanceId }
        : { action: input.kind }) }
    const response = await transition(tx, tenantId, actor.id, manual, commit.evidence, ids)
    if (!response.ok) return response
  }
  const attendanceId = kind === 'visit' ? null : ids.attendanceId
  const [inserted] = await tx.insert(corrections).values({
    tenantId, userId, branchId, kind, reason, recordedBy: actor.id, recordedAt, id: ids.id, attendanceId,
    beforeResults, afterResults, ...(kind === 'visit' && {
      startAt: first.at, startTimezone: timeZone, startLocalDate: first.localDate,
      startLocalTime: first.localTime, startOffsetMinutes: first.offsetMinutes,
      endAt: last.at, endTimezone: timeZone, endLocalDate: last.localDate,
      endLocalTime: last.localTime, endOffsetMinutes: last.offsetMinutes,
    }),
  }).onConflictDoNothing().returning({ id: corrections.id })
  if (!inserted) return conflict()
  const stored = await history()
  const actual = projectResults(stored.assignments, stored.visits, asOf)
  if (JSON.stringify(summary(changed(actual, before))) !== JSON.stringify(afterResults)) return stale()
  const revisions = afterResults.map(r => ({ id: r.id, revision: r.revision }))
  await logActivityTx(tx, {
    tenantId, userId: actor.id, entityType: 'attendance_past_correction', entityId: ids.id,
    action: 'create', createdAt: recordedAt, metadata: { branchId, employeeUserId: userId, kind, attendanceId, impactedDates },
  })
  return NextResponse.json({ id: ids.id, kind, attendanceId, recordedAt, revisions })
}

export async function previewPastCorrection(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, input: PastIntent) {
  if (!covers(scope, input.branchId)) return denied()
  const [policy] = await tx.select().from(policies).where(eq(policies.tenantId, session.user.tenantId))
  return evaluate(tx, session, input, policy)
}

export async function writePastCorrection(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  { intent, actorId, key, previewRevision }: { intent: PastIntent; actorId: string; key: string; previewRevision: string }) {
  const { tenantId } = session.user
  const { branchId, userId, kind } = intent
  if (!covers(scope, branchId)) return denied()
  await lockAttendancePeriods(tx, tenantId)
  const manual = { session, actorId, subjectId: userId, branchId, source: 'manual' as const, correctionMode: 'past' as const }
  const access = await authorizeAttendance(tx, manual)
  if (!access.ok) return failure(access)
  const { actor } = access
  const routeResources = { branchId, userId, kind, ...(intent.kind === 'clock_out' && {
    expectedAttendanceId: intent.expectedAttendanceId }) }
  const response = await runIdempotentWrite(tx, {
    tenantId, userId: actorId, membershipId: actor.membershipId, membershipActive: true, key, scope: operation,
    routeResources, requestHash: hashRequest(operation, routeResources, { intent, previewRevision }),
  }, async () => {
    const [policy] = await tx.select().from(policies).where(eq(policies.tenantId, tenantId)).for('share')
    if (!policy?.lookbackDays) return failure(refuse('LOOKBACK_REQUIRED', 409))
    const commit: Commit = { actor, previewRevision }
    if (intent.kind !== 'visit') {
      const check = await validatePunch({ ...manual, tx, stage: 'write', action: intent.kind,
        occurredAt: new Date(intent.occurredAt), lookbackDays: policy.lookbackDays,
        onVerified: evidence => { commit.evidence = evidence } })
      if (!check.ok) return failure(check)
    }
    return evaluate(tx, session, intent, policy, commit)
  }, {
    scope, operationBranch: () => branchId,
    authorizeReplay: async stored => {
      if (!stored.resourceId || stored.branchId !== branchId || stored.routeResources?.userId !== userId ||
        stored.routeResources.branchId !== branchId || stored.routeResources.kind !== kind) return denied()
      const [row] = await tx.select({ attendanceId: corrections.attendanceId }).from(corrections).where(and(
        eq(corrections.tenantId, tenantId), eq(corrections.id, stored.resourceId), eq(corrections.userId, userId),
        eq(corrections.branchId, branchId), eq(corrections.recordedBy, actorId), eq(corrections.kind, kind)))
      if (!row || (intent.kind === 'clock_out' && row.attendanceId !== intent.expectedAttendanceId)) return denied()
      const current = await authorizeControl(tx, session, target(intent))
      if (!current.ok || current.actor.id !== actorId || current.actor.membershipId !== actor.membershipId) return denied()
      if (kind === 'visit') return null
      if (!row.attendanceId) return denied()
      const check = await validatePunch({ ...manual, tx, stage: 'replay', action: kind,
        stored: { tenantId, actorId, subjectId: userId, branchId, action: kind, attendanceId: row.attendanceId } })
      return check.ok ? null : denied()
    },
  })
  return response.ok ? response : failure(refuse(response.status === 422 ? 'IDEMPOTENCY_CONFLICT'
    : response.status === 503 ? 'REQUEST_IN_PROGRESS' : 'REPLAY_FORBIDDEN', response.status))
}

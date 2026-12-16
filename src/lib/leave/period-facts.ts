import 'server-only'
import { eq, sql } from 'drizzle-orm'
import { resolveTimeZone } from '@/i18n/formatting'
import { MAX_ATTENDANCE_PAGE_SIZE } from '@/lib/attendance/limits'
import { historicalAccess, readHistoricalAttendanceFacts } from '@/lib/attendance/results'
import { scopeOf, type BranchScope } from '@/lib/branches/scope'
import { tenants } from '@/lib/db/schema'
import { withTenantTransaction, type TenantDb, type TenantSessionContext } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency/server'
import type { PeriodQuery } from '@/lib/validation/schemas/leave'
import { failure } from './http'
import { linkedPayroll, overtimeKey, type Tip } from './overtime'
import { decode, encode, hash } from './period-cursor'
import { overtimeDigest, proposedTime, type OvertimeEvent } from './overtime-source'
import { forbidden, hidden } from './requests'

type Fact = Awaited<ReturnType<typeof readHistoricalAttendanceFacts>>[number]
type Claim = {
  id: string; branchId: string; workingDate: string; zone: string; active: boolean
  requestId: string; version: number; typeId: string; paid: boolean
  state: 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'cancelled'; events: OvertimeEvent[]
}
type ActiveDay = { workingDate: string; state: 'pending' | 'approved' }
export type Reference = { id: string; revision: string }
type Audience = 'review' | 'payroll'

async function access(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, audience: Audience) {
  try {
    return await historicalAccess(tx, session, scope, audience)
  } catch (error) {
    if (error instanceof Error && error.message === 'ATTENDANCE_FORBIDDEN') throw new AbortWrite(forbidden())
    throw error
  }
}

// Scope the picker by the same historical evidence, including standalone and released dates.
export async function periodOptions(tx: TenantDb, session: TenantSessionContext) {
  const { tenantId } = session.user
  const { branches } = await access(tx, session, scopeOf(session), 'review')
  const filter = sql`tenant_id=${tenantId} AND branch_id=ANY(${sql.param(branches.map(b => b.id))}::uuid[])`
  const employees = await tx.execute<{ id: string; fullName: string }>(sql`
    WITH subjects AS (
      SELECT user_id FROM attendance_occurrences WHERE ${filter}
      UNION SELECT user_id FROM attendance_records WHERE ${filter}
      UNION SELECT user_id FROM attendance_past_corrections WHERE ${filter} AND kind='visit'
      UNION SELECT user_id FROM leave_dates WHERE ${filter}
    )
    SELECT u.id,u.full_name AS "fullName" FROM subjects s
    JOIN users u ON u.tenant_id=${tenantId} AND u.id=s.user_id
    WHERE (SELECT count(*) FROM employee_profiles p WHERE p.tenant_id=${tenantId} AND p.user_id=u.id)=1
      AND (u.account_id IS NULL OR (SELECT count(*) FROM users l
        WHERE l.tenant_id=${tenantId} AND l.account_id=u.account_id)=1)
    ORDER BY u.full_name,u.id`)
  return { branches, employees: employees.rows }
}

async function evidence(tx: TenantDb, tenantId: string, ids: string[], query: PeriodQuery, facts: Fact[]) {
  const { from, to, userId } = query
  const scope = sql.param(ids)
  const result = await tx.execute<{
    profile: string; claims: Claim[]; activeDays: ActiveDay[]; tips: (Tip & { occurrenceId: string; protected: boolean })[]
  }>(sql`
    WITH claims AS (
      SELECT d.id,d.branch_id AS "branchId",d.day::text AS "workingDate",r.time_zone AS zone,d.active,
        r.id AS "requestId",r.version,d.binding_revision AS "bindingRevision",r.type_id AS "typeId",r.paid,r.state,
        json_agg(json_build_array(e.request_id,e.request_version,e.state,e.id) ORDER BY e.request_version,e.id) AS events
      FROM leave_dates d
      JOIN leave_requests r ON r.tenant_id=d.tenant_id AND r.id=d.request_id
        AND r.user_id=d.user_id AND r.branch_id=d.branch_id
      JOIN leave_events e ON e.tenant_id=d.tenant_id AND e.request_id=d.request_id
        AND e.user_id=d.user_id AND e.branch_id=d.branch_id
      WHERE d.tenant_id=${tenantId} AND d.user_id=${userId} AND d.branch_id=ANY(${scope}::uuid[])
        AND d.day BETWEEN ${from} AND ${to}
      GROUP BY d.id,d.branch_id,d.day,d.active,d.binding_revision,r.id,r.time_zone,r.version,r.type_id,r.paid,r.state
    ), active_days AS (
      SELECT d.day::text AS "workingDate",r.state
      FROM leave_dates d
      JOIN leave_requests r ON r.tenant_id=d.tenant_id AND r.id=d.request_id
        AND r.user_id=d.user_id AND r.branch_id=d.branch_id
      WHERE d.tenant_id=${tenantId} AND d.user_id=${userId} AND d.day BETWEEN ${from} AND ${to}
        AND d.active AND r.state IN ('pending','approved')
    ), tips AS (
      SELECT o.id,o.occurrence_id AS "occurrenceId",o.source_revision AS revision,
        o.decision AS state,o.approved_minutes AS minutes, ${linkedPayroll(tenantId)} AS protected
      FROM overtime_decisions o
      JOIN jsonb_to_recordset(${JSON.stringify(facts.filter(f => f.occurrenceId).map(overtimeKey))}::jsonb)
        AS k(employee uuid, branch uuid, occurrence uuid, months int[])
        ON k.employee=o.user_id AND k.branch=o.branch_id AND k.occurrence=o.occurrence_id
      WHERE o.tenant_id=${tenantId} AND o.user_id=${userId} AND o.branch_id=ANY(${scope}::uuid[])
        AND NOT EXISTS (SELECT 1 FROM overtime_decisions n WHERE n.tenant_id=o.tenant_id AND n.supersedes_id=o.id)
    )
    SELECT p.id AS profile,
      coalesce((SELECT json_agg(c ORDER BY c.id) FROM claims c),'[]') AS claims,
      coalesce((SELECT json_agg(d ORDER BY d."workingDate") FROM active_days d),'[]') AS "activeDays",
      coalesce((SELECT json_agg(t ORDER BY t.id) FROM tips t),'[]') AS tips
    FROM users u JOIN employee_profiles p ON p.tenant_id=u.tenant_id AND p.user_id=u.id
    WHERE u.tenant_id=${tenantId} AND u.id=${userId}
      AND (u.account_id IS NULL OR (SELECT count(*) FROM users l
        WHERE l.tenant_id=${tenantId} AND l.account_id=u.account_id)=1)
    LIMIT 2`)
  return result.rows.length === 1 ? result.rows[0] : null
}

const dayKey = (row: { branchId: string; workingDate: string }) => row.branchId + '/' + row.workingDate
const minutes = (us: string | null) => us === null ? null : Number(BigInt(us) / BigInt(60000000))

type MinuteField = 'workedMinutes' | 'scheduledMinutes'
function totalMinutes(rows: Record<MinuteField, number | null>[], field: MinuteField) {
  const values = rows.flatMap(row => row[field] === null ? [] : [row[field]])
  if (rows.length && !values.length) return null
  return values.reduce((sum, value) => sum + value, 0)
}

function reconcile(tenantId: string, userId: string, facts: Fact[], data: NonNullable<Awaited<ReturnType<typeof evidence>>>,
  asOf: string, previous: Reference[]) {
  const known = new Map(previous.map(p => [p.id, p.revision]))
  const days = new Map<string, Claim[]>()
  const activeDays = new Map(data.activeDays.map(day => [day.workingDate, day.state]))
  const scopedActiveClaims = new Map(data.claims.filter(claim => claim.active).map(claim => [claim.workingDate, claim]))
  for (const claim of data.claims) {
    const key = dayKey(claim)
    days.set(key, [...days.get(key) ?? [], claim])
  }
  const unmatched = new Map<string, Fact[]>()
  for (const fact of facts) {
    if (fact.occurrenceId) continue
    const key = fact.workingDate
    unmatched.set(key, [...unmatched.get(key) ?? [], fact])
  }
  const matched = new Set(facts.filter(f => f.occurrenceId && f.state !== 'cancelled').map(f => f.workingDate))
  const today = new Map<string, string>()
  function project(fact: Fact | null, standalone?: Claim) {
    const { branchId, workingDate, zone } = fact ?? standalone!
    const id = fact?.id ?? 'leave-date:' + standalone!.id
    const occurrenceId = fact?.occurrenceId ?? null
    const tombstone = fact ? fact.state === 'cancelled' : !standalone!.active || matched.has(workingDate)
    const claims = standalone ? [standalone] : occurrenceId && !tombstone ? days.get(dayKey(fact!)) ?? [] : []
    const claim = standalone ?? (occurrenceId && !tombstone ? scopedActiveClaims.get(workingDate) : undefined)
    const dayState = tombstone ? null : activeDays.get(workingDate)
    const pending = dayState === 'pending'
    const covered = dayState === 'approved'
    const coveredDate = covered && !!(occurrenceId || standalone)
    const sourceRevision = fact && occurrenceId ? overtimeDigest(fact.revision, claims.flatMap(c => c.events)) : null
    const tips = occurrenceId ? data.tips.filter(t => t.occurrenceId === occurrenceId) : []
    const tip = tips.find(t => t.revision === sourceRevision)
    const proposedMinutes = fact && !covered && !pending ? proposedTime(fact) : null
    const approvedMinutes = proposedMinutes && tip ? tip.minutes : 0
    const disputed = !tip && tips.some(t => t.protected)
    const overtimeStatus = covered ? 'covered' : pending ? 'blocked' : disputed ? 'review'
      : proposedMinutes ? tip?.state ?? 'pending'
        : tips.length ? 'superseded' : null
    const visits = fact?.visits ?? []
    // Keep unmatched visits separate, but carry their conflict and revision to the covered date.
    const related = !tombstone && (standalone?.active || (occurrenceId && covered)) ? unmatched.get(workingDate) ?? [] : []
    const unresolvedVisitIds = [...new Set([...(fact?.unresolvedVisitIds ?? []), ...related.map(v => v.id)])]
    const workedOnLeave = covered && (visits.length > 0 || unresolvedVisitIds.length > 0)
    const conflict = workedOnLeave || fact?.state === 'review' || unresolvedVisitIds.length > 0
    const disposition = tombstone ? 'removed' : coveredDate ? 'covered' : pending || conflict ? 'unresolved'
      : fact?.state === 'complete' ? 'worked' : fact?.state === 'missing' ? 'possible_absence' : 'unresolved'
    if (!today.has(zone)) today.set(zone, new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date(asOf)))
    const provisional = !tombstone && (workingDate >= today.get(zone)! ||
      fact?.state === 'in_progress' || fact?.state === 'incomplete' || fact?.state === 'upcoming')
    const visibleClaims = claim && !claims.includes(claim) ? [...claims, claim] : claims
    const revision = hash([tenantId, userId, data.profile, branchId, id, workingDate, fact?.revision,
      visibleClaims, tips, provisional, related.map(v => v.revision), ...(dayState && !claim ? [dayState] : []),
      ...(tombstone ? [tombstone] : [])])
    const leave = claim ? {
      requestId: claim.requestId, version: claim.version, typeId: claim.typeId,
      paid: claim.paid, state: claim.state, dateId: claim.id
    } : null
    return {
      tenantId, userId, employeeProfileId: data.profile, branchId, workingDate, zone, id, occurrenceId,
      revision, previousRevision: known.get(id) === revision ? null : known.get(id) ?? null,
      tombstone, state: fact?.state ?? null, attendanceRevision: fact?.revision ?? null,
      start: fact?.start ?? null, end: fact?.end ?? null, scheduledUs: fact?.scheduledUs ?? null,
      scheduledMinutes: minutes(fact?.scheduledUs ?? null), workedUs: fact?.workedUs ?? null,
      workedMinutes: fact?.workedMinutes ?? null, gapsUs: fact?.gapsUs ?? null,
      lateMinutes: fact?.lateMinutes ?? null, earlyMinutes: fact?.earlyMinutes ?? null,
      complete: fact?.state === 'complete', corrected: fact?.corrected ?? false,
      visits, unresolvedVisitIds, disposition, pending, conflict, provisional,
      leave, units: coveredDate ? 1 : 0, workedOnLeave, sourceRevision, decisionId: tip?.id ?? null,
      overtimeStatus, proposedMinutes, approvedMinutes,
    } as const
  }
  const rows = facts.filter(f => f.state !== 'cancelled' || known.has(f.id)).map(f => project(f))
  for (const claim of data.claims) {
    // A newly scheduled date replaces an earlier standalone identity only for readers who saw it.
    if ((!claim.active || matched.has(claim.workingDate)) && !known.has('leave-date:' + claim.id)) continue
    rows.push(project(null, claim))
  }
  return rows.sort((a, b) => a.workingDate.localeCompare(b.workingDate) || a.branchId.localeCompare(b.branchId) ||
    (a.occurrenceId ?? '').localeCompare(b.occurrenceId ?? '') || a.id.localeCompare(b.id))
}

export function readPayrollPeriod(session: TenantSessionContext, query: PeriodQuery, previous: Reference[] = []) {
  return withTenantTransaction(session, tx =>
    readPeriodFacts(tx, session, scopeOf(session), query, 'payroll', previous), { readSnapshot: true })
}

// Both entry points own a read-only repeatable-read transaction for the whole page.
export async function readPeriodFacts(tx: TenantDb, session: TenantSessionContext, requested: BranchScope,
  query: PeriodQuery, audience: Audience, previous: Reference[] = []) {
  const { tenantId } = session.user
  const { actor, branches } = await access(tx, session, requested, audience)
  if (!branches.length) throw new AbortWrite(forbidden())
  const { cursor, ...filters } = query
  const { branchId, from, to, userId, pageSize = MAX_ATTENDANCE_PAGE_SIZE } = filters
  const ids = branches.map(b => b.id)
  if (branchId && !ids.includes(branchId)) throw new AbortWrite(hidden())
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_ATTENDANCE_PAGE_SIZE)
    throw new AbortWrite(failure('ATTENDANCE_PAGE_SIZE_LIMIT', 400))
  const binding = hash([tenantId, actor, audience, ids, from, to, userId, branchId, pageSize])
  const prior = cursor && decode(cursor, binding, 'period')
  if (cursor && !prior) throw new AbortWrite(failure('INVALID_CURSOR', 400))
  const [context] = await tx.select({
    zone: tenants.timezone,
    now: sql<string>`to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  }).from(tenants).where(eq(tenants.id, tenantId))
  const asOf = prior ? prior.asOf : context.now
  const aggregateZone = resolveTimeZone({ aggregate: true, tenantTimeZone: context.zone })
  const facts = await readHistoricalAttendanceFacts(tx, session, requested, { userId, branchId, from, to, asOf }, audience)
  const data = await evidence(tx, tenantId, branchId ? [branchId] : ids, query, facts)
  const all = data ? reconcile(tenantId, userId, facts, data, asOf, previous) : []
  const digest = hash([aggregateZone, all.map(r => [r.id, r.revision])])
  if (prior && prior.digest !== digest) throw new AbortWrite(failure('PERIOD_CHANGED', 409))
  const key = (row: typeof all[number]) => hash([row.workingDate, row.branchId, row.occurrenceId, row.id])
  const offset = prior ? all.findIndex(r => key(r) === prior.last) + 1 : 0
  if (prior && !offset) throw new AbortWrite(failure('INVALID_CURSOR', 400))
  const page = all.slice(offset, offset + pageSize)
  let nextCursor = null
  if (offset + page.length < all.length) {
    nextCursor = encode('period', binding, { asOf, digest, last: key(page[page.length - 1]) })
  }
  const current = all.filter(r => !r.tombstone && r.occurrenceId)
  const totals = {
    units: all.reduce((n, r) => n + r.units, 0),
    possibleAbsences: current.filter(r => r.disposition === 'possible_absence').length,
    approvedMinutes: current.reduce((n, r) => n + r.approvedMinutes, 0),
    workedMinutes: totalMinutes(current, 'workedMinutes'),
    scheduledMinutes: totalMinutes(current, 'scheduledMinutes'),
  }
  return {
    asOf, aggregateZone, totals, nextCursor, rows: page.filter(r => r.occurrenceId || r.leave),
    unresolved: page.filter(r => !r.occurrenceId && !r.leave)
  }
}

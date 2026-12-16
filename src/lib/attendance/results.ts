import 'server-only'
import { eq, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { resolveTimeZone } from '@/i18n/formatting'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { loadBranchScope, type BranchScope } from '@/lib/branches/scope'
import { tenants } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { hashRequest } from '@/lib/idempotency/server'
import { factsQuery, resultsQuery, type ResultsQuery } from '@/lib/validation/schemas/attendance'
import { activeProfile, eligibleEmployee, refuse, resolveActor, type Identity } from './access'
import { eligibleBranches, resultHistory, type AttendanceScopeMode } from './history'
import { failure } from './http'
import { MAX_ATTENDANCE_PAGE_SIZE } from './limits'
import { approvedCoverage } from '@/lib/leave/calendar'

type Point = { at: string; localDate: string; localTime: string; timeZone: string; offsetMinutes: number }
type Punch = Point & {
  id: string | null
  source: 'manual' | 'qr' | null
  check: 'manual' | 'checked' | 'legacy' | null
  occurredAt: string | null
  recordedAt: string | null
  correctionId: string | null
  areaVersion: number | null
}
export type Visit = { kind: 'interval' | 'visit'; id: string; start: Punch; end: Punch | null }
export type Assignment = {
  id: string; name: string; start: Point; end: Point; graceMinutes: number; policyVersion: number
  definitionId: string; definitionVersion: number; cancelledAt: string | null
}
type State = 'upcoming' | 'in_progress' | 'incomplete' | 'missing' | 'complete' | 'without_shift' | 'review' | 'cancelled'
const minute = BigInt(60000000)
const zero = BigInt(0)
const minutes = (value: bigint) => Number((value > zero ? value : zero) / minute)

function micros(iso: string) {
  const fraction = iso.match(/\.(\d+)/)?.[1] ?? ''
  return BigInt(Date.parse(iso.replace(/\.\d+/, ''))) * BigInt(1000) + BigInt(fraction.padEnd(6, '0').slice(0, 6))
}

const tag = (v: Visit) => v.kind + ':' + v.id
type Evidence = { visit: Visit; start: bigint; end: bigint; matches: string[] }

function summarize(shift: Assignment | null, allocated: Evidence[], unresolved: Evidence[], state: State) {
  const visits = allocated.map(v => v.visit)
  const firstIn = visits[0]?.start ?? null
  const lastOut = visits.at(-1)?.end ?? null
  const start = shift?.start ?? null
  const end = shift?.end ?? null
  const final = state === 'complete' || state === 'without_shift'
  const worked = final ? allocated.reduce((sum, v) => sum + v.end - v.start, zero) : null
  const grace = BigInt(shift?.graceMinutes ?? 0) * minute
  const related = [...allocated, ...unresolved]
  const corrected = related.some(({ visit }) => visit.kind === 'visit' ||
    visit.start.source === 'manual' || visit.end?.source === 'manual' || visit.start.correctionId || visit.end?.correctionId)
  const id = shift ? 'occurrence:' + shift.id : tag(visits[0])
  const revision = hashRequest('attendance.result.v1', { id, shift, state },
    related.map(({ visit, matches }) => ({ visit, matches })))
  return {
    id, occurrenceId: shift?.id ?? null, name: shift?.name ?? null, state, revision, corrected,
    workingDate: (start ?? visits[0].start).localDate, zone: (start ?? visits[0].start).timeZone,
    start, end, graceMinutes: shift?.graceMinutes ?? null, visits, firstIn, lastOut,
    unresolvedVisitIds: unresolved.map(item => tag(item.visit)),
    scheduledUs: state === 'cancelled' ? '0' : start && end ? String(micros(end.at) - micros(start.at)) : null,
    workedUs: worked?.toString() ?? null, workedMinutes: worked === null ? null : minutes(worked),
    gapsUs: worked !== null && firstIn && lastOut ? String(micros(lastOut.at) - micros(firstIn.at) - worked) : null,
    lateMinutes: final && start && firstIn ? minutes(micros(firstIn.at) - micros(start.at) - grace) : null,
    earlyMinutes: final && end && lastOut ? minutes(micros(end.at) - micros(lastOut.at) - grace) : null,
  }
}

// One tenant, employee and branch at a time. A review reference changes the
// revision of every affected assignment but never assigns the same visit twice.
export function projectResults(assignments: Assignment[], visits: Visit[], asOf: string) {
  const now = micros(asOf)
  const slots = assignments.map(shift => ({
    shift, start: micros(shift.start.at), end: micros(shift.end.at),
    allocated: [] as Evidence[], unresolved: [] as Evidence[],
  })).sort((a, b) => Number(a.start - b.start) || a.shift.id.localeCompare(b.shift.id))
  const active = slots.filter(s => !s.shift.cancelledAt)
  const evidence: Evidence[] = visits.map(visit => ({
    visit, start: micros(visit.start.at), end: visit.end ? micros(visit.end.at) : now, matches: [],
  })).sort((a, b) => Number(a.start - b.start) || tag(a.visit).localeCompare(tag(b.visit)))
  const standalone: ReturnType<typeof summarize>[] = []
  let latest: bigint | undefined
  for (const [index, item] of evidence.entries()) {
    const { visit, start, end } = item
    const matches = active.filter(s => start < s.end && (s.start < end || (start === end && s.start === start)))
    item.matches = matches.map(s => s.shift.id)
    const overlaps = (latest !== undefined && start < latest) || (index + 1 < evidence.length && evidence[index + 1].start < end)
    if (latest === undefined || end > latest) latest = end
    const unclear = matches.length > 1 || overlaps || !visit.start.id || (visit.end &&
      (end <= start || !visit.end.id || Date.parse(visit.end.localDate) - Date.parse(visit.start.localDate) > 86400000))
    if (matches.length === 1 && !unclear) {
      matches[0].allocated.push(item)
      continue
    }
    const affected = matches.length ? matches : active.filter(s => s.shift.start.localDate === visit.start.localDate)
    for (const slot of affected) slot.unresolved.push(item)
    standalone.push(summarize(null, [item], [], !visit.end ? 'incomplete' : unclear ? 'review' : 'without_shift'))
  }
  return slots.map(({ shift, allocated, unresolved, start, end }) => {
    let state: State
    if (shift.cancelledAt) state = 'cancelled'
    else if (allocated.some(e => !e.visit.end) || unresolved.some(e => !e.visit.end && e.matches.length)) state = 'incomplete'
    else if (unresolved.length) state = 'review'
    else if (now < start) state = 'upcoming'
    else if (now < end) state = 'in_progress'
    else state = allocated.length ? 'complete' : 'missing'
    return summarize(shift, allocated, unresolved, state)
  }).concat(standalone)
}

async function visibleBranches(tx: TenantDb, tenantId: string, actor: Identity, scope: BranchScope) {
  return eligibleBranches(tx, tenantId, await loadBranchScope(tx, tenantId, actor.id), scope)
}

async function facts(tx: TenantDb, tenantId: string, branchIds: string[], query: ResultsQuery, asOf: string, mode: AttendanceScopeMode = 'current') {
  const history = await resultHistory(tx, tenantId, branchIds, query, asOf, mode)
  return history.flatMap(({ assignments, visits, ...subject }) =>
    projectResults(assignments, visits, asOf)
      .filter(row => query.from <= row.workingDate && row.workingDate <= query.to)
      .map(row => ({ ...row, ...subject, tenantId })))
    .sort((a, b) => a.workingDate.localeCompare(b.workingDate) || a.branchId.localeCompare(b.branchId) ||
      a.userId.localeCompare(b.userId) || a.id.localeCompare(b.id))
}

// Recorded work follows the occurrence after a transfer. Live employment,
// membership, branch enablement and the caller's scope still apply.
type AssignmentScope = Exclude<AttendanceScopeMode, 'historical'>

// 013 supplies its own verified leave/payroll scope and transaction. Never
// substitute the subject for the caller or infer report permission here.
export async function readAttendanceFacts(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  input: BatchInput & { userId: string }, assignment: AssignmentScope = 'current') {
  const query = factsQuery.parse(input)
  const { tenantId } = session.user
  const actor = await resolveActor(tx, session)
  if (!actor || !await eligibleEmployee(tx, tenantId, query.userId)) throw new Error('ATTENDANCE_INELIGIBLE')
  const branches = await visibleBranches(tx, tenantId, actor, scope)
  return facts(tx, tenantId, branches.filter(b => !query.branchId || b.id === query.branchId).map(b => b.id), query, query.asOf, assignment)
}

type BatchInput = { from: string; to: string; userId?: string; branchId?: string; asOf: string }

export async function readAttendanceFactsBatch(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  input: BatchInput, assignment: AssignmentScope = 'current') {
  const { asOf, ...filters } = input
  const query = resultsQuery.parse(filters)
  if (!Number.isFinite(Date.parse(asOf))) throw Error('INVALID_AS_OF')
  const { tenantId } = session.user
  const actor = await resolveActor(tx, session)
  if (!actor) throw Error('ATTENDANCE_INELIGIBLE')
  const branches = await visibleBranches(tx, tenantId, actor, scope)
  return facts(tx, tenantId, branches.filter(b => !query.branchId || b.id === query.branchId).map(b => b.id), query, asOf, assignment)
}

export async function historicalAccess(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  audience: 'review' | 'payroll') {
  const { tenantId } = session.user
  const actor = await resolveActor(tx, session)
  if (!actor || (await requireFreshPermission(tx, {
    permission: audience === 'review' ? 'approveLeaveOvertime' : 'processPayroll',
    userId: actor.id, accountId: actor.accountId,
  })).kind !== 'granted') throw Error('ATTENDANCE_FORBIDDEN')
  const fresh = await loadBranchScope(tx, tenantId, actor.id)
  const branches = await eligibleBranches(tx, tenantId, fresh, scope, true)
  return { actor, branches }
}

export async function readHistoricalAttendanceFacts(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  input: BatchInput & { userId: string }, audience: 'review' | 'payroll') {
  const query = factsQuery.parse(input)
  const { tenantId } = session.user
  const { branches } = await historicalAccess(tx, session, scope, audience)
  return facts(tx, tenantId, branches.filter(b => !query.branchId || b.id === query.branchId).map(b => b.id), query, query.asOf, 'historical')
}

export async function readResults(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  query: ResultsQuery, personal: boolean) {
  const { tenantId } = session.user
  const actor = await resolveActor(tx, session)
  const denied = () => failure(refuse('ATTENDANCE_FORBIDDEN', 403))
  if (!actor) return denied()
  if (personal) {
    if (!await activeProfile(tx, tenantId, actor.id)) return denied()
  } else {
    const right = await requireFreshPermission(tx, { permission: 'manageEmployees', userId: actor.id, accountId: actor.accountId })
    if (right.kind !== 'granted') return denied()
  }
  const branches = await visibleBranches(tx, tenantId, actor, scope)
  const { cursor, ...filters } = query
  const pageSize = query.pageSize ?? MAX_ATTENDANCE_PAGE_SIZE
  const allowed = branches.filter(b => !query.branchId || query.branchId === b.id)
  if (query.branchId && !allowed.length) return failure(refuse('BRANCH_UNAVAILABLE', 404))
  const [context] = await tx.select({ zone: tenants.timezone,
    asOf: sql<string>`to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  }).from(tenants).where(eq(tenants.id, tenantId))
  const rows = (await facts(tx, tenantId, allowed.map(b => b.id),
    { ...filters, userId: personal ? actor.id : filters.userId }, context.asOf)).filter(r => r.state !== 'cancelled')
  const encode = (row: typeof rows[number]) => hashRequest('attendance.results.page.v1',
    { tenantId, actor, filters, personal }, [row.workingDate, row.branchId, row.userId, row.id])
  const offset = cursor ? rows.findIndex(r => encode(r) === cursor) + 1 : 0
  if (cursor && !offset) return failure(refuse('INVALID_CURSOR', 400))
  const page = rows.slice(offset, offset + pageSize)
  const coverage = await approvedCoverage(tx, tenantId, page)
  const overlay = new Set(coverage.map(row => [row.userId, row.branchId, row.workingDate].join('/')))
  const employees = new Map(rows.map(r => [r.userId, r.employeeName]))
  return NextResponse.json({
    aggregateZone: resolveTimeZone({ aggregate: true, tenantTimeZone: context.zone }), asOf: context.asOf,
    nextCursor: rows.length > offset + pageSize ? encode(page[pageSize - 1]) : null,
    branches, ...(!personal && { employees: Array.from(employees, ([id, fullName]) => ({ id, fullName })) }),
    rows: page.map(({ userId, employeeName, employeeProfileId: _profile, tenantId: _company, ...row }) => {
      const leaveCovered = overlay.has([userId, row.branchId, row.workingDate].join('/'))
      return { ...row, leaveCovered, workedOnLeave: leaveCovered && (row.visits.length > 0 || row.unresolvedVisitIds.length > 0),
        branch: allowed.find(b => b.id === row.branchId), ...(!personal && { userId, employeeName }) }
    }),
  })
}

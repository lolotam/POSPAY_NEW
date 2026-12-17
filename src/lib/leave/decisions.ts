import { NextResponse } from 'next/server'
import { and, eq, gte, inArray, isNull, lte, ne, sql, type SQL } from 'drizzle-orm'
import { covers, resolveActor } from '@/lib/attendance/access'
import { eligibleBranches } from '@/lib/attendance/history'
import { approvedLeaveClashesWithBooking } from '@/lib/appointments/booking/calendar'
import type { readAttendanceFacts } from '@/lib/attendance/results'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { loadBranchScope, type BranchScope } from '@/lib/branches/scope'
import { idempotencyKeys, leaveRequests as requests, leaveDates as dates, leaveEvents, leaveMovements, users } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { AbortWrite, hashRequest } from '@/lib/idempotency/server'
import type { Decision, QueueQuery } from '@/lib/validation/schemas/leave'
import { leaveAccess, prepareDatedChange } from './access'
import { movementPlan } from './allowances'
import { calendarDays, coverageRanges, rangeOf, rosterEvidence } from './calendar'
import { failure, paginate } from './http'
import { publishDecision } from './notices'
import {
  allowanceKeys, forbidden, hidden, insufficient, matchRequest, quantities, releaseClaims, stale,
  years, type LeaveRow
} from './requests'

export async function approverBranches(tx: TenantDb, session: TenantSessionContext, scope: BranchScope) {
  const actor = await resolveActor(tx, session)
  if (!actor) return null
  const right = await requireFreshPermission(tx, { permission: 'approveLeaveOvertime', userId: actor.id, accountId: actor.accountId })
  if (right.kind === 'refused') {
    if (right.code === 'PERMISSION_UNREADABLE') throw Error(right.code)
    return null
  }
  const { tenantId } = session.user
  const branches = await eligibleBranches(tx, tenantId, await loadBranchScope(tx, tenantId, actor.id), scope)
  return branches.length ? { actor, branches } : null
}

async function claims(tx: TenantDb, row: LeaveRow) {
  return tx.select({ day: dates.day, occurrenceId: dates.occurrenceId, bindingRevision: dates.bindingRevision, active: dates.active })
    .from(dates).where(and(eq(dates.tenantId, row.tenantId), eq(dates.requestId, row.id))).orderBy(dates.day)
}

async function rebind(tx: TenantDb, tenantId: string, id: string, original: Awaited<ReturnType<typeof claims>>,
  roster: Awaited<ReturnType<typeof rosterEvidence>>) {
  for (const [index, binding] of roster.dates.entries()) {
    if (original[index].bindingRevision === binding.bindingRevision && original[index].occurrenceId === binding.occurrenceId) continue
    const changed = await tx.update(dates).set({ occurrenceId: binding.occurrenceId, bindingRevision: binding.bindingRevision })
      .where(and(eq(dates.tenantId, tenantId), eq(dates.requestId, id), eq(dates.day, binding.day), eq(dates.active, true)))
      .returning({ id: dates.id })
    if (changed.length !== 1) throw new AbortWrite(stale())
  }
}

async function project(tx: TenantDb, row: LeaveRow, decisionBranchId: string, employeeName: string, detail: boolean) {
  const { tenantId, id, userId, state, version, typeId, typeName, paid, startDate, endDate } = row
  const base = { id, userId, employeeName, decisionBranchId, state, version, typeId, typeName, paid, startDate, endDate }
  if (state === 'pending') {
    const slices = (await quantities(tx, row)).map(({ year, days, available, projected }) => ({ year, days, available, projected }))
    const { conflict } = await rosterEvidence(tx, row, [], id)
    return {
      ...base, slices, conflict, ...(detail && { dates: calendarDays(startDate, endDate) }),
      ...(decisionBranchId === row.branchId && { requestReason: row.requestReason })
    }
  }
  const events = await tx.select({
    state: leaveEvents.state, reason: leaveEvents.reason, recordedAt: leaveEvents.recordedAt,
    version: leaveEvents.requestVersion, actorId: leaveEvents.actorId
  }).from(leaveEvents)
    .where(and(eq(leaveEvents.tenantId, tenantId), eq(leaveEvents.requestId, id))).orderBy(leaveEvents.requestVersion)
  return {
    ...base, slices: years(row), requestReason: row.requestReason, reason: events.find(event => event.version === version)?.reason,
    ...(detail && { dates: await claims(tx, row), events })
  }
}

function candidates(tx: TenantDb, tenantId: string) {
  return tx.select({ row: requests, employeeName: users.fullName }).from(requests).innerJoin(users,
    and(eq(users.tenantId, tenantId), eq(users.id, requests.userId)))
}

export async function requestQueue(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, query: QueueQuery) {
  const authority = await approverBranches(tx, session, scope)
  if (!authority) return forbidden()
  const { tenantId } = session.user
  // Resolve each subject across all enabled assignments before intersecting with
  // the approver. A scoped manager cannot turn an ambiguous transfer into a match.
  const enabled = await eligibleBranches(tx, tenantId, { mode: 'company' })
  const destinations = await queueDestinations(tx, tenantId, query, enabled.map(b => b.id), authority.actor.id)
  const visible = new Set(authority.branches.map(b => b.id))
  const allowed = []
  for (const { row, employeeName, assigned } of destinations) {
    const branch = routedBranch(row, assigned)
    if (!branch || !visible.has(branch) || (query.branchId && branch !== query.branchId)) continue
    allowed.push({ id: row.id, row, employeeName, branch })
  }
  const page = paginate(allowed, tenantId, authority.actor.id, 'leave.queue', query)
  if (!page) return failure('INVALID_CURSOR', 400)
  const items = []
  for (const item of page.items) items.push(await project(tx, item.row, item.branch, item.employeeName, false))
  return NextResponse.json({ requests: items, branches: authority.branches, total: page.total, nextCursor: page.nextCursor })
}

export async function requestDetail(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, id: string) {
  if (!await approverBranches(tx, session, scope)) return forbidden()
  const [match] = await candidates(tx, session.user.tenantId).where(matchRequest(session.user.tenantId, id))
  if (!match) return hidden()
  const { row, employeeName } = match
  const access = await leaveAccess(tx, session, { kind: row.state === 'pending' ? 'pending' : 'decision', userId: row.userId, branchId: row.branchId })
  if (!access || !covers(scope, access.decisionBranchId)) return hidden()
  return NextResponse.json(await project(tx, row, access.decisionBranchId, employeeName, true))
}

export async function decideLeave(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, id: string, input: Decision, key: string) {
  if (!await approverBranches(tx, session, scope)) return forbidden()
  const { tenantId } = session.user
  const where = matchRequest(tenantId, id)
  const [row] = await tx.select().from(requests).where(where)
  if (!row) return hidden()
  const { userId, branchId, typeId } = row
  const { action, expectedVersion } = input
  const operation = 'leave.decision.v1'
  const resources = { requestId: id }
  const originalTarget = { kind: 'decision' as const, userId, branchId }
  const originalAccess = async () => covers(scope, branchId) ? leaveAccess(tx, session, originalTarget) : null
  let target = action === 'cancel' ? originalTarget : { kind: 'pending' as const, userId, branchId }
  const initial = await leaveAccess(tx, session, target)
  let access = initial && covers(scope, initial.decisionBranchId) ? initial : null
  if (action !== 'cancel' && row.state !== 'pending') {
    // Origin receipts retain decision access. Transfer receipts follow the live pending route.
    const origin = await originalAccess()
    const actor = (access ?? origin)?.actor
    const replayBranches = [access?.decisionBranchId, origin?.decisionBranchId].filter(id => id !== undefined)
    const [receipt] = actor
      ? await tx.select({
        requestHash: idempotencyKeys.requestHash, status: idempotencyKeys.status, branchId: idempotencyKeys.branchId,
      }).from(idempotencyKeys).where(and(
        eq(idempotencyKeys.tenantId, tenantId), eq(idempotencyKeys.scope, operation), eq(idempotencyKeys.key, key),
        eq(idempotencyKeys.resourceId, id),
        inArray(idempotencyKeys.branchId, replayBranches), eq(idempotencyKeys.userId, actor.id),
        actor.membershipId === null ? isNull(idempotencyKeys.membershipId) :
          eq(idempotencyKeys.membershipId, actor.membershipId),
      )).limit(1) : []
    if (receipt) {
      if (receipt.requestHash !== hashRequest(operation, { ...resources, userId, branchId }, input))
        return failure('IDEMPOTENCY_CONFLICT', 422)
      if (receipt.status === 'in_progress') return failure('REQUEST_IN_PROGRESS', 503)
    }
    if (receipt?.status === 'done' && receipt.branchId === branchId && origin) {
      target = originalTarget
      access = origin
    } else if (receipt?.status !== 'done') {
      if (!origin) return hidden()
      if (!access) return stale()
    }
  }
  if (!access) return hidden()
  const { actor: approver, decisionBranchId: replayBranchId } = access
  const required = action === 'cancel' ? 'approved' : 'pending'
  const state = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'cancelled'
  const version = expectedVersion + 1
  let facts: Awaited<ReturnType<typeof readAttendanceFacts>> = []
  let original: Awaited<ReturnType<typeof claims>> = []
  let roster: Awaited<ReturnType<typeof rosterEvidence>> | undefined
  const result = await prepareDatedChange(tx, session, target, {
    key, operation, resources, intent: input,
    authorizeReplay: async stored => stored.resourceId === id && stored.branchId === replayBranchId ? null : forbidden(),
    write: async ({ actor, decisionBranchId }, now, audit) => {
      if (!covers(scope, decisionBranchId)) return hidden()
      const recordedAt = new Date(now)
      const movements = []
      if (action === 'approve') {
        if (!roster) throw Error('MISSING_EVIDENCE')
        if (roster.conflict) return failure(roster.conflict, 409)
        const refusal = insufficient(await quantities(tx, row))
        if (refusal) return refusal
        const bound = new Map(roster.occurrences.map(occurrence => [occurrence.id, occurrence]))
        const proposed = roster.dates.map(({ day, occurrenceId }) => {
          const occurrence = occurrenceId ? bound.get(occurrenceId) : undefined
          return { day, timeZone: row.timeZone, boundStart: occurrence?.startsAt ?? null, boundEnd: occurrence?.endsAt ?? null }
        })
        if (await approvedLeaveClashesWithBooking(tx, tenantId, userId, proposed)) return failure('BOOKING_DEPENDENCY', 409)
      }
      if (action !== 'reject') {
        const kind = action === 'approve' ? 'debit' : 'credit'
        for (const { year, days } of years(row)) {
          const plan = await movementPlan(tx, tenantId, { userId, typeId, year }, id, kind === 'debit' ? { kind, days } : { kind })
          if (!plan || Math.abs(plan.deltaDays) !== days) return stale()
          const [movement] = await tx.insert(leaveMovements).values({
            tenantId, userId, typeId, actorId: actor.id, kind, recordedAt,
            requestId: id, calendarYear: year, deltaDays: plan.deltaDays, allowanceId: plan.allowanceId
          }).returning({ id: leaveMovements.id })
          movements.push({ ...plan, movementId: movement.id, ...(kind === 'credit' && { daysReturned: plan.deltaDays }) })
        }
      }
      const [updated] = await tx.update(requests).set({ version, state }).where(and(where, eq(requests.state, required),
        eq(requests.version, expectedVersion))).returning()
      if (!updated) return stale()
      if (action === 'approve' && roster) await rebind(tx, tenantId, id, original, roster)
      if (action !== 'approve') await releaseClaims(tx, row)
      const [event] = await tx.insert(leaveEvents).values({
        tenantId, userId, branchId, requestId: id, actorId: actor.id,
        recordedAt, state, requestVersion: version, reason: action === 'approve' ? null : input.reason
      }).returning({ id: leaveEvents.id })
      await publishDecision(tx, tenantId, userId, event.id, scope, decisionBranchId)
      await audit({
        action: 'update', entityType: 'leave_request', entityId: id, createdAt: recordedAt,
        metadata: {
          userId, branchId, decisionBranchId, typeId, paid: row.paid, previousState: required, state, version, eventId: event.id,
          quantity: original.length, movements, previousBindings: original, bindings: action === 'approve' ? roster?.dates : original
        }
      })
      return NextResponse.json({ id, state, version, quantities: movements.map(m => ({ year: m.calendarYear, deltaDays: m.deltaDays })) })
    },
  }, async read => {
    if (action !== 'reject') {
      const clock = await tx.execute<{ now: string }>(sql`select clock_timestamp()::text as now`)
      facts = await read(rangeOf(row), new Date(clock.rows[0].now).toISOString())
    }
    return {
      grantUsers: [approver.id], types: [typeId], requests: [id], claimRequests: [id],
      allowances: action === 'reject' ? [] : allowanceKeys(row)
    }
  }, async () => {
    const [current] = await tx.select().from(requests).where(where)
    if (action !== 'cancel' && current && current.state !== 'pending' && !await originalAccess()) {
      throw new AbortWrite(hidden())
    }
    if (current?.state !== required || current.version !== expectedVersion) throw new AbortWrite(stale())
    original = await claims(tx, row)
    const days = calendarDays(row.startDate, row.endDate)
    if (days.length !== original.length || original.some((d, i) => !d.active || d.day !== days[i])) throw new AbortWrite(stale())
    if (action === 'reject') return []
    roster = await rosterEvidence(tx, row, original.flatMap(d => d.occurrenceId ? [d.occurrenceId] : []), id)
    return coverageRanges(tx, row, roster, facts)
  }, action)
  if (result) return result
  return await approverBranches(tx, session, scope) ? hidden() : forbidden()
}

function routedBranch(row: LeaveRow, assigned: string[]) {
  if (row.state !== 'pending' || assigned.includes(row.branchId)) return row.branchId
  return assigned.length === 1 ? assigned[0] : null
}

export async function pendingLeaveCount(tx: TenantDb, tenantId: string, range: Pick<QueueQuery, 'from' | 'to'>) {
  const enabled = await eligibleBranches(tx, tenantId, { mode: 'company' })
  const destinations = await queueDestinations(tx, tenantId, { ...range, state: 'pending' }, enabled.map(b => b.id), undefined,
    sql`NOT EXISTS (
      SELECT 1 FROM salary_slips s
      JOIN payroll_runs r ON r.tenant_id=s.tenant_id AND r.id=s.payroll_run_id
      WHERE s.tenant_id=${tenantId} AND s.user_id=${requests.userId} AND r.status IN ('processing','completed')
        AND (r.payroll_year*100+r.payroll_month BETWEEN to_char(${requests.startDate},'YYYYMM')::int
          AND to_char(${requests.endDate},'YYYYMM')::int
          OR EXISTS (
            SELECT 1 FROM attendance_occurrences o
            WHERE o.tenant_id=${tenantId} AND o.user_id=${requests.userId} AND o.branch_id=${requests.branchId}
              AND o.cancelled_at IS NULL AND o.working_date BETWEEN ${requests.startDate} AND ${requests.endDate}
              AND r.payroll_year*100+r.payroll_month=to_char(o.end_date,'YYYYMM')::int
          ))
    )`)
  return destinations.filter(({ row, assigned }) => routedBranch(row, assigned)).length
}

// Mirror eligibleEmployee and loadBranchScope in one set query. EXISTS keeps
// overlapping activity and branch grants from duplicating queue entries.
function queueDestinations(tx: TenantDb, tenantId: string, query: Pick<QueueQuery, 'from' | 'to' | 'state' | 'userId'>,
  enabled: string[], actorId?: string, extra?: SQL) {
  const assigned = sql<string[]>`ARRAY(
    SELECT b.id FROM branches b
    WHERE b.tenant_id=${tenantId} AND b.id=ANY(${sql.param(enabled)}::uuid[])
      AND (${users.role}='owner' OR ${users.accessMode}='company' OR EXISTS (
        SELECT 1 FROM user_scopes s WHERE s.tenant_id=${tenantId} AND s.user_id=${users.id}
          AND (s.branch_id=b.id OR s.activity_id=b.activity_id)))
  )`
  return tx.select({ row: requests, employeeName: users.fullName, assigned }).from(users)
    .innerJoin(requests, and(eq(requests.tenantId, tenantId), eq(requests.userId, users.id)))
    .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true), actorId ? ne(users.id, actorId) : undefined,
      sql`EXISTS (SELECT 1 FROM employee_profiles p WHERE p.tenant_id=${tenantId}
        AND p.user_id=${users.id} AND p.employment_status='active')`,
      sql`(${users.accountId} IS NULL OR (
        (SELECT count(*) FROM users l WHERE l.tenant_id=${tenantId} AND l.account_id=${users.accountId})=1
        AND (SELECT count(*)=1 AND bool_and(m.is_active) FROM account_tenants m
          WHERE m.tenant_id=${tenantId} AND m.account_id=${users.accountId})))`,
      lte(requests.startDate, query.to), gte(requests.endDate, query.from),
      query.userId ? eq(requests.userId, query.userId) : undefined,
      query.state ? eq(requests.state, query.state) : undefined, extra))
    .orderBy(requests.startDate, requests.id)
}

import { NextResponse } from 'next/server'
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm'
import { covers, resolveActor } from '@/lib/attendance/access'
import type { readAttendanceFacts } from '@/lib/attendance/results'
import type { BranchScope } from '@/lib/branches/scope'
import { leaveDates as dates, leaveEvents, leaveRequests as requests, leaveTypes, leaveMovements } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { AbortWrite, hashRequest } from '@/lib/idempotency/server'
import type { BalanceQuery, PersonalQuery, Preview, Submit } from '@/lib/validation/schemas/leave'
import { leaveAccess, personalBranches, prepareDatedChange } from './access'
import { balance, yearSlices } from './allowances'
import { branchCalendar, calendarDays, coverageRanges, rangeOf, rosterEvidence, type Coverage } from './calendar'
import { failure, paginate } from './http'
import { findLeaveType } from './types'

export const hidden = () => failure('LEAVE_UNAVAILABLE', 404)
export const forbidden = () => failure('LEAVE_FORBIDDEN', 403)
export const stale = () => failure('REQUEST_STALE', 409)
export const matchRequest = (tenantId: string, id: string) => and(eq(requests.tenantId, tenantId), eq(requests.id, id))
export type LeaveRow = typeof requests.$inferSelect
export const years = (c: Pick<Coverage, 'startDate' | 'endDate'>) => yearSlices(calendarDays(c.startDate, c.endDate))
export const allowanceKeys = (c: Coverage & { typeId: string }) => years(c).map(({ year }) => ({ year, userId: c.userId, typeId: c.typeId }))

export async function quantities(tx: TenantDb, c: Coverage & { typeId: string }) {
  const result = []
  for (const { year, days } of years(c)) {
    const { available, pending, revision } = await balance(tx, c.tenantId, { userId: c.userId, typeId: c.typeId, year })
    result.push({ year, days, available, pending, revision, projected: available === null ? null : available - days })
  }
  return result
}
export function insufficient(slices: Awaited<ReturnType<typeof quantities>>) {
  const code = slices.some(s => s.available === null) ? 'BALANCE_UNSET' :
    slices.some(s => s.projected !== null && s.projected < 0) ? 'INSUFFICIENT_DAYS' : null
  return code ? NextResponse.json({ code, slices: slices.map(({ year, days, available }) => ({ year, days, available })) }, { status: 409 }) : null
}

async function personal(tx: TenantDb, session: TenantSessionContext, scope: BranchScope) {
  const actor = await resolveActor(tx, session)
  const branches = (await personalBranches(tx, session)).filter(b => covers(scope, b.id))
  return actor && branches.length ? { userId: actor.id, tenantId: session.user.tenantId, branches } : null
}
export async function myRequests(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, query: PersonalQuery) {
  const actor = await personal(tx, session, scope)
  if (!actor) return forbidden()
  const { tenantId, userId, branches } = actor
  const ids = branches.map(b => b.id)
  if (query.branchId && !ids.includes(query.branchId)) return hidden()
  const rows = await tx.select().from(requests).where(and(eq(requests.tenantId, tenantId), eq(requests.userId, userId),
    inArray(requests.branchId, query.branchId ? [query.branchId] : ids), lte(requests.startDate, query.to), gte(requests.endDate, query.from)))
    .orderBy(requests.startDate, requests.id)
  const page = paginate(rows, tenantId, userId, 'my.leave', query)
  if (!page) return failure('INVALID_CURSOR', 400)
  const events = page.items.length ? await tx.select().from(leaveEvents).where(and(eq(leaveEvents.tenantId, tenantId),
    eq(leaveEvents.userId, userId), inArray(leaveEvents.requestId, page.items.map(r => r.id)))) : []
  const types = await tx.select({ id: leaveTypes.id, name: leaveTypes.name, paid: leaveTypes.paid }).from(leaveTypes)
    .where(and(eq(leaveTypes.tenantId, tenantId), eq(leaveTypes.retired, false))).orderBy(leaveTypes.name)
  return NextResponse.json({
    branches, types, total: page.total, nextCursor: page.nextCursor,
    requests: page.items.map(({ tenantId: _tenant, userId: _user, ...row }) => ({
      ...row, slices: years(row),
      reason: events.find(e => e.requestId === row.id && e.requestVersion === row.version)?.reason, canWithdraw: row.state === 'pending'
    }))
  })
}

export async function myBalances(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, query: BalanceQuery) {
  const actor = await personal(tx, session, scope)
  if (!actor) return forbidden()
  const { tenantId, userId } = actor
  const types = await tx.select({ id: leaveTypes.id, name: leaveTypes.name, paid: leaveTypes.paid, retired: leaveTypes.retired })
    .from(leaveTypes).where(and(eq(leaveTypes.tenantId, tenantId), query.typeId ? eq(leaveTypes.id, query.typeId) : undefined))
    .orderBy(leaveTypes.name, leaveTypes.id)
  if (query.typeId && !types.length) return hidden()
  const page = paginate(types, tenantId, userId, 'my.leave.balances', query)
  if (!page) return failure('INVALID_CURSOR', 400)
  const balances = []
  for (const type of page.items) {
    const key = { userId, typeId: type.id, year: query.year }
    const summary = await balance(tx, tenantId, key)
    const m = leaveMovements
    const history = summary.id ? await tx.select({
      id: m.id, kind: m.kind, deltaDays: m.deltaDays, recordedAt: m.recordedAt,
      calendarYear: m.calendarYear, reason: m.reason
    }).from(m).where(and(eq(m.tenantId, tenantId),
      eq(m.userId, userId), eq(m.allowanceId, summary.id))).orderBy(m.recordedAt, m.id) : []
    balances.push({ type, year: query.year, ...summary, history })
  }
  return NextResponse.json({ balances, nextCursor: page.nextCursor })
}

async function projection(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, input: Preview, now?: string) {
  const actor = await personal(tx, session, scope)
  if (!actor) return forbidden()
  const { tenantId, userId, branches } = actor
  const { branchId, typeId } = input
  if (!branches.some(b => b.id === branchId) || !await leaveAccess(tx, session, { kind: 'personal', userId, branchId })) return hidden()
  const type = await findLeaveType(tx, tenantId, typeId)
  if (!type) return hidden()
  const c = { ...input, userId, tenantId }
  const calendar = await branchCalendar(tx, tenantId, branchId, now)
  if (now && input.startDate < calendar.earliest) return failure('DATE_LIMIT', 409)
  const roster = await rosterEvidence(tx, c)
  if (roster.conflict) return failure(roster.conflict, 409)
  const slices = await quantities(tx, c)
  const previewRevision = hashRequest('leave.preview.v1', { tenantId, userId, branches: branches.map(b => b.id) },
    { input, calendar, type, slices, dates: roster.dates })
  return { previewRevision, slices, dates: roster.dates, type, ...calendar }
}

export async function previewLeave(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, input: Preview) {
  const result = await projection(tx, session, scope, input)
  return result instanceof NextResponse ? result : NextResponse.json(result)
}

export async function submitLeave(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, body: Submit, key: string) {
  const actor = await resolveActor(tx, session)
  if (!actor) return forbidden()
  const { previewRevision, ...input } = body
  const { branchId, typeId, startDate, endDate } = input
  const { tenantId } = session.user
  if (!covers(scope, branchId)) return hidden()
  const userId = actor.id
  const c = { tenantId, userId, branchId, typeId, startDate, endDate }
  let facts: Awaited<ReturnType<typeof readAttendanceFacts>> = []
  return await prepareDatedChange(tx, session, { kind: 'personal', userId, branchId }, {
    operation: 'leave.submit.v1', key, intent: body, resources: { typeId },
    authorizeReplay: async stored => {
      const [row] = await tx.select().from(requests).where(matchRequest(tenantId, stored.resourceId!))
      return row?.userId === userId && row.branchId === branchId && row.typeId === typeId ? null : forbidden()
    },
    write: async (_, now, audit) => {
      const result = await projection(tx, session, scope, input, now)
      if (result instanceof NextResponse) return result
      const failureResponse = insufficient(result.slices)
      if (failureResponse) return failureResponse
      if (result.previewRevision !== previewRevision) return failure('ROSTER_CHANGED', 409)
      const recordedAt = new Date(now)
      const state = 'pending', version = 1
      const [row] = await tx.insert(requests).values({
        ...c, requestReason: input.reason, typeName: result.type.name,
        paid: result.type.paid, timeZone: result.timeZone, submittedAt: recordedAt, state, version
      }).returning()
      const identity = { tenantId, userId, branchId, requestId: row.id }
      const claims = await tx.insert(dates).values(result.dates.map(day => ({ ...identity, ...day, active: true })))
        .onConflictDoNothing().returning({ id: dates.id })
      if (claims.length !== result.dates.length) return failure('DATE_CONFLICT', 409)
      await tx.insert(leaveEvents).values({ ...identity, state, actorId: userId, requestVersion: version, recordedAt })
      await audit({
        action: 'create', entityType: 'leave_request', entityId: row.id, createdAt: recordedAt,
        metadata: { userId, branchId, typeId, state, version, quantity: claims.length, bindings: result.dates }
      })
      return NextResponse.json({ id: row.id, state, version })
    },
  }, async read => {
    const clock = await tx.execute<{ now: string }>(sql`select clock_timestamp()::text as now`)
    facts = await read(rangeOf(c), new Date(clock.rows[0].now).toISOString())
    return { types: [typeId], allowances: allowanceKeys(c) }
  }, async () => coverageRanges(tx, c, await rosterEvidence(tx, c), facts), 'submit') ?? hidden()
}

export async function releaseClaims(tx: TenantDb, row: LeaveRow) {
  const released = await tx.update(dates).set({ active: false }).where(and(eq(dates.tenantId, row.tenantId),
    eq(dates.requestId, row.id), eq(dates.active, true))).returning({ day: dates.day })
  const days = calendarDays(row.startDate, row.endDate)
  if (released.length !== days.length || released.some(r => !days.includes(r.day))) throw new AbortWrite(stale())
}

export async function withdrawLeave(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, id: string,
  input: { expectedVersion: number }, key: string) {
  const { tenantId } = session.user
  const [row] = await tx.select().from(requests).where(matchRequest(tenantId, id))
  if (!row || !covers(scope, row.branchId)) return hidden()
  const { userId, branchId } = row
  return await prepareDatedChange(tx, session, { kind: 'personal', userId, branchId }, {
    key, operation: 'leave.withdraw.v1', resources: { requestId: id }, intent: input,
    authorizeReplay: async stored => stored.resourceId === id ? null : forbidden(),
    write: async (_, now, audit) => {
      const state = 'withdrawn', version = 2, recordedAt = new Date(now)
      const [saved] = await tx.update(requests).set({ state, version }).where(and(matchRequest(tenantId, id),
        eq(requests.state, 'pending'), eq(requests.version, input.expectedVersion))).returning()
      if (!saved) return stale()
      await releaseClaims(tx, row)
      await tx.insert(leaveEvents).values({ tenantId, userId, branchId, requestId: id, actorId: userId, state, requestVersion: version, recordedAt })
      await audit({
        action: 'update', entityType: 'leave_request', entityId: id, createdAt: recordedAt,
        metadata: { userId, branchId, previousState: 'pending', state, version, quantity: calendarDays(row.startDate, row.endDate).length }
      })
      return NextResponse.json({ id, state, version })
    },
  }, async () => ({ requests: [id], claimRequests: [id] }), async () => [], 'withdraw') ?? hidden()
}

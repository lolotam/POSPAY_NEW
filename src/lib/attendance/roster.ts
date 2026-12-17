import { NextResponse } from 'next/server'
import { and, between, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm'
import { loadBranchScope, requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { checkStaffAllowedInBranch, loadBranchStaff } from '@/lib/branches/staff'
import { accountTenants, attendanceOccurrences as occurrences, attendancePolicies as policies,
  attendanceShiftDefinitions as definitions, employeeProfiles, idempotencyKeys, users } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { hashRequest, runIdempotentWrite } from '@/lib/idempotency/server'
import { logActivityTx } from '@/lib/utils/activity-log'
import type { RosterIntent, RosterQuery, ShiftChange } from '@/lib/validation/schemas/attendance'
import { activeProfile, authorizeControl, covers, eligibleEmployee, refuse, resolveActor, type Identity } from './access'
import { eligibleBranches } from './history'
import { failure } from './http'
import { MAX_ATTENDANCE_PAGE_SIZE } from './limits'
import { lockAttendancePeriods, periodsProtected } from './period-protection'
import { approvedCoverage } from '@/lib/leave/calendar'
import { rosterClashesWithBooking } from '@/lib/appointments/booking/calendar'
import { expandDates, resolveShift, ShiftTimeError, type OffsetChoice } from './roster-time'

type Occurrence = typeof occurrences.$inferSelect
type Definition = typeof definitions.$inferSelect
type Candidate = Omit<Occurrence, 'tenantId' | 'id' | 'publishedAt' | 'publishedBy' | 'cancelledBy' | 'cancelledAt'>
const denied = () => failure(refuse('ATTENDANCE_FORBIDDEN', 403))
const missing = () => failure(refuse('EMPLOYEE_UNAVAILABLE', 404))
const stale = () => failure(refuse('STALE_PREVIEW', 409))
const invalidCursor = () => failure(refuse('INVALID_CURSOR', 400))

// Match eligibleEmployee for a whole picker or batch without one permission query per row.
export async function eligibleIds(tx: TenantDb, tenantId: string, ids: string[]) {
  if (!ids.length) return new Set<string>()
  if (ids.length === 1) return new Set(await eligibleEmployee(tx, tenantId, ids[0]) ? ids : [])
  const rows = await tx.select({ id: users.id }).from(users)
    .innerJoin(employeeProfiles, and(eq(employeeProfiles.tenantId, tenantId), eq(employeeProfiles.userId, users.id),
      eq(employeeProfiles.employmentStatus, 'active')))
    .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true), inArray(users.id, ids),
      sql`(${users.accountId} IS NULL OR (
        (SELECT count(*) FROM ${users} linked WHERE linked.tenant_id = ${tenantId}
          AND linked.account_id = ${users.accountId}) = 1
        AND (SELECT count(*) = 1 AND bool_and(m.is_active) FROM ${accountTenants} m
          WHERE m.tenant_id = ${tenantId} AND m.account_id = ${users.accountId})
      ))`))
  return new Set(rows.map(row => row.id))
}

async function subjectsAllowed(tx: TenantDb, tenantId: string, branchId: string, ids: string[]) {
  return (await checkStaffAllowedInBranch(tx, tenantId, branchId, ids)).ok &&
    (await eligibleIds(tx, tenantId, ids)).size === ids.length
}

function pagination(tenantId: string, actor: Identity, query: { cursor?: string; pageSize?: number }, kind: string) {
  const { cursor, ...filters } = query
  const pageSize = query.pageSize ?? MAX_ATTENDANCE_PAGE_SIZE
  const encode = (id: string) => Buffer.from(id + hashRequest(kind, { tenantId, actor, filters }, id)).toString('base64url')
  const id = cursor && Buffer.from(cursor, 'base64url').toString().slice(0, 36)
  return { id, pageSize, valid: !cursor || (!!id && /^[a-f0-9-]{36}$/.test(id) && encode(id) === cursor),
    next: (rows: { id: string }[]) => rows.length > pageSize ? encode(rows[pageSize - 1].id) : null }
}

function clocks(row: Pick<Definition, 'startTime' | 'endTime'>) {
  return { startTime: row.startTime.slice(0, 5), endTime: row.endTime.slice(0, 5) }
}

function snapshot(row: Occurrence) {
  return {
    id: row.id, name: row.name, workingDate: row.workingDate, endDate: row.endDate, timeZone: row.timeZone,
    ...clocks(row), startOffsetMinutes: row.startOffsetMinutes, endOffsetMinutes: row.endOffsetMinutes,
    startsAt: row.startsAt, endsAt: row.endsAt, graceMinutes: row.graceMinutes,
  }
}

export async function readShifts(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  query: { branchId: string; cursor?: string; pageSize?: number }) {
  const { tenantId } = session.user
  const { branchId } = query
  const access = await authorizeControl(tx, session, { kind: 'manage', branchId })
  if (!access.ok) return failure(access)
  if (!covers(scope, branchId)) return denied()
  const page = pagination(tenantId, access.actor, query, 'shifts')
  if (!page.valid) return invalidCursor()
  const staff = await loadBranchStaff(tx, tenantId, branchId)
  const eligible = await eligibleIds(tx, tenantId, staff.map(person => person.id))
  const employees = staff.filter(p => eligible.has(p.id)).map(({ id, fullName }) => ({ id, fullName }))
  const rows = await tx.select().from(definitions).where(and(eq(definitions.tenantId, tenantId),
    eq(definitions.branchId, branchId), page.id ? gt(definitions.id, page.id) : undefined))
    .orderBy(definitions.id).limit(page.pageSize + 1)
  return NextResponse.json({ employees, nextCursor: page.next(rows), definitions: rows.slice(0, page.pageSize).map(row => ({
    id: row.id, name: row.name, version: row.version, retired: row.retired, ...clocks(row),
  })) })
}

export async function readRoster(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  query: RosterQuery, personal: boolean) {
  const { tenantId } = session.user
  const { branchId, from, to } = query
  const actor = await resolveActor(tx, session)
  if (!actor) return denied()
  const userId = personal ? actor.id : 'userId' in query ? query.userId : undefined
  if (personal) {
    if (!await activeProfile(tx, tenantId, actor.id)) return denied()
  } else {
    if (!branchId || !covers(scope, branchId)) return denied()
    const access = await authorizeControl(tx, session, { kind: 'manage', branchId, subjectId: userId })
    if (!access.ok) return failure(access)
  }
  const branches = await eligibleBranches(tx, tenantId, await loadBranchScope(tx, tenantId, actor.id), scope)
  const allowed = branches.filter(b => !branchId || b.id === branchId)
  if (branchId && !allowed.length) return failure(refuse('BRANCH_UNAVAILABLE', 404))
  const page = pagination(tenantId, actor, query, personal ? 'personal' : 'manager')
  if (!page.valid) return invalidCursor()
  const where = and(eq(occurrences.tenantId, tenantId), inArray(occurrences.branchId, allowed.map(b => b.id)),
    isNull(occurrences.cancelledAt), between(occurrences.workingDate, from, to), userId ? eq(occurrences.userId, userId) : undefined)
  const tuple = sql`(${occurrences.workingDate},${occurrences.startsAt},${occurrences.id})`
  let after
  if (page.id) {
    const [anchor] = await tx.select().from(occurrences).where(and(where, eq(occurrences.id, page.id)))
    if (!anchor) return invalidCursor()
    after = sql`${tuple} > (${anchor.workingDate}::date,${anchor.startsAt.toISOString()}::timestamptz,${anchor.id}::uuid)`
  }
  const rows = await tx.select().from(occurrences).where(and(where, after))
    .orderBy(occurrences.workingDate, occurrences.startsAt, occurrences.id).limit(page.pageSize + 1)
  return NextResponse.json({ nextCursor: page.next(rows), occurrences: rows.slice(0, page.pageSize).map(row => ({
    ...snapshot(row), branch: allowed.find(b => b.id === row.branchId),
    ...(!personal && { userId: row.userId, definitionId: row.definitionId, definitionVersion: row.definitionVersion }),
  })) })
}

function definitionWhere(tenantId: string, branchId: string, id: string) {
  return and(eq(definitions.tenantId, tenantId), eq(definitions.branchId, branchId), eq(definitions.id, id))
}

async function saveDefinition(tx: TenantDb, tenantId: string, actor: Identity, input: ShiftChange, current?: Definition) {
  const { name, startTime, endTime, retired, expectedVersion, branchId } = input
  if (input.definitionId && !current) return failure(refuse('SHIFT_UNAVAILABLE', 404))
  if (current?.retired || (current?.version ?? 0) !== expectedVersion) return failure(refuse('STALE_VERSION', 409))
  if (current && !retired && name === current.name && startTime === clocks(current).startTime && endTime === clocks(current).endTime) {
    return NextResponse.json({ id: current.id, definitionId: current.id, branchId, version: current.version })
  }
  const values = { name, startTime, endTime, retired, version: expectedVersion + 1, updatedBy: actor.id, updatedAt: sql`clock_timestamp()` }
  const [saved] = current
    ? await tx.update(definitions).set(values).where(and(definitionWhere(tenantId, branchId, current.id),
      eq(definitions.version, expectedVersion))).returning()
    : await tx.insert(definitions).values({ tenantId, branchId, ...values }).returning()
  if (!saved) return failure(refuse('STALE_VERSION', 409))
  await logActivityTx(tx, { tenantId, userId: actor.id, action: current ? 'update' : 'create',
    entityType: 'attendance_shift_definition', entityId: saved.id, createdAt: saved.updatedAt,
    metadata: { branchId, previousVersion: expectedVersion, version: saved.version, retired } })
  return NextResponse.json({ id: saved.id, definitionId: saved.id, branchId, version: saved.version })
}

async function targetRow(tx: TenantDb, tenantId: string, intent: RosterIntent) {
  if (intent.action === 'publish') return
  const [row] = await tx.select().from(occurrences).where(and(eq(occurrences.tenantId, tenantId),
    eq(occurrences.branchId, intent.branchId), eq(occurrences.id, intent.occurrenceId)))
  return row
}

async function hasWork(tx: TenantDb, tenantId: string, row: Candidate) {
  const start = row.startsAt.toISOString(), end = row.endsAt.toISOString()
  const result = await tx.execute(sql`
    SELECT 1 FROM attendance_records WHERE tenant_id=${tenantId} AND user_id=${row.userId} AND branch_id=${row.branchId}
      AND clock_in_at < ${end} AND (clock_out_at IS NULL OR clock_out_at > ${start})
    UNION ALL
    SELECT 1 FROM attendance_past_corrections WHERE tenant_id=${tenantId} AND user_id=${row.userId}
      AND branch_id=${row.branchId} AND kind='visit' AND start_at < ${end} AND end_at > ${start}
    LIMIT 1`)
  return result.rows.length > 0
}

function expand(intent: Exclude<RosterIntent, { action: 'cancel' }>, ids: string[], definition: Definition,
  zone: { branchTimeZone: string | null; tenantTimeZone: string }, graceMinutes: number, policyVersion: number) {
  const rows: Candidate[] = []
  const choices: OffsetChoice[] = []
  for (const date of expandDates(intent)) {
    const offsets = Object.fromEntries(intent.offsets.filter(o => o.date === date).map(o => [o.endpoint, o.offsetMinutes]))
    const resolved = resolveShift(date, { ...zone, ...clocks(definition) }, offsets)
    if (resolved.choices) choices.push(...resolved.choices)
    else for (const userId of ids) rows.push({ ...resolved, userId, name: definition.name, definitionId: definition.id,
      definitionVersion: definition.version, branchId: intent.branchId, graceMinutes, policyVersion })
  }
  return { rows, choices }
}

async function conflicts(tx: TenantDb, tenantId: string, requestScope: BranchScope, scope: BranchScope,
  rows: Candidate[], except?: string) {
  const conflict = () => failure(refuse('ROSTER_CONFLICT', 409))
  if (!rows.length) return
  const dates = new Set<string>()
  const last = new Map<string, Date>()
  const ordered = [...rows].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
  for (const row of ordered) {
    const key = row.userId + row.workingDate
    const previous = last.get(row.userId)
    if (dates.has(key) || (previous && previous > row.startsAt)) return conflict()
    dates.add(key)
    last.set(row.userId, row.endsAt)
  }
  // Compare every candidate against the entire tenant, including hidden branches.
  const proposed = rows.map(r => ({ subject: r.userId, day: r.workingDate, start_at: r.startsAt, end_at: r.endsAt }))
  const matches = await tx.selectDistinct({ row: occurrences }).from(occurrences)
    .innerJoin(sql`jsonb_to_recordset(${JSON.stringify(proposed)}::jsonb)
      AS candidate(subject uuid, day date, start_at timestamptz, end_at timestamptz)`,
    sql`${occurrences.userId} = candidate.subject AND
      (${occurrences.workingDate} = candidate.day OR
        (${occurrences.startsAt} < candidate.end_at AND candidate.start_at < ${occurrences.endsAt}))`)
    .where(and(eq(occurrences.tenantId, tenantId), isNull(occurrences.cancelledAt),
      except ? ne(occurrences.id, except) : undefined))
  if (!matches.length) return
  const visible = await eligibleBranches(tx, tenantId, scope, requestScope)
  const branches = new Map(visible.map(branch => [branch.id, branch]))
  if (matches.some(({ row }) => !branches.has(row.branchId))) return conflict()
  return NextResponse.json({ error: 'roster conflict', code: 'ROSTER_CONFLICT',
    conflicts: matches.map(({ row }) => ({ ...snapshot(row), branchId: row.branchId,
      branch: branches.get(row.branchId), userId: row.userId })),
  }, { status: 409 })
}

async function evaluate(tx: TenantDb, session: TenantSessionContext, requestScope: BranchScope, actor: Identity,
  intent: RosterIntent, ids: string[], revision?: string) {
  const { tenantId } = session.user
  const { branchId } = intent
  const policyQuery = tx.select({ grace: policies.graceMinutes, version: policies.version }).from(policies)
    .where(eq(policies.tenantId, tenantId))
  const [policy] = await (revision ? policyQuery.for('share') : policyQuery)
  let definition
  if (intent.action !== 'cancel') {
    const query = tx.select().from(definitions).where(definitionWhere(tenantId, branchId, intent.definitionId))
    definition = (await (revision ? query.for('share') : query))[0]
  }
  const access = await authorizeControl(tx, session, { kind: 'manage', branchId })
  if (!access.ok) return failure(access)
  if (access.actor.id !== actor.id || access.actor.membershipId !== actor.membershipId) return denied()
  if (!await subjectsAllowed(tx, tenantId, branchId, ids)) return missing()
  const target = await targetRow(tx, tenantId, intent)
  if (intent.action !== 'publish' && (!target || target.cancelledAt || target.userId !== ids[0])) return stale()
  let rows: Candidate[] = []
  if (intent.action !== 'cancel') {
    if (!definition) return failure(refuse('SHIFT_UNAVAILABLE', 404))
    if (definition.retired || definition.version !== intent.definitionVersion) return revision ? stale() : failure(refuse('STALE_VERSION', 409))
    if (policy?.grace == null) return failure(refuse('GRACE_REQUIRED', 409))
    try {
      const expanded = expand(intent, ids, definition, access, policy.grace, policy.version)
      if (expanded.choices.length) return revision ? stale() : NextResponse.json({ choices: expanded.choices })
      rows = expanded.rows
    } catch (error) {
      if (error instanceof ShiftTimeError) return revision ? stale() : failure(refuse(error.message, 400))
      throw error
    }
  }
  const affected = target ? [target, ...rows] : rows
  const covered = await approvedCoverage(tx, tenantId, affected)
  if (covered.length) {
    const allowed = await eligibleBranches(tx, tenantId, access.scope, requestScope)
    const visible = []
    for (const branch of allowed) {
      const pairs = covered.filter(row => row.branchId === branch.id)
      if (!pairs.length) continue
      const staff = await checkStaffAllowedInBranch(tx, tenantId, branch.id, pairs.map(row => row.userId))
      for (const { userId, workingDate } of pairs) {
        if (staff.allowed.includes(userId)) visible.push({ userId, workingDate })
      }
    }
    return NextResponse.json({ code: 'LEAVE_COVERED', conflicts: visible }, { status: 409 })
  }
  if (rows.length) {
    const conflict = await conflicts(tx, tenantId, requestScope, access.scope, rows, target?.id)
    if (conflict) return conflict
  }
  for (const id of ids) {
    const ranges = affected.filter(row => row.userId === id).map(row => ({ from: row.workingDate, to: row.endDate }))
    if (await periodsProtected(tx, tenantId, id, ranges)) return failure(refuse('PERIOD_PROTECTED', 409))
  }
  if (target) {
    for (const row of affected) if (await hasWork(tx, tenantId, row)) return failure(refuse('SHIFT_STARTED', 409))
  }
  if (await rosterClashesWithBooking(tx, tenantId, ids, rows, target ?? undefined)) {
    return failure(refuse('BOOKING_DEPENDENCY', 409))
  }
  // Station 1.10 canonicalizes plain JSON. Serialize Date objects before hashing.
  const previewRevision = hashRequest('attendance.roster.preview', { tenantId, actor },
    JSON.parse(JSON.stringify({ intent, ids, policy, target, rows, branch: access.branchTimeZone, tenant: access.tenantTimeZone })))
  if (revision && previewRevision !== revision) return stale()
  const clock = await tx.execute<{ instant: string }>(sql`SELECT clock_timestamp()::text AS instant`)
  const now = new Date(clock.rows[0].instant)
  if (!Number.isFinite(now.getTime())) throw new Error('CLOCK_UNAVAILABLE')
  if (target && affected.some(row => row.startsAt <= now)) return failure(refuse('SHIFT_STARTED', 409))
  if (!revision) return NextResponse.json({ previewRevision, occurrences: rows, graceMinutes: policy?.grace,
    ...(target && { cancellation: { ...snapshot(target), userId: target.userId } }) })

  const occurrenceIds: string[] = []
  if (target) {
    const [cancelled] = await tx.update(occurrences).set({ cancelledAt: now, cancelledBy: actor.id })
      .where(and(eq(occurrences.tenantId, tenantId), eq(occurrences.branchId, branchId), eq(occurrences.id, target.id),
        eq(occurrences.userId, target.userId), isNull(occurrences.cancelledAt))).returning({ id: occurrences.id })
    if (!cancelled) return stale()
    occurrenceIds.push(cancelled.id)
  }
  if (rows.length) {
    const inserted = await tx.insert(occurrences).values(rows.map(row => ({ ...row, tenantId, publishedBy: actor.id, publishedAt: now })))
      .onConflictDoNothing().returning({ id: occurrences.id })
    if (inserted.length !== rows.length) return failure(refuse('ROSTER_CONFLICT', 409))
    occurrenceIds.push(...inserted.map(r => r.id))
  }
  const id = occurrenceIds[0]
  await logActivityTx(tx, { tenantId, userId: actor.id, entityType: 'attendance_occurrence', entityId: id,
    action: intent.action === 'publish' ? 'create' : intent.action === 'replace' ? 'update' : 'cancel',
    createdAt: now, metadata: { branchId, occurrenceIds, action: intent.action, previewRevision } })
  return NextResponse.json({ id, occurrenceIds })
}

type Change = { shift: ShiftChange; actorId: string; key: string } |
  { intent: RosterIntent; previewRevision: string; key: string }

async function subjects(tx: TenantDb, tenantId: string, intent: RosterIntent) {
  if (intent.action === 'publish') return intent.userIds
  const target = await targetRow(tx, tenantId, intent)
  return target ? [target.userId] : []
}

export async function previewRoster(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, intent: RosterIntent) {
  const { branchId } = intent
  const access = await authorizeControl(tx, session, { kind: 'manage', branchId })
  if (!access.ok) return failure(access)
  if (!covers(scope, branchId)) return denied()
  const ids = await subjects(tx, session.user.tenantId, intent)
  return ids.length ? evaluate(tx, session, scope, access.actor, intent, ids) : failure(refuse('SHIFT_UNAVAILABLE', 404))
}

export async function writeRoster(tx: TenantDb, session: TenantSessionContext, requestScope: BranchScope, change: Change) {
  const { tenantId } = session.user
  const { key } = change
  const shift = 'shift' in change
  const { branchId } = shift ? change.shift : change.intent
  try { requireBranchAccess(requestScope, branchId) } catch { return denied() }
  const target = { kind: 'manage' as const, branchId }
  const before = await authorizeControl(tx, session, target)
  if (!before.ok) return failure(before)
  if (shift && change.actorId !== before.actor.id) return denied()
  const ids = shift ? [] : await subjects(tx, tenantId, change.intent)
  if (!shift && !ids.length) return failure(refuse('SHIFT_UNAVAILABLE', 404))
  if (!shift) await lockAttendancePeriods(tx, tenantId)
  await tx.select({ id: users.id }).from(users).where(and(eq(users.tenantId, tenantId),
    inArray(users.id, [before.actor.id, ...ids]))).orderBy(users.id).for('no key update')
  const access = await authorizeControl(tx, session, target)
  if (!access.ok) return failure(access)
  const { actor, scope } = access
  if (actor.id !== before.actor.id || actor.membershipId !== before.actor.membershipId) return denied()
  const stillAllowed = async () => {
    const current = await authorizeControl(tx, session, target)
    return current.ok && current.actor.id === actor.id && current.actor.membershipId === actor.membershipId
  }
  const operation = shift ? 'attendance.shift.v1' : 'attendance.roster.v1'
  const routeResources = { branchId }
  const response = await runIdempotentWrite(tx, {
    tenantId, key, scope: operation, userId: actor.id, membershipId: actor.membershipId, membershipActive: true,
    routeResources, requestHash: hashRequest(operation, routeResources, shift ? change.shift :
      { intent: change.intent, previewRevision: change.previewRevision }),
  }, async () => {
    if (!shift) return evaluate(tx, session, requestScope, actor, change.intent, ids, change.previewRevision)
    const { definitionId } = change.shift
    const [current] = definitionId ? await tx.select().from(definitions)
      .where(definitionWhere(tenantId, branchId, definitionId)).for('update') : []
    if (!await stillAllowed()) return denied()
    return saveDefinition(tx, tenantId, actor, change.shift, current)
  }, {
    scope, operationBranch: () => branchId,
    authorizeReplay: async stored => {
      if (!stored.resourceId || stored.branchId !== branchId || stored.routeResources?.branchId !== branchId ||
        !await stillAllowed()) return denied()
      if (shift) {
        const [row] = await tx.select({ id: definitions.id }).from(definitions)
          .where(definitionWhere(tenantId, branchId, stored.resourceId))
        return row ? null : denied()
      }
      // The shared callback supplies only the first ID. Verify the full retained batch here.
      const [receipt] = await tx.select({ body: idempotencyKeys.responseBody }).from(idempotencyKeys)
        .where(and(eq(idempotencyKeys.tenantId, tenantId), eq(idempotencyKeys.key, key), eq(idempotencyKeys.scope, operation),
          eq(idempotencyKeys.userId, actor.id), eq(idempotencyKeys.branchId, branchId)))
      const affected = (receipt?.body as { occurrenceIds?: string[] } | null)?.occurrenceIds
      if (!Array.isArray(affected) || affected[0] !== stored.resourceId) return denied()
      const rows = await tx.select({ userId: occurrences.userId }).from(occurrences)
        .where(and(eq(occurrences.tenantId, tenantId), eq(occurrences.branchId, branchId), inArray(occurrences.id, affected)))
      const subjects = new Set(rows.map(r => r.userId))
      if (rows.length !== affected.length || subjects.size !== ids.length || !ids.every(id => subjects.has(id))) return denied()
      return await subjectsAllowed(tx, tenantId, branchId, ids) ? null : denied()
    },
  })
  return response.ok ? response : failure(refuse(response.status === 422 ? 'IDEMPOTENCY_CONFLICT'
    : response.status === 503 ? 'REQUEST_IN_PROGRESS' : 'REPLAY_FORBIDDEN', response.status))
}

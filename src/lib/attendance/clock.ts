import { lockAttendancePeriods, manualPeriodProtected } from './period-protection'
import { NextResponse } from 'next/server'
import { and, eq, gt, isNull, lte } from 'drizzle-orm'
import { loadBranchScope, type BranchScope } from '@/lib/branches/scope'
import { attendanceRecords as records, attendanceWindowConsumptions as endpoints, branches } from '@/lib/db/schema'
import { withTenantTransaction, type TenantDb, type TenantSessionContext } from '@/lib/db/tenant-context'
import { hashRequest, runIdempotentWrite } from '@/lib/idempotency/server'
import type { ClockInput, CorrectionInput } from '@/lib/validation/schemas/attendance'
import { logActivityTx } from '@/lib/utils/activity-log'
import { refuse, resolveActor, type Identity } from './access'
import { branchFields, eligibleBranches, laterWork, openInterval } from './history'
import { failure } from './http'
import { validatePunch, type Evidence } from './punch-policy'

export function calendar({ occurredAt, timeZone }: Pick<Evidence, 'occurredAt' | 'timeZone'>) {
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    fractionalSecondDigits: 3,
  })
  const parts = Object.fromEntries(format.formatToParts(occurredAt).map(part => [part.type, part.value]))
  const localDate = [parts.year, parts.month, parts.day].join('-')
  const localTime = [parts.hour, parts.minute, parts.second].join(':') + '.' + parts.fractionalSecond
  const offsetMinutes = (Date.parse(localDate + 'T' + localTime + 'Z') - occurredAt.getTime()) / 60000
  return { localDate, localTime, timeZone, offsetMinutes }
}

export async function transition(tx: TenantDb, tenantId: string, recordedBy: string, input: ClockInput | CorrectionInput,
  evidence: Evidence, past?: { attendanceId: string; endpointId: string }) {
  const manual = 'employeeUserId' in input
  const userId = manual ? input.employeeUserId : recordedBy
  const { branchId, action } = input
  const { occurredAt, recordedAt, signingKeyId, tokenVersion, windowSeconds } = evidence
  const windowStart = new Date(evidence.windowStart * 1000)
  const windowEnd = new Date(evidence.windowEnd * 1000)
  const person = and(eq(endpoints.tenantId, tenantId), eq(endpoints.userId, userId))
  const [used] = await tx.select({ id: endpoints.id }).from(endpoints).where(and(person,
    eq(endpoints.branchId, branchId), eq(endpoints.windowStart, windowStart))).limit(1)
  if (used) return failure(refuse('WINDOW_ALREADY_USED', 409))

  const open = await openInterval(tx, tenantId, userId)
  if (open && open.branchId !== branchId) {
    if (manual) return failure(refuse('ASSISTANCE_REQUIRED', 409))
    const options = await eligibleBranches(tx, tenantId, await loadBranchScope(tx, tenantId, userId))
    if (!options.some(option => option.id === open.branchId)) return failure(refuse('ASSISTANCE_REQUIRED', 409))
  }
  if (input.action === 'clock_out') {
    if (!open) return failure(refuse('NO_OPEN_ATTENDANCE', 409))
    if (open.branchId !== branchId) return failure(refuse('BRANCH_MISMATCH', 409))
    if (open.id !== input.expectedAttendanceId) return failure(refuse('ATTENDANCE_CHANGED', 409))
    if (open.clockInAt > occurredAt) return failure(refuse('INVALID_CHRONOLOGY', 409))
  } else if (open) return failure(refuse('ALREADY_CLOCKED_IN', 409))
  const [later] = await tx.select({ id: endpoints.id }).from(endpoints).where(and(person, gt(endpoints.occurredAt, occurredAt))).limit(1)
  if (later) return failure(refuse('INVALID_CHRONOLOGY', 409))

  const local = calendar(evidence)
  if (manual) {
    const start = input.action === 'clock_out' ? open : undefined
    if (await manualPeriodProtected(tx, tenantId, userId, branchId,
      start?.clockInAt ?? occurredAt, occurredAt, start?.clockInLocalDate ?? local.localDate, local.localDate)) {
      return failure(refuse('PERIOD_PROTECTED', 409))
    }
  }
  // Preserve the payroll refusal for a protected manual exit. An open interval
  // must also be free of intervening completed work across both stores.
  if (await laterWork(tx, tenantId, userId, open?.clockInAt ?? occurredAt)) {
    return failure(refuse('INVALID_CHRONOLOGY', 409))
  }
  const [record] = input.action === 'clock_in'
    ? await tx.insert(records).values({
      id: past?.attendanceId, tenantId, userId, branchId, clockInAt: occurredAt, clockInTimezone: local.timeZone,
      clockInLocalDate: local.localDate, clockInLocalTime: local.localTime, clockInOffsetMinutes: local.offsetMinutes,
    }).onConflictDoNothing().returning({ id: records.id })
    : await tx.update(records).set({
      clockOutAt: occurredAt, clockOutTimezone: local.timeZone, clockOutLocalDate: local.localDate,
      clockOutLocalTime: local.localTime, clockOutOffsetMinutes: local.offsetMinutes,
    }).where(and(eq(records.tenantId, tenantId), eq(records.userId, userId), eq(records.branchId, branchId),
      eq(records.id, input.expectedAttendanceId), isNull(records.clockOutAt), lte(records.clockInAt, occurredAt)))
      .returning({ id: records.id })
  if (!record) return failure(refuse(action === 'clock_in' ? 'ALREADY_CLOCKED_IN' : 'ATTENDANCE_CHANGED', 409))
  const [consumed] = await tx.insert(endpoints).values({
    id: past?.endpointId, tenantId, userId, branchId, attendanceId: record.id, action, occurredAt, recordedAt, source: manual ? 'manual' : 'qr', recordedBy,
    reason: manual ? input.reason : null, windowStart, windowEnd, windowSeconds, signingKeyId, tokenVersion,
    areaVersion: evidence.areaVersion,
  }).onConflictDoNothing().returning({ id: endpoints.id })
  if (!consumed) return failure(refuse('WINDOW_ALREADY_USED', 409))
  if (manual && past) return NextResponse.json({ id: record.id })
  if (manual) {
    await logActivityTx(tx, {
      tenantId, userId: recordedBy, action: action === 'clock_in' ? 'create' : 'update',
      entityType: 'attendance_record', entityId: record.id, createdAt: recordedAt,
      metadata: { employeeUserId: userId, branchId, attendanceAction: action, source: 'manual', reason: input.reason,
        occurredAt: occurredAt.toISOString(), recordedAt: recordedAt.toISOString() },
    })
    return NextResponse.json({ id: record.id, employeeUserId: userId, branchId, action, source: 'manual',
      status: action === 'clock_in' ? 'clocked_in' : 'clocked_out', occurredAt, recordedAt, ...local })
  }
  const [branch] = await tx.select(branchFields).from(branches).where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
  if (!branch) return failure(refuse('BRANCH_UNAVAILABLE', 404))
  return NextResponse.json({ id: record.id, action, status: action === 'clock_in' ? 'clocked_in' : 'clocked_out', branch, recordedAt, ...local })
}

export async function clock(session: TenantSessionContext, actor: Identity,
  scope: BranchScope, request: ClockInput | CorrectionInput, key: string | null) {
  const { tenantId } = session.user
  const { reading, ...input } = 'employeeUserId' in request ? { ...request, reading: undefined } : request
  const { action, branchId } = input
  const manual = 'employeeUserId' in input
  if (manual && !key) return failure(refuse('INVALID_IDEMPOTENCY_KEY', 400))
  const operation = manual ? 'attendance.manager-correction.v1' : 'attendance.clock.v1'
  const subjectId = manual ? input.employeeUserId : actor.id
  const common = { session, actorId: actor.id, subjectId, branchId, action }
  const intent = manual
    ? { ...common, source: 'manual' as const, occurredAt: input.occurredAt ? new Date(input.occurredAt) : undefined }
    : { ...common, source: 'qr' as const, token: input.token }
  const admitted = await validatePunch({ ...intent, stage: 'admit' })
  if (!admitted.ok) return failure(admitted)
  return withTenantTransaction(session, async tx => {
    if (manual) await lockAttendancePeriods(tx, tenantId)
    const access = await validatePunch({ ...intent, tx, stage: 'authorize' })
    if (!access.ok) return failure(access)
    const current = await resolveActor(tx, session)
    if (!current || actor.id !== current.id || actor.membershipId !== current.membershipId) {
      return failure(refuse(manual ? 'CORRECTION_FORBIDDEN' : 'ATTENDANCE_INELIGIBLE', 403))
    }
    const routeResources = { branchId, ...(manual && { employeeUserId: subjectId }),
      ...(input.action === 'clock_out' && { expectedAttendanceId: input.expectedAttendanceId }) }
    const reservation = key ? {
      tenantId, key, userId: actor.id, membershipId: actor.membershipId, membershipActive: true, scope: operation,
      routeResources, requestHash: hashRequest(operation, routeResources, input),
    } : null
    const response = await runIdempotentWrite(tx, reservation, async () => {
      let evidence: Evidence | undefined
      const write = { tx, stage: 'write' as const, onVerified: (value: Evidence) => { evidence = value } }
      const check = await validatePunch(intent.source === 'qr'
        ? { ...intent, ...write, reading } : { ...intent, ...write })
      if (!check.ok) return failure(check)
      if (!evidence || (!manual && !(evidence.areaVersion && evidence.areaVersion > 0))) {
        return failure(refuse('CLOCK_UNAVAILABLE', 503))
      }
      return transition(tx, tenantId, actor.id, input, evidence)
    }, {
      scope, operationBranch: () => branchId,
      authorizeReplay: async stored => {
        if (!stored.resourceId || stored.branchId !== branchId || stored.routeResources?.branchId !== branchId ||
          (manual && stored.routeResources.employeeUserId !== subjectId) ||
          (input.action === 'clock_out' && (stored.resourceId !== input.expectedAttendanceId ||
            stored.routeResources.expectedAttendanceId !== input.expectedAttendanceId)) ||
          (scope.mode !== 'company' && !scope.branchIds.includes(stored.branchId))) return failure(refuse('REPLAY_FORBIDDEN', 403))
        const replay = await validatePunch({
          ...intent, tx, stage: 'replay', stored: {
            tenantId, actorId: actor.id, subjectId, action, branchId: stored.branchId, attendanceId: stored.resourceId,
          }
        })
        return replay.ok ? null : failure(replay)
      },
    })
    if (response.ok) return response
    const code = response.status === 422 ? 'IDEMPOTENCY_CONFLICT' : response.status === 503 ? 'REQUEST_IN_PROGRESS' : 'REPLAY_FORBIDDEN'
    return failure(refuse(code, response.status))
  })
}

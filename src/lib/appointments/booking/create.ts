import { randomUUID } from 'node:crypto'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { branchFilter, requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { branches, customers, employeeProfiles, serviceAppointmentEvents as events, serviceAppointmentLines,
  serviceAppointments as bookings, tenants } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { AbortWrite, hashRequest } from '@/lib/idempotency/server'
import { broadcastChange } from '@/lib/websocket/broadcast'
import type { bookingCreateSchema, bookingCreatePreviewSchema, bookingMovePreviewSchema } from '@/lib/validation/schemas/service-appointments'
import { authorizeBooking, canPerformBooking } from './access'
import { bookingWorkingDates, checkBookingCalendar } from './calendar'
import { bookingFailure, bookingSuccess, setBookingWriteTimeouts, writeBookingReceipt } from './http'
import { bookingActions, bookingReadRefusal, readBookingBranch, readBookingTarget } from './read'
import { lockBookingServices, readServiceLines } from './services'
import { bookingTimes, resolveBookingTime } from './time'
import { lockBookingRows } from './transaction'
import { lockServiceDeposit } from '../deposits/transaction'
import { insertDepositTerms } from '../deposits/collection'
import { quoteDepositLines } from '../deposits/balance'
import { fromMinor } from '@/lib/money/money'

type CreateIntent = z.infer<typeof bookingCreatePreviewSchema>
type MoveIntent = z.infer<typeof bookingMovePreviewSchema>
type Booking = typeof bookings.$inferSelect

export async function bookingClock(tx: TenantDb) {
  const { rows: [row] } = await tx.execute<{ now: string }>(sql`select clock_timestamp()::text as now`)
  return new Date(row.now)
}

export async function lockBookingProfile(tx: TenantDb, tenantId: string, staffUserId: string) {
  await tx.select({ id: employeeProfiles.id }).from(employeeProfiles)
    .where(and(eq(employeeProfiles.tenantId, tenantId), eq(employeeProfiles.userId, staffUserId))).for('share')
}

const customerWhere = (tenantId: string, customerId: string) =>
  and(eq(customers.tenantId, tenantId), eq(customers.id, customerId), isNull(customers.archivedAt))

export async function prepareBooking(tx: TenantDb, tenantId: string, intent: CreateIntent | MoveIntent, current?: Booking) {
  const zone = await readBookingBranch(tx, tenantId, intent.branchId)
  if (!zone) return { response: bookingFailure('INVALID_TIME_ZONE', 400) }
  if (!await canPerformBooking(tx, tenantId, intent.branchId, intent.staffUserId)) {
    return { response: bookingFailure('STAFF_UNAVAILABLE', 409) }
  }
  const timing = resolveBookingTime(intent, zone.tenantZone)
  if ('code' in timing) {
    return { response: bookingSuccess(timing, timing.code === 'OFFSET_REQUIRED' ? 409 : 400) }
  }
  const snapshots = 'serviceItemIds' in intent
    ? await readServiceLines(tx, tenantId, intent.serviceItemIds)
    : await tx.select({ position: serviceAppointmentLines.position, itemId: serviceAppointmentLines.itemId, serviceName: serviceAppointmentLines.serviceName,
      durationMinutes: serviceAppointmentLines.durationMinutes, bufferMinutes: serviceAppointmentLines.bufferMinutes }).from(serviceAppointmentLines)
      .where(and(eq(serviceAppointmentLines.tenantId, tenantId), eq(serviceAppointmentLines.appointmentId, intent.appointmentId))).orderBy(serviceAppointmentLines.position)
  if (!snapshots?.length || snapshots.some((line, i) => line.position !== i + 1)) {
    return { response: bookingFailure('SERVICE_UNAVAILABLE', 409) }
  }
  const { startsAt } = timing
  const times = bookingTimes(startsAt, snapshots)
  if (times.durationMinutes > 2147483647 || times.bufferMinutes > 2147483647 ||
    (current && (times.durationMinutes !== current.durationMinutes || times.bufferMinutes !== current.bufferMinutes))) {
    return { response: bookingFailure('INVALID_TOTALS', 400) }
  }
  const { branchZone } = zone
  const interval = { branchId: intent.branchId, staffUserId: intent.staffUserId, branchZone, startsAt, blockedUntil: times.blockedUntil }
  const priced = snapshots.flatMap(row => 'sellingPrice' in row && typeof row.sellingPrice === 'string'
    ? [{ price: row.sellingPrice }] : [])
  const [tenant] = priced.length ? await tx.select({ currency: tenants.currency }).from(tenants)
    .where(eq(tenants.id, tenantId)) : []
  const depositQuote = tenant ? { currency: tenant.currency,
    total: fromMinor(quoteDepositLines(priced, tenant.currency).total, tenant.currency) } : undefined
  const previewRevision = hashRequest('booking.preview.v1', { tenantId },
    JSON.parse(JSON.stringify({ intent, timing, times, branchZone, snapshots, depositQuote })))
  return { previewRevision, timing, times, snapshots, interval, depositQuote }
}

export async function previewBooking(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  intent: CreateIntent | MoveIntent, authorize = authorizeBooking) {
  const tenantId = session.user.tenantId
  const [visible] = await tx.select({ id: branches.id }).from(branches).where(and(
    eq(branches.tenantId, tenantId), eq(branches.id, intent.branchId), branchFilter(scope, branches.id)))
  const access = visible && await authorize(tx, session, intent.branchId,
    'appointmentId' in intent ? 'move-destination' : undefined)
  if (!access) return bookingReadRefusal(tx, session, authorize)
  let current: Booking | undefined
  const now = await bookingClock(tx)
  if ('appointmentId' in intent) {
    current = await readBookingTarget(tx, tenantId, scope, intent.appointmentId)
    if (!current || !await authorize(tx, session, current.branchId)) return bookingFailure('NOT_FOUND', 404)
    if (current.version !== intent.expectedVersion || !bookingActions(current, now, false).includes('move')) {
      return bookingFailure('APPOINTMENT_CHANGED', 409)
    }
  } else {
    if (!access.canCreate) return bookingFailure('SERVICE_UNAVAILABLE', 409)
    const [customer] = await tx.select({ id: customers.id }).from(customers).where(customerWhere(tenantId, intent.customerId))
    if (!customer) return bookingFailure('NOT_FOUND', 404)
  }
  const plan = await prepareBooking(tx, tenantId, intent, current)
  if (plan.response) return plan.response
  if (plan.timing.startsAt <= now || !await checkBookingCalendar(tx, tenantId, plan.interval, current?.id)) {
    return bookingFailure('STAFF_UNAVAILABLE', 409)
  }
  return bookingSuccess({ ...plan.timing, ...plan.times, branchTimeZone: plan.interval.branchZone,
    previewRevision: plan.previewRevision, depositQuote: plan.depositQuote, available: true })
}

export function publishBooking(tenantId: string, id: string, action: 'created' | 'updated', branchIds: string[]) {
  broadcastChange(tenantId, 'service-appointment', action, id, undefined, { branchIds: [...new Set(branchIds)] })
}

export function createBookingWriter(authorize = authorizeBooking, receipt = writeBookingReceipt) {
  return async (tx: TenantDb, session: TenantSessionContext, scope: BranchScope, key: string,
    { previewRevision, depositAmount, ...intent }: z.infer<typeof bookingCreateSchema>) => {
    const tenantId = session.user.tenantId
    if (scope.mode === 'scoped' && !scope.branchIds.includes(intent.branchId)) return bookingReadRefusal(tx, session, authorize)
    const initial = await authorize(tx, session, intent.branchId)
    if (!initial) return bookingReadRefusal(tx, session, authorize)
    await setBookingWriteTimeouts(tx)
    const appointmentId = randomUUID()
    const locked = await lockBookingRows(tx, tenantId, { actorId: initial.actor.id,
      requestedStaffId: intent.staffUserId, branchIds: [intent.branchId] },
    () => lockServiceDeposit(tx, tenantId, appointmentId))
    if (!locked) return bookingFailure('STAFF_UNAVAILABLE', 409)
    const access = await authorize(tx, session, intent.branchId)
    if (!access) return bookingFailure('NOT_FOUND', 404)
    return receipt(tx, tenantId, access.actor, key, { action: 'create', intent: { ...intent, previewRevision,
      ...(depositAmount !== undefined && { depositAmount }) } }, {
      scope, operationBranch: () => intent.branchId,
      authorizeReplay: async evidence => {
        const current = evidence.resourceId && await readBookingTarget(tx, tenantId, scope, evidence.resourceId)
        return evidence.branchId === intent.branchId && current && await authorize(tx, session, current.branchId)
          && await authorize(tx, session, intent.branchId) ? null : bookingFailure('REPLAY_FORBIDDEN', 403)
      },
    }, async (audit, checkPolicy) => {
      await lockBookingProfile(tx, tenantId, intent.staffUserId)
      const [customer] = await tx.select({ id: customers.id }).from(customers)
        .where(customerWhere(tenantId, intent.customerId)).for('share')
      if (!customer || !(await tx.select({ id: customers.id }).from(customers)
        .where(customerWhere(tenantId, intent.customerId))).length) return bookingFailure('NOT_FOUND', 404)
      if (!await lockBookingServices(tx, tenantId, intent.serviceItemIds, 'share')) return bookingFailure('SERVICE_UNAVAILABLE', 409)
      const fresh = await authorize(tx, session, intent.branchId)
      if (!fresh) return bookingFailure('NOT_FOUND', 404)
      if (!fresh.canCreate) return bookingFailure('SERVICE_UNAVAILABLE', 409)
      const plan = await prepareBooking(tx, tenantId, intent)
      if (plan.response) return plan.response
      if (plan.previewRevision !== previewRevision) return bookingFailure('PREVIEW_CHANGED', 409)
      const now = await bookingClock(tx)
      const shift = plan.timing.startsAt > now && await checkBookingCalendar(tx, tenantId, plan.interval)
      if (!shift) return bookingFailure('STAFF_UNAVAILABLE', 409)
      const staffUserId = intent.staffUserId
      const workingMonths = [...new Set(bookingWorkingDates(plan.interval, shift.workingDate).map(day => day.slice(0, 7)))].sort()
      if (!await checkPolicy({ action: 'create', proposed: { ...plan.interval, workingMonths } })) {
        return bookingFailure('BOOKING_POLICY_UNAVAILABLE', 503)
      }
      requireBranchAccess(fresh.scope, intent.branchId)
      const [row] = await tx.insert(bookings).values({
        id: appointmentId, tenantId, branchId: intent.branchId, staffUserId, customerId: intent.customerId, createdBy: fresh.actor.id,
        createdAt: now, updatedAt: now,
        scheduledDate: intent.scheduledDate, scheduledTime: intent.scheduledTime, ...plan.timing,
        durationMinutes: plan.times.durationMinutes, bufferMinutes: plan.times.bufferMinutes, blockedUntil: plan.times.blockedUntil,
      }).returning()
      await tx.insert(serviceAppointmentLines).values(plan.snapshots.map(line => ({
        tenantId, appointmentId: row.id, itemId: line.itemId, serviceName: line.serviceName, position: line.position,
        durationMinutes: line.durationMinutes, bufferMinutes: line.bufferMinutes,
      })))
      await tx.insert(events).values({ tenantId, appointmentId: row.id, version: row.version, kind: 'created',
        branchId: row.branchId, actorId: fresh.actor.id, staffUserId, status: row.status, startsAt: row.startsAt,
        blockedUntil: row.blockedUntil, recordedAt: now })
      if (depositAmount !== undefined) {
        const terms = await insertDepositTerms(tx, row, fresh.actor.id, depositAmount)
        if (!terms.ok) throw new AbortWrite(terms)
      }
      await audit({ action: 'create', entityId: row.id, createdAt: now })
      return bookingSuccess({ id: row.id, version: row.version, status: row.status }, 201)
    })
  }
}

export const createBooking = createBookingWriter()




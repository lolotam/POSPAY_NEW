import { and, eq, inArray } from 'drizzle-orm'
import type { z } from 'zod'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { serviceAppointmentEvents as events, serviceAppointments as bookings } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import type { bookingMoveSchema, bookingStatusSchema } from '@/lib/validation/schemas/service-appointments'
import type { AuthorizeReplay } from '@/lib/idempotency/server'
import { authorizeBooking, canPerformBooking } from './access'
import { bookingWorkingDates, checkBookingCalendar, findBookingShift } from './calendar'
import { bookingClock, lockBookingProfile, prepareBooking } from './create'
import { bookingFailure, bookingSuccess, setBookingWriteTimeouts, writeBookingReceipt } from './http'
import { bookingActions, readBookingBranch, readBookingTarget } from './read'
import { lockBookingRows } from './transaction'
import { isValidTimeZone } from '@/lib/branches/timezone'
import { lockServiceDeposit } from '../deposits/transaction'
import { reserveCancellationRefund } from '../deposits/refunds'
import { recordDepositMove } from '../deposits/transfer'
import { markNoShowDeposit } from '../deposits/noshow'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'

type Move = z.infer<typeof bookingMoveSchema>
type Status = z.infer<typeof bookingStatusSchema>
type Change = { action: 'move'; intent: Move } | { action: 'status'; intent: Status }

const statuses = { confirm: 'confirmed', arrive: 'arrived', complete: 'completed', cancel: 'cancelled', no_show: 'no_show' } as const

export function createBookingChanger(authorize = authorizeBooking, receipt = writeBookingReceipt, lockDeposit = lockServiceDeposit) {
  return async (tx: TenantDb, session: TenantSessionContext, scope: BranchScope, id: string, key: string, change: Change) => {
    const tenantId = session.user.tenantId
    if (!await authorize.admit(tx, session)) return { response: bookingFailure('FORBIDDEN', 403) }
    const visible = await readBookingTarget(tx, tenantId, scope, id)
    const initial = visible && await authorize(tx, session, visible.branchId)
    if (!visible || !initial) return { response: bookingFailure('NOT_FOUND', 404) }
    const move = change.action === 'move' ? change.intent : null
    if (move && scope.mode === 'scoped' && !scope.branchIds.includes(move.branchId)) {
      return { response: bookingFailure('NOT_FOUND', 404) }
    }
    if (move && !await authorize(tx, session, move.branchId, 'move-destination')) return { response: bookingFailure('NOT_FOUND', 404) }
    await setBookingWriteTimeouts(tx)
    if (change.action === 'status' && change.intent.action === 'no_show') {
      await lockBranchTableBills(tx, tenantId, visible.branchId)
    }
    const locked = await lockBookingRows(tx, tenantId, {
      actorId: initial.actor.id, requestedStaffId: move?.staffUserId,
      appointment: visible, branchIds: move ? [move.branchId] : [],
    }, () => lockDeposit(tx, tenantId, visible.id))
    const current = locked?.current
    if (!current) return { response: bookingFailure('APPOINTMENT_CHANGED', 409) }
    if (scope.mode === 'scoped' && !scope.branchIds.includes(current.branchId)) return { response: bookingFailure('NOT_FOUND', 404) }
    const access = await authorize(tx, session, current.branchId)
    if (!access) return { response: bookingFailure('NOT_FOUND', 404) }
    const destination = move?.branchId ?? current.branchId

    const authorizeReplay: AuthorizeReplay = async evidence => {
      const forbidden = () => bookingFailure('REPLAY_FORBIDDEN', 403)
      if (evidence.resourceId !== id || !evidence.branchId || !await authorize(tx, session, evidence.branchId)) return forbidden()
      if (scope.mode === 'scoped' && !scope.branchIds.includes(evidence.branchId)) return forbidden()
      if (!move) return null
      const [source, moved] = await tx.select({ branchId: events.branchId, version: events.version, kind: events.kind })
        .from(events).where(and(eq(events.tenantId, tenantId), eq(events.appointmentId, id),
          inArray(events.version, [move.expectedVersion, move.expectedVersion + 1]))).orderBy(events.version)
      if (!source || moved?.kind !== 'moved' || moved.branchId !== evidence.branchId || moved.branchId !== move.branchId
        || (scope.mode === 'scoped' && !scope.branchIds.includes(source.branchId))
        || !await authorize(tx, session, source.branchId)) return forbidden()
      return null
    }
    const response = await receipt(tx, tenantId, access.actor, key, { ...change, appointmentId: id }, {
      scope, authorizeReplay, operationBranch: () => destination,
    }, async (audit, checkPolicy) => {
      const intent = change.intent
      if (current.version !== intent.expectedVersion || current.version === 2147483647) return bookingFailure('APPOINTMENT_CHANGED', 409)
      const action = change.action === 'move' ? 'move' : change.intent.action
      const staffUserId = move?.staffUserId ?? current.staffUserId
      const requiresPerformer = action !== 'cancel' && action !== 'move' && action !== 'no_show'
      if (requiresPerformer || move) await lockBookingProfile(tx, tenantId, staffUserId)
      const fresh = await authorize(tx, session, current.branchId)
      if (!fresh) return bookingFailure('NOT_FOUND', 404)
      if (move && !await authorize(tx, session, destination, 'move-destination')) return bookingFailure('NOT_FOUND', 404)
      if (requiresPerformer && !await canPerformBooking(tx, tenantId, current.branchId, staffUserId)) {
        return bookingFailure('STAFF_UNAVAILABLE', 409)
      }
      const now = await bookingClock(tx)
      if (!bookingActions(current, now, requiresPerformer).includes(action)) return bookingFailure('APPOINTMENT_CHANGED', 409)
      if (!isValidTimeZone(current.timeZone)) return bookingFailure('INVALID_TIME_ZONE', 400)
      const originZone = await readBookingBranch(tx, tenantId, current.branchId)
      const originalInterval = { ...current, branchZone: originZone?.branchZone ?? current.timeZone }
      const originalShift = await findBookingShift(tx, tenantId, originalInterval)
      const originalMonths = [...bookingWorkingDates(originalInterval, originalShift?.workingDate ?? current.scheduledDate),
        current.scheduledDate].map(day => day.slice(0, 7))
      const original = { ...current, workingMonths: [...new Set(originalMonths)].sort() }
      let update: Partial<typeof bookings.$inferInsert> = {}
      if (move) {
        const { previewRevision, ...draft } = move
        const plan = await prepareBooking(tx, tenantId, draft, current)
        if (plan.response) return plan.response
        if (previewRevision !== plan.previewRevision) return bookingFailure('PREVIEW_CHANGED', 409)
        const shift = plan.timing.startsAt > now && await checkBookingCalendar(tx, tenantId, plan.interval, id)
        if (!shift) return bookingFailure('STAFF_UNAVAILABLE', 409)
        const workingMonths = [...new Set(bookingWorkingDates(plan.interval, shift.workingDate).map(day => day.slice(0, 7)))].sort()
        if (!await checkPolicy({ action, original, proposed: { ...plan.interval, workingMonths } })) {
          return bookingFailure('BOOKING_POLICY_UNAVAILABLE', 503)
        }
        update = { branchId: destination, staffUserId, scheduledDate: move.scheduledDate, scheduledTime: move.scheduledTime,
          ...plan.timing, blockedUntil: plan.times.blockedUntil }
      } else {
        if (change.action !== 'status') return bookingFailure('INVALID_INPUT', 400)
        if (!await checkPolicy({ action, original })) return bookingFailure('BOOKING_POLICY_UNAVAILABLE', 503)
        update = { status: statuses[change.intent.action] }
      }
      requireBranchAccess(fresh.scope, current.branchId)
      requireBranchAccess(fresh.scope, destination)
      const [row] = await tx.update(bookings).set({ ...update, version: current.version + 1, updatedAt: now })
        .where(and(eq(bookings.tenantId, tenantId), eq(bookings.id, id), eq(bookings.version, current.version))).returning()
      if (!row) return bookingFailure('APPOINTMENT_CHANGED', 409)
      if (move) await recordDepositMove(tx, {
        tenantId, appointmentId: row.id, from: current.branchId, to: destination, actorId: fresh.actor.id, key, now,
      })
      const reason = change.action === 'status' && change.intent.action === 'cancel' ? change.intent.reason : null
      if (reason !== null) await reserveCancellationRefund(tx, fresh.scope, row, fresh.actor.id, key, reason, now)
      if (action === 'no_show') await markNoShowDeposit(tx, fresh.scope, row, now)
      await tx.insert(events).values({ tenantId, appointmentId: row.id, version: row.version,
        kind: change.action === 'move' ? 'moved' : statuses[change.intent.action], branchId: row.branchId,
        actorId: fresh.actor.id, staffUserId: row.staffUserId, status: row.status,
        startsAt: row.startsAt, blockedUntil: row.blockedUntil, reason, recordedAt: now })
      await audit({ action: move ? 'update' : 'status_change', entityId: row.id, createdAt: now })
      return bookingSuccess({ id, version: row.version, status: row.status })
    })
    return { response, branchIds: [current.branchId, destination] }
  }
}

export const changeBooking = createBookingChanger()

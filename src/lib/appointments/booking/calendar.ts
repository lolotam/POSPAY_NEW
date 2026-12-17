import { and, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm'
import { attendanceOccurrences as shifts, branches, leaveDates, leaveRequests, tenants, serviceAppointments as bookings } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { isValidTimeZone } from '@/lib/branches/timezone'
import { approvedCoverage } from '@/lib/leave/calendar'
import { bookingDayBounds, bookingLocalDate } from './time'

export type BookingInterval = { startsAt: Date; blockedUntil: Date }
type Target = BookingInterval & { staffUserId: string; branchId: string; branchZone: string }
type Shift = Pick<typeof shifts.$inferSelect, 'workingDate' | 'timeZone' | 'startsAt' | 'endsAt' | 'branchId'>
type LeaveDay = { day: string; timeZone: string; boundStart: Date | null; boundEnd: Date | null }

export function intersectsBooking(booking: BookingInterval, start: Date, end: Date) {
  return start < end && booking.startsAt < end && start < booking.blockedUntil
}

export function bookingWorkingDates(booking: Target, workingDate: string) {
  const first = bookingLocalDate(booking.startsAt, booking.branchZone)
  const last = bookingLocalDate(new Date(booking.blockedUntil.getTime() - 1), booking.branchZone)
  const days = new Set([workingDate])
  for (const date = new Date(first); date.getTime() <= Date.parse(last); date.setUTCDate(date.getUTCDate() + 1)) {
    const day = date.toISOString().slice(0, 10)
    const bounds = bookingDayBounds(day, booking.branchZone)
    if (intersectsBooking(booking, bounds.start, bounds.end)) days.add(day)
  }
  return [...days]
}

export function leaveIntersectsBooking(booking: Target, workingDate: string, leave: LeaveDay) {
  if (!isValidTimeZone(leave.timeZone)) return true
  const captured = bookingDayBounds(leave.day, leave.timeZone)
  return bookingWorkingDates(booking, workingDate).includes(leave.day)
    || (!!leave.boundStart && !!leave.boundEnd && intersectsBooking(booking, leave.boundStart, leave.boundEnd))
    || intersectsBooking(booking, captured.start, captured.end)
}

export async function findBookingShift(tx: TenantDb, tenantId: string, booking: Target) {
  const rows = await tx.select().from(shifts).where(and(eq(shifts.tenantId, tenantId),
    eq(shifts.userId, booking.staffUserId), eq(shifts.branchId, booking.branchId), isNull(shifts.cancelledAt),
    lte(shifts.startsAt, booking.startsAt), gte(shifts.endsAt, booking.blockedUntil))).limit(2)
  return rows.length === 1 && isValidTimeZone(rows[0].timeZone) ? rows[0] : null
}

export async function bookingLeaveClear(tx: TenantDb, tenantId: string, booking: Target, shift: Shift) {
  const dates = bookingWorkingDates(booking, shift.workingDate)
  if ((await approvedCoverage(tx, tenantId, dates.map(workingDate => ({ workingDate, userId: booking.staffUserId })))).length) return false
  const leave = await tx.select({ day: leaveDates.day, timeZone: leaveRequests.timeZone,
    boundStart: shifts.startsAt, boundEnd: shifts.endsAt }).from(leaveDates)
    .innerJoin(leaveRequests, and(eq(leaveRequests.tenantId, tenantId), eq(leaveRequests.id, leaveDates.requestId),
      eq(leaveRequests.state, 'approved')))
    .leftJoin(shifts, and(eq(shifts.tenantId, tenantId), eq(shifts.id, leaveDates.occurrenceId)))
    .where(and(eq(leaveDates.tenantId, tenantId), eq(leaveDates.userId, booking.staffUserId), eq(leaveDates.active, true)))
  return !leave.some(day => leaveIntersectsBooking(booking, shift.workingDate, day))
}

export const blockingBooking = sql`${bookings.status} not in ('cancelled', 'no_show')`

export async function checkBookingCalendar(tx: TenantDb, tenantId: string, booking: Target, excludeId?: string) {
  const shift = await findBookingShift(tx, tenantId, booking)
  if (!shift || !await bookingLeaveClear(tx, tenantId, booking, shift)) return null
  const [conflict] = await tx.select({ id: bookings.id }).from(bookings).where(and(
    eq(bookings.tenantId, tenantId), eq(bookings.staffUserId, booking.staffUserId), blockingBooking,
    sql`${bookings.startsAt} < ${booking.blockedUntil.toISOString()} and ${booking.startsAt.toISOString()} < ${bookings.blockedUntil}`,
    excludeId ? sql`${bookings.id} <> ${excludeId}` : undefined,
  )).limit(1)
  return conflict ? null : shift
}

export async function liveStaffBookings(tx: TenantDb, tenantId: string, staffIds: string[]) {
  if (!staffIds.length) return []
  return tx.select({ booking: bookings, branchZone: sql<string>`coalesce(${branches.timezone}, ${tenants.timezone})` })
    .from(bookings).innerJoin(branches, and(eq(branches.tenantId, tenantId), eq(branches.id, bookings.branchId)))
    .innerJoin(tenants, eq(tenants.id, bookings.tenantId))
    .where(and(eq(bookings.tenantId, tenantId), inArray(bookings.staffUserId, staffIds), blockingBooking,
      sql`${bookings.blockedUntil} > clock_timestamp()`))
}

export async function approvedLeaveClashesWithBooking(tx: TenantDb, tenantId: string, userId: string, days: LeaveDay[]) {
  for (const { booking, branchZone } of await liveStaffBookings(tx, tenantId, [userId])) {
    if (!isValidTimeZone(branchZone)) return true
    const target = { ...booking, branchZone }
    const shift = await findBookingShift(tx, tenantId, target)
    if (days.some(day => leaveIntersectsBooking(target, shift?.workingDate ?? booking.scheduledDate, day))) return true
  }
  return false
}

type RosterShift = Shift & { id?: string; userId: string }
export async function rosterClashesWithBooking(tx: TenantDb, tenantId: string, ids: string[],
  proposed: RosterShift[], removed?: RosterShift) {
  const changes = removed ? [...proposed, removed] : proposed
  for (const { booking, branchZone } of await liveStaffBookings(tx, tenantId, ids)) {
    const related = (shift: RosterShift) => shift.userId === booking.staffUserId && shift.branchId === booking.branchId
    if (!changes.some(shift => related(shift) && intersectsBooking(booking, shift.startsAt, shift.endsAt))) continue
    if (!isValidTimeZone(branchZone)) return true
    const covers = (shift: RosterShift) => related(shift) && shift.startsAt <= booking.startsAt && shift.endsAt >= booking.blockedUntil
    const current = await tx.select().from(shifts).where(and(eq(shifts.tenantId, tenantId),
      eq(shifts.userId, booking.staffUserId), eq(shifts.branchId, booking.branchId), isNull(shifts.cancelledAt),
      lte(shifts.startsAt, booking.startsAt), gte(shifts.endsAt, booking.blockedUntil)))
    const projected = [...current.filter(row => row.id !== removed?.id), ...proposed.filter(covers)]
    if (projected.length !== 1 || !isValidTimeZone(projected[0].timeZone)
      || !await bookingLeaveClear(tx, tenantId, { ...booking, branchZone }, projected[0])) return true
  }
  return false
}


import { and, eq, gt, ilike, inArray, isNull, or, lt, lte, sql } from 'drizzle-orm'
import { z } from 'zod'
import { eligibleIds } from '@/lib/attendance/roster'
import { branchFilter, loadBranchScope, type BranchScope } from '@/lib/branches/scope'
import { loadBranchStaff } from '@/lib/branches/staff'
import { isValidTimeZone } from '@/lib/branches/timezone'
import { activities, branches, customers, items, serviceAppointments as bookings, serviceAppointmentEvents as events,
  serviceAppointmentLines as lines, serviceBookingBuffers as buffers, tenants, users } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { hashRequest } from '@/lib/idempotency/server'
import type { bookingAgendaQuerySchema, bookingOptionsQuerySchema } from '@/lib/validation/schemas/service-appointments'
import { authorizeBooking, canPerformBooking } from './access'
import { bookingFailure, bookingSuccess } from './http'
import { activeBookingActivity, bookingHistoryExists, bookingServiceExists } from './enablement'
import { bookableService } from './services'
import { bookingDayBounds, bookingLocalDate, bookingTimes } from './time'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import type { Identity } from '@/lib/attendance/access'
import { serviceDeposits } from '@/lib/db/schema'
import { authorizeDepositBranches } from '../deposits/access'
import { readDepositLiability } from '../deposits/liability'
import { fromMinor, toMinor } from '@/lib/money/money'
import type { ExcessMethod } from '../deposits/checkout-plan'

type Booking = typeof bookings.$inferSelect
export type BookingAccess = typeof authorizeBooking
const covers = (scope: BranchScope, id: string) => scope.mode === 'company' || scope.branchIds.includes(id)

export async function readBookingBranch(tx: TenantDb, tenantId: string, id: string) {
  const [row] = await tx.select({ branchZone: branches.timezone, tenantZone: tenants.timezone }).from(branches)
    .innerJoin(tenants, eq(tenants.id, branches.tenantId))
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, id), eq(branches.isActive, true)))
  if (!row || !isValidTimeZone(row.tenantZone)) return null
  const branchZone = row.branchZone ?? row.tenantZone
  return isValidTimeZone(branchZone) ? { ...row, branchZone } : null
}

export async function readBookingTarget(tx: TenantDb, tenantId: string, scope: BranchScope, id: string) {
  const [row] = await tx.select().from(bookings).where(and(eq(bookings.tenantId, tenantId),
    eq(bookings.id, id), branchFilter(scope, bookings.branchId)))
  return row
}

const canSell = async (tx: TenantDb, actor: Identity) => (await requireFreshPermission(tx, {
  userId: actor.id, accountId: actor.accountId, permission: 'createSales',
})).kind === 'granted'

const posState = (status: Booking['status']) => status === 'arrived' || status === 'completed'

async function supportsBookingPosDraft(tx: TenantDb, tenantId: string) {
  const [tenant] = await tx.select({ businessType: tenants.businessType }).from(tenants).where(eq(tenants.id, tenantId))
  return !!tenant && tenant.businessType !== 'restaurant'
}

export async function readBookingPosDraft(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  id: string, branchId: string, version: number) {
  const actor = await authorizeBooking.admit(tx, session)
  if (!actor || !await canSell(tx, actor)) return bookingFailure('FORBIDDEN', 403)
  const tenantId = session.user.tenantId
  const target = await readBookingTarget(tx, tenantId, scope, id)
  if (!target || target.branchId !== branchId || !await authorizeBooking(tx, session, branchId)) return bookingFailure('NOT_FOUND', 404)
  if (target.version !== version || !posState(target.status)) return bookingFailure('APPOINTMENT_CHANGED', 409)
  if (!await supportsBookingPosDraft(tx, tenantId)) return bookingFailure('POS_DRAFT_UNAVAILABLE', 409)
  if (!await canPerformBooking(tx, tenantId, branchId, target.staffUserId)) return bookingFailure('STAFF_UNAVAILABLE', 409)
  const [customer] = await tx.select({ id: customers.id }).from(customers)
    .where(and(eq(customers.tenantId, tenantId), eq(customers.id, target.customerId), isNull(customers.archivedAt)))
  if (!customer) return bookingFailure('NOT_FOUND', 404)
  const snapshots = await tx.select({ itemId: lines.itemId }).from(lines)
    .where(and(eq(lines.tenantId, tenantId), eq(lines.appointmentId, id))).orderBy(lines.position)
  const ids = [...new Set(snapshots.map(line => line.itemId))]
  if (!ids.length) return bookingFailure('SERVICE_UNAVAILABLE', 409)
  const active = await tx.select({ id: items.id, price: items.sellingPrice }).from(items)
    .where(and(bookableService(tenantId), inArray(items.id, ids)))
  if (active.length !== ids.length) return bookingFailure('SERVICE_UNAVAILABLE', 409)
  const [deposit] = await tx.select().from(serviceDeposits).where(and(eq(serviceDeposits.tenantId, tenantId),
    eq(serviceDeposits.appointmentId, id)))
  // A deposit that was already applied to a sale is never applied to another
  // one: the appointment that carries it was sold once, and the money of the
  // deposit was spent on that sale. The draft of a second invoice is refused.
  if (deposit?.saleId) return bookingFailure('DEPOSIT_CHECKOUT_CHANGED', 409)
  const [tenant] = await tx.select({ country: tenants.country, currency: tenants.currency })
    .from(tenants).where(eq(tenants.id, tenantId))
  const currency = deposit?.currency ?? tenant?.currency ?? 'KWD'
  // The money the deposit still holds: the refunds that were already paid out
  // and the ones that are already promised come out of it first.
  const liability = deposit ? await readDepositLiability(tx, deposit) : null
  if (liability?.checkedOut) return bookingFailure('DEPOSIT_CHECKOUT_CHANGED', 409)
  const available = liability?.free ?? BigInt(0)
  const prices = new Map(active.map(item => [item.id, toMinor(item.price ?? '0', currency)]))
  const price = snapshots.reduce((sum, line) => sum + (prices.get(line.itemId) ?? BigInt(0)), BigInt(0))
  // Station 4.11 (Carbon round 4, finding 6): the receipts of the deposit,
  // with the money that may still be spent. The screen of the point of sale
  // computes the ways the excess may leave the salon with them, over the
  // money the bill REALLY took: a discount or a redemption of points leaves
  // an excess that the price of the catalogue never showed.
  const sources = (liability?.sources ?? []).map(source => ({
    method: source.event.method,
    spendable: fromMinor(source.spendable, currency),
  }))
  // The ways the company may pay an excess out. The person may only do it
  // where the money may really leave the salon.
  const companyAllowed: ExcessMethod[] = ['cash', 'credit', 'bank_transfer']
  if (deposit?.currency === 'KWD' && tenant?.country === 'KW' && tenant.currency === 'KWD') companyAllowed.push('wamd')
  const payoutAllowed = !!(deposit && ['held', 'refund_due'].includes(deposit.state)
    && await authorizeDepositBranches(tx, session, 'payout', [branchId]))
  const choices: ExcessMethod[] = payoutAllowed ? companyAllowed : []
  // Station 4.11 (Carbon round 4, finding 9): the branch that collected the
  // deposit is only NAMED when it is inside the scope of the person.
  const collecting = deposit?.collectingBranchId ?? null
  const collectingView = collecting ? await authorizeDepositBranches(tx, session, 'view', [collecting]) : null
  return bookingSuccess({ appointment: { id, version, depositVersion: deposit?.version ?? null },
    deposit: { available: fromMinor(available, currency), choices, payoutAllowed, sources,
      collectingBranchId: collectingView ? collecting : null,
      due: fromMinor(price > available ? price - available : BigInt(0), currency),
      excess: fromMinor(available > price ? available - price : BigInt(0), currency) },
    customerId: customer.id, lines: snapshots.map(line => ({ ...line,
    performers: [{ userId: target.staffUserId, shareBps: 10000 }],
  })) })
}

function cursorBinding(session: TenantSessionContext, scope: BranchScope, operation: string, filters: object) {
  return hashRequest(operation, {
    tenantId: session.user.tenantId, userId: session.user.id, mode: scope.mode,
    branches: scope.mode === 'scoped' ? [...scope.branchIds].sort() : [],
  }, filters)
}

function cursorValue<T>(cursor: string | undefined, binding: string, schema: z.ZodType<T>) {
  if (cursor === undefined) return undefined
  if (cursor.length > 512 || !/^[\w-]+$/.test(cursor)) return null
  try {
    const decoded: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    const result = z.tuple([z.literal(binding), schema]).safeParse(decoded)
    return result.success ? result.data[1] : null
  } catch {
    return null
  }
}

function nextCursor(binding: string, value: unknown) {
  return Buffer.from(JSON.stringify([binding, value])).toString('base64url')
}

function publicBooking(row: Booking) {
  const { tenantId: _tenant, createdBy: _actor, ...data } = row
  return { ...data, serviceEndsAt: bookingTimes(row.startsAt, [row]).serviceEndsAt }
}

function needsResolution(row: Booking, eligible: boolean) {
  return !eligible && row.status !== 'cancelled' && row.status !== 'no_show'
}

export function bookingActions(row: Booking, now: Date, eligible: boolean) {
  const actions: string[] = []
  if (now < row.startsAt && (row.status === 'scheduled' || row.status === 'confirmed')) actions.push('move', 'cancel')
  if (now > row.startsAt && (row.status === 'scheduled' || row.status === 'confirmed')) actions.push('no_show')
  if (!eligible) return actions
  if (row.status === 'scheduled' && now < row.blockedUntil) actions.push('confirm')
  if (row.status === 'confirmed') actions.push('arrive')
  if (row.status === 'arrived') actions.push('complete')
  return actions
}

export async function readBookingAgenda(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  { branchId, day, staffUserId, cursor, pageSize = 50 }: z.infer<typeof bookingAgendaQuerySchema>, authorize = authorizeBooking) {
  const tenantId = session.user.tenantId
  const access = covers(scope, branchId) && await authorize(tx, session, branchId)
  if (!access) return bookingReadRefusal(tx, session, authorize)
  const zone = await readBookingBranch(tx, tenantId, branchId)
  if (!zone) return bookingFailure('INVALID_TIME_ZONE', 400)
  const binding = cursorBinding(session, access.scope, 'booking.agenda', { branchId, day, staffUserId })
  const after = cursorValue(cursor, binding, z.tuple([
    z.iso.datetime({ precision: 6 }), z.uuid(),
  ]))
  if (after === null) return bookingFailure('INVALID_CURSOR', 400)
  const { start, end } = bookingDayBounds(day, zone.branchZone)
  const rows = start < end ? await tx.select({
    reservation: bookings,
    cursorTime: sql<string>`to_char(${bookings.startsAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  }).from(bookings).where(and(eq(bookings.tenantId, tenantId), eq(bookings.branchId, branchId),
    staffUserId ? eq(bookings.staffUserId, staffUserId) : undefined,
    lt(bookings.startsAt, end), gt(bookings.blockedUntil, start),
    after ? sql`(${bookings.startsAt}, ${bookings.id}) > (${after[0]}::timestamptz, ${after[1]}::uuid)` : undefined,
  )).orderBy(bookings.startsAt, bookings.id).limit(pageSize + 1) : []
  const page = rows.slice(0, pageSize)
  const staffIds = [...new Set(page.map(({ reservation }) => reservation.staffUserId))]
  const customerIds = [...new Set(page.map(({ reservation }) => reservation.customerId))]
  const staffLabels = new Map((staffIds.length ? await tx.select({ id: users.id, name: users.fullName }).from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, staffIds))) : []).map(row => [row.id, row.name]))
  const customerLabels = new Map((customerIds.length ? await tx.select({ id: customers.id, name: customers.name }).from(customers)
    .where(and(eq(customers.tenantId, tenantId), inArray(customers.id, customerIds))) : []).map(row => [row.id, row.name]))
  const eligibility = new Map(await Promise.all(staffIds.map(async id =>
    [id, await canPerformBooking(tx, tenantId, branchId, id)] as const)))
  const results = page.map(({ reservation }) => ({
    ...publicBooking(reservation),
    staffName: staffLabels.get(reservation.staffUserId),
    customerName: customerLabels.get(reservation.customerId),
    needsResolution: needsResolution(reservation, eligibility.get(reservation.staffUserId) === true),
  }))
  const last = page.at(-1)
  return bookingSuccess({ rows: results, timeZone: zone.branchZone, canCreate: access.canCreate,
    nextCursor: rows.length > pageSize && last ? nextCursor(binding, [last.cursorTime, last.reservation.id]) : null })
}

export async function readBookingOptions(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  { branchId, kind, search = '', cursor, pageSize = 50 }: z.infer<typeof bookingOptionsQuerySchema>, authorize = authorizeBooking) {
  const tenantId = session.user.tenantId
  if (!covers(scope, branchId)) return bookingReadRefusal(tx, session, authorize)
  let access = await authorize(tx, session, branchId)
  if (!access && kind === 'staff') {
    const destination = await authorize(tx, session, branchId, 'move-destination')
    if (destination && (await readBookingNavigation(tx, session, scope, authorize)).length > 0) access = destination
  }
  if (!access) return bookingReadRefusal(tx, session, authorize)
  const binding = cursorBinding(session, access.scope, 'booking.options', { branchId, kind, search })
  const after = cursorValue(cursor, binding, z.uuid())
  if (after === null) return bookingFailure('INVALID_CURSOR', 400)
  const pattern = '%' + search.replace(/[\\%_]/g, '\\$&') + '%'
  let rows: { id: string; label: string }[]
  if (kind === 'customer') {
    rows = await tx.select({ id: customers.id, label: customers.name }).from(customers).where(and(
      eq(customers.tenantId, tenantId), isNull(customers.archivedAt),
      search ? ilike(customers.name, pattern) : undefined, after ? gt(customers.id, after) : undefined,
    )).orderBy(customers.id).limit(pageSize + 1)
  } else if (kind === 'service') {
    rows = await tx.select({ id: items.id, label: items.name, durationMinutes: items.durationMinutes,
      bufferMinutes: sql<number>`coalesce(${buffers.bufferMinutes}, 0)` }).from(items)
      .leftJoin(buffers, and(eq(buffers.tenantId, tenantId), eq(buffers.itemId, items.id)))
      .where(and(bookableService(tenantId), search ? ilike(items.name, pattern) : undefined,
        after ? gt(items.id, after) : undefined)).orderBy(items.id).limit(pageSize + 1)
  } else {
    const staff = (await loadBranchStaff(tx, tenantId, branchId)).filter(row =>
      (!after || row.id > after) && row.fullName.toLowerCase().includes(search.toLowerCase()))
    const eligible = await eligibleIds(tx, tenantId, staff.map(row => row.id))
    rows = staff.filter(row => eligible.has(row.id)).map(row => ({ id: row.id, label: row.fullName }))
      .sort((a, b) => a.id.localeCompare(b.id))
  }
  const page = rows.slice(0, pageSize)
  return bookingSuccess({ rows: page, nextCursor: rows.length > pageSize ? nextCursor(binding, page[page.length - 1].id) : null })
}

export async function readBookingDetail(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  id: string, cursor?: string, authorize = authorizeBooking) {
  if (!await authorize.admit(tx, session)) return bookingFailure('FORBIDDEN', 403)
  const tenantId = session.user.tenantId
  const target = await readBookingTarget(tx, tenantId, scope, id)
  const access = target && await authorize(tx, session, target.branchId)
  if (!access) return bookingFailure('NOT_FOUND', 404)
  const binding = cursorBinding(session, access.scope, 'booking.detail', { id, version: target.version })
  const after = cursorValue(cursor, binding, z.number().int().positive().max(2147483647))
  if (after === null) return bookingFailure('INVALID_CURSOR', 400)
  const history = await tx.select({
    version: events.version, branchId: events.branchId, staffUserId: events.staffUserId, status: events.status,
    startsAt: events.startsAt, blockedUntil: events.blockedUntil, recordedAt: events.recordedAt, kind: events.kind, reason: events.reason,
  }).from(events).where(and(eq(events.tenantId, tenantId), eq(events.appointmentId, id),
    branchFilter(scope, events.branchId), branchFilter(access.scope, events.branchId), lte(events.version, target.version),
    after ? gt(events.version, after) : undefined,
  )).orderBy(events.version).limit(51)
  const snapshots = await tx.select({ itemId: lines.itemId, position: lines.position, serviceName: lines.serviceName,
    durationMinutes: lines.durationMinutes, bufferMinutes: lines.bufferMinutes }).from(lines)
    .where(and(eq(lines.tenantId, tenantId), eq(lines.appointmentId, id))).orderBy(lines.position)
  const eligible = await canPerformBooking(tx, tenantId, target.branchId, target.staffUserId)
  const { rows: [clock] } = await tx.execute<{ now: string }>(sql`select clock_timestamp()::text as now`)
  const now = new Date(clock.now)
  const actions = bookingActions(target, now, eligible)
  const destinations = []
  if (actions.includes('move')) {
    for (const branch of await activeBookingBranches(tx, tenantId, scope)) {
      if (!await authorize(tx, session, branch.id, 'move-destination')) continue
      const zone = await readBookingBranch(tx, tenantId, branch.id)
      if (zone) destinations.push({ ...branch, timeZone: zone.branchZone, today: bookingLocalDate(now, zone.branchZone) })
    }
  }
  // The branch that collected the deposit of the appointment, and whether
  // the person may collect a deposit at all: the screen of the details
  // offers the collection and the payment link of the deposit only where the
  // money may really be taken (station 4.11).
  const [deposit] = await tx.select({ collectingBranchId: serviceDeposits.collectingBranchId })
    .from(serviceDeposits).where(and(eq(serviceDeposits.tenantId, tenantId),
      eq(serviceDeposits.appointmentId, id)))
  const collecting = deposit?.collectingBranchId ?? target.branchId
  const canCollect = !!(await authorizeDepositBranches(tx, session, 'collect', [collecting]))
  // Station 4.11 (Carbon round 4, finding 9): the branch that collected the
  // deposit is only NAMED when it is inside the scope of the person. A branch
  // outside the scope is never sent to the screen: the request for the
  // refunds of that branch would be refused anyway, and the name of a branch
  // the person may not see is a leak of the company.
  const collectingView = await authorizeDepositBranches(tx, session, 'view', [collecting])
  const collectingBranchId = collectingView ? collecting : null
  // Station 4.11 (Carbon round 4, finding 9): the card of the deposit is shown
  // to the people who may view the appointment or schedule it. The tools of the
  // collection stay inside the card: they are the ones the answer of
  // GET /[id]/deposit offers (canAgree and methods).
  const canSeeDeposit = !!(await authorizeDepositBranches(tx, session, 'view', [target.branchId]))
    || !!(await authorizeDepositBranches(tx, session, 'schedule', [target.branchId]))
  return bookingSuccess({ ...publicBooking(target), lines: snapshots, needsResolution: needsResolution(target, eligible),
    canPreparePos: posState(target.status) && eligible && await supportsBookingPosDraft(tx, tenantId) && await canSell(tx, access.actor),
    actions, destinations, events: history.slice(0, 50), collectingBranchId, canCollect, canSeeDeposit,
    nextCursor: history.length > 50 ? nextCursor(binding, history[49].version) : null })
}

function activeBookingBranches(tx: TenantDb, tenantId: string, scope: BranchScope) {
  return tx.select({ id: branches.id, name: branches.name, nameAr: branches.nameAr }).from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.isActive, true), branchFilter(scope, branches.id)))
    .orderBy(branches.name, branches.id)
}

export async function hasBookingNavigation(tx: TenantDb, session: TenantSessionContext, scope: BranchScope) {
  const actor = await authorizeBooking.admit(tx, session)
  if (!actor) return false
  const { tenantId } = session.user
  const freshScope = await loadBranchScope(tx, tenantId, actor.id)
  const [branch] = await tx.select({ id: branches.id }).from(branches)
    .innerJoin(activities, activeBookingActivity(tenantId, branches.activityId))
    .where(and(
      eq(branches.tenantId, tenantId), eq(branches.isActive, true),
      branchFilter(scope, branches.id), branchFilter(freshScope, branches.id),
      or(bookingServiceExists(tx, tenantId), bookingHistoryExists(tx, tenantId, branches.id)),
    )).limit(1)
  return Boolean(branch)
}

export async function readBookingNavigation(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  authorize = authorizeBooking) {
  if (!await authorize.admit(tx, session)) return []
  const available = await activeBookingBranches(tx, session.user.tenantId, scope)
  const visible = []
  for (const branch of available) {
    if (await authorize(tx, session, branch.id)) visible.push(branch)
  }
  return visible
}

export async function bookingReadRefusal(tx: TenantDb, session: TenantSessionContext, authorize: BookingAccess) {
  return await authorize.admit(tx, session) ? bookingFailure('NOT_FOUND', 404) : bookingFailure('FORBIDDEN', 403)
}


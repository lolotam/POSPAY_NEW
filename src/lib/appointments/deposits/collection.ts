import { randomUUID } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { accountingSettings, chartOfAccounts, customers, gatewayTransactions, items, posOpeningEntries, posProfiles, posProfileUsers, serviceAppointmentLines, serviceDepositEvents,
  serviceAppointments, serviceDeposits, tenants } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { visibleRow, type BranchScope } from '@/lib/branches/scope'
import { readDepositBankMode } from '@/lib/accounting/modes-of-payment'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'
import { lockTenantUsageForGL } from '@/lib/accounting/gl'
import { bookingClock } from '../booking/create'
import { bookingFailure, bookingSuccess, hasBookingConstraint, setBookingLockTimeout } from '../booking/http'
import { lockBookingRows } from '../booking/transaction'
import { depositBalance, depositMinor, quoteDepositLines } from './balance'
import { readDepositFacts } from './liability'
import { authorizeDepositBranches } from './access'
import { appendDepositEvent } from './posting'
import { hasDepositProviderReview, hasUncertainDepositCheckout, lockDepositOpening, lockServiceDeposit,
  writeDepositReceipt } from './transaction'
import { fromMinor, toMinor } from '@/lib/money/money'
import { covers } from '@/lib/attendance/access'

const version = z.number().int().positive().max(2147483647)
export const depositTermsSchema = z.strictObject({ amount: z.string().max(32), expectedAppointmentVersion: version })
const collectionFields = {
  amount: z.string().max(32), branchId: z.uuid(), expectedAppointmentVersion: version, expectedDepositVersion: version,
}
const shift = { openingId: z.uuid(), profileId: z.uuid() }
const proof = { confirmed: z.literal(true), reference: z.string().trim().min(1).max(160) }
export const depositCollectionSchema = z.discriminatedUnion('method', [
  z.strictObject({ ...collectionFields, ...shift, method: z.enum(['cash', 'knet', 'card']) }),
  z.strictObject({ ...collectionFields, ...proof, method: z.literal('wamd'), salonMobile: z.string() }),
  z.strictObject({ ...collectionFields, ...proof, method: z.literal('bank_transfer') }),
])
type Booking = typeof serviceAppointments.$inferSelect

export async function findDepositBooking(tx: TenantDb, tenantId: string, id: string) {
  const [booking] = await tx.select().from(serviceAppointments).where(and(eq(serviceAppointments.tenantId, tenantId),
    eq(serviceAppointments.id, id)))
  return booking
}

export function listDepositOpenings(tx: TenantDb, tenantId: string, branchId: string, userId: string) {
  return tx.select({ id: posOpeningEntries.id, profileId: posProfiles.id, name: posProfiles.name })
    .from(posOpeningEntries).innerJoin(posProfiles, and(eq(posProfiles.tenantId, tenantId),
      eq(posProfiles.id, posOpeningEntries.posProfileId), eq(posProfiles.branchId, branchId),
      eq(posProfiles.status, 'active'))).innerJoin(posProfileUsers, and(eq(posProfileUsers.tenantId, tenantId),
      eq(posProfileUsers.posProfileId, posProfiles.id), eq(posProfileUsers.userId, userId)))
    .where(and(eq(posOpeningEntries.tenantId, tenantId), eq(posOpeningEntries.branchId, branchId),
      eq(posOpeningEntries.userId, userId), eq(posOpeningEntries.status, 'open')))
}

export async function tenantPaymentInfo(tx: TenantDb, tenantId: string, lock = false) {
  const query = tx.select({ currency: tenants.currency, country: tenants.country, salonMobile: tenants.salonWamdMobile })
    .from(tenants).where(eq(tenants.id, tenantId))
  return (lock ? await query.for('share') : await query)[0]
}

export async function resolveDepositTender(tx: TenantDb, tenantId: string, currency: string,
  method: z.infer<typeof depositCollectionSchema>['method']) {
  const [cash] = method === 'cash' ? await tx.select({ id: chartOfAccounts.id })
    .from(accountingSettings).innerJoin(chartOfAccounts, and(eq(chartOfAccounts.tenantId, tenantId),
      eq(chartOfAccounts.id, accountingSettings.defaultCashAccountId)))
    .where(and(eq(accountingSettings.tenantId, tenantId), eq(chartOfAccounts.accountType, 'cash'),
      eq(chartOfAccounts.isActive, true), eq(chartOfAccounts.isGroup, false))) : []
  const account = method === 'cash' ? cash?.id : await readDepositBankMode(tx, tenantId, method, true, currency)
  if (!account) return null
  const [row] = await tx.select({ currency: chartOfAccounts.currency }).from(chartOfAccounts)
    .where(and(eq(chartOfAccounts.tenantId, tenantId), eq(chartOfAccounts.id, account)))
  return row?.currency === currency ? account : null
}

async function quoteBooking(tx: TenantDb, booking: Booking, currency: string) {
  const rows = await tx.select({ position: serviceAppointmentLines.position, itemId: serviceAppointmentLines.itemId,
    serviceName: serviceAppointmentLines.serviceName, price: items.sellingPrice })
    .from(serviceAppointmentLines).innerJoin(items, and(eq(items.tenantId, booking.tenantId),
      eq(items.id, serviceAppointmentLines.itemId)))
    .where(and(eq(serviceAppointmentLines.tenantId, booking.tenantId), eq(serviceAppointmentLines.appointmentId, booking.id)))
    .orderBy(serviceAppointmentLines.position)
  if (!rows.length) return null
  return quoteDepositLines(rows, currency)
}

export async function insertDepositTerms(tx: TenantDb, booking: Booking, actor: string, amount: string) {
  const info = await tenantPaymentInfo(tx, booking.tenantId)
  if (!info) return bookingFailure('NOT_FOUND', 404)
  let agreed: bigint
  try { agreed = depositMinor(amount, info.currency) } catch { return bookingFailure('DEPOSIT_INVALID_AMOUNT', 422) }
  const deposit = await insertQuotedDeposit(tx, booking, actor, info.currency, agreed)
  if (!deposit) return bookingFailure('DEPOSIT_QUOTE_CAP', 422)
  return bookingSuccess({ ...deposit, branchId: booking.branchId }, 201)
}

export async function insertQuotedDeposit(tx: TenantDb, booking: Booking, actor: string, currency: string, agreed: bigint) {
  const quote = await quoteBooking(tx, booking, currency)
  if (!quote || agreed > quote.total) return null
  const [deposit] = await tx.insert(serviceDeposits).values({
    tenantId: booking.tenantId, appointmentId: booking.id, customerId: booking.customerId, createdBy: actor,
    quotedTotal: fromMinor(quote.total, currency), quoteLines: quote.lines,
    currency, agreedAmount: fromMinor(agreed, currency),
    state: agreed === BigInt(0) ? 'zero' : 'awaiting',
  }).returning()
  return deposit
}

const eligible = (booking: Booking, now: Date) =>
  ['scheduled', 'confirmed', 'arrived'].includes(booking.status) && now < booking.blockedUntil

export async function readDeposit(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, id: string) {
  const { tenantId } = session.user
  const booking = await findDepositBooking(tx, tenantId, id)
  // The deposit is a child row of the appointment: the parent carries the branch
  // of the read, and it is checked here, against the scope of the person.
  if (!booking || !visibleRow(scope, booking)) return bookingFailure('NOT_FOUND', 404)
  const view = await authorizeDepositBranches(tx, session, 'view', [booking.branchId])
  if (!view) return bookingFailure('NOT_FOUND', 404)
  const collecting = await authorizeDepositBranches(tx, session, 'collect', [booking.branchId])
  const scheduling = await authorizeDepositBranches(tx, session, 'schedule', [booking.branchId])
  const info = await tenantPaymentInfo(tx, tenantId)
  if (!info) return bookingFailure('NOT_FOUND', 404)
  const [deposit] = await tx.select().from(serviceDeposits).where(and(eq(serviceDeposits.tenantId, tenantId),
    eq(serviceDeposits.appointmentId, id)))
  const approvalBranches = [booking.branchId, ...(deposit?.collectingBranchId ? [deposit.collectingBranchId] : [])]
  const canApprove = !!(deposit && await authorizeDepositBranches(tx, session, 'approve', approvalBranches))
  const visibleBranch = (branch: string | null) => branch && covers(view.scope, branch) ? branch : null
  const { collectingBranchId, earnedBranchId } = deposit ?? {}
  const history = deposit ? (await tx.select({
    id: serviceDepositEvents.id, kind: serviceDepositEvents.kind, branchId: serviceDepositEvents.branchId,
    fromBranchId: serviceDepositEvents.fromBranchId, toBranchId: serviceDepositEvents.toBranchId,
    method: serviceDepositEvents.method,
    occurredAt: serviceDepositEvents.occurredAt, amount: serviceDepositEvents.amount,
  }).from(serviceDepositEvents).where(and(eq(serviceDepositEvents.tenantId, tenantId),
    eq(serviceDepositEvents.depositId, deposit.id))).orderBy(serviceDepositEvents.sequence)).filter(event =>
    covers(view.scope, event.branchId) && (!event.fromBranchId || covers(view.scope, event.fromBranchId))
      && (!event.toBranchId || covers(view.scope, event.toBranchId))
  ).filter(event => !['approve', 'waive'].includes(event.kind) || canApprove) : []
  const quote = deposit ? null : await quoteBooking(tx, booking, info.currency)
  const now = await bookingClock(tx)
  const active = eligible(booking, now)
  const wamdEligible = info.country === 'KW' && info.currency === 'KWD'
  const bankMethods = ['knet', 'card', 'wamd', 'bank_transfer'] as const
  const available = await Promise.all(bankMethods.map(async method =>
    (method !== 'wamd' || (wamdEligible && info.salonMobile))
      && await readDepositBankMode(tx, tenantId, method, false, info.currency) ? method : null))
  const openings = collecting && active && deposit && ['awaiting', 'link_pending'].includes(deposit.state)
    ? await listDepositOpenings(tx, tenantId, booking.branchId, collecting.actor.id) : []
  const adjustmentOpenings = canApprove && collecting && deposit?.collectingBranchId
    ? await listDepositOpenings(tx, tenantId, deposit.collectingBranchId, collecting.actor.id) : []
  const balance = deposit && depositBalance({
    collected: toMinor(deposit.collected, deposit.currency), applied: toMinor(deposit.applied, deposit.currency),
    refunded: toMinor(deposit.refunded, deposit.currency), credited: toMinor(deposit.credited, deposit.currency),
    refundReserved: toMinor(deposit.refundReserved, deposit.currency),
  })
  // The deadline is projected from the one pending attempt inside the unique
  // pending index, and only while the deposit still waits for its link.
  let pendingLinkExpiresAt: string | null | undefined
  if (deposit?.state === 'link_pending') {
    const [attempt] = await tx.select({ expiresAt: gatewayTransactions.depositExpiresAt })
      .from(gatewayTransactions).where(and(eq(gatewayTransactions.tenantId, tenantId),
        eq(gatewayTransactions.depositId, deposit.id), eq(gatewayTransactions.status, 'pending'),
        eq(gatewayTransactions.reviewRequired, false)))
    const expires = attempt?.expiresAt
    const live = expires && expires > now && !await hasDepositProviderReview(tx, tenantId, deposit.id)
    pendingLinkExpiresAt = live ? expires.toISOString() : null
  }
  return bookingSuccess({
    appointmentVersion: booking.version, branchId: booking.branchId,
    deposit: deposit && balance && { id: deposit.id, version: deposit.version, state: deposit.state, currency: deposit.currency,
      quotedTotal: deposit.quotedTotal, agreedAmount: deposit.state === 'zero' ? fromMinor(BigInt(0), deposit.currency) : deposit.agreedAmount,
      applied: deposit.applied, refunded: deposit.refunded, credited: deposit.credited,
      reserved: deposit.refundReserved, remaining: fromMinor(balance.remaining, deposit.currency),
      free: fromMinor(balance.free, deposit.currency),
      collected: deposit.collected, collectingBranchId: visibleBranch(collectingBranchId ?? null),
      earnedBranchId: visibleBranch(earnedBranchId ?? null),
      ...(pendingLinkExpiresAt !== undefined && { pendingLinkExpiresAt }) },
    history, canApprove, adjustmentOpenings, currency: info.currency,
    quotedTotal: deposit?.quotedTotal ?? (quote && fromMinor(quote.total, info.currency)),
    salonMobile: collecting && wamdEligible ? info.salonMobile : null,
    canAgree: !!scheduling && active && !deposit && !!quote,
    openings,
    methods: collecting && active && deposit?.state === 'awaiting' ? ['cash', ...available.filter(Boolean)] :
      collecting && active && deposit?.state === 'link_pending' ? ['cash', ...available.filter(method => method === 'wamd')] : [],
  })
}

async function lockCollectionBooking(tx: TenantDb, session: TenantSessionContext, hinted: Booking,
  purpose: 'schedule' | 'collect', expectedVersion: number) {
  const { tenantId } = session.user
  const allowed = await authorizeDepositBranches(tx, session, purpose, [hinted.branchId])
  if (!allowed) return null
  const locked = await lockBookingRows(tx, tenantId, { actorId: allowed.actor.id, appointment: hinted, branchIds: [] },
    () => lockServiceDeposit(tx, tenantId, hinted.id))
  const current = locked?.current
  if (!current || current.version !== expectedVersion || current.branchId !== hinted.branchId) return null
  if (!await authorizeDepositBranches(tx, session, purpose, [current.branchId])) return null
  const [customer] = await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.tenantId, tenantId),
    eq(customers.id, current.customerId), isNull(customers.archivedAt))).for('share')
  const now = await bookingClock(tx)
  return customer && eligible(current, now) ? { current, actor: allowed.actor.id, now } : null
}

export async function agreeDeposit(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, id: string, key: string,
  input: z.infer<typeof depositTermsSchema>) {
  const booking = await findDepositBooking(tx, session.user.tenantId, id)
  if (!booking) return bookingFailure('NOT_FOUND', 404)
  await setBookingLockTimeout(tx)
  return writeDepositReceipt(tx, { session, appointmentId: id, key, branchId: booking.branchId,
    action: 'terms', purpose: 'schedule', intent: input }, async () => {
    const locked = await lockCollectionBooking(tx, session, booking, 'schedule', input.expectedAppointmentVersion)
    if (!locked) return bookingFailure('APPOINTMENT_CHANGED', 409)
    if (!visibleRow(scope, locked.current)) return bookingFailure('NOT_FOUND', 404)
    const [existing] = await tx.select({ id: serviceDeposits.id }).from(serviceDeposits)
      .where(and(eq(serviceDeposits.tenantId, booking.tenantId), eq(serviceDeposits.appointmentId, id)))
    if (existing) return bookingFailure('DEPOSIT_CHANGED', 409)
    return insertDepositTerms(tx, locked.current, locked.actor, input.amount)
  })
}

export async function collectDeposit(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, id: string, key: string,
  input: z.infer<typeof depositCollectionSchema>) {
  const booking = await findDepositBooking(tx, session.user.tenantId, id)
  if (!booking) return { response: bookingFailure('NOT_FOUND', 404) }
  const { tenantId } = booking
  let publish: (() => void) | undefined
  await setBookingLockTimeout(tx)
  const response = await writeDepositReceipt(tx, { session, appointmentId: id, key, branchId: input.branchId,
    action: 'collect', purpose: 'collect', intent: input }, async () => {
    if (booking.branchId !== input.branchId) return bookingFailure('DEPOSIT_BRANCH_CHANGED', 409)
    const access = await authorizeDepositBranches(tx, session, 'collect', [booking.branchId])
    if (!access) return bookingFailure('NOT_FOUND', 404)
    const openingId = 'openingId' in input ? input.openingId : null
    if ('openingId' in input && !await lockDepositOpening(tx, { ...input, tenantId, userId: access.actor.id })) {
      return bookingFailure('DEPOSIT_SHIFT_REQUIRED', 409)
    }
    const locked = await lockCollectionBooking(tx, session, booking, 'collect', input.expectedAppointmentVersion)
    if (!locked) return bookingFailure('APPOINTMENT_CHANGED', 409)
    if (!visibleRow(scope, locked.current)) return bookingFailure('NOT_FOUND', 404)
    const [deposit] = await tx.select().from(serviceDeposits)
      .where(and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.appointmentId, id))).for('update')
    if (deposit && toMinor(deposit.collected, deposit.currency) > BigInt(0)) {
      return bookingFailure('DEPOSIT_ALREADY_COLLECTED', 409)
    }
    const replacingLink = deposit?.state === 'link_pending' && ['cash', 'wamd'].includes(input.method)
    if (!deposit || deposit.version !== input.expectedDepositVersion || (deposit.state !== 'awaiting' && !replacingLink)) {
      return bookingFailure('DEPOSIT_CHANGED', 409)
    }
    if (await hasDepositProviderReview(tx, tenantId, deposit.id) ||
        await hasUncertainDepositCheckout(tx, tenantId, deposit.id)) return bookingFailure('DEPOSIT_PROVIDER_REVIEW', 409)
    let amount: bigint
    try { amount = depositMinor(input.amount, deposit.currency) } catch { return bookingFailure('DEPOSIT_INVALID_AMOUNT', 422) }
    if (amount <= BigInt(0) || amount !== toMinor(deposit.agreedAmount, deposit.currency)) {
      return bookingFailure('DEPOSIT_AMOUNT_CHANGED', 422)
    }
    if (input.method === 'wamd') {
      const info = await tenantPaymentInfo(tx, tenantId, true)
      if (info?.country !== 'KW' || info.currency !== 'KWD' || deposit.currency !== 'KWD'
        || !info.salonMobile || info.salonMobile !== input.salonMobile) return bookingFailure('DEPOSIT_WAMD_CHANGED', 409)
    }
    const method = input.method
    // Station 0189: follow accounting_settings -> tenant_usage (slot 12) ->
    // modes_of_payment -> chart_of_accounts (slot 13) before resolveDepositTender
    // locks modes_of_payment FOR SHARE.
    const settings = await readCustomerAdvancesAccount(tx, tenantId)
    await lockTenantUsageForGL(tx, tenantId)
    const account = await resolveDepositTender(tx, tenantId, deposit.currency, method)
    if (!account) return bookingFailure('DEPOSIT_TENDER_UNAVAILABLE', 422)
    if (replacingLink) {
      const closed = await tx.update(gatewayTransactions).set({
        status: 'cancelled', depositClosedAt: locked.now, depositCloseReason: 'counter_collection', updatedAt: locked.now,
      }).where(and(eq(gatewayTransactions.tenantId, tenantId), eq(gatewayTransactions.depositId, deposit.id),
        eq(gatewayTransactions.status, 'pending'))).returning({ id: gatewayTransactions.id })
      if (closed.length !== 1) return bookingFailure('DEPOSIT_LINK_CHANGED', 409)
    }
    const facts = await readDepositFacts(tx, deposit)
    const eventId = randomUUID()
    const postingDate = new Intl.DateTimeFormat('sv-SE', { timeZone: booking.timeZone }).format(locked.now)
    publish = await appendDepositEvent(tx, {
      id: eventId, tenantId, depositId: deposit.id, branchId: booking.branchId, actorId: locked.actor,
      actorKind: 'staff', kind: 'collect', operationId: key, sequence: (facts.at(-1)?.sequence ?? 0) + 1,
      method, amount: input.amount,
      currency: deposit.currency, occurredAt: locked.now, postingState: 'disabled', posOpeningEntryId: openingId,
      salonWamdMobileSnapshot: method === 'wamd' && 'salonMobile' in input ? input.salonMobile : null,
      transferReference: 'reference' in input ? input.reference : null,
    }, {
      appointmentId: id, customerId: deposit.customerId, collectingBranchId: booking.branchId,
      currentBookingBranchId: booking.branchId, initiatorId: locked.actor, purpose: 'booking', status: 'held',
      beforeLiability: '0', afterLiability: input.amount, cashRegisterId: 'profileId' in input ? input.profileId : undefined,
    }, { date: postingDate, tenderAccountId: account, fiscalYearId: settings.currentFiscalYearId })
    const [funded] = await tx.update(serviceDeposits).set({
      collected: input.amount, collectingBranchId: booking.branchId, state: 'held',
      version: deposit.version + 1, updatedAt: locked.now,
    }).where(and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.id, deposit.id),
      eq(serviceDeposits.version, deposit.version), eq(serviceDeposits.state, deposit.state)))
      .returning({ version: serviceDeposits.version })
    if (!funded) return bookingFailure('DEPOSIT_CHANGED', 409)
    return bookingSuccess({ id: deposit.id, eventId, state: 'held', amount: fromMinor(amount, deposit.currency),
      version: funded.version }, replacingLink ? 202 : 200)
  })
  return { response, publish }
}

export function collectionConflict(error: unknown) {
  return hasBookingConstraint(error, '23505', ['service_deposit_event_transfer_key'])
    ? bookingFailure('DEPOSIT_TRANSFER_ALREADY_USED', 409) : null
}

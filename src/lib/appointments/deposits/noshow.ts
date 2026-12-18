import { randomUUID } from 'node:crypto'
import { and, eq, inArray, lt, or } from 'drizzle-orm'
import { z } from 'zod'
import { customers, gatewayTransactions, serviceAppointments, serviceDeposits } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { visibleRow, type BranchScope } from '@/lib/branches/scope'
import { fromMinor } from '@/lib/money/money'
import { authorizeBooking } from '../booking/access'
import { bookingClock } from '../booking/create'
import { bookingFailure, bookingSuccess, setBookingLockTimeout } from '../booking/http'
import { lockBookingUsers } from '../booking/transaction'
import { authorizeDepositBranches } from './access'
import { depositMinor } from './balance'
import { findDepositBooking } from './collection'
import { convertDepositCredit } from './credit'
import { readDepositLiability } from './liability'
import { appendDepositEvent, depositCollectionAccount } from './posting'
import { reserveCancellationRefund } from './refunds'
import { hasDepositProviderReview, hasUncertainDepositCheckout, lockAppointmentDeposit, writeDepositReceipt } from './transaction'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'

export const noShowDispositionSchema = z.strictObject({
  method: z.enum(['refund', 'credit']), amount: z.string().max(32),
  expectedAppointmentVersion: z.number().int().positive(), expectedDepositVersion: z.number().int().positive(),
})

/** Called with the booking/staff and appointment deposit keys already held. */
export async function markNoShowDeposit(tx: TenantDb, scope: BranchScope,
  booking: { tenantId: string; id: string; branchId?: string | null }, now: Date) {
  const where = and(eq(serviceDeposits.tenantId, booking.tenantId), eq(serviceDeposits.appointmentId, booking.id))
  const [deposit] = await tx.select().from(serviceDeposits).where(where).for('update')
  if (!deposit) return
  // The attempt is a child row of the deposit: the branch of the parent is
  // checked at the write, so no row of a branch outside the scope is written.
  if (!visibleRow(scope, booking)) return
  if (deposit.state === 'awaiting' || deposit.state === 'link_pending') {
    await tx.update(gatewayTransactions).set({ status: 'cancelled', depositClosedAt: now,
      depositCloseReason: 'booking_no_show', updatedAt: now }).where(and(
      eq(gatewayTransactions.tenantId, booking.tenantId), eq(gatewayTransactions.depositId, deposit.id),
      eq(gatewayTransactions.status, 'pending')))
    await tx.update(serviceDeposits).set({ state: 'unpaid_closed', version: deposit.version + 1, updatedAt: now }).where(where)
  } else if (deposit.state === 'held') {
    await tx.update(serviceDeposits).set({ state: 'decision_due', version: deposit.version + 1, updatedAt: now }).where(where)
  }
}

export async function readNoShowAttention(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  customerId?: string) {
  const { tenantId } = session.user
  if (!await authorizeBooking.admit(tx, session)) return bookingFailure('FORBIDDEN', 403)
  const now = await bookingClock(tx)
  const candidates = await tx.select({ booking: serviceAppointments, deposit: serviceDeposits, customerName: customers.name })
    .from(serviceAppointments).leftJoin(serviceDeposits, and(eq(serviceDeposits.tenantId, tenantId),
      eq(serviceDeposits.appointmentId, serviceAppointments.id)))
    .innerJoin(customers, and(eq(customers.tenantId, tenantId), eq(customers.id, serviceAppointments.customerId)))
    .where(and(eq(serviceAppointments.tenantId, tenantId),
      customerId ? eq(serviceAppointments.customerId, customerId) : undefined,
      or(eq(serviceAppointments.status, 'no_show'),
        and(inArray(serviceAppointments.status, ['scheduled', 'confirmed']), lt(serviceAppointments.startsAt, now)))))
  const rows = []
  let count = 0
  for (const { booking, deposit, customerName } of candidates) {
    // The parent of the deposit carries the branch of the row: a row of another
    // branch is not visible to the person, so it is not listed at all.
    if (!visibleRow(scope, booking)) continue
    if (!await authorizeBooking(tx, session, booking.branchId)) continue
    if (booking.status === 'no_show') count++
    if (booking.status === 'no_show' && !['decision_due', 'refund_due'].includes(deposit?.state ?? '')) continue
    if (booking.status !== 'no_show' && deposit?.state !== 'held') continue
    rows.push({ id: booking.id, status: booking.status, branchId: booking.branchId, customerId: booking.customerId, customerName,
      startsAt: booking.startsAt, version: booking.version, depositVersion: deposit?.version,
      amount: deposit ? fromMinor((await readDepositLiability(tx, deposit)).remaining, deposit.currency) : null,
      currency: deposit?.currency, state: deposit?.state,
      canDecide: !!(deposit?.collectingBranchId && await authorizeDepositBranches(tx, session, 'approve',
        [booking.branchId, deposit.collectingBranchId])) })
  }
  return bookingSuccess({ rows, count })
}

export async function disposeNoShow(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, id: string, key: string,
  input: z.infer<typeof noShowDispositionSchema>) {
  const { tenantId } = session.user
  const hint = await findDepositBooking(tx, tenantId, id)
  if (!hint) return bookingFailure('NOT_FOUND', 404)
  await setBookingLockTimeout(tx)
  return writeDepositReceipt(tx, { session, appointmentId: id, branchId: hint.branchId, key,
    action: 'disposition', purpose: 'approve', intent: input }, async () => {
    await lockBranchTableBills(tx, tenantId, hint.branchId)
    await lockAppointmentDeposit(tx, tenantId, id)
    const booking = await findDepositBooking(tx, tenantId, id)
    if (!visibleRow(scope, booking)) return bookingFailure('NOT_FOUND', 404)
    const where = and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.appointmentId, id))
    const [deposit] = await tx.select().from(serviceDeposits).where(where).for('update')
    if (!booking || booking.branchId !== hint.branchId || booking.status !== 'no_show' || booking.version !== input.expectedAppointmentVersion ||
      !deposit || deposit.state !== 'decision_due' || deposit.version !== input.expectedDepositVersion ||
      !deposit.collectingBranchId) return bookingFailure('DEPOSIT_CHANGED', 409)
    const access = await authorizeDepositBranches(tx, session, 'approve', [booking.branchId, deposit.collectingBranchId])
    if (!access || !await lockBookingUsers(tx, tenantId, [access.actor.id])) return bookingFailure('NOT_FOUND', 404)
    if (!await authorizeDepositBranches(tx, session, 'approve', [booking.branchId, deposit.collectingBranchId]))
      return bookingFailure('NOT_FOUND', 404)
    if (await hasDepositProviderReview(tx, tenantId, deposit.id) || await hasUncertainDepositCheckout(tx, tenantId, deposit.id))
      return bookingFailure('DEPOSIT_PROVIDER_REVIEW', 409)
    const { facts, remaining, sources, free } = await readDepositLiability(tx, deposit)
    let amount
    try { amount = depositMinor(input.amount, deposit.currency) } catch { return bookingFailure('DEPOSIT_INVALID_AMOUNT', 422) }
    if (remaining <= BigInt(0) || amount !== free) return bookingFailure('DEPOSIT_REMAINING_CAP', 422)
    const now = await bookingClock(tx)
    if (input.method === 'refund') {
      await reserveCancellationRefund(tx, scope, booking, access.actor.id, key, 'No-show refund decision', now, 'no_show')
      await appendDepositEvent(tx, { id: randomUUID(), tenantId, depositId: deposit.id, operationId: key,
        sequence: (facts.at(-1)?.sequence ?? 0) + 1, kind: 'decision', method: null, amount: '0',
        currency: deposit.currency, branchId: booking.branchId, actorKind: 'staff', actorId: access.actor.id,
        approverId: access.actor.id, reason: 'No-show refund decision', occurredAt: now, postingState: 'not_applicable' }, {
        appointmentId: id, customerId: deposit.customerId, collectingBranchId: deposit.collectingBranchId,
        currentBookingBranchId: booking.branchId, initiatorId: access.actor.id, purpose: 'no_show',
        status: 'refund_due', beforeLiability: input.amount, afterLiability: input.amount,
      })
      return bookingSuccess({ id: deposit.id, state: 'refund_due' })
    }
    let sequence = facts.at(-1)?.sequence ?? 0
    let balance = free
    for (const receipt of sources) {
      const share = receipt.spendable
      if (share <= BigInt(0)) continue
      const eventId = randomUUID()
      const credit = fromMinor(share, deposit.currency)
      // The money of a receipt that WAS booked is the money of the liability of
      // the customer; the money of a receipt that was NEVER booked is the
      // money of the account it came in through.
      const posted = receipt.event.postingState === 'posted'
      const accountId = posted
        ? receipt.event.advanceAccountId
        : await depositCollectionAccount(tx, tenantId, deposit.currency, receipt.event.method,
          receipt.event.tenderAccountId)
      const creditTransactionId = await convertDepositCredit(tx, {
        tenantId, customerId: deposit.customerId, sourceId: deposit.id, actorId: access.actor.id, eventId,
        amount: credit, currency: deposit.currency,
        date: new Intl.DateTimeFormat('sv-SE', { timeZone: booking.timeZone }).format(now),
        allocations: [{ accountId, amount: credit, posted }],
      })
      await appendDepositEvent(tx, { id: eventId, tenantId, depositId: deposit.id, operationId: key,
        kind: 'credit', sequence: ++sequence, amount: credit, currency: deposit.currency, branchId: booking.branchId,
        actorId: access.actor.id, actorKind: 'staff', approverId: access.actor.id, reason: 'No-show credit decision',
        sourceEventId: receipt.event.id, creditTransactionId,
        occurredAt: now, postingState: 'not_applicable' }, {
        appointmentId: id, customerId: deposit.customerId, collectingBranchId: deposit.collectingBranchId,
        currentBookingBranchId: booking.branchId, initiatorId: access.actor.id, purpose: 'no_show',
        status: 'settled', beforeLiability: fromMinor(balance, deposit.currency),
        afterLiability: fromMinor(balance - share, deposit.currency),
      })
      balance -= share
    }
    if (balance !== BigInt(0)) throw new Error('DEPOSIT_INVALID_BALANCE')
    await tx.update(serviceDeposits).set({ state: 'settled', version: deposit.version + 1, updatedAt: now }).where(where)
    return bookingSuccess({ id: deposit.id, state: 'settled' })
  })
}

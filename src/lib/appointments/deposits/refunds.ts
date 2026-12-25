import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { accountingSettings, customers, gatewayTransactions, serviceDepositRefundInstructions,
  serviceDepositRefunds, serviceDeposits, tenants } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'
import { lockGLAccounts } from '@/lib/accounting/gl'
import { readBankAccountId, readDepositBankMode } from '@/lib/accounting/modes-of-payment'
import { normalizeGccPhone } from '@/lib/utils/phone'
import { visibleRow, type BranchScope } from '@/lib/branches/scope'
import { fromMinor, toMinor } from '@/lib/money/money'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
import { bookingClock } from '../booking/create'
import { bookingFailure, bookingSuccess, hasBookingConstraint, setBookingLockTimeout } from '../booking/http'
import { lockBookingUsers } from '../booking/transaction'
import { authorizeDepositBranches } from './access'
import { depositMinor } from './balance'
import { findDepositBooking, listDepositOpenings } from './collection'
import { convertDepositCredit } from './credit'
import { depositCustomerLockMode } from './customer-lock'
import { readDepositLiability } from './liability'
import { appendDepositEvent, depositCollectionAccount } from './posting'
import { hasDepositProviderReview, lockDepositOpening, lockAppointmentDeposit, writeDepositReceipt } from './transaction'

const version = z.number().int().positive().max(2147483647)
const reference = z.string().trim().min(1).max(160)
const methods = z.enum(['cash', 'wamd', 'bank_transfer', 'credit'])
export const refundSelection = z.strictObject({
  version, method: methods, amount: z.string().max(32), destination: z.string().trim().max(64).optional(),
})
const payoutFields = { version, reference, confirmed: z.literal(true), openingId: z.uuid().optional(), profileId: z.uuid().optional() }
// A payout proves itself with a reference. The store credit of the customer is
// not a payout: it has no reference of its own, so the reference is optional
// for it. A payout without a reference is refused by the server.
const creditFields = { version, reference: reference.optional(), confirmed: z.literal(true), openingId: z.uuid().optional(), profileId: z.uuid().optional() }
export const refundConfirmation = z.strictObject(creditFields)
export const refundReconciliation = z.discriminatedUnion('outcome', [
  z.strictObject({ ...payoutFields, outcome: z.literal('paid') }),
  z.strictObject({ version, reference, outcome: z.enum(['unknown', 'unpaid']) }),
])
type Mutation =
  | { action: 'selectRefund'; input: z.infer<typeof refundSelection> }
  | { action: 'confirmRefund'; input: z.infer<typeof refundConfirmation> }
  | { action: 'reconcileRefund'; input: z.infer<typeof refundReconciliation> }

function refundView(query: Pick<TenantDb, 'select'>) {
  return query.select({ refund: serviceDepositRefunds, deposit: serviceDeposits, instruction: serviceDepositRefundInstructions })
    .from(serviceDepositRefunds).innerJoin(serviceDeposits, and(
      eq(serviceDeposits.tenantId, serviceDepositRefunds.tenantId), eq(serviceDeposits.id, serviceDepositRefunds.depositId),
    )).leftJoin(serviceDepositRefundInstructions, and(
      eq(serviceDepositRefundInstructions.tenantId, serviceDepositRefunds.tenantId),
      eq(serviceDepositRefundInstructions.refundId, serviceDepositRefunds.id),
    ))
}

const openRefund = () => and(eq(serviceDepositRefunds.state, 'due'),
  or(isNull(serviceDepositRefundInstructions.id), inArray(serviceDepositRefundInstructions.state, ['selected', 'uncertain'])),
  sql`NOT EXISTS (SELECT 1 FROM public.service_deposit_events AS payout
    WHERE payout.tenant_id = ${serviceDepositRefunds.tenantId}
      AND payout.refund_id = ${serviceDepositRefunds.id} AND payout.kind = 'refund')`)

export async function reserveCancellationRefund(tx: TenantDb, scope: BranchScope,
  booking: { tenantId: string; id: string; branchId?: string | null }, actor: string,
  operationId: string, reason: string | null, now: Date, purpose: 'cancel' | 'no_show' = 'cancel') {
  const [deposit] = await tx.select().from(serviceDeposits).where(and(
    eq(serviceDeposits.tenantId, booking.tenantId), eq(serviceDeposits.appointmentId, booking.id),
  )).for('update')
  if (!deposit || deposit.state === 'zero' || deposit.state === 'settled' || deposit.state === 'unpaid_closed') return
  if (deposit.state === 'link_pending' || deposit.state === 'awaiting') {
    // The attempt is a child row of the deposit: the branch of the parent is
    // checked at the write, so no row of a branch outside the scope is written.
    if (!visibleRow(scope, booking)) return
    await tx.update(gatewayTransactions).set({ status: 'cancelled', depositClosedAt: now,
      depositCloseReason: 'booking_cancelled', updatedAt: now }).where(and(
      eq(gatewayTransactions.tenantId, booking.tenantId), eq(gatewayTransactions.depositId, deposit.id),
      eq(gatewayTransactions.status, 'pending'),
    ))
    await tx.update(serviceDeposits).set({ state: 'unpaid_closed', version: deposit.version + 1, updatedAt: now })
      .where(and(eq(serviceDeposits.tenantId, booking.tenantId), eq(serviceDeposits.id, deposit.id)))
    return
  }
  const { remaining, reserved } = await readDepositLiability(tx, deposit)
  if (remaining <= BigInt(0) || !deposit.collectingBranchId) return
  if (remaining > reserved) {
    await tx.insert(serviceDepositRefunds).values({
      tenantId: booking.tenantId, depositId: deposit.id, operationId, purpose,
      amount: fromMinor(remaining - reserved, deposit.currency), currency: deposit.currency, branchId: deposit.collectingBranchId,
      requestedBy: actor, reason, state: 'due',
    })
  }
  await tx.update(serviceDeposits).set({ state: 'refund_due', version: deposit.version + 1, updatedAt: now })
    .where(and(eq(serviceDeposits.tenantId, booking.tenantId), eq(serviceDeposits.id, deposit.id)))
}

function validDestination(method: z.infer<typeof methods>, destination?: string) {
  if (method === 'cash' || method === 'credit') return destination === undefined ? null : undefined
  if (method === 'wamd') return destination && /^\+965[0-9]{8}$/.test(destination) ? destination : undefined
  const iban = destination?.replaceAll(' ', '').toUpperCase()
  if (!iban || !/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(iban)) return undefined
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, char => String(char.charCodeAt(0) - 55))
  return BigInt(digits) % BigInt(97) === BigInt(1) ? iban : undefined
}

function mask(destination: string | null | undefined) {
  return destination ? `••••${destination.slice(-4)}` : null
}

export async function listDepositRefunds(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  branch: string, appointment?: string) {
  const { tenantId } = session.user
  const access = await authorizeDepositBranches(tx, session, 'payout', [branch])
  if (!access) return bookingFailure('NOT_FOUND', 404)
  const rows = await refundView(tx).where(and(eq(serviceDepositRefunds.tenantId, tenantId),
    eq(serviceDepositRefunds.branchId, branch), openRefund(),
    appointment ? eq(serviceDeposits.appointmentId, appointment) : undefined,
  )).orderBy(desc(serviceDepositRefunds.createdAt), desc(serviceDepositRefunds.id)).limit(100)
  const [tenant] = await tx.select({ country: tenants.country, currency: tenants.currency }).from(tenants)
    .where(eq(tenants.id, tenantId))
  const wm = tenant?.country === 'KW' && tenant.currency === 'KWD'
  // The money the salon still owes on every deposit of the queue: EVERY open
  // request of the deposit, not only the request of the row. The customer is
  // owed the sum of them, and the till shows that sum.
  const depositIds = [...new Set(rows.map(({ refund }) => refund.depositId))]
  const openTotals = new Map<string, { amount: bigint; currency: string }>()
  if (depositIds.length) {
    const open = await tx.select({ depositId: serviceDepositRefunds.depositId, amount: serviceDepositRefunds.amount,
      currency: serviceDepositRefunds.currency })
      .from(serviceDepositRefunds).leftJoin(serviceDepositRefundInstructions, and(
        eq(serviceDepositRefundInstructions.tenantId, serviceDepositRefunds.tenantId),
        eq(serviceDepositRefundInstructions.refundId, serviceDepositRefunds.id),
      )).where(and(eq(serviceDepositRefunds.tenantId, tenantId),
        inArray(serviceDepositRefunds.depositId, depositIds), openRefund()))
    for (const row of open) {
      const current = openTotals.get(row.depositId) ?? { amount: BigInt(0), currency: row.currency }
      current.amount += toMinor(row.amount, row.currency)
      openTotals.set(row.depositId, current)
    }
  }
  return bookingSuccess({ openings: rows.length ? await listDepositOpenings(tx, tenantId, branch, access.actor.id) : [],
    rows: rows.map(({ refund, deposit, instruction }) => ({
    id: refund.id, appointmentId: deposit.appointmentId, collectingBranchId: refund.branchId,
    state: instruction?.state ?? 'due', version: instruction?.version ?? 1, amount: refund.amount,
    currency: refund.currency, purpose: refund.purpose, method: instruction?.method ?? refund.checkoutMethod,
    maskedDestination: mask(instruction?.destination),
    // The whole money the salon still owes on this deposit.
    openTotal: fromMinor(openTotals.get(refund.depositId)?.amount ?? BigInt(0), refund.currency),
    // The money of a returned deposit is owed to the customer: the staff
    // chooses between a payout and the store credit of the customer.
    methods: refund.checkoutMethod ? [refund.checkoutMethod]
      : [...(wm ? ['cash', 'wamd', 'bank_transfer'] : ['cash', 'bank_transfer']),
        ...(refund.purpose === 'return' ? ['credit'] : [])],
  })) })
}

export function refundConflict(error: unknown) {
  return hasBookingConstraint(error, '23505', ['service_deposit_event_transfer_key',
    'service_deposit_event_cash_voucher_key', 'service_deposit_event_refund_key',
    'service_deposit_event_refund_transfer_key', 'service_deposit_instruction_transfer_key',
    'service_deposit_instruction_cash_voucher_key', 'service_deposit_refund_open_key',
    'service_deposit_refund_operation_key'])
    ? bookingFailure('DEPOSIT_REFUND_ALREADY_RECORDED', 409) : null
}

export async function readRefundDestination(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  appointmentId: string, refundId: string) {
  const [row] = await refundView(tx).where(and(eq(serviceDepositRefunds.tenantId, session.user.tenantId),
    eq(serviceDepositRefunds.id, refundId), eq(serviceDeposits.appointmentId, appointmentId), openRefund()))
  // The refund is a child row of the deposit: its branch is the branch of the
  // row, and a row of another branch is not visible to the person.
  if (!row || !visibleRow(scope, row.refund)) return bookingFailure('NOT_FOUND', 404)
  if (!row?.instruction?.destination || !await authorizeDepositBranches(tx, session, 'payout', [row.refund.branchId])) {
    return bookingFailure('NOT_FOUND', 404)
  }
  return bookingSuccess({ destination: row.instruction.destination })
}

export async function mutateDepositRefund(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  appointmentId: string, refundId: string, key: string, mutation: Mutation) {
  const { tenantId } = session.user
  const where = and(eq(serviceDepositRefunds.tenantId, tenantId), eq(serviceDepositRefunds.id, refundId),
    eq(serviceDeposits.appointmentId, appointmentId))
  const [hint] = await refundView(tx).where(where)
  if (!hint || !visibleRow(scope, hint.refund)) return { response: bookingFailure('NOT_FOUND', 404) }
  const branchId = hint.refund.branchId
  // The publishers of the events of the deposit: they run AFTER the commit
  // of the transaction, and there may be more than one of them (a payout that
  // is funded by more than one receipt writes one event per receipt).
  const publishers: (() => void)[] = []
  await setBookingLockTimeout(tx)
  const response = await writeDepositReceipt(tx, { session, appointmentId, refundId, key, branchId,
    action: mutation.action, purpose: 'payout', intent: mutation.input }, async () => {
    const access = await authorizeDepositBranches(tx, session, 'payout', [branchId])
    if (!access) return bookingFailure('NOT_FOUND', 404)
    const paying = mutation.action === 'confirmRefund' ||
      (mutation.action === 'reconcileRefund' && mutation.input.outcome === 'paid')
    const openingFields = 'openingId' in mutation.input ? mutation.input : null
    const cash = paying && hint.instruction?.method === 'cash'
    let openingId: string | undefined
    if (cash) {
      if (!openingFields?.openingId || !openingFields.profileId || !await lockDepositOpening(tx, {
        tenantId, userId: access.actor.id, branchId, openingId: openingFields.openingId, profileId: openingFields.profileId,
      })) return bookingFailure('DEPOSIT_SHIFT_REQUIRED', 409)
      openingId = openingFields.openingId
    } else if (openingFields?.openingId || openingFields?.profileId) return bookingFailure('INVALID_INPUT', 422)

    if (hint.refund.purpose === 'no_show') await lockBranchTableBills(tx, tenantId, branchId)
    await lockAppointmentDeposit(tx, tenantId, appointmentId)
    const [locked] = await refundView(tx).where(where).for('update', { of: serviceDeposits })
    if (!locked || locked.deposit.state !== 'refund_due' || locked.refund.state !== 'due'
      || locked.deposit.collectingBranchId !== branchId) return bookingFailure('DEPOSIT_REFUND_CHANGED', 409)
    const { refund, deposit, instruction } = locked
    if (await hasDepositProviderReview(tx, tenantId, deposit.id)) return bookingFailure('DEPOSIT_PROVIDER_REVIEW', 409)
    if (mutation.input.version !== (instruction?.version ?? 1)) return bookingFailure('DEPOSIT_REFUND_CHANGED', 409)
    if (!await lockBookingUsers(tx, tenantId, [access.actor.id])
      || !await authorizeDepositBranches(tx, session, 'payout', [branchId])) return bookingFailure('NOT_FOUND', 404)
    // Station 4.11 (Carbon round 4, finding 5): the money of a returned
    // deposit may become the store credit of the customer, and the write of
    // the credit takes the row of the customer FOR UPDATE. A writer that took
    // that row FOR SHARE and raised the lock afterwards met another writer of
    // the same customer on the two rows in the opposite order (40P01). The
    // lock is therefore taken FOR UPDATE from the start when the operation may
    // convert the money of the deposit into the credit of the customer, and
    // FOR SHARE otherwise (docs/pospay/LOCK_ORDER.md).
    const [customer] = await tx.select({ id: customers.id, mobile: customers.mobilePhone, phone: customers.phone })
      .from(customers)
      .where(and(eq(customers.tenantId, tenantId), eq(customers.id, deposit.customerId)))
      .for(depositCustomerLockMode({ paying, method: locked.instruction?.method }))
    if (!customer) return bookingFailure('NOT_FOUND', 404)
    const booking = await findDepositBooking(tx, tenantId, appointmentId)
    if (!booking) return bookingFailure('NOT_FOUND', 404)
    const { facts, remaining, reserved, fundingByRefund } = await readDepositLiability(tx, deposit)
    const funding = fundingByRefund.get(refundId)
    if (!funding) return bookingFailure('DEPOSIT_REFUND_CHANGED', 409)
    const amount = toMinor(refund.amount, refund.currency)
    const otherReserved = reserved - amount
    // The cap of the money of the deposit is the cap of the row of the
    // deposit: the row carries the money that is promised, and the database
    // refuses a write that promises it twice. The answer of the route for
    // that refusal is the conflict DEPOSIT_CHANGED (409), so the branch of
    // the application that answered DEPOSIT_REMAINING_CAP is dead: the
    // database answers before the application can.
    const now = await bookingClock(tx)
    // When the last open request of the deposit is settled, the money that is
    // left waits for the no-show decision if the visit was missed: it is not
    // held again, or readNoShowAttention and disposeNoShow lose it.
    const remainingState = remaining === amount ? 'settled'
      : otherReserved > BigInt(0) ? 'refund_due'
      : booking.status === 'no_show' ? 'decision_due' : 'held'

    if (mutation.action === 'selectRefund') {
      if (instruction) return bookingFailure('DEPOSIT_REFUND_CHANGED', 409)
      try {
        if (depositMinor(mutation.input.amount, refund.currency) !== amount) return bookingFailure('DEPOSIT_REMAINING_CAP', 422)
      } catch { return bookingFailure('DEPOSIT_INVALID_AMOUNT', 422) }
      const { method } = mutation.input
      if (refund.checkoutMethod && refund.checkoutMethod !== method) return bookingFailure('DEPOSIT_EXCESS_METHOD', 409)
      // The store credit of the customer is a choice of the staff for the money
      // of a returned deposit only: every other refund is paid out.
      if (method === 'credit' && refund.purpose !== 'return') return bookingFailure('DEPOSIT_CREDIT_UNAVAILABLE', 422)
      const destination = validDestination(method, mutation.input.destination)
      if (destination === undefined) return bookingFailure('DEPOSIT_REFUND_DESTINATION', 422)
      if (method === 'wamd') {
        if (!destination || ![customer.mobile, customer.phone].some(
          phone => normalizeGccPhone(phone ?? '', 'KW') === destination,
        )) {
          return bookingFailure('DEPOSIT_REFUND_DESTINATION', 422)
        }
        if (!await wamdPayoutEligible(tx, tenantId, refund.currency, destination)) {
          return bookingFailure('DEPOSIT_WAMD_CHANGED', 422)
        }
      }
      const account = method === 'cash' || method === 'credit' ? null
        : await readDepositBankMode(tx, tenantId, method, true, refund.currency)
      if (method !== 'cash' && method !== 'credit' && !account) return bookingFailure('DEPOSIT_TENDER_UNAVAILABLE', 422)
      await tx.insert(serviceDepositRefundInstructions).values({
        tenantId, depositId: deposit.id, refundId, branchId: refund.branchId, selectedBy: access.actor.id, method, destination, bankAccountId: account,
      })
      return bookingSuccess({ id: refundId, state: 'selected', version: 2, method, maskedDestination: mask(destination) })
    }

    if (!instruction || !['selected', 'uncertain'].includes(instruction.state)) return bookingFailure('DEPOSIT_REFUND_CHANGED', 409)
    if (mutation.action === 'confirmRefund' && instruction.state === 'uncertain') return bookingFailure('DEPOSIT_REFUND_UNCERTAIN', 409)
    const proof = mutation.input.reference
    // A payout proves itself with a reference; the store credit of the customer
    // is not a payout and has no reference of its own.
    if (instruction.method !== 'credit' && !proof) return bookingFailure('INVALID_INPUT', 422)
    if (instruction.method === 'credit' && mutation.action === 'reconcileRefund')
      return bookingFailure('DEPOSIT_REFUND_CHANGED', 409)
    const scope = and(eq(serviceDepositRefundInstructions.tenantId, tenantId),
      eq(serviceDepositRefundInstructions.id, instruction.id), eq(serviceDepositRefundInstructions.version, instruction.version))
    if (!paying && mutation.action === 'reconcileRefund') {
      const unknown = mutation.input.outcome === 'unknown'
      // Station 4.11 (Carbon round 4, finding 2): the request that replaces a
      // refused one is written BEFORE the refusal. The database refuses a
      // refusal that leaves the money of the customer without a request
      // (P4015): the money of the customer is never promised twice.
      if (!unknown) await tx.insert(serviceDepositRefunds).values({
        tenantId, depositId: deposit.id, operationId: key, purpose: refund.purpose, amount: refund.amount,
        currency: refund.currency, branchId, requestedBy: access.actor.id, reason: 'Verified nonpayment', state: 'due',
        checkoutMethod: refund.checkoutMethod,
        // Station 4.11 (Carbon round 7): an adjustment request is refused by
        // the database when it names no approver, so the request that replaces
        // the refused payout keeps the approver of the original request.
        approvedBy: refund.approvedBy,
        // Station 4.11 (Carbon round 5, finding 5): the request that replaces
        // the refused one NAMES it, so the database can refuse a writer that
        // refuses two payouts with a single replacement.
        replacesRefundId: refundId,
      })
      await tx.update(serviceDepositRefundInstructions).set({
        state: unknown ? 'uncertain' : 'rejected', evidence: proof, updatedAt: now, version: instruction.version + 1,
      }).where(scope)
      await appendDepositEvent(tx, {
        id: randomUUID(), tenantId, depositId: deposit.id, sequence: (facts.at(-1)?.sequence ?? 0) + 1,
        operationId: key, kind: 'decision', amount: '0', currency: refund.currency, branchId,
        actorId: access.actor.id, actorKind: 'staff', postingState: 'not_applicable', occurredAt: now,
        reason: unknown ? 'Payout outcome uncertain' : 'Verified nonpayment',
      }, {
        appointmentId, customerId: deposit.customerId, collectingBranchId: branchId, currentBookingBranchId: booking.branchId,
        initiatorId: refund.requestedBy, purpose: refund.purpose, status: unknown ? 'uncertain' : 'rejected',
        beforeLiability: fromMinor(remaining, refund.currency), afterLiability: fromMinor(remaining, refund.currency),
      })
      return bookingSuccess({ id: refundId, state: unknown ? 'uncertain' : 'rejected', version: instruction.version + 1 })
    }

    // The money of a returned deposit may become the store credit of the
    // customer instead of a payout (station 4.11). The money of a deposit is
    // money of the customer: the salon decides how it is paid out, and the
    // credit is never automatic: the staff chooses it.
    if (instruction.method === 'credit') {
      // The store credit of the customer is a choice of the staff for the money
      // of a RETURNED deposit only, and a request that names the method of
      // the excess is paid out with that method. The request is read again
      // here, at the moment the money of the customer moves: the database
      // refuses the same rules (P4017).
      if (refund.purpose !== 'return') return bookingFailure('DEPOSIT_CREDIT_UNAVAILABLE', 422)
      if (refund.checkoutMethod && refund.checkoutMethod !== instruction.method) {
        return bookingFailure('DEPOSIT_EXCESS_METHOD', 409)
      }
      // The credit is ONE transaction of the customer with one line per receipt
      // that funds it: the money of a receipt that WAS booked is the money of
      // the liability of the customer, and the money of a receipt that was
      // NEVER booked is the money of the account it came in through.
      const allocations: { accountId: string | null; amount: string; posted: boolean; eventId: string }[] = []
      for (const part of funding) {
        const posted = part.event.postingState === 'posted'
        const accountId = posted
          ? part.event.advanceAccountId
          : await depositCollectionAccount(tx, tenantId, refund.currency, part.event.method, part.event.tenderAccountId)
        allocations.push({ accountId, amount: fromMinor(part.amount, refund.currency), posted, eventId: part.event.id })
      }
      const creditEventId = randomUUID()
      const creditTransactionId = await convertDepositCredit(tx, {
        tenantId, customerId: deposit.customerId, sourceId: deposit.id, actorId: access.actor.id, eventId: creditEventId,
        amount: fromMinor(amount, refund.currency), currency: refund.currency,
        date: new Intl.DateTimeFormat('sv-SE', { timeZone: booking.timeZone }).format(now),
        allocations: allocations.map(part => ({ accountId: part.accountId, amount: part.amount, posted: part.posted })),
      })
      // Station 4.11 (Carbon round 5, finding 2): the credit is written as
      // ONE event per receipt that funds it, and every event names the
      // receipt its money came from. The money of the customer is one credit
      // of the customer, and the ledger of the deposit tells which receipt
      // paid for it.
      let creditLeft = remaining
      let creditSequence = facts.at(-1)?.sequence ?? 0
      for (const [index, part] of allocations.entries()) {
        const before = creditLeft
        creditLeft -= toMinor(part.amount, refund.currency)
        publishers.push(await appendDepositEvent(tx, {
          id: index === 0 ? creditEventId : randomUUID(), tenantId, depositId: deposit.id, operationId: key, kind: 'credit',
          sequence: ++creditSequence, amount: part.amount,
          currency: refund.currency, branchId, actorId: access.actor.id, actorKind: 'staff', approverId: access.actor.id,
          reason: 'The money of the deposit became the store credit of the customer',
          sourceEventId: part.eventId, creditTransactionId, occurredAt: now, postingState: 'not_applicable',
        }, {
          appointmentId, customerId: deposit.customerId, collectingBranchId: branchId, currentBookingBranchId: booking.branchId,
          initiatorId: refund.requestedBy, purpose: refund.purpose, status: 'credited',
          beforeLiability: fromMinor(before, refund.currency),
          afterLiability: fromMinor(creditLeft, refund.currency),
          payoutReference: creditTransactionId,
        }))
      }
      await tx.update(serviceDepositRefundInstructions).set({
        state: 'confirmed', evidence: creditTransactionId, updatedAt: now, version: instruction.version + 1,
      }).where(scope)
      await tx.update(serviceDeposits).set({
        state: remainingState,
        updatedAt: now, version: deposit.version + 1,
      }).where(and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.id, deposit.id)))
      return bookingSuccess({ id: refundId, state: 'confirmed', version: instruction.version + 1 })
    }

    let account = instruction.bankAccountId
    if (instruction.method === 'cash') {
      if (!openingId) return bookingFailure('DEPOSIT_SHIFT_REQUIRED', 409)
      const drawer = await loadShiftDrawerEntry(tx, tenantId, openingId)
      if (!drawer) return bookingFailure('DEPOSIT_SHIFT_REQUIRED', 409)
      const summary = await computeShiftDrawerSummary({ db: tx, tenantId, entry: drawer, currency: refund.currency })
      if (toMinor(summary.expectedCash, refund.currency) < amount) return bookingFailure('DEPOSIT_DRAWER_SHORT', 422)
      const [settings] = await tx.select({ id: accountingSettings.defaultCashAccountId }).from(accountingSettings)
        .where(eq(accountingSettings.tenantId, tenantId)).for('share')
      account = settings?.id ?? null
    } else {
      if (instruction.method === 'wamd' &&
          !await wamdPayoutEligible(tx, tenantId, refund.currency, instruction.destination)) {
        return bookingFailure('DEPOSIT_WAMD_CHANGED', 422)
      }
      if (!await readBankAccountId(tx, tenantId, account, refund.currency)) {
        return bookingFailure('DEPOSIT_TENDER_UNAVAILABLE', 422)
      }
    }
    if (!account) return bookingFailure('DEPOSIT_TENDER_UNAVAILABLE', 422)
    // A gateway refund is bound to its own gateway receipt: the reference of
    // the provider belongs to the receipt of the provider that funded it, and
    // never to another receipt of the same deposit.
    const gatewaySource = funding.map(part => part.event).find(event => event.gatewayTransactionId)
    const [gateway] = gatewaySource?.gatewayTransactionId ? await tx.select({
      providerRef: gatewayTransactions.providerRef, orderRef: gatewayTransactions.orderRef,
    }).from(gatewayTransactions).where(and(eq(gatewayTransactions.tenantId, tenantId),
      eq(gatewayTransactions.depositId, deposit.id), eq(gatewayTransactions.id, gatewaySource.gatewayTransactionId))) : []
    // Station 4.11 (Carbon round 6, finding 3): the payout is written as ONE
    // voucher per receipt that funds it, so the accounts of the ledger are
    // taken ONCE, before the first voucher, in the order of their identifier
    // (docs/pospay/LOCK_ORDER.md, slot 13). A voucher per receipt took the
    // accounts in the order of the RECEIPTS, and met a writer that took them
    // in the order of their identifiers in the opposite order (40P01).
    // Station 0189: lock accounting_settings FOR SHARE before lockGLAccounts
    // takes tenant_usage (slot 12) and chart_of_accounts (slot 13) so non-cash
    // refunds (bank_transfer/wamd; the methods enum has no knet or card) follow
    // accounting_settings -> tenant_usage before appendDepositEvent reads settings (posting.ts:99).
    await readCustomerAdvancesAccount(tx, tenantId)
    await lockGLAccounts(tx, tenantId, [account, ...funding
      .filter(part => part.event.postingState === 'posted')
      .map(part => part.event.advanceAccountId)])
    // Station 4.11 (Carbon round 5, finding 2): the payout is written as ONE
    // event per receipt that funds it, and every event names the receipt its
    // money came from. The ledger of the deposit then replays exactly: the
    // receipt that was never booked is never charged with the money of
    // another receipt, and the Customer Advances account carries the money
    // of the receipts that were booked and of no other.
    let left = remaining
    let sequence = facts.at(-1)?.sequence ?? 0
    let firstEventId: string | undefined
    for (const part of funding) {
      const before = left
      left -= part.amount
      const eventId = randomUUID()
      firstEventId = firstEventId ?? eventId
      publishers.push(await appendDepositEvent(tx, {
        id: eventId, tenantId, depositId: deposit.id, sequence: ++sequence,
        operationId: key, kind: 'refund', amount: fromMinor(part.amount, refund.currency), currency: refund.currency,
        branchId, actorId: access.actor.id, actorKind: 'staff', postingState: 'disabled', occurredAt: now,
        method: instruction.method, refundId, sourceEventId: part.event.id, reason: refund.reason,
        reference: proof, transferReference: instruction.method === 'cash' ? null : proof,
        posOpeningEntryId: openingId ?? null,
      }, {
        appointmentId, customerId: deposit.customerId, collectingBranchId: branchId, currentBookingBranchId: booking.branchId,
        initiatorId: refund.requestedBy, purpose: refund.purpose, status: 'confirmed',
        beforeLiability: fromMinor(before, refund.currency), afterLiability: fromMinor(left, refund.currency),
        cashRegisterId: openingFields?.profileId, destinationLastFour: instruction.destination?.slice(-4), payoutReference: proof,
        // The reference of the gateway belongs to the receipt of the provider
        // that funded the payout, and to no other receipt of the deposit.
        gatewayReference: part.event.id === gatewaySource?.id ? (gateway?.providerRef ?? gateway?.orderRef) : undefined,
      }, { date: new Intl.DateTimeFormat('sv-SE', { timeZone: booking.timeZone }).format(now), tenderAccountId: account,
        allocations: [{ accountId: part.event.advanceAccountId,
          amount: fromMinor(part.amount, refund.currency), posted: part.event.postingState === 'posted' }] }))
    }
    await tx.update(serviceDepositRefundInstructions).set({
      state: 'confirmed', evidence: proof, updatedAt: now, version: instruction.version + 1,
    }).where(scope)
    await tx.update(serviceDeposits).set({
      state: remainingState,
      updatedAt: now, version: deposit.version + 1,
    }).where(and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.id, deposit.id)))
    return bookingSuccess({ id: refundId, eventId: firstEventId, state: 'confirmed', version: instruction.version + 1,
      maskedDestination: mask(instruction.destination) })
  })
  return { response, publish: publishers.length ? () => publishers.forEach(send => send()) : undefined }
}

async function wamdPayoutEligible(tx: TenantDb, tenantId: string, currency: string, destination: string | null) {
  if (!validDestination('wamd', destination ?? undefined)) return false
  const [tenant] = await tx.select({ country: tenants.country, currency: tenants.currency, salon: tenants.salonWamdMobile })
    .from(tenants).where(eq(tenants.id, tenantId)).for('share')
  return tenant?.country === 'KW' && tenant.currency === 'KWD' && currency === 'KWD'
    && destination !== tenant.salon
}

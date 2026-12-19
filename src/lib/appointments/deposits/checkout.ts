import { randomUUID } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import type { z } from 'zod'
import { accountingSettings, gatewayTransactions, sales, serviceAppointmentLines, serviceDepositRefundInstructions,
  serviceDepositRefunds, serviceDeposits } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'
import { resolveBankAccountId } from '@/lib/accounting/modes-of-payment'
import { lockGLAccounts, planGLPosting } from '@/lib/accounting/gl'
import { fromMinor, toMinor } from '@/lib/money/money'
import { lockSaleForPayment } from '@/lib/payments/gateways/sale-lock'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
import { visibleRow, type BranchScope } from '@/lib/branches/scope'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { bookingClock } from '../booking/create'
import { setBookingLockTimeout } from '../booking/http'
import { lockBookingUsers } from '../booking/transaction'
import { authorizeDepositBranches } from './access'
import { depositMinor } from './balance'
import { planDepositCheckout, type appointmentCheckoutSchema, type ExcessMethod } from './checkout-plan'
import { findDepositBooking, insertQuotedDeposit, resolveDepositTender, tenantPaymentInfo } from './collection'
import { convertDepositCredit } from './credit'
import { allocateDepositSources, depositLeftovers, readDepositLiability, readOpenDepositRefunds } from './liability'
import { depositExcessChoices } from './excess-choices'
import { appendDepositEvent, depositCollectionAccount } from './posting'
import { hasDepositProviderReview, hasUncertainDepositCheckout, lockAppointmentDeposit } from './transaction'

export async function lockDepositCheckoutSale(tx: TenantDb, tenantId: string, saleId: string) {
  await lockSaleForPayment(tx, tenantId, saleId)
  const [sale] = await tx.select({ status: sales.status }).from(sales)
    .where(and(eq(sales.tenantId, tenantId), eq(sales.id, saleId))).for('update')
  return sale
}

export async function prepareDepositCheckout(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, input: {
  appointment: z.infer<typeof appointmentCheckoutSchema>; saleId: string; actorId: string
  branchId: string; customerId?: string | null; currency: string; bill: string
  lines: { itemId?: string; quantity: number; performers?: { userId: string; shareBps: number }[] }[]
}) {
  const { tenantId } = session.user
  const { appointment, branchId, currency } = input
  await setBookingLockTimeout(tx)
  await lockBranchTableBills(tx, tenantId, branchId)
  await lockAppointmentDeposit(tx, tenantId, appointment.id)
  const booking = await findDepositBooking(tx, tenantId, appointment.id)
  if (!booking || !visibleRow(scope, booking)) throw new Error('DEPOSIT_CHECKOUT_CHANGED')
  if (!booking || booking.branchId !== branchId || booking.customerId !== input.customerId ||
      booking.version !== appointment.version || !['arrived', 'completed'].includes(booking.status)) {
    throw new Error('DEPOSIT_CHECKOUT_CHANGED')
  }
  // A new invoice is invisible until commit. Reserve its sale key before the user and customer locks.
  if (await lockDepositCheckoutSale(tx, tenantId, input.saleId)) throw new Error('DEPOSIT_CHECKOUT_CHANGED')
  if (!await lockBookingUsers(tx, tenantId, [input.actorId, booking.staffUserId])) throw new Error('DEPOSIT_CHECKOUT_CHANGED')
  const expected = await tx.select({ id: serviceAppointmentLines.itemId }).from(serviceAppointmentLines).where(and(
    eq(serviceAppointmentLines.tenantId, tenantId), eq(serviceAppointmentLines.appointmentId, appointment.id),
  ))
  const ordered = input.lines.map(line => line.itemId).sort()
  if (input.lines.length !== expected.length || expected.map(line => line.id).sort().some((id, i) => id !== ordered[i]) ||
      input.lines.some(line => line.quantity !== 1 || line.performers?.length !== 1 ||
        line.performers[0].userId !== booking.staffUserId || line.performers[0].shareBps !== 10000)) {
    throw new Error('DEPOSIT_CHECKOUT_LINES')
  }
  const where = and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.appointmentId, appointment.id))
  const [deposit] = await tx.select().from(serviceDeposits).where(where).for('update')
  if ((deposit?.version ?? null) !== appointment.depositVersion || (deposit && deposit.currency !== currency)) {
    throw new Error('DEPOSIT_CHECKOUT_CHANGED')
  }
  // A deposit that was paid back in full keeps no money for the sale, and a
  // deposit that waits for a refund keeps only the money that refund has not
  // claimed. Both are settled at the till like a deposit that was never taken.
  if (deposit && !['held', 'zero', 'awaiting', 'link_pending', 'unpaid_closed', 'settled', 'refund_due']
    .includes(deposit.state)) {
    throw new Error('DEPOSIT_CHECKOUT_CHANGED')
  }
  // A deposit that was already applied to a sale is never applied to another
  // one: the appointment that carries it was sold once, and the money of the
  // deposit was spent on that sale. A second invoice for the same appointment
  // would take the money of the customer twice.
  if (deposit?.saleId) throw new Error('DEPOSIT_CHECKOUT_CHANGED')
  if (deposit && (await hasDepositProviderReview(tx, tenantId, deposit.id) ||
      await hasUncertainDepositCheckout(tx, tenantId, deposit.id))) throw new Error('DEPOSIT_PROVIDER_REVIEW')
  const liability = deposit ? await readDepositLiability(tx, deposit) : null
  if (liability?.checkedOut) throw new Error('DEPOSIT_CHECKOUT_CHANGED')
  const facts = liability?.facts ?? []
  const sources = liability?.sources ?? []
  const bill = toMinor(input.bill, currency)
  const available = liability?.free ?? BigInt(0)
  // The deposit pays the bill of the sale with its oldest receipts first, so
  // the excess of the sale is funded by the receipts that are left after the
  // bill: the methods of the payment link are offered only when one of
  // THOSE receipts is a receipt of the payment link.
  const leftovers = depositLeftovers(sources, bill < available ? bill : available)
  // The ways the excess may leave the salon. The shared helper runs over the
  // receipts that are left after the bill of the sale, so the screen of the
  // point of sale and the server offer and accept the same ways (station 4.11).
  const allowed: ExcessMethod[] = []
  if (appointment.excess && deposit && await authorizeDepositBranches(tx, session, 'payout', [branchId])) {
    const tenant = await tenantPaymentInfo(tx, tenantId)
    const companyAllowed: ExcessMethod[] = ['cash', 'credit', 'bank_transfer']
    if (tenant?.country === 'KW' && currency === 'KWD') companyAllowed.push('wamd')
    allowed.push(...depositExcessChoices({
      sources: sources.map(source => ({
        method: source.event.method, spendable: fromMinor(source.spendable, currency),
      })),
      applied: fromMinor(bill < available ? bill : available, currency),
      currency,
      payoutAllowed: true,
      allowed: companyAllowed,
    }))
  }
  const plan = planDepositCheckout(bill, available, appointment.excess &&
    { method: appointment.excess.method, amount: depositMinor(appointment.excess.amount, currency) }, allowed)
  const amount = fromMinor(plan.applied, currency)
  const allocations = allocateDepositSources(sources, plan.applied)
    .map(part => ({ event: part.event, amount: fromMinor(part.amount, currency) }))
  const openRefunds = deposit ? await readOpenDepositRefunds(tx, deposit) : []
  return { amount, allocations, plan, booking, currency, deposit, facts, sources, leftovers,
    remaining: liability?.remaining ?? BigInt(0), openRefund: openRefunds[0]?.refund ?? null, where }
}

/**
 * Declares the accounts the checkout of a deposit writes, so the sale takes
 * them with the accounts of its own voucher: every account of the ledger is
 * then locked once, in the order of its identifier (docs/pospay/LOCK_ORDER.md).
 *
 * @param tx - The transaction of the company
 * @param tenantId - The company of the deposit
 * @param checkout - The checkout of the deposit
 * @param method - The way the excess of the deposit is paid out
 * @param currency - The currency of the deposit
 */
export async function planDepositCheckoutPosting(tx: TenantDb, tenantId: string, checkout: {
  allocations: { event: { advanceAccountId: string | null } }[]
  sources: { event: { advanceAccountId: string | null; postingState?: string; method?: string | null;
    tenderAccountId?: string | null } }[]
}, method: ExcessMethod | undefined, currency: string, appliedAccounts: readonly string[] = []) {
  const settings = await readCustomerAdvancesAccount(tx, tenantId)
  if (!settings?.autoPostSales) return
  // The accounts of the money of the deposit that the sale applies are part
  // of the plan too: they are written by the voucher of the sale, and every
  // account of the ledger is then locked once, in the order of its
  // identifier (docs/pospay/LOCK_ORDER.md).
  const accounts: string[] = [...appliedAccounts]
  if (method === 'credit') {
    if (settings.advanceAccountId) accounts.push(settings.advanceAccountId)
    for (const source of checkout.sources) {
      if (source.event.postingState === 'posted') {
        if (source.event.advanceAccountId) accounts.push(source.event.advanceAccountId)
        continue
      }
      // The money of a receipt that was NEVER booked is booked now, on the
      // account it came in through: the voucher of the credit writes that
      // account, so it is taken with the accounts of the voucher of the sale.
      const tender = await depositCollectionAccount(tx, tenantId, currency, source.event.method ?? null,
        source.event.tenderAccountId ?? null)
      if (tender) accounts.push(tender)
    }
  } else if (method) {
    const tender = method === 'cash'
      ? (await tx.select({ cash: accountingSettings.defaultCashAccountId }).from(accountingSettings)
        .where(eq(accountingSettings.tenantId, tenantId)))[0]?.cash ?? null
      : await resolveBankAccountId(tx, tenantId, currency)
    if (tender) accounts.push(tender)
    // The advance accounts of the receipts that fund the excess are written by
    // the voucher of the payout: they are taken with the accounts of the
    // voucher of the sale, so every account of the ledger is locked once, in
    // the order of its identifier (docs/pospay/LOCK_ORDER.md). Without them a
    // payout and a collection of another branch lock the same accounts in
    // opposite orders and deadlock.
    for (const source of checkout.sources) {
      if (source.event.advanceAccountId) accounts.push(source.event.advanceAccountId)
    }
  }
  if (accounts.length) planGLPosting(tx, { accountIds: accounts })
}

export async function finishDepositCheckout(tx: TenantDb, context: Awaited<ReturnType<typeof prepareDepositCheckout>>,
  session: TenantSessionContext, scope: BranchScope, input: { saleId: string; actorId: string; openingId: string | null;
    method?: ExcessMethod; usedStoreCredit: boolean }) {
  const { tenantId } = session.user
  const { plan, booking, facts, sources, allocations, where } = context
  // A deposit that was paid back in full keeps no money for the sale: the
  // invoice is paid by the customer, in full.
  // For a booking without terms, create a zero deposit under the appointment
  // lock so the same checkout decision records the sale.
  const deposit = context.deposit ?? await insertQuotedDeposit(tx, booking, input.actorId, context.currency, BigInt(0))
  if (!deposit) throw new Error('DEPOSIT_CHECKOUT_CHANGED')
  const now = await bookingClock(tx)
  const currency = deposit.currency
  let sequence = facts.at(-1)?.sequence ?? 0
  const publish: (() => void)[] = []
  const common = { tenantId, depositId: deposit.id, currency, operationId: input.saleId,
    actorId: input.actorId, actorKind: 'staff', occurredAt: now }
  // Only an apply event projects sale_id. Record a zero-value checkout under the same deposit lock.
  if (plan.applied === BigInt(0)) {
    const balance = fromMinor(context.remaining, currency)
    publish.push(await appendDepositEvent(tx, { ...common, id: randomUUID(), sequence: ++sequence,
      kind: 'decision', reference: 'checkout', amount: '0', branchId: booking.branchId, postingState: 'not_applicable',
    }, { appointmentId: booking.id, customerId: deposit.customerId, collectingBranchId: deposit.collectingBranchId,
      currentBookingBranchId: booking.branchId, initiatorId: input.actorId, purpose: 'checkout', status: 'invoiced',
      beforeLiability: balance, afterLiability: balance }))
  }
  if (deposit.state === 'awaiting' || deposit.state === 'link_pending') {
    // The attempt is a child row of the deposit: the branch of the parent is
    // checked at the write, so no row of a branch outside the scope is written.
    if (!visibleRow(scope, booking)) return
    await tx.update(gatewayTransactions).set({ status: 'cancelled', depositClosedAt: now,
      depositCloseReason: 'checkout', updatedAt: now }).where(and(eq(gatewayTransactions.tenantId, tenantId),
      eq(gatewayTransactions.depositId, deposit.id), eq(gatewayTransactions.status, 'pending')))
  }
  if (['zero', 'settled', 'unpaid_closed', 'awaiting', 'link_pending'].includes(deposit.state)) {
    const state = ['awaiting', 'link_pending'].includes(deposit.state) ? 'unpaid_closed' : deposit.state
    await tx.update(serviceDeposits).set({ state, version: deposit.version + 1, updatedAt: now }).where(where)
    return { refundDue: false, refundAmount: fromMinor(BigInt(0), currency), publish: () => publish.forEach(send => send()) }
  }
  const collecting = deposit.collectingBranchId
  if (!collecting) throw new Error('DEPOSIT_CHECKOUT_BALANCE')
  const excess = fromMinor(plan.excess, currency)
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: booking.timeZone }).format(now)
  let remaining = context.remaining
  const audit = { appointmentId: booking.id, customerId: deposit.customerId, collectingBranchId: collecting,
    currentBookingBranchId: booking.branchId, initiatorId: input.actorId, purpose: 'checkout', status: 'applied' }
  for (const allocation of allocations) {
    const after = remaining - toMinor(allocation.amount, currency)
    publish.push(await appendDepositEvent(tx, { ...common, id: randomUUID(), sequence: ++sequence,
      kind: 'apply', amount: allocation.amount, saleId: input.saleId, sourceEventId: allocation.event.id,
      branchId: booking.branchId, postingState: 'not_applicable', advanceAccountId: allocation.event.advanceAccountId,
    }, { ...audit, beforeLiability: fromMinor(remaining, currency), afterLiability: fromMinor(after, currency) }))
    remaining = after
  }
  let refundDue = false
  const used = new Map(allocations.map(({ event, amount }) => [event.id, toMinor(amount, currency)]))
  // The excess is what is left of the receipts after the money that was
  // refunded or credited before has come out of them: the customer is owed
  // what the deposit still holds, never what it once held.
  const leftovers = sources.flatMap(receipt => {
    const leftover = receipt.spendable - (used.get(receipt.event.id) ?? BigInt(0))
    return leftover > BigInt(0) ? [{ receipt, leftover }] : []
  })
  // The receipt that funds the excess: the first receipt that is left after
  // the bill of the sale was paid with the deposit. The excess is never
  // attributed to a receipt that the sale already spent.
  const source = leftovers[0]?.receipt.event
  const excessTotal = leftovers.reduce((total, part) => total + part.leftover, BigInt(0))
  if (excessTotal !== plan.excess) throw new Error('DEPOSIT_CHECKOUT_BALANCE')
  // The share of every receipt that funds the excess. The money of a receipt
  // that WAS booked is the money of the liability of the customer; the money
  // of a receipt that was never booked is the money of the account it came in
  // through.
  const excessAllocations = await Promise.all(leftovers.map(async part => {
    const event = part.receipt.event
    const posted = event.postingState === 'posted'
    const accountId = posted
      ? event.advanceAccountId
      : await depositCollectionAccount(tx, tenantId, currency, event.method, event.tenderAccountId)
    // Station 4.11 (Carbon round 5, finding 2): the event of the excess
    // names the receipt its money came from, so the ledger of the deposit
    // is replayed exactly.
    return { eventId: event.id, accountId, amount: fromMinor(part.leftover, currency), posted }
  }))
  if (input.method === 'credit') {
    if (input.usedStoreCredit) throw new Error('DEPOSIT_CHECKOUT_BALANCE')
    if (!source) throw new Error('DEPOSIT_REFUND_SOURCE_UNAVAILABLE')
    // Station 4.11 (Carbon round 5, finding 2): the credit of the excess is
    // written as ONE event per receipt that funds it, and every event names
    // the receipt its money came from. The money of the customer is one
    // credit of the customer, and the ledger of the deposit tells which
    // receipt paid for it.
    const creditEventId = randomUUID()
    const creditTransactionId = await convertDepositCredit(tx, { tenantId, customerId: deposit.customerId,
      sourceId: deposit.id, actorId: input.actorId, eventId: creditEventId, amount: excess, currency, date,
      allocations: excessAllocations.map(part => ({ accountId: part.accountId, amount: part.amount, posted: part.posted })) })
    let left = remaining
    for (const [index, part] of excessAllocations.entries()) {
      const before = left
      left -= toMinor(part.amount, currency)
      publish.push(await appendDepositEvent(tx, { ...common, id: index === 0 ? creditEventId : randomUUID(),
        sequence: ++sequence, kind: 'credit',
        amount: part.amount, sourceEventId: part.eventId, creditTransactionId, branchId: booking.branchId,
        postingState: 'not_applicable',
      }, { ...audit, beforeLiability: fromMinor(before, currency), afterLiability: fromMinor(left, currency) }))
    }
  } else if (input.method) {
    if (!source) throw new Error('DEPOSIT_REFUND_SOURCE_UNAVAILABLE')
    const [refund] = await tx.insert(serviceDepositRefunds).values({ tenantId, depositId: deposit.id,
      operationId: input.saleId, branchId: collecting, requestedBy: input.actorId, purpose: 'excess',
      checkoutMethod: input.method, state: 'due', amount: excess, currency }).returning({ id: serviceDepositRefunds.id })
    refundDue = true
    // Station 4.11 (Carbon round 4, finding 7): the deposit may already carry
    // an OPEN instruction (the adjustment of the staff, for instance). The
    // unique index of the open instructions allows only one per deposit: the
    // excess is then left as a DUE request, and the staff answers it with the
    // instruction that is already open. The money of the customer is never
    // paid out twice, and the sale never fails with 23505.
    const [openInstruction] = await tx.select({ id: serviceDepositRefundInstructions.id })
      .from(serviceDepositRefundInstructions).where(and(
        eq(serviceDepositRefundInstructions.tenantId, tenantId),
        eq(serviceDepositRefundInstructions.depositId, deposit.id),
        inArray(serviceDepositRefundInstructions.state, ['selected', 'uncertain']))).limit(1)
    if (input.method === 'cash' && collecting === booking.branchId && !openInstruction) {
      if (!input.openingId) throw new Error('DEPOSIT_SHIFT_REQUIRED')
      const drawer = await loadShiftDrawerEntry(tx, tenantId, input.openingId)
      if (!drawer) throw new Error('DEPOSIT_SHIFT_REQUIRED')
      const summary = await computeShiftDrawerSummary({ db: tx, tenantId, entry: drawer, currency })
      if (toMinor(summary.expectedCash, currency) < plan.excess) throw new Error('DEPOSIT_DRAWER_SHORT')
      const account = await resolveDepositTender(tx, tenantId, currency, 'cash')
      if (!account) throw new Error('DEPOSIT_TENDER_UNAVAILABLE')
      const [instruction] = await tx.insert(serviceDepositRefundInstructions).values({
        tenantId, depositId: deposit.id, refundId: refund.id, branchId: collecting, selectedBy: input.actorId, method: 'cash',
      }).returning({ id: serviceDepositRefundInstructions.id })
      // Station 4.11 (Carbon round 6, finding 3): the payout of the excess
      // is written as ONE voucher per receipt that funds it, so the accounts
      // of the ledger are taken ONCE, before the first voucher, in the order
      // of their identifier (docs/pospay/LOCK_ORDER.md, slot 13).
      await lockGLAccounts(tx, tenantId, [account, ...excessAllocations
        .filter(part => part.posted)
        .map(part => part.accountId)])
      // Station 4.11 (Carbon round 5, finding 2): the payout of the excess
      // is written as ONE event per receipt that funds it, and every event
      // names the receipt its money came from. The ledger of the deposit
      // then replays exactly, and the receipt that was never booked is
      // never charged with the money of another receipt.
      let left = remaining
      for (const part of excessAllocations) {
        const before = left
        left -= toMinor(part.amount, currency)
        publish.push(await appendDepositEvent(tx, { ...common, id: randomUUID(), sequence: ++sequence, kind: 'refund',
          amount: part.amount, branchId: collecting, postingState: 'disabled', method: 'cash', refundId: refund.id,
          sourceEventId: part.eventId, reference: input.saleId, posOpeningEntryId: input.openingId,
        }, { ...audit, beforeLiability: fromMinor(before, currency), afterLiability: fromMinor(left, currency) },
        { date, tenderAccountId: account, allocations: [{ accountId: part.accountId, amount: part.amount, posted: part.posted }] }))
      }
      await tx.update(serviceDepositRefundInstructions).set({ state: 'confirmed', version: 3, updatedAt: now,
        evidence: input.saleId }).where(and(eq(serviceDepositRefundInstructions.tenantId, tenantId),
        eq(serviceDepositRefundInstructions.id, instruction.id)))
      refundDue = false
    }
  }
  // The money the salon still owes on this deposit: EVERY open request of it,
  // the one that was already open and the one of the excess of the sale.
  const openRefunds = await readOpenDepositRefunds(tx, deposit)
  const openTotal = openRefunds.reduce((total, row) => total + toMinor(row.refund.amount, currency), BigInt(0))
  const state = refundDue || deposit.state === 'refund_due' ? 'refund_due' : 'settled'
  await tx.update(serviceDeposits).set({
    state, updatedAt: now, version: deposit.version + 1 }).where(where)
  return { refundDue: state === 'refund_due', refundAmount: fromMinor(openTotal, currency),
    publish: () => publish.forEach(send => send()) }
}

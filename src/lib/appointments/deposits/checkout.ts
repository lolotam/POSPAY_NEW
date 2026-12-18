import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import { accountingSettings, gatewayTransactions, sales, serviceAppointmentLines, serviceDepositRefundInstructions,
  serviceDepositRefunds, serviceDeposits } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'
import { resolveBankAccountId } from '@/lib/accounting/modes-of-payment'
import { planGLPosting } from '@/lib/accounting/gl'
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
import { findDepositBooking, resolveDepositTender, tenantPaymentInfo } from './collection'
import { convertDepositCredit } from './credit'
import { allocateDepositSources, depositSourceOf, readDepositLiability, readOpenDepositRefunds } from './liability'
import { appendDepositEvent } from './posting'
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
  if (deposit && (await hasDepositProviderReview(tx, tenantId, deposit.id) ||
      await hasUncertainDepositCheckout(tx, tenantId, deposit.id))) throw new Error('DEPOSIT_PROVIDER_REVIEW')
  const liability = deposit ? await readDepositLiability(tx, deposit) : null
  const facts = liability?.facts ?? []
  const sources = liability?.sources ?? []
  const source = sources[0]?.event
  const allowed: ExcessMethod[] = []
  // A deposit that waits for a refund pays its excess out with that refund: the
  // till never offers a second way of paying the same money out.
  const deferred = deposit?.state === 'refund_due'
  if (!deferred && appointment.excess && deposit && await authorizeDepositBranches(tx, session, 'payout', [branchId])) {
    allowed.push('cash', 'credit')
    if (source?.method === 'online') {
      allowed.push('bank_transfer')
      const tenant = await tenantPaymentInfo(tx, tenantId)
      if (tenant?.country === 'KW' && currency === 'KWD') allowed.push('wamd')
    }
  }
  const plan = planDepositCheckout(toMinor(input.bill, currency), liability?.free ?? BigInt(0), appointment.excess &&
    { method: appointment.excess.method, amount: depositMinor(appointment.excess.amount, currency) }, allowed, { deferred })
  const amount = fromMinor(plan.applied, currency)
  const allocations = allocateDepositSources(sources, plan.applied)
    .map(part => ({ event: part.event, amount: fromMinor(part.amount, currency) }))
  const openRefunds = deposit ? await readOpenDepositRefunds(tx, deposit) : []
  return { amount, allocations, plan, booking, deposit, facts, sources, source,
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
  sources: { event: { advanceAccountId: string | null } }[]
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
      if (source.event.advanceAccountId) accounts.push(source.event.advanceAccountId)
    }
  } else if (method) {
    const tender = method === 'cash'
      ? (await tx.select({ cash: accountingSettings.defaultCashAccountId }).from(accountingSettings)
        .where(eq(accountingSettings.tenantId, tenantId)))[0]?.cash ?? null
      : await resolveBankAccountId(tx, tenantId, currency)
    if (tender) accounts.push(tender)
  }
  if (accounts.length) planGLPosting(tx, { accountIds: accounts })
}

export async function finishDepositCheckout(tx: TenantDb, context: Awaited<ReturnType<typeof prepareDepositCheckout>>,
  session: TenantSessionContext, scope: BranchScope, input: { saleId: string; actorId: string; openingId: string | null;
    method?: ExcessMethod; usedStoreCredit: boolean }) {
  const { tenantId } = session.user
  const { deposit, plan, booking, facts, sources, allocations, where } = context
  const source = depositSourceOf(sources)?.event
  // A deposit that was paid back in full keeps no money for the sale: the
  // invoice is paid by the customer, in full.
  if (!deposit || deposit.state === 'zero' || deposit.state === 'unpaid_closed'
    || (deposit.state === 'settled' && !deposit.saleId)) return
  const now = await bookingClock(tx)
  if (deposit.state === 'awaiting' || deposit.state === 'link_pending') {
    // The attempt is a child row of the deposit: the branch of the parent is
    // checked at the write, so no row of a branch outside the scope is written.
    if (!visibleRow(scope, booking)) return
    await tx.update(gatewayTransactions).set({ status: 'cancelled', depositClosedAt: now,
      depositCloseReason: 'checkout', updatedAt: now }).where(and(eq(gatewayTransactions.tenantId, tenantId),
      eq(gatewayTransactions.depositId, deposit.id), eq(gatewayTransactions.status, 'pending')))
    await tx.update(serviceDeposits).set({ state: 'unpaid_closed', version: deposit.version + 1, updatedAt: now }).where(where)
    return
  }
  const collecting = deposit.collectingBranchId
  if (!source || !collecting) throw new Error('DEPOSIT_CHECKOUT_BALANCE')
  const currency = deposit.currency
  const excess = fromMinor(plan.excess, currency)
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: booking.timeZone }).format(now)
  let sequence = facts.at(-1)?.sequence ?? 0
  let remaining = context.remaining
  const common = { tenantId, depositId: deposit.id, currency, operationId: input.saleId,
    actorId: input.actorId, actorKind: 'staff', occurredAt: now }
  const audit = { appointmentId: booking.id, customerId: deposit.customerId, collectingBranchId: collecting,
    currentBookingBranchId: booking.branchId, initiatorId: input.actorId, purpose: 'checkout', status: 'applied' }
  const publish: (() => void)[] = []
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
  const excessTotal = leftovers.reduce((total, part) => total + part.leftover, BigInt(0))
  // A deposit that already waits for a refund pays its excess out with that
  // refund, so the till never offers a second way of paying the same money
  // out: the excess is not paid here at all.
  const excessAllocations = plan.deferred > BigInt(0) ? [] : leftovers.map(part => ({
    accountId: part.receipt.event.advanceAccountId, amount: fromMinor(part.leftover, currency),
    posted: part.receipt.event.postingState === 'posted',
  }))
  if (plan.deferred <= BigInt(0) && excessTotal !== plan.excess) throw new Error('DEPOSIT_CHECKOUT_BALANCE')
  if (input.method === 'credit') {
    const id = randomUUID()
    if (input.usedStoreCredit) throw new Error('DEPOSIT_CHECKOUT_BALANCE')
    const creditTransactionId = await convertDepositCredit(tx, { tenantId, customerId: deposit.customerId,
      sourceId: deposit.id, actorId: input.actorId, eventId: id, amount: excess, currency, date,
      allocations: excessAllocations.map(part => ({ ...part, accountId: part.posted ? part.accountId : null })) })
    publish.push(await appendDepositEvent(tx, { ...common, id, sequence: ++sequence, kind: 'credit', amount: excess,
      sourceEventId: source.id, creditTransactionId, branchId: booking.branchId, postingState: 'not_applicable',
    }, { ...audit, beforeLiability: excess, afterLiability: '0' }))
  } else if (input.method) {
    if (excessAllocations.some(part => part.accountId !== source.advanceAccountId)) {
      throw new Error('DEPOSIT_REFUND_SOURCE_UNAVAILABLE')
    }
    const [refund] = await tx.insert(serviceDepositRefunds).values({ tenantId, depositId: deposit.id,
      operationId: input.saleId, branchId: collecting, requestedBy: input.actorId, purpose: 'excess',
      checkoutMethod: input.method, state: 'due', amount: excess, currency }).returning({ id: serviceDepositRefunds.id })
    refundDue = true
    if (input.method === 'cash' && collecting === booking.branchId) {
      if (!input.openingId) throw new Error('DEPOSIT_SHIFT_REQUIRED')
      const drawer = await loadShiftDrawerEntry(tx, tenantId, input.openingId)
      if (!drawer) throw new Error('DEPOSIT_SHIFT_REQUIRED')
      const summary = await computeShiftDrawerSummary({ db: tx, tenantId, entry: drawer, currency })
      if (toMinor(summary.expectedCash, currency) < plan.excess) throw new Error('DEPOSIT_DRAWER_SHORT')
      const account = await resolveDepositTender(tx, tenantId, currency, 'cash')
      if (!account) throw new Error('DEPOSIT_TENDER_UNAVAILABLE')
      const [instruction] = await tx.insert(serviceDepositRefundInstructions).values({
        tenantId, depositId: deposit.id, refundId: refund.id, selectedBy: input.actorId, method: 'cash',
      }).returning({ id: serviceDepositRefundInstructions.id })
      publish.push(await appendDepositEvent(tx, { ...common, id: randomUUID(), sequence: ++sequence, kind: 'refund',
        amount: excess, branchId: collecting, postingState: 'disabled', method: 'cash', refundId: refund.id,
        sourceEventId: source.id, reference: input.saleId, posOpeningEntryId: input.openingId,
      }, { ...audit, beforeLiability: excess, afterLiability: '0' }, { date, tenderAccountId: account }))
      await tx.update(serviceDepositRefundInstructions).set({ state: 'confirmed', version: 3, updatedAt: now,
        evidence: input.saleId }).where(and(eq(serviceDepositRefundInstructions.tenantId, tenantId),
        eq(serviceDepositRefundInstructions.id, instruction.id)))
      refundDue = false
    }
  }
  if (plan.deferred > BigInt(0)) {
    // The deposit already waits for a refund: the excess of the sale joins that
    // refund, so the customer is paid for the money once and never twice for
    // the same money. The request that is already open keeps its amount, and
    // the excess becomes a request of its own: the money is promised to the
    // customer either way, and the till never asks how it should be paid.
    const open = context.openRefund
    if (!open) throw new Error('DEPOSIT_REFUND_SOURCE_UNAVAILABLE')
    const receipt = leftovers[0]?.receipt.event
    const method = receipt?.method && ['cash', 'wamd', 'bank_transfer'].includes(receipt.method)
      ? receipt.method : 'bank_transfer'
    // The request of the excess is written once: a retry of the same sale (the
    // same key) never opens a third request for the same money. The request
    // that is already there is the one of this sale.
    await tx.insert(serviceDepositRefunds).values({
      tenantId, depositId: deposit.id, operationId: input.saleId, branchId: collecting,
      requestedBy: input.actorId, purpose: 'excess', checkoutMethod: method,
      reason: 'Excess of the sale', state: 'due', amount: fromMinor(plan.deferred, currency), currency,
    }).onConflictDoNothing({
      target: [serviceDepositRefunds.tenantId, serviceDepositRefunds.depositId, serviceDepositRefunds.operationId],
    })
  }
  // The money the salon still owes on this deposit: EVERY open request of it,
  // the one that was already open and the one of the excess of the sale.
  const openRefunds = await readOpenDepositRefunds(tx, deposit)
  const openTotal = openRefunds.reduce((total, row) => total + toMinor(row.refund.amount, currency), BigInt(0))
  const state = refundDue || plan.deferred > BigInt(0) || deposit.state === 'refund_due' ? 'refund_due' : 'settled'
  await tx.update(serviceDeposits).set({
    state, updatedAt: now, version: deposit.version + 1 }).where(where)
  return { refundDue: state === 'refund_due', refundAmount: fromMinor(openTotal, currency),
    publish: () => publish.forEach(send => send()) }
}

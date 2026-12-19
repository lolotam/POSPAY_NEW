import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { serviceDepositRefunds, serviceDeposits } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { fromMinor, toMinor } from '@/lib/money/money'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'
import { depositLiability, readDepositFacts, type DepositFact } from './liability'
import { appendDepositEvent, depositCollectionAccount } from './posting'
import { allocateDepositReturnShare, depositReturnShareMinor } from './return-share'

const ZERO = BigInt(0)

/**
 * One receipt of the deposit, with the share of it that a return gives back.
 */
export type DepositReturnAllocation = {
  /** The application of the deposit on the sale that is returned. */
  apply: DepositFact
  /** The receipt the money of the deposit came in through. */
  receipt: DepositFact
  /** The share of the receipt that the return gives back. */
  amount: bigint
}

/**
 * The money of a deposit that a sale still holds, and the applications of
 * the deposit that hold it.
 *
 * The money of an application is what the sale took from it, less what the
 * returns that were already posted took back from it. Every unapply event
 * names the apply event it undoes, so the money of every receipt is known
 * without guessing.
 *
 * @param facts - The events of the deposit, in order
 * @param saleId - The sale the money was applied on
 * @param currency - The currency of the deposit
 */
export function depositAppliedOnSale(facts: DepositFact[], saleId: string, currency: string) {
  const applies = facts.filter(event => event.kind === 'apply' && event.saleId === saleId)
  const unappliedOf = (applyId: string) => facts
    .filter(event => event.kind === 'unapply' && event.sourceEventId === applyId)
    .reduce((total, event) => total + toMinor(event.amount, currency), ZERO)
  const applications = applies.map(event => ({
    id: event.id,
    net: toMinor(event.amount, currency) - unappliedOf(event.id),
  }))
  const netApplied = applications.reduce((total, application) => total + application.net, ZERO)
  const grossApplied = applies.reduce((total, event) => total + toMinor(event.amount, currency), ZERO)
  return { applies, applications, netApplied: netApplied < ZERO ? ZERO : netApplied, grossApplied }
}

/**
 * The share of a return that the deposit of the original sale paid for.
 *
 * The deposit paid its part of the sale, so it pays its part of the return:
 * the share is the part of the returned goods the deposit funded. The share
 * never exceeds what the deposit still holds on that sale, and the last
 * return of the sale takes the exact money that is left of it, so the
 * rounding of the shares never leaves a fil behind.
 *
 * @param tx - The transaction of the company
 * @param tenantId - The company of the sale
 * @param saleId - The sale that is returned
 * @param input - The amount of the return and the total of the sale
 */
export async function readDepositReturnShare(tx: TenantDb, tenantId: string, saleId: string, input: {
  returnTotal: string
  saleTotal: string
  currency: string
  /** The return takes the last line of the sale that is left. */
  allOriginalLinesReturned?: boolean
  /**
   * The total of the returns that were already posted against the sale.
   *
   * The caller reads them (the route reads them with the scope of the company
   * lifted, because a return may have been posted in another branch) and
   * passes the sum here: the share of this return is a share of the goods
   * that came back SO FAR, never a share of the goods of this return alone.
   */
  priorReturnedTotal?: string
}) {
  const empty = { deposit: null, share: ZERO, allocations: [] as DepositReturnAllocation[], netApplied: ZERO }
  const [deposit] = await tx.select().from(serviceDeposits).where(and(
    eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.saleId, saleId)))
  if (!deposit) return empty
  const facts = await readDepositFacts(tx, deposit)
  const { applies, applications, netApplied, grossApplied } = depositAppliedOnSale(facts, saleId, input.currency)
  if (netApplied <= ZERO) return { deposit, share: ZERO, allocations: [], netApplied }
  const share = depositReturnShareMinor({
    returnTotal: toMinor(input.returnTotal, input.currency),
    saleTotal: toMinor(input.saleTotal, input.currency),
    grossApplied,
    netApplied,
    priorUnapplied: grossApplied - netApplied,
    priorReturnedTotal: toMinor(input.priorReturnedTotal ?? '0', input.currency),
    allOriginalLinesReturned: input.allOriginalLinesReturned === true,
  })
  if (share <= ZERO) return { deposit, share: ZERO, allocations: [], netApplied }
  // The money comes back to the receipts that funded the sale, in the order
  // the sale took it from them: the first receipt of the deposit is the first
  // one that is free again. Every receipt gives back at most the money that
  // is left of it, so a receipt never gives back more than it ever took.
  const allocations: DepositReturnAllocation[] = []
  for (const part of allocateDepositReturnShare(share, applications)) {
    const application = applies.find(event => event.id === part.id)
    if (!application) continue
    const receipt = facts.find(fact => fact.id === application.sourceEventId)
    if (!receipt) continue
    allocations.push({ apply: application, receipt, amount: part.amount })
  }
  return { deposit, share: allocations.reduce((total, part) => total + part.amount, ZERO), allocations, netApplied }
}

/**
 * The money of the deposit of a sale that the sale still holds.
 *
 * The screen of the return reads it to plan the return the way the server
 * plans it: the share of the return that goes back to the deposit is never
 * more than the money the deposit still holds.
 *
 * @param tx - The transaction of the company
 * @param tenantId - The company of the sale
 * @param saleId - The sale that was funded by the deposit
 */
export async function readSaleDepositApplied(tx: TenantDb, tenantId: string, saleId: string): Promise<string | null> {
  const [deposit] = await tx.select().from(serviceDeposits).where(and(
    eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.saleId, saleId)))
  if (!deposit) return null
  const facts = await readDepositFacts(tx, deposit)
  const { netApplied } = depositAppliedOnSale(facts, saleId, deposit.currency)
  return fromMinor(netApplied, deposit.currency)
}

/**
 * The money of the deposit that the sale holds, with the money the earlier
 * returns already took back.
 *
 * The screen of the return plans the share of the return with it, the way
 * the server plans it: the share of a return is a share of the goods that
 * came back so far, so the screen needs the money the deposit applied BEFORE
 * the returns took it back, and not only what is left of it.
 *
 * @param tx - The transaction of the company
 * @param tenantId - The company of the sale
 * @param saleId - The sale that was funded by the deposit
 * @param currency - The currency of the money
 */
export async function readSaleDepositReturnBasis(tx: TenantDb, tenantId: string, saleId: string, currency: string) {
  const [deposit] = await tx.select().from(serviceDeposits).where(and(
    eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.saleId, saleId)))
  if (!deposit) return null
  const facts = await readDepositFacts(tx, deposit)
  const { netApplied, grossApplied } = depositAppliedOnSale(facts, saleId, currency)
  const priorUnapplied = grossApplied - netApplied
  return {
    grossApplied: fromMinor(grossApplied, currency),
    netApplied: fromMinor(netApplied, currency),
    priorUnapplied: fromMinor(priorUnapplied < ZERO ? ZERO : priorUnapplied, currency),
  }
}
/**
 * The accounts of the ledger that carry the money of a return of a deposit.
 *
 * The share of a receipt that WAS booked goes back to the liability it was
 * booked on, and the share of a receipt that was NEVER booked goes back to the
 * account it came in through: the mirror of the rule of the application.
 *
 * @param tx - The transaction of the company
 * @param tenantId - The company of the deposit
 * @param currency - The currency of the deposit
 * @param allocations - The receipts that funded the returned sale
 */
export async function depositReturnAllocations(tx: TenantDb, tenantId: string, currency: string,
  allocations: DepositReturnAllocation[]) {
  return Promise.all(allocations.map(async part => {
    const posted = part.receipt.postingState === 'posted'
    const accountId = posted
      ? part.receipt.advanceAccountId
      : await depositCollectionAccount(tx, tenantId, currency, part.receipt.method, part.receipt.tenderAccountId)
    return { accountId, amount: fromMinor(part.amount, currency), posted }
  }))
}

/**
 * The legs of the ledger that carry the money of a returned deposit.
 *
 * A company that books its sales needs an account for EVERY receipt of the
 * deposit: a receipt whose account is missing is never dropped silently,
 * because the money of the customer would be lost
 * (DEPOSIT_GL_ACCOUNTS_MISSING). A company that does not book its sales keeps
 * the legs it can build.
 *
 * @param tx - The transaction of the company
 * @param tenantId - The company of the deposit
 * @param currency - The currency of the deposit
 * @param allocations - The receipts that funded the returned sale
 */
export async function depositReturnLegs(tx: TenantDb, tenantId: string, currency: string,
  allocations: DepositReturnAllocation[]) {
  const legs = await depositReturnAllocations(tx, tenantId, currency, allocations)
  const settings = await readCustomerAdvancesAccount(tx, tenantId)
  if (settings.autoPostSales && legs.some(part => !part.accountId)) {
    throw new Error('DEPOSIT_GL_ACCOUNTS_MISSING')
  }
  return legs.filter(part => part.accountId)
    .map(part => ({ accountId: part.accountId as string, amount: part.amount }))
}

/**
 * Gives the money of a deposit back to the deposit when the sale it paid for
 * is returned.
 *
 * The money of a deposit is money of the customer: it goes back to the
 * liability of the customer, and the salon decides afterwards how it is paid
 * out (a refund or the store credit of the customer). The appointment was
 * consumed by the sale, so the deposit never becomes spendable again.
 *
 * @param tx - The transaction of the company
 * @param input - The deposit, the receipts that funded the sale and the sale
 */
export async function restoreDepositOnReturn(tx: TenantDb, input: {
  tenantId: string
  deposit: typeof serviceDeposits.$inferSelect
  allocations: DepositReturnAllocation[]
  saleId: string
  branchId: string
  actorId: string
  now: Date
  currency: string
}) {
  const { tenantId, deposit, allocations, saleId } = input
  const facts = await readDepositFacts(tx, deposit)
  let sequence = facts.at(-1)?.sequence ?? 0
  // The liability of the customer is what the events still owe them, never the
  // applied amount of the sale: the money of a return goes BACK to the
  // liability, so every unapply event increases it by its share.
  let remaining = depositLiability(facts, input.currency).remaining
  const common = { tenantId, depositId: deposit.id, currency: input.currency, operationId: saleId,
    actorId: input.actorId, actorKind: 'staff' as const, occurredAt: input.now }
  const audit = { appointmentId: deposit.appointmentId, customerId: deposit.customerId,
    collectingBranchId: deposit.collectingBranchId, currentBookingBranchId: input.branchId,
    initiatorId: input.actorId, purpose: 'return', status: 'returned' }
  for (const part of allocations) {
    const before = remaining
    const after = before + part.amount
    await appendDepositEvent(tx, { ...common, id: randomUUID(), sequence: ++sequence, kind: 'unapply',
      amount: fromMinor(part.amount, input.currency), sourceEventId: part.apply.id, branchId: input.branchId,
      postingState: 'not_applicable', advanceAccountId: part.receipt.advanceAccountId,
      reason: 'The sale the deposit paid for was returned',
    }, { ...audit, beforeLiability: fromMinor(before, input.currency), afterLiability: fromMinor(after, input.currency) })
    remaining = after
  }
  const total = allocations.reduce((sum, part) => sum + part.amount, ZERO)
  if (total <= ZERO) return
  // The money is owed to the customer: the request waits for the decision of
  // the staff (a payout or the store credit of the customer). It is never
  // paid out on its own.
  await tx.insert(serviceDepositRefunds).values({
    tenantId, depositId: deposit.id, operationId: saleId, branchId: deposit.collectingBranchId ?? input.branchId,
    requestedBy: input.actorId, purpose: 'return', reason: 'The sale the deposit paid for was returned',
    state: 'due', amount: fromMinor(total, input.currency), currency: input.currency,
  })
  // The row of the deposit is written with the version it had when it was
  // read: a return that meets a concurrent change of the deposit never
  // writes over it (docs/pospay/LOCK_ORDER.md).
  const updated = await tx.update(serviceDeposits).set({
    state: 'refund_due', version: deposit.version + 1, updatedAt: input.now,
  }).where(and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.id, deposit.id),
    eq(serviceDeposits.version, deposit.version))).returning({ id: serviceDeposits.id })
  if (!updated.length) throw new Error('DEPOSIT_CHANGED')
}

import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { serviceDepositRefunds, serviceDeposits } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { fromMinor, toMinor } from '@/lib/money/money'
import { readDepositFacts, type DepositFact } from './liability'
import { appendDepositEvent, depositCollectionAccount } from './posting'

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
 * The share of a return that the deposit of the original sale paid for.
 *
 * The deposit paid its part of the sale, so it pays its part of the return:
 * the share is the part of the returned goods the deposit funded. The share
 * never exceeds what the deposit applied on that sale.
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
}) {
  const empty = { deposit: null, share: ZERO, allocations: [] as DepositReturnAllocation[] }
  const [deposit] = await tx.select().from(serviceDeposits).where(and(
    eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.saleId, saleId)))
  if (!deposit) return empty
  const facts = await readDepositFacts(tx, deposit)
  const applications = facts.filter(event => event.kind === 'apply' && event.saleId === saleId)
  const applied = applications.reduce((total, event) => total + toMinor(event.amount, input.currency), ZERO)
  if (applied <= ZERO) return { deposit, share: ZERO, allocations: [] }
  const returnTotal = toMinor(input.returnTotal, input.currency)
  const saleTotal = toMinor(input.saleTotal, input.currency)
  // The share of the return that the deposit funded, at the minor unit of the
  // currency, rounded half up.
  const proportional = saleTotal > ZERO
    ? (returnTotal * applied + saleTotal / BigInt(2)) / saleTotal
    : ZERO
  const share = proportional > applied ? applied : proportional
  if (share <= ZERO) return { deposit, share: ZERO, allocations: [] }
  // The money comes back to the receipts that funded the sale, in the order
  // the sale took it from them: the first receipt of the deposit is the first
  // one that is free again.
  const allocations: DepositReturnAllocation[] = []
  let left = share
  for (const application of applications) {
    if (left <= ZERO) break
    const amount = toMinor(application.amount, input.currency)
    const take = left < amount ? left : amount
    if (take <= ZERO) continue
    const receipt = facts.find(fact => fact.id === application.sourceEventId)
    if (!receipt) continue
    allocations.push({ apply: application, receipt, amount: take })
    left -= take
  }
  return { deposit, share: allocations.reduce((total, part) => total + part.amount, ZERO), allocations }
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
  let remaining = toMinor(deposit.applied, input.currency)
  const common = { tenantId, depositId: deposit.id, currency: input.currency, operationId: saleId,
    actorId: input.actorId, actorKind: 'staff' as const, occurredAt: input.now }
  const audit = { appointmentId: deposit.appointmentId, customerId: deposit.customerId,
    collectingBranchId: deposit.collectingBranchId, currentBookingBranchId: input.branchId,
    initiatorId: input.actorId, purpose: 'return', status: 'returned' }
  for (const part of allocations) {
    const after = remaining - part.amount
    await appendDepositEvent(tx, { ...common, id: randomUUID(), sequence: ++sequence, kind: 'unapply',
      amount: fromMinor(part.amount, input.currency), sourceEventId: part.apply.id, branchId: input.branchId,
      postingState: 'not_applicable', advanceAccountId: part.receipt.advanceAccountId,
      reason: 'The sale the deposit paid for was returned',
    }, { ...audit, beforeLiability: fromMinor(remaining, input.currency), afterLiability: fromMinor(after, input.currency) })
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
  await tx.update(serviceDeposits).set({
    state: 'refund_due', version: deposit.version + 1, updatedAt: input.now,
  }).where(and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.id, deposit.id)))
}

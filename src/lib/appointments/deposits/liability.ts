import { and, eq, isNull, or, sql } from 'drizzle-orm'
import { serviceDepositEvents, serviceDepositRefunds, serviceDepositRefundInstructions, serviceDeposits } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { fromMinor, toMinor } from '@/lib/money/money'

type Deposit = typeof serviceDeposits.$inferSelect

/** One event of the deposit: the append-only ledger of its money. */
export type DepositFact = typeof serviceDepositEvents.$inferSelect

/**
 * One receipt of the deposit: the money that came in, with the part of it that
 * has already been spent (applied on a sale, refunded to the customer, or
 * converted into store credit).
 */
export type DepositSource = {
  event: DepositFact
  collected: bigint
  used: bigint
  /** The money of the receipt that has not left the deposit yet. */
  free: bigint
  /** The part of it that an open refund has already claimed. */
  reserved: bigint
  /** The part of it that may still be applied, refunded or credited. */
  spendable: bigint
}

/**
 * The liability of a deposit: what the salon still owes the customer, and
 * which receipt every unit of it comes from.
 *
 * The numbers are the ones of the events of the deposit, never the ones of the
 * row of the deposit: the row is a projection of the events, and the events are
 * the truth.
 */
export type DepositLiability = {
  facts: DepositFact[]
  collected: bigint
  applied: bigint
  refunded: bigint
  credited: bigint
  /** The money the salon still owes: collected - applied - refunded - credited. */
  remaining: bigint
  /** The part of the remaining money an open refund has already claimed. */
  reserved: bigint
  /** The money that may still be applied, refunded or credited: remaining - reserved. */
  free: bigint
  /** The receipts of the deposit, with the part of each of them that is free. */
  sources: DepositSource[]
}

const ZERO = BigInt(0)

/** The events of the deposit, in the order they were written. */
export async function readDepositFacts(tx: TenantDb, deposit: Deposit) {
  return tx.select().from(serviceDepositEvents).where(and(
    eq(serviceDepositEvents.tenantId, deposit.tenantId), eq(serviceDepositEvents.depositId, deposit.id),
  )).orderBy(serviceDepositEvents.sequence)
}

/**
 * The refunds of the deposit that are still open: the money they hold is
 * promised to the customer and may not be spent twice.
 */
export async function readOpenDepositRefunds(tx: TenantDb, deposit: Deposit) {
  return tx.select({ refund: serviceDepositRefunds, instruction: serviceDepositRefundInstructions })
    .from(serviceDepositRefunds).leftJoin(serviceDepositRefundInstructions, and(
      eq(serviceDepositRefundInstructions.tenantId, serviceDepositRefunds.tenantId),
      eq(serviceDepositRefundInstructions.refundId, serviceDepositRefunds.id),
    )).where(and(
      eq(serviceDepositRefunds.tenantId, deposit.tenantId), eq(serviceDepositRefunds.depositId, deposit.id),
      eq(serviceDepositRefunds.state, 'due'),
      or(isNull(serviceDepositRefundInstructions.id),
        sql`${serviceDepositRefundInstructions.state} IN ('selected', 'uncertain')`),
      sql`NOT EXISTS (SELECT 1 FROM public.service_deposit_events AS payout
        WHERE payout.tenant_id = ${serviceDepositRefunds.tenantId}
          AND payout.refund_id = ${serviceDepositRefunds.id} AND payout.kind = 'refund')`,
    )).orderBy(sql`${serviceDepositRefunds.purpose} = 'return' DESC`, serviceDepositRefunds.createdAt, serviceDepositRefunds.id)
}

/**
 * The liability of a deposit, from its events.
 *
 * The money that left the deposit (applied on a sale, refunded, converted into
 * store credit) is spread over the receipts of the deposit in the order they
 * were written, so every receipt carries the part of it that is still free.
 * A refund that is bigger than the first receipt takes what it can from it and
 * continues with the next one.
 *
 * @param facts - The events of the deposit, in order
 * @param currency - The currency of the deposit
 * @param reserved - The money the open refunds of the deposit have claimed
 */
export function depositLiability(facts: DepositFact[], currency: string, reserved = ZERO): DepositLiability {
  const amount = (event: DepositFact) => toMinor(event.amount, currency)
  const receipts = facts.filter(event => event.kind === 'collect' || event.kind === 'adjust_in')
  const collected = receipts.reduce((total, event) => total + amount(event), ZERO)
  const applied = facts.filter(event => event.kind === 'apply').reduce((total, event) => total + amount(event), ZERO)
    - facts.filter(event => event.kind === 'unapply').reduce((total, event) => total + amount(event), ZERO)
  const refunded = facts.filter(event => event.kind === 'refund').reduce((total, event) => total + amount(event), ZERO)
  const credited = facts.filter(event => event.kind === 'credit').reduce((total, event) => total + amount(event), ZERO)

  // The money that left the deposit, in the order it left it, and the money
  // that came back to the receipt it was taken from.
  const free = receipts.map(event => amount(event))
  const used = receipts.map(() => ZERO)
  const receiptIndex = new Map<string, number>()
  receipts.forEach((event, index) => receiptIndex.set(event.id, index))
  for (const event of facts) {
    if (event.kind === 'apply' || event.kind === 'credit' || event.kind === 'refund') {
      let left = amount(event)
      // Station 4.11 (Carbon round 4, finding 3): the event NAMES the receipt
      // the money came from (the sale took it from that receipt, the payout
      // reversed that receipt). The named receipt is consumed FIRST, and the
      // rest of the money continues with the other receipts. A receipt that
      // was never booked (a payment link) is then never charged with the
      // money of another receipt: the ledger keeps the money of the customer
      // on the liability it was booked on.
      const named = event.sourceEventId ? receiptIndex.get(event.sourceEventId) : undefined
      const order = named === undefined
        ? free.map((_receipt, index) => index)
        : [named, ...free.map((_receipt, index) => index).filter(index => index !== named)]
      for (const index of order) {
        if (left <= ZERO) break
        const take = left < free[index] ? left : free[index]
        free[index] -= take
        used[index] += take
        left -= take
      }
      continue
    }
    if (event.kind !== 'unapply') continue
    // The money of a sale that was returned goes back to the receipt it was
    // applied from: the customer is owed it again, and the receipt that
    // funded the sale carries it once more.
    const applied = facts.find(fact => fact.id === event.sourceEventId)
    const index = applied ? receiptIndex.get(applied.sourceEventId ?? '') : undefined
    if (index === undefined) continue
    free[index] += amount(event)
    used[index] -= amount(event)
  }

  // The money the open refunds have claimed belongs to the oldest receipts
  // first, so the money that may still be spent is always the money that was
  // never promised to anybody.
  const claims = receipts.map(() => ZERO)
  let unclaimed = reserved
  for (let index = 0; index < free.length && unclaimed > ZERO; index += 1) {
    const take = unclaimed < free[index] ? unclaimed : free[index]
    claims[index] = take
    unclaimed -= take
  }

  const remaining = collected - applied - refunded - credited
  const sources: DepositSource[] = receipts.map((event, index) => ({
    event, collected: amount(event), used: used[index], free: free[index],
    reserved: claims[index], spendable: free[index] - claims[index],
  }))
  return {
    facts, collected, applied, refunded, credited, remaining,
    reserved, free: remaining - reserved, sources,
  }
}

/**
 * The liability of a deposit, read from the database.
 *
 * @param tx - The transaction of the company
 * @param deposit - The deposit of the company
 */
export async function readDepositLiability(tx: TenantDb, deposit: Deposit) {
  const facts = await readDepositFacts(tx, deposit)
  const liability = depositLiability(facts, deposit.currency)
  const checkedOut = facts.some(event => event.kind === 'decision' && event.reference === 'checkout')
  const open = await readOpenDepositRefunds(tx, deposit)
  const fundingByRefund = new Map<string, ReturnType<typeof allocateDepositSources>>()
  const receipts = new Map(liability.sources.map(source => [source.event.id, source]))
  const applications = new Map(facts.filter(event => event.kind === 'apply').map(event => [event.id, event.sourceEventId]))

  // A replacement keeps the original return's operation, even after several refusals.
  const history = open.some(({ refund }) => refund.purpose === 'return' && refund.replacesRefundId)
    ? await tx.select().from(serviceDepositRefunds).where(and(eq(serviceDepositRefunds.tenantId, deposit.tenantId),
      eq(serviceDepositRefunds.depositId, deposit.id))) : []
  const requests = new Map(history.map(row => [row.id, row]))
  for (const { refund } of open) {
    const amount = toMinor(refund.amount, deposit.currency)
    let parts: ReturnType<typeof allocateDepositSources>
    if (refund.purpose === 'return') {
      let original = refund
      const seen = new Set<string>()
      while (original.replacesRefundId) {
        const prior = requests.get(original.replacesRefundId)
        if (!prior || seen.has(prior.id)) throw new Error('DEPOSIT_REFUND_SOURCE_UNAVAILABLE')
        seen.add(prior.id)
        original = prior
      }
      // Reserve reversals on their own receipts before allocating any FIFO claims.
      parts = facts.filter(event => event.kind === 'unapply' && event.operationId === original.operationId)
        .map(event => {
          const source = receipts.get(applications.get(event.sourceEventId ?? '') ?? '')
          if (!source) throw new Error('DEPOSIT_REFUND_SOURCE_UNAVAILABLE')
          return { event: source.event, amount: toMinor(event.amount, deposit.currency) }
        })
    } else {
      parts = allocateDepositSources(liability.sources, amount)
    }
    if (parts.reduce((sum, part) => sum + part.amount, ZERO) !== amount) {
      throw new Error('DEPOSIT_REFUND_SOURCE_UNAVAILABLE')
    }
    for (const part of parts) {
      const source = receipts.get(part.event.id)
      if (!source || source.spendable < part.amount) throw new Error('DEPOSIT_REFUND_SOURCE_UNAVAILABLE')
      source.reserved += part.amount
      source.spendable -= part.amount
    }
    liability.reserved += amount
    liability.free -= amount
    fundingByRefund.set(refund.id, parts)
  }
  return { ...liability, checkedOut, fundingByRefund }
}

/**
 * The money a sale still owes to its customer: the sum of EVERY open refund
 * request of the deposit of the sale.
 *
 * The receipt of the customer carries that money, and the till that pays it
 * out reads the same number.
 *
 * @param tx - The transaction of the company
 * @param tenantId - The company of the sale
 * @param saleId - The sale the deposit was applied on
 */
export async function readSaleOpenRefundTotal(tx: TenantDb, tenantId: string, saleId: string): Promise<string | null> {
  const [deposit] = await tx.select().from(serviceDeposits).where(and(
    eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.saleId, saleId)))
  if (!deposit) return null
  const open = await readOpenDepositRefunds(tx, deposit)
  if (!open.length) return null
  const total = open.reduce((sum, row) => sum + toMinor(row.refund.amount, deposit.currency), BigInt(0))
  return fromMinor(total, deposit.currency)
}

/**
 * The parts of the receipts of a deposit that pay for an amount.
 *
 * The money is spread over the receipts in the order they were written, and
 * every receipt pays up to what it still has free.
 *
 * @param sources - The receipts of the deposit and their free part
 * @param amount - The money to spread
 */
export function allocateDepositSources(sources: DepositSource[], amount: bigint) {
  const parts: { event: DepositFact; amount: bigint }[] = []
  let left = amount
  for (const source of sources) {
    if (left <= ZERO) break
    const take = left < source.spendable ? left : source.spendable
    if (take > ZERO) parts.push({ event: source.event, amount: take })
    left -= take
  }
  return parts
}

/**
 * The receipt that pays for an amount: the first one that still has money
 * that nobody else has claimed. A refund that is bigger than that receipt
 * continues with the next one.
 *
 * The money that an open refund has already claimed is NOT spendable: a
 * receipt that is fully reserved belongs to the request that reserved it, and
 * a payout that is confirmed for another request may never be attributed to
 * it.
 *
 * @param sources - The receipts of the deposit and their free part
 */
export function depositSourceOf(sources: DepositSource[]) {
  return sources.find(source => source.spendable > ZERO) ?? sources[0] ?? null
}

/**
 * A receipt of a deposit, with the part of it that may still be spent.
 *
 * The screen of the point of sale knows the receipt by its method and by the
 * money that is left of it: the helper works with that shape too, so the
 * server and the screen read the same receipts.
 */
export type DepositSpendableSource = { spendable: bigint; event: { method?: string | null } }

/**
 * The receipts that still hold money after an amount was taken out of them,
 * with the part of each of them that is left.
 *
 * The money is taken out of the receipts in the order they were written, the
 * very way `allocateDepositSources` takes it: the receipts that fund an
 * excess are the receipts that are left after the bill of the sale was paid
 * with the deposit.
 *
 * @param sources - The receipts of the deposit and their spendable part
 * @param amount - The money that was taken out of the receipts
 */
export function depositLeftovers<T extends DepositSpendableSource>(sources: readonly T[], amount: bigint) {
  const leftovers: { source: T; amount: bigint }[] = []
  let left = amount
  for (const source of sources) {
    // Station 4.11 (Carbon round 5, finding 4): the loop never stops early.
    // Every receipt that still holds money after the bill of the sale stays
    // in the list: the receipt the bill did not touch at all (a bill of
    // 0.000) and the receipts that come after the one the bill emptied are
    // the money the excess is made of, and the payment link of one of them
    // is what opens the bank transfer and the WAMD transfer.
    const take = left <= ZERO ? ZERO : (left < source.spendable ? left : source.spendable)
    left -= take
    const rest = source.spendable - take
    if (rest > ZERO) leftovers.push({ source, amount: rest })
  }
  return leftovers
}

/**
 * The money of the tenders of a sale that was already given back
 * (station 3.4, decision D4).
 *
 * A refund that was paid back in money takes the money of the tender it was
 * paid on: that tender is not refundable any more.
 *
 * A refund that went to the store credit of the customer takes the money of
 * the tenders of the sale in the order the cashier gave them in, up to what is
 * left of them: the money that became the credit of the customer is never
 * paid back in money a second time. The order of the tenders is the only
 * rule that decides it, so the screen of the sale and the return of the sale,
 * which read the same refunds in the same order, always agree.
 */

import { absMoney, addMoney, compareMoney, roundMoney, subMoney } from '@/lib/money'
import { isMoneyTenderMethod } from '@/lib/sales/tenders'

/** The refunds that were already made against a sale, and the tenders of it. */
export interface RefundConsumptionInput {
  /** The tenders of the sale that carry money, in the order they were paid. */
  channels: readonly { method: string; amount: string }[]
  /** The refunds that were already made against the sale, in the order they were made. */
  refunds: readonly { method: string; amount: string }[]
  currency: string
}

/**
 * The money of every tender of the sale that was already given back.
 *
 * The method of a tender carries the money that was paid back on it and the
 * money that became the store credit of the customer out of it.
 */
export function computeRefundedByMethod(
  input: RefundConsumptionInput,
): { method: string; amount: string }[] {
  const { currency } = input
  const zero = roundMoney('0', currency)

  // What is left of every tender of the sale.
  const left = new Map<string, string>()
  for (const channel of input.channels) {
    left.set(
      channel.method,
      addMoney(left.get(channel.method) ?? zero, channel.amount, currency),
    )
  }

  const refunded = new Map<string, string>()
  const take = (method: string, amount: string) => {
    refunded.set(method, addMoney(refunded.get(method) ?? zero, amount, currency))
  }

  for (const refund of input.refunds) {
    const amount = absMoney(refund.amount, currency)
    if (compareMoney(amount, zero, currency) <= 0) continue

    if (isMoneyTenderMethod(refund.method)) {
      // The money was paid back in money: it comes off the tender it was
      // paid on. A tender never carries more than what it was paid with.
      const available = left.get(refund.method) ?? zero
      const taken = compareMoney(amount, available, currency) < 0 ? amount : available
      if (compareMoney(taken, zero, currency) <= 0) continue
      take(refund.method, taken)
      left.set(refund.method, subMoney(available, taken, currency))
      continue
    }

    if (refund.method !== 'credit') continue

    // The refund went to the store credit of the customer: the money of the
    // tenders of the sale is what became the credit, in the order the
    // cashier gave the tenders in.
    let rest = amount
    for (const [method, available] of left) {
      if (compareMoney(rest, zero, currency) <= 0) break
      const taken = compareMoney(available, rest, currency) < 0 ? available : rest
      if (compareMoney(taken, zero, currency) <= 0) continue
      take(method, taken)
      left.set(method, subMoney(available, taken, currency))
      rest = subMoney(rest, taken, currency)
    }
  }

  return [...refunded.entries()].map(([method, amount]) => ({ method, amount }))
}

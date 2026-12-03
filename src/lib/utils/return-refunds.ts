/**
 * Refunds of stored lines.
 *
 * A return gives back part of what was paid for a line: the share of the line's
 * amount and of its tax that the returned quantity stands for. The shares come from
 * the stored amounts, never from the request, and the return that completes a line
 * takes the remainder, so repeated partial returns add up to the stored line exactly
 * and never exceed it (owner decision 3).
 *
 * Every component is bounded by the balance that is left, so an intermediate return
 * can never take more than the line holds and the final remainder is never negative.
 */

import { addMoney, compareMoney, mulDivMoney, roundMoney, subMoney } from '@/lib/money'

/** A stored line a return can give money back from. */
export interface RefundSourceLine {
  /** The identity of the stored line. */
  id: string
  /** The quantity sold on the line. */
  soldQuantity: number
  /** The amount of the line without its tax. */
  net: string
  /** The tax of the line. */
  tax: string
  /** The quantity already returned on the line. */
  returnedQuantity: number
  /** The line amount already refunded on the line. */
  refundedNet: string
  /** The tax already refunded on the line. */
  refundedTax: string
}

/** One returned quantity, against the stored line it comes from. */
export interface RefundReturn {
  /** The stored line the returned quantity comes from. */
  sourceLineId: string
  /** The quantity returned. */
  quantity: number
}

/** What one returned quantity takes from one stored line. */
export interface RefundAllocation {
  /** The stored line the quantity comes from. */
  sourceLineId: string
  /** The quantity returned. */
  quantity: number
  /** The share of the line amount. */
  net: string
  /** The share of the line tax. */
  tax: string
  /** The money to give back: the line amount plus its tax. */
  refund: string
}

/**
 * The share of a stored amount that a returned quantity takes.
 *
 * The share is the stored amount times the returned quantity over the sold quantity,
 * rounded once, and never more than the balance that is left.
 */
function shareOfStored(
  stored: string,
  soldQuantity: number,
  returnedQuantity: number,
  alreadyTaken: string,
  currency: string,
): string {
  const remaining = subMoney(stored, alreadyTaken, currency)
  if (compareMoney(remaining, '0', currency) <= 0) {
    return roundMoney('0', currency)
  }

  if (soldQuantity <= 0) {
    return remaining
  }

  const proportional = mulDivMoney(
    stored,
    String(returnedQuantity),
    String(soldQuantity),
    currency,
  )

  return compareMoney(proportional, remaining, currency) > 0 ? remaining : proportional
}

/**
 * The refund of every returned quantity, taken from the stored lines.
 *
 * The returns are allocated against their source line. The return that completes the
 * line takes the remainder of each of its components; every other return takes a
 * proportional share, bounded by the balance that is left. The result keeps the order
 * of the returns, so a caller can match a refund to its request row.
 *
 * @param currency - The currency the amounts are rounded at
 * @param lines - The stored lines the returns come from
 * @param returns - The returned quantities, in the order they happen
 */
export function allocateRefunds(
  currency: string,
  lines: readonly RefundSourceLine[],
  returns: readonly RefundReturn[],
): RefundAllocation[] {
  const sourceById = new Map(lines.map((line) => [line.id, line]))
  const returnedByLine = new Map<string, number>()
  const allocations: RefundAllocation[] = []

  returns.forEach((item) => {
    const line = sourceById.get(item.sourceLineId)
    if (!line) {
      throw new Error(`Refund allocation: unknown source line ${item.sourceLineId}`)
    }

    const alreadyReturned = returnedByLine.get(line.id) ?? 0
    const netTaken = alreadyReturned + item.quantity >= line.soldQuantity
    const taxTaken = alreadyReturned + item.quantity >= line.soldQuantity

    const net = netTaken
      ? subMoney(line.net, line.refundedNet, currency)
      : shareOfStored(line.net, line.soldQuantity, item.quantity, line.refundedNet, currency)
    const tax = taxTaken
      ? subMoney(line.tax, line.refundedTax, currency)
      : shareOfStored(line.tax, line.soldQuantity, item.quantity, line.refundedTax, currency)

    returnedByLine.set(line.id, alreadyReturned + item.quantity)

    allocations.push({
      sourceLineId: line.id,
      quantity: item.quantity,
      net,
      tax,
      refund: addMoney(net, tax, currency),
    })
  })

  return allocations
}

/**
 * The share of a return that the deposit of the original sale paid for.
 *
 * The deposit funded a part of the sale, so it funds the same part of the
 * return: the money of the deposit that is still applied on the sale is
 * taken back in the proportion of the goods that come back.
 *
 * The proportion is CUMULATIVE: the returns of a sale are read together, the
 * goods that came back so far (this return included) are put against the
 * whole of the sale, and the share of this return is the part of that
 * proportion that the earlier returns did not take yet. A share that was
 * computed over the money that was left would give less than its share to
 * the second return of a sale and would claim more than its return to the
 * last one: the deposit would then promise more money than it ever took.
 *
 * The module is PURE on purpose: the server and the screen run the SAME
 * function over the SAME numbers, so the share the screen shows and the
 * share the server takes are the same money (station 4.11).
 */

import { absMoney, toMinor } from '@/lib/money/money'

const ZERO = BigInt(0)

export type DepositReturnShareInput = {
  /** The amount of the return, at the minor unit of the currency. */
  returnTotal: bigint
  /** The total of the sale that is returned, at the minor unit. */
  saleTotal: bigint
  /**
   * The money the deposit applied on the sale, BEFORE the returns that were
   * already posted took it back.
   */
  grossApplied: bigint
  /**
   * The money of the deposit that the sale still holds: what the deposit
   * applied on the sale, less what the returns that were already posted
   * took back.
   */
  netApplied: bigint
  /**
   * The money the returns that were already posted took back from the
   * deposit.
   */
  priorUnapplied: bigint
  /**
   * The total of the returns that were already posted against the sale, at
   * the minor unit of the currency.
   */
  priorReturnedTotal: bigint
  /** The return takes the last line of the sale that is left. */
  allOriginalLinesReturned: boolean
}

/**
 * Rounds a fraction half up, at the minor unit of the currency.
 *
 * @param numerator - The numerator of the fraction
 * @param denominator - The denominator of the fraction
 */
function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= ZERO) return ZERO
  return (numerator * BigInt(2) + denominator) / (denominator * BigInt(2))
}

/**
 * The share of the return that goes back to the deposit of the appointment.
 *
 * The target is the share of the deposit that the goods that came back so
 * far represent. The last return of the sale settles the deposit: it takes
 * the EXACT money that was applied on the sale, so the rounding of the
 * shares never leaves a fil of the deposit behind.
 *
 * The share of this return is the part of the target that the earlier
 * returns did not take yet, and it never exceeds the money the deposit still
 * holds on the sale nor the amount of the return itself: the deposit never
 * gives back money it never took, and a return never claims more than what
 * it returned.
 *
 * @param input - The return, the sale and the money the deposit holds
 */
export function depositReturnShareMinor(input: DepositReturnShareInput): bigint {
  if (input.netApplied <= ZERO || input.returnTotal <= ZERO) return ZERO
  if (input.saleTotal <= ZERO) return ZERO
  const target = input.allOriginalLinesReturned
    ? input.grossApplied
    : roundHalfUp((input.priorReturnedTotal + input.returnTotal) * input.grossApplied, input.saleTotal)
  const share = target - input.priorUnapplied
  if (share <= ZERO) return ZERO
  const cap = input.netApplied < input.returnTotal ? input.netApplied : input.returnTotal
  return share > cap ? cap : share
}

/**
 * The total of the returns that were already posted against a sale, at the
 * minor unit of the currency.
 *
 * The totals of the returns are read by the caller (the route reads them
 * with the scope of the company lifted, because a return may have been
 * posted in another branch): the helper only adds them up, the way the
 * loyalty returns add their own.
 *
 * @param totals - The totals of the returns that were already posted
 * @param currency - The currency of the sale
 */
export function depositPriorReturnedTotal(totals: readonly string[], currency: string): bigint {
  return totals.reduce((total, value) => total + toMinor(absMoney(value, currency), currency), ZERO)
}

/**
 * One application of the deposit on the sale, with the money of it that the
 * earlier returns already took back.
 */
export type DepositReturnApplication = {
  /** The id of the apply event. */
  id: string
  /** The money of the apply that the sale still holds. */
  net: bigint
}

/**
 * The share of the return, spread over the applications of the deposit.
 *
 * The money comes back to the receipts that funded the sale, in the order the
 * sale took it from them: the first receipt of the deposit is the first one
 * that is free again. Every application gives back at most the money that is
 * left of it, so a receipt never gives back more than it ever took.
 *
 * @param share - The share of the return, at the minor unit
 * @param applications - The applications of the deposit, in the order they were written
 */
export function allocateDepositReturnShare(
  share: bigint,
  applications: DepositReturnApplication[],
): { id: string; amount: bigint }[] {
  const parts: { id: string; amount: bigint }[] = []
  let left = share
  for (const application of applications) {
    if (left <= ZERO) break
    if (application.net <= ZERO) continue
    const take = left < application.net ? left : application.net
    parts.push({ id: application.id, amount: take })
    left -= take
  }
  return parts
}

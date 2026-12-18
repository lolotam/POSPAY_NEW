/**
 * The share of a return that the deposit of the original sale paid for.
 *
 * The deposit funded a part of the sale, so it funds the same part of the
 * return: the money of the deposit that is still applied on the sale is
 * taken back in the proportion of the goods that come back.
 *
 * The module is PURE on purpose: the server and the screen run the SAME
 * function over the SAME numbers, so the share the screen shows and the
 * share the server takes are the same money (station 4.11).
 */

const ZERO = BigInt(0)

export type DepositReturnShareInput = {
  /** The amount of the return, at the minor unit of the currency. */
  returnTotal: bigint
  /** The total of the sale that is returned, at the minor unit. */
  saleTotal: bigint
  /**
   * The money of the deposit that the sale still holds: what the deposit
   * applied on the sale, less what the returns that were already posted
   * took back.
   */
  netApplied: bigint
  /** The return takes the last line of the sale that is left. */
  allOriginalLinesReturned: boolean
}

/**
 * The share of the return that goes back to the deposit of the appointment.
 *
 * The share never exceeds the money the deposit still holds on the sale: the
 * deposit never gives back money it never took. The last return of the sale
 * takes the EXACT money that is left, so the rounding of the shares never
 * leaves a fil of the deposit behind and the applied amount ends at zero.
 *
 * @param input - The return, the sale and the money the deposit still holds
 */
export function depositReturnShareMinor(input: DepositReturnShareInput): bigint {
  if (input.netApplied <= ZERO || input.returnTotal <= ZERO) return ZERO
  // The last return of the sale settles the deposit: it takes the exact money
  // that is left of it.
  if (input.allOriginalLinesReturned) return input.netApplied
  if (input.saleTotal <= ZERO) return ZERO
  // The share of the return that the deposit funded, at the minor unit of the
  // currency, rounded half up.
  const proportional = (input.returnTotal * input.netApplied + input.saleTotal / BigInt(2)) / input.saleTotal
  return proportional > input.netApplied ? input.netApplied : proportional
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

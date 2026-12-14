/**
 * The quantity of a line of the cart of a return.
 *
 * A return line can never carry more than what is left of the line of the
 * original sale it comes from: the invoice was sold once, and the returns
 * that were already posted took part of it away. The screen of the return
 * caps the quantity with the rule of this module, so the cashier cannot
 * return more than the invoice holds, and the server refuses the return that
 * would.
 *
 * Every quantity is read in integer thousandths, the scale of the column, so
 * the cap is exact and never a float sum.
 */

import { parseQuantityMills, quantityMillsToNumber } from '@/lib/utils/quantity-values'

/**
 * The quantity a line of the cart of a return may carry.
 *
 * @param wanted The quantity the cashier asked for. It is negative on a
 *   return: a line of a return carries the goods that go back.
 * @param alreadyInCart The quantity the other lines of the same line of the
 *   original sale already carry. A serial line is one line per serial, and
 *   all of them come from the same line of the invoice.
 * @param remaining What is left of the line of the original sale, as the
 *   decimal text of the column. A null or undefined value means the line
 *   does not come from an invoice: a line the cashier added by hand is
 *   never capped.
 * @returns The quantity the line may carry, in the sign of the wanted
 *   quantity.
 */
export function capReturnQuantity(params: {
  wanted: number
  alreadyInCart: number
  remaining: string | null | undefined
}): number {
  const { wanted, alreadyInCart, remaining } = params
  if (remaining === null || remaining === undefined) return wanted

  try {
    const limit = Math.abs(parseQuantityMills(remaining))
    const others = Math.abs(parseQuantityMills(alreadyInCart))
    const room = limit - others
    if (room <= 0) return 0

    const magnitude = Math.abs(parseQuantityMills(wanted))
    if (magnitude <= room) return wanted

    const capped = quantityMillsToNumber(room)
    return wanted < 0 ? -capped : capped
  } catch {
    // A quantity the column cannot hold is refused by the screen and by the
    // server: the line keeps the quantity it had.
    return wanted
  }
}

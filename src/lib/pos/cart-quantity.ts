/**
 * The arithmetic of the quantity of a cart line (station 4.5, section 1.6).
 *
 * A quantity is a decimal with three decimals, the scale of the `numeric(12,3)`
 * column it is stored in. A float addition does not keep it: -1.100 + 1 is
 * -0.10000000000000009, a value the column cannot hold, so the strict check of
 * the checkout refuses the line as "not storable" and a valid return is blocked.
 *
 * So every adjustment of the cart is done in integer thousandths, through the
 * helpers of `src/lib/utils/quantity-values.ts`, and the result is written back
 * as the decimal it stands for. A value that cannot be read as a storable
 * quantity is refused with `null` and never rounded: the caller keeps the line
 * as it was.
 */

import { parseQuantityMills, quantityMillsToNumber } from '@/lib/utils/quantity-values'

/**
 * Adds a step to the quantity of a line.
 *
 * @param current The quantity of the line
 * @param delta The step, positive or negative
 * @returns The new quantity, or null when it cannot be stored
 */
export function addCartQuantity(current: number, delta: number): number | null {
  try {
    return quantityMillsToNumber(parseQuantityMills(current) + parseQuantityMills(delta))
  } catch {
    return null
  }
}

/**
 * Reads a quantity the cashier typed into the line.
 *
 * @param value The quantity as it was read from the field
 * @returns The quantity the column stores, or null when it cannot be stored
 */
export function normalizeCartQuantity(value: number): number | null {
  try {
    return quantityMillsToNumber(parseQuantityMills(value))
  } catch {
    return null
  }
}

/**
 * Adds the quantities of the lines of one item in the cart.
 *
 * @param quantities The quantities of the lines
 * @returns The total, or null when one of them cannot be stored
 */
export function sumCartQuantities(quantities: number[]): number | null {
  try {
    return quantityMillsToNumber(quantities.reduce((sum, quantity) => sum + parseQuantityMills(quantity), 0))
  } catch {
    return null
  }
}

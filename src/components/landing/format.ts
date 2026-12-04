/**
 * The money of the landing site.
 *
 * An amount is counted in the smallest unit of its currency, so no value is
 * ever a float and the lines of a receipt always add up to the total.
 */

/** Groups the whole part of an amount in thousands. */
function groupDigits(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/**
 * An amount in the smallest unit of its currency, as text.
 *
 * `formatFils(1284750)` reads `1,284.750`: the thousands are grouped and the
 * decimals are exactly the ones the currency uses.
 */
export function formatFils(fils: number, decimals = 3): string {
  const negative = fils < 0
  const absolute = Math.abs(Math.trunc(fils))
  const scale = 10 ** decimals
  const whole = Math.floor(absolute / scale)
  const fraction = absolute % scale

  const grouped = groupDigits(String(whole))
  const fractionText = decimals > 0 ? `.${String(fraction).padStart(decimals, '0')}` : ''

  return `${negative ? '-' : ''}${grouped}${fractionText}`
}

/**
 * An amount with its currency behind it, the way the Gulf writes it:
 * `124.500 KWD` and `124.500 د.ك`.
 */
export function formatAmount(fils: number, currencyLabel: string, decimals = 3): string {
  return `${formatFils(fils, decimals)} ${currencyLabel}`
}

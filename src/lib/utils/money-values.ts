/**
 * The money values the server code passes around, and the text a screen shows.
 *
 * A money amount is decimal text at the currency's decimals. The helpers here take
 * the legacy float shapes that still travel through the request and the rows, drop
 * their representation noise and hand the amount to the money module, so every
 * rounding happens in one place at the currency's decimals.
 */

import {
  compareMoney,
  formatMoney,
  mulDivMoney,
  roundMoney,
  subMoney,
  type MoneyInput,
} from '@/lib/money'

/**
 * The decimal text of a legacy float amount.
 *
 * A number that was computed with floats carries representation noise below the sixth
 * decimal; it is dropped here so the money module can read the amount exactly. An
 * amount that is already text is kept as it is.
 */
export function toAmountText(value: number | string): string {
  if (typeof value === 'string') return value
  return String(Number(value.toFixed(6)))
}

/** The exponent form the runtime writes for a wide or a small number ('1e+21', '1e-7'). */
const EXPONENT_FORM = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/

/**
 * The plain decimal text the shortest round-trip text of a number stands for.
 *
 * `String(value)` writes the shortest text that reads back as the same number,
 * which is the exact decimal the number means; the runtime writes a wide or a
 * small number in exponent form, and the money module reads plain decimals, so
 * the form is expanded here. Nothing is rounded: every digit is kept.
 */
function expandExponentForm(text: string): string {
  const match = EXPONENT_FORM.exec(text)
  if (!match) return text

  const sign = match[1] === '-' ? '-' : ''
  const whole = match[2]
  const fraction = match[3] ?? ''
  const exponent = Number(match[4])
  const digits = whole + fraction
  const point = whole.length + exponent

  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`
  if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}`
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`
}

/**
 * The amount a screen shows, as the money module reads it — and nothing else.
 *
 * A decimal text is handed over as it is, so the presentation rounds it once,
 * at the decimals of the currency. A number is handed over as the exact decimal
 * text it means — its shortest round-trip text, with no rounding of its own —
 * so the money module reads the amount it was given and rounds it once.
 *
 * Nothing here shortens a number: `Number(value.toPrecision(15))` rounded the
 * amount before the presentation did, which is a second rounding (review round
 * 2, finding 1). `9999999999999.998` was written as `10000000000000` and
 * showed `10,000,000,000,000.000`; `1.2344999999999997` was written as
 * `1.2345` and showed `1.235`; and a whole number of sixteen significant
 * digits (`Number.MAX_SAFE_INTEGER`) was refused by the money module.
 *
 * {@link toAmountText} rounds at the sixth decimal instead, which is a second
 * rounding in front of the currency's own one: `1.2344999` becomes `1.2345`
 * there and `1.235` on the screen, while the amount rounded once is `1.234`.
 * The display paths read their amount here, so the only rounding of an amount
 * is the one of the presentation. The calculation, the storage and the parsing
 * keep {@link toAmountText}.
 *
 * A number that is not finite is handed over as it is, so the money module
 * refuses it the way it always did.
 */
export function displayAmount(value: MoneyInput): MoneyInput {
  if (typeof value === 'string') return value
  if (!Number.isFinite(value)) return value
  return expandExponentForm(String(value))
}

/**
 * The money value as decimal text at the currency's decimals.
 */
export function moneyText(value: MoneyInput, currency: string): string {
  return roundMoney(toAmountText(value), currency)
}

/**
 * The money value as a number at the currency's decimals.
 *
 * A number is exact up to `Number.MAX_SAFE_INTEGER` minor units; the money itself
 * stays text (the module's string API) wherever it is stored.
 */
export function moneyNumber(value: MoneyInput, currency: string): number {
  return Number(moneyText(value, currency))
}

/**
 * A money value as the text a screen shows.
 *
 * The value may be a float that carries representation noise (a sum of prices
 * computed in the browser), so the noise is dropped before the money module reads
 * the amount; otherwise the module refuses a number that is not exact. The currency
 * decides how many decimals the text has: three for KWD, BHD and OMR, two for the
 * rest.
 *
 * `symbol` picks the prefix: nothing at all by default, so the text can stand next
 * to a currency the screen already shows; the currency symbol when it is true, and
 * the currency code when it is `'code'`.
 *
 * `locale` picks the grouping and the digits of the text; the money module writes
 * the amount the way the language writes it (station 2.7b). The amount itself is
 * never changed by the presentation.
 *
 * The amount is rounded once, at the decimals of the currency: the display reads
 * it with {@link displayAmount}, so nothing rounds it before the presentation
 * does (review round 1, finding 1).
 */
export function displayMoney(
  value: MoneyInput | null | undefined,
  currency: string,
  options?: { symbol?: boolean | 'code'; locale?: string },
): string {
  const amount =
    value === null || value === undefined || value === '' ? '0' : displayAmount(value)

  const prefix =
    options?.symbol === true ? true : options?.symbol === 'code' ? undefined : false

  return formatMoney(amount, currency, { symbol: prefix, locale: options?.locale })
}

/**
 * The refund of a stored money line for a partial quantity.
 *
 * A partial refund is the stored line prorated by the returned quantity, rounded once.
 * The return that brings the returned quantity to the sold quantity takes what is left
 * of the stored line, so repeated partial returns sum exactly to the stored line and
 * never exceed it (owner decision 3).
 *
 * @param stored - The stored line amount
 * @param soldQuantity - The quantity that was sold
 * @param returnedQuantity - The quantity returned by this return
 * @param alreadyRefunded - The part of the stored line that earlier returns took
 * @param alreadyReturnedQuantity - The quantity earlier returns took
 */
export function proratedRefund(
  stored: MoneyInput,
  soldQuantity: number,
  returnedQuantity: number,
  alreadyRefunded: MoneyInput,
  alreadyReturnedQuantity: number,
  currency: string,
): string {
  const remaining = subMoney(stored, alreadyRefunded, currency)
  const boundedRemaining =
    compareMoney(stored, '0', currency) >= 0 && compareMoney(remaining, '0', currency) <= 0
      ? roundMoney('0', currency)
      : remaining

  if (alreadyReturnedQuantity + returnedQuantity >= soldQuantity) {
    // The last return takes the remainder of the stored line.
    return boundedRemaining
  }

  const prorated = mulDivMoney(stored, String(returnedQuantity), String(soldQuantity), currency)
  if (
    compareMoney(stored, '0', currency) >= 0 &&
    compareMoney(prorated, boundedRemaining, currency) > 0
  ) {
    // An intermediate return cannot take more than what remains of the stored line.
    return boundedRemaining
  }
  return prorated
}

/**
 * The refund of a stored money line for a partial quantity, with the quantity in
 * integer thousandths (station 4.5, section 1.6).
 *
 * The same rule as {@link proratedRefund}, over quantities that are integers: the
 * stored line is prorated by the returned quantity, and the return that brings the
 * returned quantity to the sold quantity takes what is left of the stored line. The
 * comparison that decides which of the two applies is the only thing that changes,
 * and it changes because a float cannot carry it: 0.200 + 0.100 is not 0.300 in
 * binary, so the last return of a fractional line was prorated a second time
 * instead of settling the balance.
 *
 * @param stored - The stored line amount
 * @param soldQuantityMills - The quantity that was sold, in thousandths
 * @param returnedQuantityMills - The quantity returned by this return, in thousandths
 * @param alreadyRefunded - The part of the stored line that earlier returns took
 * @param alreadyReturnedQuantityMills - The quantity earlier returns took, in thousandths
 */
export function proratedRefundMills(
  stored: MoneyInput,
  soldQuantityMills: number,
  returnedQuantityMills: number,
  alreadyRefunded: MoneyInput,
  alreadyReturnedQuantityMills: number,
  currency: string,
): string {
  const remaining = subMoney(stored, alreadyRefunded, currency)
  const boundedRemaining =
    compareMoney(stored, '0', currency) >= 0 && compareMoney(remaining, '0', currency) <= 0
      ? roundMoney('0', currency)
      : remaining

  if (alreadyReturnedQuantityMills + returnedQuantityMills >= soldQuantityMills) {
    // The last return takes the remainder of the stored line.
    return boundedRemaining
  }

  const prorated = mulDivMoney(
    stored,
    String(returnedQuantityMills),
    String(soldQuantityMills),
    currency,
  )
  if (
    compareMoney(stored, '0', currency) >= 0 &&
    compareMoney(prorated, boundedRemaining, currency) > 0
  ) {
    // An intermediate return cannot take more than what remains of the stored line.
    return boundedRemaining
  }
  return prorated
}

import { compareMoney, roundMoney, subMoney, type MoneyInput } from '@/lib/money'

/**
 * Station 5.2: the accepted service rate written as the percentage of the
 * receipt label, e.g. 1000 basis points become `10%` and 1250 becomes `12.5%`.
 */
export function formatServiceChargeRate(rateBps: number | null | undefined): string | null {
  if (rateBps === null || rateBps === undefined || !Number.isFinite(rateBps) || rateBps < 0) return null
  const bps = Math.round(rateBps)
  const whole = Math.trunc(bps / 100)
  const fractionBps = bps % 100
  if (fractionBps === 0) return `${whole}%`
  const fraction = String(fractionBps).padStart(2, '0').replace(/0+$/, '')
  return `${whole}.${fraction}%`
}

/**
 * Station 5.2: the single financial service row of a guest receipt.
 *
 * Returns null when the stored service is absent or zero, so a receipt of an
 * invoice without service keeps its rows unchanged. A return presents the
 * reversal with the refund sign convention of the receipt (negative).
 */
export function serviceChargePresentation(
  amount: MoneyInput | null | undefined,
  rateBps: number | null | undefined,
  isReturn: boolean,
  currency: string,
): { amount: string; ratePercent: string | null } | null {
  if (amount === null || amount === undefined || String(amount).trim() === '') return null
  const rounded = roundMoney(amount, currency)
  if (compareMoney(rounded, '0', currency) === 0) return null
  return {
    amount: salePresentationTotal(rounded, isReturn, currency),
    ratePercent: formatServiceChargeRate(rateBps),
  }
}

export function salePresentationTotal(total: MoneyInput, isReturn: boolean, currency: string): string {
  const amount = roundMoney(total, currency)
  // Return headers store the magnitude. Legacy signed headers already have the display sign.
  return isReturn && compareMoney(amount, '0', currency) > 0 ? subMoney('0', amount, currency) : amount
}

export function returnReceiptSummary(sale: {
  subtotal: MoneyInput
  taxAmount?: MoneyInput | null
  discountAmount?: MoneyInput | null
  total: MoneyInput
  changeAmount?: MoneyInput | null
}, currency: string) {
  return {
    subtotal: salePresentationTotal(sale.subtotal, true, currency),
    taxAmount: salePresentationTotal(sale.taxAmount ?? '0', true, currency),
    discountAmount: salePresentationTotal(sale.discountAmount ?? '0', true, currency),
    total: salePresentationTotal(sale.total, true, currency),
    changeAmount: salePresentationTotal(sale.changeAmount ?? '0', true, currency),
  }
}

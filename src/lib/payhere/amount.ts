// Exact amount comparison for PayHere notifications

import { currencyDecimals } from '@/lib/money/currencies'

// The minor-unit digits come from the shared currency module: the Gulf dinars are
// 1/1000, everything else the provider bills in is 1/100.
export { currencyDecimals }

// A payment is only genuine when it equals the order amount to the last minor unit; any tolerance
// would let an underpayment through. Rounding to minor units absorbs only float parsing noise.
export function isExactPaidAmount(paidAmount: string, expectedAmount: string, currency: string): boolean {
  const paid = parseFloat(paidAmount)
  const expected = parseFloat(expectedAmount)
  if (!Number.isFinite(paid) || !Number.isFinite(expected)) return false
  const factor = 10 ** currencyDecimals(currency)
  return Math.round(paid * factor) === Math.round(expected * factor)
}

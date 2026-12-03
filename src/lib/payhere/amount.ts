// Exact amount comparison for PayHere notifications

import { compareMoney } from '@/lib/money'
import { currencyDecimals } from '@/lib/money/currencies'

// The minor-unit digits come from the shared currency module: the Gulf dinars are
// 1/1000, everything else the provider bills in is 1/100.
export { currencyDecimals }

// A payment is only genuine when it equals the order amount to the last minor unit; any tolerance
// would let an underpayment through. Both amounts are compared through the money module, so the
// comparison is exact decimal arithmetic on the strings and not a float rounding.
export function isExactPaidAmount(paidAmount: string, expectedAmount: string, currency: string): boolean {
  try {
    return compareMoney(paidAmount, expectedAmount, currency) === 0
  } catch {
    // An amount that is not a decimal is not a payment.
    return false
  }
}

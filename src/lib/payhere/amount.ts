// Exact amount comparison for PayHere notifications

const THREE_DECIMAL_CURRENCIES = new Set(['KWD', 'BHD', 'OMR'])

// Minor-unit digits of the currency: the Gulf dinars are 1/1000, everything else we bill in is 1/100
export function currencyDecimals(currency: string): number {
  return THREE_DECIMAL_CURRENCIES.has(currency) ? 3 : 2
}

// A payment is only genuine when it equals the order amount to the last minor unit; any tolerance
// would let an underpayment through. Rounding to minor units absorbs only float parsing noise.
export function isExactPaidAmount(paidAmount: string, expectedAmount: string, currency: string): boolean {
  const paid = parseFloat(paidAmount)
  const expected = parseFloat(expectedAmount)
  if (!Number.isFinite(paid) || !Number.isFinite(expected)) return false
  const factor = 10 ** currencyDecimals(currency)
  return Math.round(paid * factor) === Math.round(expected * factor)
}

'use client'

import { useCallback } from 'react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { currencyDecimals, formatMoney, getCurrencySymbol, roundDecimal } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'

/**
 * Groups the whole part of a decimal string, without turning the value into a float.
 * The grouping is the `en-US` one the money module uses, so the server and the client
 * render the same text.
 */
function groupDecimal(text: string): string {
  const negative = text.startsWith('-')
  const unsigned = negative ? text.slice(1) : text
  const [whole, fraction] = unsigned.split('.')

  const groupedWhole = new Intl.NumberFormat('en-US', {
    useGrouping: true,
    maximumFractionDigits: 0,
  }).format(BigInt(whole || '0'))

  return `${negative ? '-' : ''}${groupedWhole}${fraction ? `.${fraction}` : ''}`
}

/** The amount a screen shows when the value cannot be read. */
function zeroAt(decimals: number): string {
  return decimals > 0 ? `0.${'0'.repeat(decimals)}` : '0'
}

/**
 * Hook for formatting currency using tenant settings.
 * Uses the currency from CompanyContext.
 *
 * Usage:
 *   const { fCurrency, currency, currencySymbol } = useCurrency()
 *   fCurrency(1500)        // "د.ك 1,500.000"
 *   fCurrency(1500, 0)     // "د.ك 1,500"
 */
export function useCurrency() {
  const { currency } = useCompany()

  const fCurrency = useCallback(
    (amount: number | string | null | undefined, decimals?: number) => {
      const symbol = getCurrencySymbol(currency)

      // A float that carries representation noise is read through its own text, so
      // the money module can take the amount exactly instead of refusing it.
      const value =
        amount === null || amount === undefined || amount === '' ? '0' : toAmountText(amount)

      if (decimals !== undefined) {
        // An explicit number of decimals wins over the currency's own.
        try {
          return `${symbol} ${groupDecimal(roundDecimal(value, decimals))}`
        } catch {
          return `${symbol} ${groupDecimal(zeroAt(decimals))}`
        }
      }

      try {
        return formatMoney(value, currency, { symbol: true })
      } catch {
        return `${symbol} ${groupDecimal(zeroAt(currencyDecimals(currency)))}`
      }
    },
    [currency]
  )

  return {
    fCurrency,
    currency,
    currencySymbol: getCurrencySymbol(currency),
  }
}

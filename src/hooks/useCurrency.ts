'use client'

import { useCallback } from 'react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { intlLocaleOf } from '@/i18n/config'
import { currencyDecimals, formatMoney, getCurrencySymbol } from '@/lib/money'
import { displayAmount } from '@/lib/utils/money-values'

/** The amount a screen shows when the value cannot be read. */
function zeroAt(decimals: number): string {
  return decimals > 0 ? `0.${'0'.repeat(decimals)}` : '0'
}

/**
 * Hook for formatting currency using tenant settings.
 * Uses the currency from CompanyContext.
 *
 * The amount is presented by the shared money module, so the grouping and the
 * digits of the text are the ones of the language of the screen (station 2.7b)
 * and the amount keeps the decimals of its currency. The hook no longer groups
 * by itself.
 *
 * Usage:
 *   const { fCurrency, currency, currencySymbol } = useCurrency()
 *   fCurrency(1500)        // "د.ك 1,500.000"
 *   fCurrency(1500, 0)     // "د.ك 1,500"
 */
export function useCurrency() {
  const { currency, locale } = useCompany()

  // The tag of the language of the screen; a context without a language keeps
  // the default of the money module.
  const tag = locale ? intlLocaleOf(locale) : undefined

  const fCurrency = useCallback(
    (amount: number | string | null | undefined, decimals?: number) => {
      const symbol = getCurrencySymbol(currency)

      // The amount is handed over as the money module reads it, without a rounding
      // of its own: the presentation rounds once, at the decimals of the currency
      // (review round 1, finding 1).
      const value =
        amount === null || amount === undefined || amount === '' ? '0' : displayAmount(amount)

      try {
        // An explicit number of decimals wins over the currency's own.
        return formatMoney(value, currency, { symbol: true, locale: tag, decimals })
      } catch {
        return `${symbol} ${zeroAt(decimals ?? currencyDecimals(currency))}`
      }
    },
    [currency, tag]
  )

  return {
    fCurrency,
    currency,
    currencySymbol: getCurrencySymbol(currency),
  }
}

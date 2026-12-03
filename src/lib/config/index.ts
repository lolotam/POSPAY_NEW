/**
 * Application configuration
 * Centralizes configurable values that were previously hardcoded
 */

import { DEFAULT_CURRENCY_CODE, formatMoney, getCurrencySymbol } from '@/lib/money'

// Polling intervals (in milliseconds)
export const POLLING_INTERVALS = {
  DEFAULT: 10000, // 10 seconds - used for most data refresh
  SLOW: 30000,    // 30 seconds - used for less frequently changing data
  FAST: 5000,     // 5 seconds - used for real-time critical data
} as const

// Default currency (can be extended for tenant-specific currencies later)
export const DEFAULT_CURRENCY = {
  code: DEFAULT_CURRENCY_CODE,
  symbol: getCurrencySymbol(DEFAULT_CURRENCY_CODE),
  locale: 'en-US',
} as const

/**
 * @deprecated Use `formatCurrency` from `@/lib/utils/currency` instead.
 * Format a money value with the currency code in front of it
 */
export function formatCurrencyConfig(amount: number | string, currency = DEFAULT_CURRENCY): string {
  try {
    return formatMoney(amount, currency.code, { locale: currency.locale })
  } catch {
    return formatMoney(0, currency.code, { locale: currency.locale })
  }
}

/**
 * Format a money value (short format without code)
 */
export function formatCurrencyShort(amount: number | string, currency = DEFAULT_CURRENCY): string {
  try {
    return formatMoney(amount, currency.code, { symbol: false, locale: currency.locale })
  } catch {
    return formatMoney(0, currency.code, { symbol: false, locale: currency.locale })
  }
}

/**
 * Get currency code
 */
export function getCurrencyCode(): string {
  return DEFAULT_CURRENCY.code
}

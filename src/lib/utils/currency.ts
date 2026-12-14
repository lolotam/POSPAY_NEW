// E-H4/E-H5: Currency utilities for precise money calculations
// Handles decimal precision to avoid floating point errors
// Includes exchange rate conversion with multiple API fallbacks
//
// The money helpers below are a compatibility layer over the shared money module
// (`src/lib/money`), which owns every rounding, addition, multiplication, comparison and
// formatting of money. The export names and their argument order are kept so the files
// that import them keep compiling while their call sites move to the module itself
// (PR 3b for the server, PR 3c for the screens). A currency-less call falls back to the
// default currency, whose decimals are three: that is wrong for a two-decimal company,
// so every money call site has to pass its currency.

import {
  CURRENCIES,
  DEFAULT_CURRENCY_CODE,
  addMoney,
  compareMoney,
  currencyDecimals,
  formatMoney,
  getCurrencySymbol as getSupportedCurrencySymbol,
  mulMoney,
  roundDecimal,
  subMoney,
} from '@/lib/money'

// ==================== EXCHANGE RATE CONVERSION ====================

interface ExchangeRates {
  base: string
  date: string
  rates: Record<string, number>
  source?: string
}

interface CachedRates {
  rates: ExchangeRates
  timestamp: number
}

// Cache exchange rates for 1 hour
const CACHE_DURATION_MS = 60 * 60 * 1000
let ratesCache: CachedRates | null = null

// Fallback rates for supported currencies (approximate, updated periodically)
// These are used only when ALL APIs fail
const FALLBACK_RATES: Record<string, number> = {
  USD: 1,
  LKR: 320,
  EUR: 0.92,
  GBP: 0.79,
  INR: 83.5,
  AUD: 1.53,
  CAD: 1.36,
  JPY: 150,
  CNY: 7.25,
  SGD: 1.34,
  AED: 3.67,
  MYR: 4.72,
  THB: 35.5,
  PHP: 56.2,
  PKR: 279,
  BDT: 110,
  ZAR: 18.5,
  NGN: 1550,
  BRL: 4.95,
  KRW: 1330,
  NZD: 1.65,
  SEK: 10.5,
  NOK: 10.6,
  DKK: 6.88,
  CHF: 0.88,
  MXN: 17.2,
  SAR: 3.75,
  // Gulf currencies (USD pegs; KWD is basket-managed, so its figure is approximate)
  KWD: 0.307,
  BHD: 0.376,
  OMR: 0.3845,
  QAR: 3.64,
  NPR: 133,
  KES: 155,
}

// Supported currencies for the selector: the six GCC currencies the product accepts.
export const commonCurrencies = CURRENCIES.map((currency) => ({
  code: currency.code,
  name: currency.nameEn,
  symbol: currency.symbol,
}))

/**
 * Get currency symbol by code
 */
export function getCurrencySymbol(code: string): string {
  return getSupportedCurrencySymbol(code)
}

/**
 * Try fetching from ExchangeRate-API (supports 161+ currencies including LKR)
 * Free tier: 1500 requests/month, no API key needed for open access
 */
async function fetchFromExchangeRateAPI(): Promise<ExchangeRates | null> {
  try {
    const response = await fetch('https://open.er-api.com/v6/latest/USD', {
      signal: AbortSignal.timeout(5000), // 5 second timeout
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)

    const data = await response.json()
    if (data.result !== 'success') throw new Error('API returned error')

    return {
      base: 'USD',
      date: data.time_last_update_utc?.split(' ')[0] || new Date().toISOString().split('T')[0],
      rates: data.rates,
      source: 'exchangerate-api',
    }
  } catch (error) {
    console.warn('ExchangeRate-API failed:', error)
    return null
  }
}

/**
 * Try fetching from Currency API (free, no key required)
 * Supports many currencies
 */
async function fetchFromCurrencyAPI(): Promise<ExchangeRates | null> {
  try {
    const response = await fetch('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json', {
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)

    const data = await response.json()

    // Convert lowercase keys to uppercase and flatten the structure
    const rates: Record<string, number> = { USD: 1 }
    if (data.usd) {
      for (const [key, value] of Object.entries(data.usd)) {
        if (typeof value === 'number') {
          rates[key.toUpperCase()] = value
        }
      }
    }

    return {
      base: 'USD',
      date: data.date || new Date().toISOString().split('T')[0],
      rates,
      source: 'currency-api',
    }
  } catch (error) {
    console.warn('Currency-API failed:', error)
    return null
  }
}

/**
 * Try fetching from Frankfurter API (ECB data, limited currencies)
 */
async function fetchFromFrankfurter(): Promise<ExchangeRates | null> {
  try {
    const response = await fetch('https://api.frankfurter.app/latest?from=USD', {
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)

    const data = await response.json()

    return {
      base: 'USD',
      date: data.date,
      rates: { USD: 1, ...data.rates },
      source: 'frankfurter',
    }
  } catch (error) {
    console.warn('Frankfurter API failed:', error)
    return null
  }
}

/**
 * Fetch exchange rates with multiple API fallbacks
 * Priority: ExchangeRate-API -> Currency-API -> Frankfurter -> Fallback rates
 */
export async function fetchExchangeRates(): Promise<ExchangeRates | null> {
  // Check cache first
  if (ratesCache && Date.now() - ratesCache.timestamp < CACHE_DURATION_MS) {
    return ratesCache.rates
  }

  // Try APIs in order of preference (ExchangeRate-API has best currency coverage)
  let rates: ExchangeRates | null = null

  // Try ExchangeRate-API first (best coverage, includes LKR)
  rates = await fetchFromExchangeRateAPI()

  // Fallback to Currency-API (CDN-based, very reliable)
  if (!rates) {
    rates = await fetchFromCurrencyAPI()
  }

  // Fallback to Frankfurter (ECB data, limited currencies)
  if (!rates) {
    rates = await fetchFromFrankfurter()
  }

  // If all APIs fail, use fallback rates with staleness warning
  if (!rates) {
    console.warn(
      '⚠️ All exchange rate APIs failed — using hardcoded fallback rates.',
      'These rates may be stale and should not be relied upon for precise conversions.',
      'Rates will be retried on next cache expiry (1 hour).'
    )
    rates = {
      base: 'USD',
      date: 'fallback', // Marked as fallback, not a real date
      rates: { ...FALLBACK_RATES },
      source: 'fallback',
    }
  }

  // Cache the rates
  ratesCache = {
    rates,
    timestamp: Date.now(),
  }

  return rates
}

/**
 * Convert amount from one currency to another
 */
export async function convertCurrencyAmount(
  amount: number,
  fromCurrency: string,
  toCurrency: string
): Promise<number | null> {
  if (fromCurrency === toCurrency) {
    return amount
  }

  const rates = await fetchExchangeRates()
  if (!rates) {
    return null
  }

  const fromRate = rates.rates[fromCurrency]
  const toRate = rates.rates[toCurrency]

  if (!fromRate || !toRate) {
    console.error(`Currency not supported: ${!fromRate ? fromCurrency : toCurrency}`)
    return null
  }

  // Convert: amount in fromCurrency -> USD -> toCurrency
  const amountInUsd = amount / fromRate
  const convertedAmount = amountInUsd * toRate

  const factor = 10 ** currencyDecimals(toCurrency)
  return Math.round(convertedAmount * factor) / factor
}

/**
 * Exchange rate result with source information
 */
export interface ExchangeRateResult {
  rate: number
  source: 'live' | 'fallback'
  date?: string
}

/**
 * Get exchange rate between two currencies
 */
export async function getExchangeRate(
  fromCurrency: string,
  toCurrency: string
): Promise<number | null> {
  if (fromCurrency === toCurrency) {
    return 1
  }

  const rates = await fetchExchangeRates()
  if (!rates) {
    return null
  }

  const fromRate = rates.rates[fromCurrency]
  const toRate = rates.rates[toCurrency]

  if (!fromRate || !toRate) {
    return null
  }

  return toRate / fromRate
}

/**
 * Get exchange rate with source information
 * Returns both the rate and whether it came from live API or fallback
 */
export async function getExchangeRateWithSource(
  fromCurrency: string,
  toCurrency: string
): Promise<ExchangeRateResult | null> {
  if (fromCurrency === toCurrency) {
    return { rate: 1, source: 'live' }
  }

  const rates = await fetchExchangeRates()
  if (!rates) {
    return null
  }

  const fromRate = rates.rates[fromCurrency]
  const toRate = rates.rates[toCurrency]

  if (!fromRate || !toRate) {
    // Try to use fallback for the missing currency
    const fallbackFrom = FALLBACK_RATES[fromCurrency]
    const fallbackTo = FALLBACK_RATES[toCurrency]

    if (fallbackFrom && fallbackTo) {
      return {
        rate: fallbackTo / fallbackFrom,
        source: 'fallback',
      }
    }
    return null
  }

  return {
    rate: toRate / fromRate,
    source: rates.source === 'fallback' ? 'fallback' : 'live',
    date: rates.date,
  }
}

// ==================== MONEY HELPERS (compatibility layer) ====================

/**
 * The legacy float rounding, used only for a value the money module cannot read
 * exactly: a number that went through float arithmetic, or a text that is not a number.
 * It keeps the call sites that are not migrated yet showing the amount they meant.
 */
function legacyRound(value: number | string, decimals: number): number {
  const amount = typeof value === 'string' ? parseFloat(value) : value
  if (!Number.isFinite(amount)) return Number.NaN

  const factor = Math.pow(10, decimals)
  return Math.round(amount * factor) / factor
}

/**
 * Formats a money value with the currency's decimals.
 *
 * The module refuses an unusable value; the compatibility layer keeps the old behaviour
 * of reading an unusable amount as zero, so a screen does not crash on a stray row.
 */
function formatMoneySafely(
  value: number | string | null | undefined,
  currency: string,
  options?: { symbol?: boolean; locale?: string },
): string {
  try {
    return formatMoney(value, currency, options)
  } catch {
    const rounded = legacyRound(value ?? 0, currencyDecimals(currency))
    return formatMoney(Number.isNaN(rounded) ? 0 : rounded, currency, options)
  }
}

/**
 * Rounds a money value to a number of decimals, half away from zero, through the money
 * module. The default precision is the default currency's decimals.
 *
 * @deprecated Use `roundMoney(value, currency)` from `@/lib/money` instead.
 */
export function roundCurrency(
  value: number | string,
  precision: number = currencyDecimals(DEFAULT_CURRENCY_CODE),
): number {
  try {
    return Number(roundDecimal(value, precision))
  } catch {
    return legacyRound(value, precision)
  }
}

/**
 * Read a money value as a number, rounded to the default currency's decimals.
 *
 * @deprecated Use `roundMoney(value, currency)` from `@/lib/money` instead.
 */
export function parseCurrency(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0

  const rounded = roundCurrency(value, currencyDecimals(DEFAULT_CURRENCY_CODE))
  return Number.isNaN(rounded) ? 0 : rounded
}

/**
 * Format a money value with the currency's decimals. With a currency the symbol is
 * shown in front of the amount; without one the default currency's decimals are used
 * and no symbol is shown.
 *
 * @deprecated Use `formatMoney(value, currency)` from `@/lib/money` instead.
 */
export function formatCurrency(
  value: number | string | null | undefined,
  currencyCode?: string,
): string {
  if (currencyCode) {
    return formatMoneySafely(value, currencyCode, { symbol: true })
  }
  return formatMoneySafely(value, DEFAULT_CURRENCY_CODE, { symbol: false })
}

/**
 * Format a money value with the currency's symbol and the currency's decimals.
 *
 * @deprecated Use `formatMoney(value, currency, { symbol: true })` from `@/lib/money` instead.
 */
export function formatCurrencyWithSymbol(amount: number | string, currencyCode: string, locale?: string): string {
  return formatMoneySafely(amount, currencyCode, { symbol: true, locale })
}

/**
 * Format a money value for a locale, with the currency code in front of the amount.
 *
 * @deprecated Use `formatMoney(value, currency, { locale })` from `@/lib/money` instead.
 */
export function formatCurrencyLocale(
  amount: number | string,
  currencyCode: string,
  locale?: string,
): string {
  return formatMoneySafely(amount, currencyCode, { locale })
}

/**
 * Get currency display configuration based on currency code
 * Returns symbol placement and formatting rules
 */
export function getCurrencyConfig(currencyCode: string): {
  symbol: string
  symbolPlacement: 'before' | 'after'
  spacing: boolean
  decimalDigits: number
  thousandsSeparator: string
  decimalSeparator: string
} {
  const symbol = getCurrencySymbol(currencyCode)

  // The decimals come from the currency: three for the Gulf dinars, two for the rest.
  return {
    symbol,
    symbolPlacement: currencyCode === 'EUR' ? 'after' : 'before',
    spacing: true,
    decimalDigits: currencyDecimals(currencyCode),
    thousandsSeparator: ',',
    decimalSeparator: '.',
  }
}

/**
 * Format amount with currency code, automatically determining formatting rules
 *
 * @deprecated Use `formatMoney(value, currency)` from `@/lib/money` instead.
 */
export function formatCurrencyAuto(
  amount: number | string,
  currencyCode: string,
  options?: {
    locale?: string
    precision?: number
    showSymbol?: boolean
  }
): string {
  const { locale, precision, showSymbol = true } = options || {}

  // `precision` is the precision of the amount that comes in; the amount shown always
  // has the currency's decimals.
  const value =
    precision === undefined ? amount : roundCurrency(amount, precision)

  // `showSymbol` keeps its old meaning: the currency is shown in front of the amount,
  // as the currency code.
  return showSymbol
    ? formatMoneySafely(value, currencyCode, { locale })
    : formatMoneySafely(value, currencyCode, { symbol: false, locale })
}

// ==================== CONTEXT-AWARE CURRENCY HELPERS ====================

/**
 * Context interface for currency resolution
 */
export interface CurrencyContext {
  source: 'tenant' | 'account' | 'geoip' | 'default'
  currencyCode: string
  locale?: string
}

/**
 * Create a currency formatter with cached configuration
 */
export function createCurrencyFormatter(context: CurrencyContext) {
  const { currencyCode, locale } = context

  return {
    format: (amount: number | string, options?: { precision?: number; showSymbol?: boolean }) =>
      formatCurrencyAuto(amount, currencyCode, { locale, ...options }),

    formatWithSymbol: (amount: number | string) =>
      formatCurrencyWithSymbol(amount, currencyCode),

    getSymbol: () => getCurrencySymbol(currencyCode),

    getConfig: () => getCurrencyConfig(currencyCode),

    context,
  }
}

/**
 * Add two currency values with proper precision
 *
 * @deprecated Use `addMoney(a, b, currency)` from `@/lib/money` instead.
 */
export function addCurrency(a: number | string, b: number | string): number {
  return Number(addMoney(parseCurrency(a), parseCurrency(b), DEFAULT_CURRENCY_CODE))
}

/**
 * Subtract two currency values with proper precision
 *
 * @deprecated Use `subMoney(a, b, currency)` from `@/lib/money` instead.
 */
export function subtractCurrency(a: number | string, b: number | string): number {
  return Number(subMoney(parseCurrency(a), parseCurrency(b), DEFAULT_CURRENCY_CODE))
}

/**
 * Multiply currency by quantity with proper precision
 *
 * @deprecated Use `mulMoney(amount, factor, currency)` from `@/lib/money` instead.
 */
export function multiplyCurrency(price: number | string, quantity: number | string): number {
  return Number(mulMoney(parseCurrency(price), parseCurrency(quantity), DEFAULT_CURRENCY_CODE))
}

/**
 * Calculate total from items with hours/rate or quantity/price
 *
 * @deprecated Use `mulMoney` and `addMoney` from `@/lib/money` instead.
 */
export function calculateItemTotal(
  items: Array<{
    hours?: string | number | null
    rate?: string | number | null
    quantity?: string | number | null
    unitPrice?: string | number | null
  }>
): number {
  let total = '0'
  for (const item of items) {
    if (item.hours !== undefined && item.rate !== undefined) {
      const line = mulMoney(item.hours || 0, item.rate || 0, DEFAULT_CURRENCY_CODE)
      total = addMoney(total, line, DEFAULT_CURRENCY_CODE)
    } else if (item.quantity !== undefined && item.unitPrice !== undefined) {
      const line = mulMoney(item.quantity || 0, item.unitPrice || 0, DEFAULT_CURRENCY_CODE)
      total = addMoney(total, line, DEFAULT_CURRENCY_CODE)
    }
  }
  return Number(total)
}

// ==================== COMPARISON UTILITIES (CALC-2, RC-1) ====================

/**
 * Compare two currency values with proper precision handling
 * Returns -1 if a < b, 0 if equal, 1 if a > b
 *
 * @deprecated Use `compareMoney(a, b, currency)` from `@/lib/money` instead.
 */
export function compareCurrency(a: number | string, b: number | string): number {
  return compareMoney(parseCurrency(a), parseCurrency(b), DEFAULT_CURRENCY_CODE)
}

/**
 * Check if two currency values are equal (within the currency's decimals)
 *
 * @deprecated Use `compareMoney(a, b, currency)` from `@/lib/money` instead.
 */
export function currencyEquals(a: number | string, b: number | string): boolean {
  return compareCurrency(a, b) === 0
}

/**
 * Check if currency a is greater than or equal to b
 *
 * @deprecated Use `compareMoney(a, b, currency)` from `@/lib/money` instead.
 */
export function currencyGte(a: number | string, b: number | string): boolean {
  return compareCurrency(a, b) >= 0
}

/**
 * Check if currency a is less than or equal to b
 *
 * @deprecated Use `compareMoney(a, b, currency)` from `@/lib/money` instead.
 */
export function currencyLte(a: number | string, b: number | string): boolean {
  return compareCurrency(a, b) <= 0
}

/**
 * Convert a money value to a decimal string with a fixed scale.
 *
 * @deprecated Use `toDbAmount(value, currency, column)` from `@/lib/money` instead.
 */
export function toDecimalString(value: number | string, scale: number = 3): string {
  try {
    return roundDecimal(value, scale)
  } catch {
    return (0).toFixed(scale)
  }
}

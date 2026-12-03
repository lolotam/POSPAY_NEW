/**
 * Formatting and input parsing for the shared money module.
 *
 * A money value is a decimal string at the edges; this file turns one into text a
 * screen or a form can show, and turns the text a user typed back into a money value.
 *
 * The module is framework free on purpose: server routes, client components and tests
 * all import it, so it must not reach for React, Next.js, the database or the network.
 */

import { currencyDecimals, getCurrencySymbol } from './currencies'
import { MoneyInput, roundMoney } from './money'

/** The locale used when none is given, so the server and the client render the same text. */
const DEFAULT_LOCALE = 'en-US'

/** The whole digits the widest money column can hold (`numeric(16,3)` in the inventory). */
const MAX_MONEY_INTEGER_DIGITS = 13

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'
const EASTERN_ARABIC_INDIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
const ARABIC_DECIMAL_SEPARATOR = '٫'

/** How a money value is presented. */
export interface FormatMoneyOptions {
  /**
   * The prefix in front of the amount: the currency symbol (`true`), the currency code
   * (the default) or nothing at all (`false`).
   */
  symbol?: boolean
  /** The locale of the grouping; the default is `en-US`. */
  locale?: string
}

/** The result of reading a money value a user typed. */
export type MoneyParseResult =
  | { ok: true; value: string }
  | { ok: false; reason: 'empty' | 'not_a_number' | 'too_many_decimals' | 'out_of_range' }

/** Reads Arabic-Indic digits and the Arabic decimal separator as their ASCII equivalents. */
function normalizeDigits(text: string): string {
  let normalized = ''

  for (const character of text) {
    const arabicIndex = ARABIC_INDIC_DIGITS.indexOf(character)
    if (arabicIndex >= 0) {
      normalized += String(arabicIndex)
      continue
    }

    const easternIndex = EASTERN_ARABIC_INDIC_DIGITS.indexOf(character)
    if (easternIndex >= 0) {
      normalized += String(easternIndex)
      continue
    }

    normalized += character === ARABIC_DECIMAL_SEPARATOR ? '.' : character
  }

  return normalized
}

/** Groups the whole part of a decimal string for a locale, without touching its value. */
function groupDecimalString(text: string, locale?: string): string {
  const negative = text.startsWith('-')
  const unsigned = negative ? text.slice(1) : text
  const pointIndex = unsigned.indexOf('.')
  const whole = pointIndex === -1 ? unsigned : unsigned.slice(0, pointIndex)
  const fraction = pointIndex === -1 ? '' : unsigned.slice(pointIndex + 1)

  // The whole part is grouped as a bigint, so no value is turned into a float on the
  // way to the screen.
  const formatter = new Intl.NumberFormat(locale || DEFAULT_LOCALE, {
    useGrouping: true,
    maximumFractionDigits: 0,
  })
  const groupedWhole = formatter.format(BigInt(whole || '0'))

  if (!fraction) return `${negative ? '-' : ''}${groupedWhole}`

  const decimalSeparator = new Intl.NumberFormat(locale || DEFAULT_LOCALE, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })
    .formatToParts(1.1)
    .find((part) => part.type === 'decimal')?.value ?? '.'

  return `${negative ? '-' : ''}${groupedWhole}${decimalSeparator}${fraction}`
}

/** The prefix in front of a formatted amount. */
function prefixFor(currency: string, symbol?: boolean): string {
  if (symbol === false) return ''
  if (symbol === true) return getCurrencySymbol(currency)
  return currency
}

/**
 * A money value as grouped text with exactly the currency's decimals: `'KWD 1,234.500'`.
 * The prefix is the currency code unless the options ask for the symbol or for no
 * prefix at all. An empty, null or undefined value reads as zero.
 */
export function formatMoney(
  value: MoneyInput | null | undefined,
  currency: string,
  opts?: FormatMoneyOptions,
): string {
  const text = roundMoney(value === null || value === undefined || value === '' ? '0' : value, currency)
  const grouped = groupDecimalString(text, opts?.locale)
  const prefix = prefixFor(currency, opts?.symbol)

  return prefix ? `${prefix} ${grouped}` : grouped
}

/**
 * A money value as plain text with exactly the currency's decimals and no grouping and
 * no prefix: `'1234.500'`. For inputs, CSV and provider-neutral text.
 */
export function formatMoneyPlain(
  value: MoneyInput | null | undefined,
  currency: string,
): string {
  return roundMoney(value === null || value === undefined || value === '' ? '0' : value, currency)
}

/**
 * Reads a money value a user typed. Grouping commas and Arabic-Indic digits are
 * accepted; a value with more decimals than the currency has is refused instead of
 * being rounded (FR-017).
 */
export function parseMoneyInput(text: string, currency: string): MoneyParseResult {
  if (typeof text !== 'string') return { ok: false, reason: 'not_a_number' }

  const trimmed = text.trim()
  if (trimmed === '') return { ok: false, reason: 'empty' }

  const normalized = normalizeDigits(trimmed).replace(/,/g, '')
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(normalized)
  if (!match) return { ok: false, reason: 'not_a_number' }

  const intPart = match[2] ?? ''
  const fracPart = match[3] ?? ''
  if (intPart === '' && fracPart === '') return { ok: false, reason: 'not_a_number' }

  if (fracPart.length > currencyDecimals(currency)) {
    return { ok: false, reason: 'too_many_decimals' }
  }

  if (intPart.replace(/^0+/, '').length > MAX_MONEY_INTEGER_DIGITS) {
    return { ok: false, reason: 'out_of_range' }
  }

  return { ok: true, value: roundMoney(normalized, currency) }
}

/** The step a money input takes: a fil for the three-decimal currencies, a halala for the others. */
export function moneyInputStep(currency: string): '0.001' | '0.01' {
  return currencyDecimals(currency) === 3 ? '0.001' : '0.01'
}

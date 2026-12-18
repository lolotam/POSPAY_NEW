/**
 * Formatting and input parsing for the shared money module.
 *
 * A money value is a decimal string at the edges; this file turns one into text a
 * screen or a form can show, and turns the text a user typed back into a money value.
 *
 * The module is framework free on purpose: server routes, client components and tests
 * all import it, so it must not reach for React, Next.js, the database or the network.
 *
 * The presentation never touches the value: the amount is rounded once, at the
 * minor unit of its currency, and the text a person reads is built from that
 * exact decimal. No float, no `parseFloat`, no `toFixed` and no currency
 * formatter of the runtime stands between an amount and its text.
 */

import { currencyDecimals, getCurrencySymbol } from './currencies'
import { MoneyInput, roundDecimal, roundMoney } from './money'

/** The locale used when none is given, so the server and the client render the same text. */
const DEFAULT_LOCALE = 'en-US'

/** The whole digits the widest money column can hold (`numeric(16,3)` in the inventory). */
const MAX_MONEY_INTEGER_DIGITS = 13

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'
const EASTERN_ARABIC_INDIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
const ARABIC_DECIMAL_SEPARATOR = '٫'

/**
 * The resources of a locale for the presentation of a money amount.
 *
 * The resources are built once per locale and hold the grouping of the whole
 * part, the decimal separator and the digits of the numbering system of the
 * locale, so an amount is written in one numbering system from end to end.
 */
export interface MoneyLocale {
  /** The tag of the locale the resources belong to. */
  readonly locale: string
  /** Groups the whole part of an amount. */
  groupWhole(whole: string): string
  /** The separator between the whole part and the fraction. */
  readonly decimalSeparator: string
  /** Writes the fraction of an amount in the numbering system of the locale. */
  fraction(text: string): string
}

/**
 * The resources of a locale, built from the runtime.
 *
 * The grouping and the digits come from `Intl.NumberFormat`, so the runtime
 * decides how the language writes an amount. The fraction is written digit by
 * digit in the same numbering system, which is what keeps the whole part and
 * the fraction of one amount in one system.
 */
export function createMoneyLocale(locale?: string): MoneyLocale {
  const tag = locale && locale.trim() !== '' ? locale : DEFAULT_LOCALE

  const grouping = new Intl.NumberFormat(tag, {
    useGrouping: true,
    maximumFractionDigits: 0,
  })
  const numerals = new Intl.NumberFormat(tag, {
    useGrouping: false,
    maximumFractionDigits: 0,
  })

  // The digits of the numbering system of the locale, from '0' to '9'.
  const digits: string[] = []
  for (let digit = 0; digit <= 9; digit += 1) digits.push(numerals.format(digit))

  const decimalSeparator =
    new Intl.NumberFormat(tag, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })
      .formatToParts(1.1)
      .find((part) => part.type === 'decimal')?.value ?? '.'

  return {
    locale: tag,
    // The whole part is grouped as a bigint, so no value is turned into a float
    // on the way to the screen.
    groupWhole: (whole: string) => grouping.format(BigInt(whole || '0')),
    decimalSeparator,
    fraction: (text: string) =>
      text
        .split('')
        .map((character) => {
          const index = character.charCodeAt(0) - 48
          return index >= 0 && index <= 9 ? digits[index] : character
        })
        .join(''),
  }
}

/**
 * The resources of the locales the process already built.
 *
 * The presentation of an amount asks for the resources of its locale on every
 * call, and the answer only depends on the runtime, so it is kept. The map is
 * emptied when it grows too large, so it cannot grow without end.
 */
const LOCALE_RESOURCES = new Map<string, MoneyLocale>()

/** The size after which the map of the locales starts over. */
const LOCALE_RESOURCES_LIMIT = 32

/** The resources of a locale, reused when the runtime already answered for it. */
export function moneyLocaleOf(locale?: string): MoneyLocale {
  const tag = locale && locale.trim() !== '' ? locale : DEFAULT_LOCALE

  const known = LOCALE_RESOURCES.get(tag)
  if (known) return known

  const built = createMoneyLocale(tag)
  if (LOCALE_RESOURCES.size >= LOCALE_RESOURCES_LIMIT) LOCALE_RESOURCES.clear()
  LOCALE_RESOURCES.set(tag, built)

  return built
}

/** How a money value is presented. */
export interface FormatMoneyOptions {
  /**
   * The prefix in front of the amount: the localized symbol (`true`), the currency code
   * (the default) or nothing at all (`false`).
   */
  symbol?: boolean
  /** The locale for the amount and symbol. Omission keeps `en-US` numbers and Arabic symbols. */
  locale?: string
  /**
   * The decimals of the presentation; the decimals of the currency when it is not
   * given. An explicit count is the compatibility path of the callers that ask
   * for a precision of their own.
   */
  decimals?: number
}

/** The result of reading a money value a user typed. */
export type MoneyParseResult =
  | { ok: true; value: string }
  | { ok: false; reason: 'empty' | 'not_a_number' | 'too_many_decimals' | 'out_of_range' }

/**
 * Reads Arabic-Indic digits and the Arabic decimal separator as their ASCII
 * equivalents, so a screen that reads a typed amount itself sees the same
 * digits the parser of the money module sees.
 */
export function normalizeMoneyDigits(text: string): string {
  return normalizeDigits(text)
}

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

/**
 * The amount as an exact decimal text, at the decimals of the presentation.
 *
 * The rounding happens here, at the boundary of the presentation, and it is
 * the rounding of the money module: half away from zero at the minor unit of
 * the currency.
 */
function exactText(
  value: MoneyInput | null | undefined,
  currency: string,
  decimals?: number,
): string {
  const source = value === null || value === undefined || value === '' ? '0' : value

  if (decimals === undefined || decimals === currencyDecimals(currency)) {
    return roundMoney(source, currency)
  }

  return roundDecimal(source, decimals)
}

/** Groups an exact decimal text for a locale, without touching its value. */
function groupDecimal(text: string, resources: MoneyLocale): string {
  const negative = text.startsWith('-')
  const unsigned = negative ? text.slice(1) : text
  const pointIndex = unsigned.indexOf('.')
  const whole = pointIndex === -1 ? unsigned : unsigned.slice(0, pointIndex)
  const fraction = pointIndex === -1 ? '' : unsigned.slice(pointIndex + 1)

  const groupedWhole = resources.groupWhole(whole)
  if (!fraction) return `${negative ? '-' : ''}${groupedWhole}`

  return `${negative ? '-' : ''}${groupedWhole}${resources.decimalSeparator}${resources.fraction(fraction)}`
}

/** The prefix in front of a formatted amount. */
function prefixFor(currency: string, symbol?: boolean, locale?: string): string {
  if (symbol === false) return ''
  if (symbol === true) return getCurrencySymbol(currency, locale)
  return currency
}

function formatAmountWithPrefix(
  value: MoneyInput | null | undefined,
  currency: string,
  resources: MoneyLocale,
  prefix: string,
  decimals?: number,
): string {
  const text = exactText(value, currency, decimals)
  const grouped = groupDecimal(text, resources)

  return prefix ? `${prefix} ${grouped}` : grouped
}

/**
 * A money value as grouped text, with the resources of a locale.
 *
 * The value is rounded once, at the decimals of the presentation, and the text
 * is built from that exact decimal: the whole part is grouped as a bigint and
 * the fraction is written in the numbering system of the locale.
 */
export function formatMoneyWith(
  value: MoneyInput | null | undefined,
  currency: string,
  resources: MoneyLocale,
  options?: { symbol?: boolean; decimals?: number },
): string {
  const prefix = prefixFor(currency, options?.symbol, resources.locale)
  return formatAmountWithPrefix(value, currency, resources, prefix, options?.decimals)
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
  const locale = opts?.locale?.trim() || undefined
  const prefix = prefixFor(currency, opts?.symbol, locale)
  return formatAmountWithPrefix(value, currency, moneyLocaleOf(locale), prefix, opts?.decimals)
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

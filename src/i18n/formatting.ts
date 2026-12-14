/**
 * The shared presentation layer of station 2.7.
 *
 * One framework-independent factory turns an immutable context into the text
 * of a number, a quantity, a percentage, a date, a wall time, an instant or a
 * relative time. The server adapter (src/i18n/formatting-server.ts) and the
 * client adapter (src/hooks/useFormatting.ts) build the same context, so one
 * value reads the same on the screen, on a receipt and in a message.
 *
 * The module reaches for nothing but the Intl API and the zone validator of
 * the branches, so the client bundle and the server build share it. The Intl
 * instances are shared by every context of the same language and options
 * through a bounded cache of the process, so the rows of a list build the
 * formatters of one row (review round 5, GitHub bot finding P2). The other
 * shared state is the memo of the zone validation, which is a pure function
 * of its input.
 */

import { intlLocaleOf, type AppLocale } from './config'
import { isValidTimeZone } from '@/lib/branches/timezone'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { formatMoneyWith, moneyLocaleOf, type MoneyLocale } from '@/lib/money/format'
import { displayAmount } from '@/lib/utils/money-values'

/** The surface a value is shown on. */
export type FormattingChannel = 'screen' | 'print' | 'receipt' | 'sms' | 'email'

/** The five date patterns a tenant may choose. */
export const TENANT_DATE_FORMATS = [
  'DD/MM/YYYY',
  'MM/DD/YYYY',
  'YYYY-MM-DD',
  'DD.MM.YYYY',
  'YYYY/MM/DD',
] as const
export type TenantDateFormat = (typeof TENANT_DATE_FORMATS)[number]

/** The two clocks a tenant may choose. */
export const TENANT_TIME_FORMATS = ['12h', '24h'] as const
export type TenantTimeFormat = (typeof TENANT_TIME_FORMATS)[number]

/** The zone every presentation falls back to (PM5). */
export const FALLBACK_TIME_ZONE = 'Asia/Kuwait'

/** The date pattern of a language, used when the tenant has no valid one. */
const LANGUAGE_DATE_FORMAT: Record<AppLocale, TenantDateFormat> = {
  ar: 'DD/MM/YYYY',
  en: 'MM/DD/YYYY',
}

/**
 * The presentation inputs of one request, render, document or recipient.
 *
 * The context is immutable and scoped: it never holds a connection, a
 * preference of its own or a row. The caller resolves the settings once and
 * hands them over.
 */
export interface FormattingContext {
  /** The language of the presentation: 'ar' or 'en'. */
  readonly locale: AppLocale
  /** The surface the value is shown on. */
  readonly channel: FormattingChannel
  /** The tenant date pattern, or null when the language decides. */
  readonly dateFormat: TenantDateFormat | null
  /** The tenant clock, or null when the language decides. */
  readonly timeFormat: TenantTimeFormat | null
  /** The effective zone of the presentation. */
  readonly timeZone: string
  /** The operating currency of the tenant or of the document. */
  readonly currency: string | null
  /** The instant every relative time of this rendering is measured from. */
  readonly referenceTime: Date
}

/** The candidates of the effective zone, in the order of PM5. */
export interface TimeZoneCandidates {
  /** The zone of the document or of the event, when there is one. */
  documentTimeZone?: string | null
  /** The zone of the authorized branch, when there is one. */
  branchTimeZone?: string | null
  /** The zone of the tenant. */
  tenantTimeZone?: string | null
  /** True when the report spans more than one branch. */
  aggregate?: boolean
}

/** Whether the value is one of the five tenant date patterns. */
export function isTenantDateFormat(value: unknown): value is TenantDateFormat {
  return typeof value === 'string' && (TENANT_DATE_FORMATS as readonly string[]).includes(value)
}

/** Whether the value is one of the two tenant clocks. */
export function isTenantTimeFormat(value: unknown): value is TenantTimeFormat {
  return typeof value === 'string' && (TENANT_TIME_FORMATS as readonly string[]).includes(value)
}

/**
 * The date pattern of a presentation: the tenant pattern when it is one of
 * the five, the convention of the language otherwise.
 *
 * An empty or an unknown setting is not a choice: the language decides
 * (decision D4).
 */
export function resolveDateFormat(value: unknown, locale: AppLocale): TenantDateFormat {
  return isTenantDateFormat(value) ? value : LANGUAGE_DATE_FORMAT[locale]
}

/**
 * The clock of a presentation: the tenant clock when it is '12h' or '24h',
 * the convention of the language otherwise (null).
 */
export function resolveTimeFormat(value: unknown): TenantTimeFormat | null {
  return isTenantTimeFormat(value) ? value : null
}

/**
 * The zones the runtime already answered for.
 *
 * The validation of a zone builds an Intl formatter, so a list of a hundred
 * rows of one zone would build a hundred of them. The answer depends on the
 * runtime only, so it is kept.
 */
const KNOWN_ZONES = new Map<string, boolean>()

/** The size after which the memo starts over, so it cannot grow without end. */
const KNOWN_ZONES_LIMIT = 512

/** The zone itself when the runtime knows it, null otherwise. */
function validZone(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (value.trim() === '') return null

  const known = KNOWN_ZONES.get(value)
  if (known !== undefined) return known ? value : null

  const valid = isValidTimeZone(value)
  if (KNOWN_ZONES.size >= KNOWN_ZONES_LIMIT) KNOWN_ZONES.clear()
  KNOWN_ZONES.set(value, valid)

  return valid ? value : null
}

/**
 * The effective zone of a presentation (PM5).
 *
 * An ordinary presentation takes the first valid candidate: document or
 * event, then the authorized branch, then the tenant, then Kuwait. A report
 * that spans more than one branch takes the tenant zone for the whole report.
 * A missing, empty or unknown zone is skipped on its own.
 */
export function resolveTimeZone(candidates: TimeZoneCandidates): string {
  if (candidates.aggregate) {
    return validZone(candidates.tenantTimeZone) ?? FALLBACK_TIME_ZONE
  }

  return (
    validZone(candidates.documentTimeZone) ??
    validZone(candidates.branchTimeZone) ??
    validZone(candidates.tenantTimeZone) ??
    FALLBACK_TIME_ZONE
  )
}

/** The digits of a number. */
export interface NumberFormatOptions {
  minimumFractionDigits?: number
  maximumFractionDigits?: number
}

/** A percentage: a ratio or a percentage point. */
export interface PercentFormatOptions extends NumberFormatOptions {
  /** True when the value is a ratio (0.125) and not a percentage point (12.5). */
  ratio?: boolean
}

/** How a monetary amount is presented. */
export interface MoneyFormatOptions {
  /** The currency of the amount; the currency of the context when it is not given. */
  currency?: string | null
  /**
   * The prefix in front of the amount: the localized symbol (`true`), the currency
   * code (the default) or nothing at all (`false`).
   */
  symbol?: boolean
  /**
   * The decimals of the presentation; the decimals of the currency when it is not
   * given. An explicit count is the compatibility path of the callers that ask
   * for a precision of their own.
   */
  decimals?: number
}

/** The presentation of a civil date. */
export interface CivilDateOptions {
  /** 'numeric' writes the tenant pattern, 'long' writes the name of the month, and 'full' includes the weekday. */
  style?: 'numeric' | 'long' | 'full'
}

/** The presentation of a wall time. */
export interface WallTimeOptions {
  /** True writes the seconds of the value. */
  seconds?: boolean
}

/** The unit of a relative time. */
export type RelativeTimeUnit = 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year'

/** One step of the ladder of a relative time. */
export interface RelativeTimeStep {
  /** The unit of the step. */
  readonly unit: RelativeTimeUnit
  /** The upper bound of the step, in milliseconds. */
  readonly limit: number
}

/**
 * The ladder of a relative time.
 *
 * A surface keeps the ladder it always used: the header of the account and
 * the activity of a document read in minutes, hours and days, and the log of
 * the notifications reads in months and years as well.
 */
export interface RelativeTimePolicy {
  /** The steps of the ladder, from the smallest to the largest. */
  readonly steps: readonly RelativeTimeStep[]
}

/**
 * The ladder of the header of the account and of the activity of a document:
 * a minute, an hour, a day, and the absolute date after a week.
 */
export const DEFAULT_RELATIVE_TIME_POLICY: RelativeTimePolicy = {
  steps: [
    { unit: 'minute', limit: 3_600_000 },
    { unit: 'hour', limit: 86_400_000 },
    { unit: 'day', limit: 604_800_000 },
  ],
}

/**
 * The ladder of the log of the notifications: a minute, an hour, a day, a
 * month, and the absolute date after a year.
 */
export const LONG_RELATIVE_TIME_POLICY: RelativeTimePolicy = {
  steps: [
    { unit: 'minute', limit: 3_600_000 },
    { unit: 'hour', limit: 86_400_000 },
    { unit: 'day', limit: 2_592_000_000 },
    { unit: 'month', limit: 31_536_000_000 },
  ],
}

/** The size of every unit of a relative time, in milliseconds. */
const RELATIVE_UNIT_MS: Record<RelativeTimeUnit, number> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  month: 2_592_000_000,
  year: 31_536_000_000,
}

/** The presentation operations of one context. */
export interface Formatting {
  /** The context these operations belong to. */
  readonly context: FormattingContext
  /** A whole number with the grouping of the language. */
  formatCount(value: number | bigint | string | null | undefined): string
  /** A quantity that keeps the precision of its value. */
  formatQuantity(value: number | string | null | undefined, options?: NumberFormatOptions): string
  /** A percentage point or a ratio, scaled exactly once. */
  formatPercent(
    value: number | string | null | undefined,
    options?: PercentFormatOptions,
  ): string
  /** A short form of a large number, for the charts. */
  formatCompact(value: number | bigint | null | undefined, options?: NumberFormatOptions): string
  /** The calendar day, in the pattern of the tenant or in the long or full form. */
  formatCivilDate(
    value: string | Date | null | undefined,
    options?: CivilDateOptions,
  ): string
  /** The time of the day, with the clock of the tenant. */
  formatWallTime(
    value: string | Date | null | undefined,
    options?: WallTimeOptions,
  ): string
  /** A date and a time. */
  formatDateTime(
    value: string | Date | null | undefined,
    options?: WallTimeOptions,
  ): string
  /** An instant, read in the effective zone. */
  formatInstant(
    value: string | Date | null | undefined,
    options?: WallTimeOptions,
  ): string
  /**
   * The name of the weekday of a value, in the language of the presentation.
   *
   * The name is the name of a calendar day, so it never moves with the zone
   * of the reader: the day of a stored business date is the day it names.
   */
  formatWeekday(
    value: string | Date | null | undefined,
    options?: { style?: 'short' | 'long' },
  ): string
  /**
   * The name of the month of a value, in the language of the presentation.
   */
  formatMonth(
    value: string | Date | null | undefined,
    options?: { style?: 'short' | 'long'; includeYear?: boolean },
  ): string
  /**
   * The calendar day of a value, as the number of days since the epoch.
   *
   * Two moments of the same day share the number and the day before is one
   * less, so a screen can ask "is this today?" or "is this yesterday?"
   * without reading a pattern back and without a zone of its own.
   */
  formatDayNumber(value: string | Date | null | undefined): number | null
  /** The distance to a moment, in the words of the language. */
  formatRelativeTime(
    value: string | Date | null | undefined,
    now?: Date,
    policy?: RelativeTimePolicy,
  ): string
  /**
   * A monetary amount as the text a screen shows.
   *
   * The amount is an exact decimal at the edge (the canonical text of the
   * document), and the text is built from it at the presentation boundary. The
   * amount itself is never changed by the presentation.
   */
  formatMoney(
    value: string | number | null | undefined,
    options?: MoneyFormatOptions,
  ): string
}

/** The calendar day of a value. */
interface CivilParts {
  year: number
  month: number
  day: number
}

/** The time of the day of a value. */
interface WallParts {
  hour: number
  minute: number
  second: number
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_ONLY = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/
const INTEGER_ONLY = /^[+-]?\d+$/
const NUMBER_ONLY = /^[+-]?\d+(?:\.\d+)?$/

/**
 * A stored business date and time: a calendar day and a wall time without a
 * zone.
 *
 * The tenant stores the date and the time of its business in the zone of the
 * business, so the value keeps its day and its hour wherever it is read
 * (decision D3). It is not an instant: it carries no zone.
 */
const CIVIL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/

/**
 * An instant carries a date, a time and a zone. The zone is required: a bare
 * date and time is a wall time of an unknown place, not an instant.
 */
const INSTANT = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})$/

/**
 * True when the calendar knows that day of that month of that year.
 *
 * The check is on the components themselves: the runtime would otherwise
 * carry 2023-02-29 over to the first of March.
 */
function isRealDay(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return false

  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(0, 0, 0, 0)

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

/**
 * The one parser of the instants (station 2.7).
 *
 * The text has to carry Z or an offset, and every component of the date and
 * of the time is checked before the moment is built. The result does not
 * depend on the zone of the process, so the server and the client read the
 * same moment and the hydration never differs.
 *
 * The instants and the relative times share this parser: a moment without a
 * zone is not an instant, and a relative time is measured from an instant.
 *
 * @param value - The text of the instant.
 * @returns The moment, or null when the text is not an instant.
 */
export function parseInstant(value: string): Date | null {
  const match = INSTANT.exec(value.trim())
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = match[6] === undefined ? 0 : Number(match[6])
  const millisecond = match[7] === undefined ? 0 : Number(match[7].slice(0, 3).padEnd(3, '0'))
  const zone = match[8]

  if (!isRealDay(year, month, day)) return null
  if (hour > 23 || minute > 59 || second > 59) return null

  if (zone !== 'Z' && Number(zone.slice(-2)) > 59) return null

  const offsetMinutes =
    zone === 'Z'
      ? 0
      : (zone.startsWith('-') ? -1 : 1) *
        (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)))
  if (Math.abs(offsetMinutes) > 14 * 60) return null

  const utc = new Date(0)
  utc.setUTCFullYear(year, month - 1, day)
  utc.setUTCHours(hour, minute, second, millisecond)

  return new Date(utc.getTime() - offsetMinutes * 60_000)
}

/** A decimal text, split into its parts and kept exact. */
interface DecimalText {
  /** True when the value is below zero. */
  negative: boolean
  /** The digits of the whole part. */
  whole: string
  /** The digits of the fraction, without the separator. */
  fraction: string
}

/**
 * The exact decimal of a text, or null when the text is not one.
 *
 * The text is checked before it is converted, so a blank, a word or an
 * exponent never becomes a number.
 */
function splitDecimal(text: string): DecimalText | null {
  const trimmed = text.trim()
  if (!NUMBER_ONLY.test(trimmed)) return null

  const negative = trimmed.startsWith('-')
  const body = trimmed.replace(/^[+-]/, '')
  const dot = body.indexOf('.')

  return {
    negative,
    whole: dot === -1 ? body : body.slice(0, dot),
    fraction: dot === -1 ? '' : body.slice(dot + 1),
  }
}

/**
 * The decimal with the requested precision.
 *
 * A fraction longer than the maximum is rounded away from zero on a tie, and
 * a fraction shorter than the minimum is padded with zeros. The whole part
 * grows by one when the rounding carries into it.
 */
function withPrecision(decimal: DecimalText, minimum: number, maximum: number): DecimalText {
  let { whole, fraction } = decimal

  if (fraction.length > maximum) {
    const kept = fraction.slice(0, maximum)
    const next = fraction.charCodeAt(maximum) - 48

    if (next >= 5) {
      const digits = kept.split('')
      let index = digits.length - 1
      while (index >= 0 && digits[index] === '9') {
        digits[index] = '0'
        index -= 1
      }

      if (index < 0) {
        whole = (BigInt(whole) + BigInt(1)).toString()
        fraction = '0'.repeat(maximum)
      } else {
        digits[index] = String(Number(digits[index]) + 1)
        fraction = digits.join('')
      }
    } else {
      fraction = kept
    }
  }

  if (fraction.length < minimum) fraction = fraction.padEnd(minimum, '0')

  return { negative: decimal.negative, whole, fraction }
}

/**
 * The decimal of a number, written the shortest way that reads back.
 *
 * The exponent form of the runtime is expanded, so the text is a decimal the
 * formatting layer can round exactly.
 */
function expandExponential(text: string): string | null {
  if (NUMBER_ONLY.test(text)) return text

  const match = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(text)
  if (!match) return null

  const sign = match[1]
  const whole = match[2]
  const fraction = match[3] ?? ''
  const exponent = Number(match[4])
  const digits = whole + fraction
  const point = whole.length + exponent

  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`
  if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}`
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`
}

/** The decimal moved two places to the right: the scaling of a ratio. */
function scaleByHundred(decimal: DecimalText): DecimalText {
  const digits = decimal.whole + decimal.fraction
  const point = decimal.whole.length + 2
  const padded = digits.padEnd(point, '0')

  return {
    negative: decimal.negative,
    whole: padded.slice(0, point),
    fraction: padded.slice(point),
  }
}

/**
 * The Intl instances the process already built.
 *
 * An instance is a pure function of its locale and its options, so every
 * context that asks for the same pair reads the instance the process already
 * has: the rows of a list, each with a context of its own, build the formatters
 * of one row (review round 5, GitHub bot finding P2). The key holds the kind,
 * the locale and the options of the instance and nothing else — no tenant, no
 * row and no amount — and the map is emptied when it grows too large, so it
 * cannot grow without end.
 */
const SHARED_FORMATTERS = new Map<
  string,
  Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat
>()

/** The size after which the map of the instances starts over. */
const SHARED_FORMATTERS_LIMIT = 256

/** The options of an instance as a stable key: the sorted names and values, without the ones that are not set. */
function optionsKey(options: object | undefined): string {
  if (!options) return ''

  const record = options as Record<string, unknown>
  return Object.keys(record)
    .filter((name) => record[name] !== undefined)
    .sort()
    .map((name) => `${name}:${String(record[name])}`)
    .join(',')
}

/** The instance of a locale and its options, built once for the process. */
function sharedFormatter<T extends Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat>(
  kind: string,
  locale: string,
  options: object | undefined,
  build: () => T,
): T {
  const key = `${kind}|${locale}|${optionsKey(options)}`

  const known = SHARED_FORMATTERS.get(key)
  if (known) return known as T

  const built = build()
  if (SHARED_FORMATTERS.size >= SHARED_FORMATTERS_LIMIT) SHARED_FORMATTERS.clear()
  SHARED_FORMATTERS.set(key, built)

  return built
}

/**
 * The formatting factory of station 2.7.
 *
 * A context holds no instance of its own: every one of them comes from the
 * bounded cache of the process, keyed by the language and the options of the
 * instance, so a hundred rows of the same operation build the formatters of
 * one row. The context is the only state of the operations themselves.
 */
export function createFormatting(context: FormattingContext): Formatting {
  const intlLocale = intlLocaleOf(context.locale)
  const datePattern = context.dateFormat ?? LANGUAGE_DATE_FORMAT[context.locale]
  const placeholder = '-'

  const numberFormatter = (options: Intl.NumberFormatOptions): Intl.NumberFormat =>
    sharedFormatter('number', intlLocale, options, () => new Intl.NumberFormat(intlLocale, options))

  const dateFormatter = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat =>
    sharedFormatter('date', intlLocale, options, () => new Intl.DateTimeFormat(intlLocale, options))

  /**
   * The resources of the money of the context.
   *
   * They are the resources of the locale, built once for the process and bounded
   * by the money module: every context of one language reads the same grouping,
   * separator and digits, so a list whose rows each read their own context
   * builds no formatter of its own (review round 1, finding 2).
   */
  const moneyLocale = (): MoneyLocale => moneyLocaleOf(intlLocale)

  const relativeFormatter = (numeric: 'auto' | 'always'): Intl.RelativeTimeFormat =>
    sharedFormatter(
      'relative',
      intlLocale,
      { numeric },
      () => new Intl.RelativeTimeFormat(intlLocale, { numeric }),
    )

  /** The decimal separator of the language. */
  const decimalSeparator = (): string =>
    numberFormatter({
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })
      .formatToParts(1.1)
      .find((part) => part.type === 'decimal')?.value ?? '.'

  /** The whole part of a decimal text, grouped for the language. */
  const groupWhole = (whole: string): string =>
    numberFormatter({ useGrouping: true, maximumFractionDigits: 0 }).format(BigInt(whole))

  /** The exact decimal text, grouped and with the separator of the language. */
  const renderDecimalText = (decimal: DecimalText): string => {
    const separator = decimal.fraction ? decimalSeparator() : ''
    return `${decimal.negative ? '-' : ''}${groupWhole(decimal.whole)}${separator}${decimal.fraction}`
  }

  /** The sign of the language, with the direction marks it carries. */
  const percentSign = (): string =>
    numberFormatter({
      style: 'percent',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })
      .formatToParts(1)
      .filter((part) => part.type !== 'integer')
      .map((part) => part.value)
      .join('')

  /** The exact decimal of a value, or null when the value is not one. */
  const decimalOf = (value: number | string | null | undefined): DecimalText | null => {
    if (value === null || value === undefined) return null
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return null
      const text = expandExponential(String(value))
      return text === null ? null : splitDecimal(text)
    }
    if (typeof value !== 'string') return null
    return splitDecimal(value)
  }

  /** The value as a moment, or null when it is not one. */
  const toMoment = (value: string | Date | null | undefined): Date | null => {
    if (value === null || value === undefined || value === '') return null
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
    if (typeof value !== 'string') return null
    return parseInstant(value)
  }

  /** An instant that carries Z or an offset. */
  const toInstant = (value: string | Date | null | undefined): Date | null => {
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : value
    }
    if (typeof value !== 'string') return null
    return parseInstant(value)
  }

  /** The calendar day of a date-only text, when the calendar knows it. */
  const civilFromNumbers = (year: number, month: number, day: number): CivilParts | null => {
    if (!isRealDay(year, month, day)) return null
    return { year, month, day }
  }

  /** The calendar day of a value in the effective zone. */
  const civilPartsOf = (value: string | Date): CivilParts | null => {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      const dateOnly = DATE_ONLY.exec(trimmed)
      if (dateOnly) {
        return civilFromNumbers(Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3]))
      }

      // A stored business date and time keeps its own day: it carries no
      // zone, so no zone of the reader may move it (decision D3).
      const civilDateTime = CIVIL_DATE_TIME.exec(trimmed)
      if (civilDateTime) {
        return civilFromNumbers(
          Number(civilDateTime[1]),
          Number(civilDateTime[2]),
          Number(civilDateTime[3]),
        )
      }
    }

    const instant = toInstant(value)
    if (!instant) return null

    const parts = dateFormatter({
      calendar: 'gregory',
      timeZone: context.timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(instant)

    const year = Number(parts.find((part) => part.type === 'year')?.value)
    const month = Number(parts.find((part) => part.type === 'month')?.value)
    const day = Number(parts.find((part) => part.type === 'day')?.value)
    if (!year || !month || !day) return null
    return { year, month, day }
  }

  /** The time of the day of an instant in the effective zone. */
  const wallPartsOfInstant = (instant: Date): WallParts => {
    const parts = dateFormatter({
      calendar: 'gregory',
      timeZone: context.timeZone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(instant)

    const hour = Number(parts.find((part) => part.type === 'hour')?.value)
    const minute = Number(parts.find((part) => part.type === 'minute')?.value)
    const second = Number(parts.find((part) => part.type === 'second')?.value)
    return { hour: hour || 0, minute: minute || 0, second: second || 0 }
  }

  /** The time of the day of a value: a stored wall time keeps its hour. */
  const wallPartsOf = (value: string | Date): WallParts | null => {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      const timeOnly = TIME_ONLY.exec(trimmed)
      if (timeOnly) {
        const hour = Number(timeOnly[1])
        const minute = Number(timeOnly[2])
        const second = Number(timeOnly[3] ?? 0)
        if (hour > 23 || minute > 59 || second > 59) return null
        return { hour, minute, second }
      }

      // A stored business date and time keeps its own hour (decision D3).
      const civilDateTime = CIVIL_DATE_TIME.exec(trimmed)
      if (civilDateTime) {
        const hour = Number(civilDateTime[4])
        const minute = Number(civilDateTime[5])
        const second = Number(civilDateTime[6] ?? 0)
        if (hour > 23 || minute > 59 || second > 59) return null
        return { hour, minute, second }
      }
    }

    const instant = toInstant(value)
    if (!instant) return null
    return wallPartsOfInstant(instant)
  }

  /** The stored wall time, written with the clock of the tenant. */
  const renderWallTime = (parts: WallParts, seconds: boolean): string => {
    const date = new Date(Date.UTC(2020, 0, 1, parts.hour, parts.minute, parts.second))
    const hour12 = context.timeFormat === '24h' ? false : context.timeFormat === '12h' ? true : undefined
    const options: Intl.DateTimeFormatOptions = {
      calendar: 'gregory',
      timeZone: 'UTC',
      hour: hour12 === false ? '2-digit' : 'numeric',
      minute: '2-digit',
      hour12,
    }
    if (seconds) options.second = '2-digit'

    return dateFormatter(options).format(date)
  }

  /** The calendar day, written with the pattern of the tenant. */
  const renderCivilDate = (parts: CivilParts): string => {
    const day = String(parts.day).padStart(2, '0')
    const month = String(parts.month).padStart(2, '0')
    // The years before 1000 keep their four digits: 0099 is not 99.
    const year = String(parts.year).padStart(4, '0')

    switch (datePattern) {
      case 'MM/DD/YYYY':
        return `${month}/${day}/${year}`
      case 'YYYY-MM-DD':
        return `${year}-${month}-${day}`
      case 'DD.MM.YYYY':
        return `${day}.${month}.${year}`
      case 'YYYY/MM/DD':
        return `${year}/${month}/${day}`
      case 'DD/MM/YYYY':
      default:
        return `${day}/${month}/${year}`
    }
  }

  const formatCount = (value: number | bigint | string | null | undefined): string => {
    if (value === null || value === undefined) return placeholder

    const formatter = numberFormatter({
      useGrouping: true,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })

    if (typeof value === 'bigint') return formatter.format(value)

    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return placeholder
      return formatter.format(Number.isInteger(value) ? BigInt(value) : value)
    }

    const trimmed = value.trim()
    if (trimmed === '') return placeholder
    // A signed whole text keeps every digit: it never becomes a double.
    if (INTEGER_ONLY.test(trimmed)) return formatter.format(BigInt(trimmed))
    if (!NUMBER_ONLY.test(trimmed)) return placeholder

    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed)) return placeholder
    return formatter.format(Number.isInteger(parsed) ? BigInt(parsed) : parsed)
  }

  const formatQuantity = (
    value: number | string | null | undefined,
    options?: NumberFormatOptions,
  ): string => {
    const decimal = decimalOf(value)
    if (!decimal) return placeholder

    // Without options the value keeps its own precision.
    if (!options) return renderDecimalText(decimal)

    const minimum = options.minimumFractionDigits ?? 0
    const maximum = Math.max(options.maximumFractionDigits ?? decimal.fraction.length, minimum)
    return renderDecimalText(withPrecision(decimal, minimum, maximum))
  }

  const formatPercent = (
    value: number | string | null | undefined,
    options?: PercentFormatOptions,
  ): string => {
    const decimal = decimalOf(value)
    if (!decimal) return placeholder

    const minimum = options?.minimumFractionDigits ?? 0
    const maximum = Math.max(options?.maximumFractionDigits ?? 2, minimum)

    const scaled = options?.ratio ? scaleByHundred(decimal) : decimal
    return `${renderDecimalText(withPrecision(scaled, minimum, maximum))}${percentSign()}`
  }

  const formatCompact = (
    value: number | bigint | null | undefined,
    options?: NumberFormatOptions,
  ): string => {
    if (value === null || value === undefined) return placeholder

    const minimum = options?.minimumFractionDigits ?? 0
    const maximum = options?.maximumFractionDigits ?? 1
    const formatter = numberFormatter({
      notation: 'compact',
      minimumFractionDigits: minimum,
      maximumFractionDigits: maximum,
    })

    if (typeof value === 'bigint') return formatter.format(value)
    if (!Number.isFinite(value)) return placeholder
    return formatter.format(value)
  }

  const formatCivilDate = (
    value: string | Date | null | undefined,
    options?: CivilDateOptions,
  ): string => {
    if (value === null || value === undefined || value === '') return placeholder

    const dateStyle = options?.style
    if (dateStyle === 'long' || dateStyle === 'full') {
      if (typeof value === 'string') {
        const trimmed = value.trim()
        const dateOnly = DATE_ONLY.exec(trimmed) ?? CIVIL_DATE_TIME.exec(trimmed)
        if (dateOnly) {
          const parts = civilFromNumbers(
            Number(dateOnly[1]),
            Number(dateOnly[2]),
            Number(dateOnly[3]),
          )
          if (!parts) return placeholder

          // The year is set on its own, so the years before 1000 keep their
          // own value and do not become the years of the twentieth century.
          const date = new Date(0)
          date.setUTCFullYear(parts.year, parts.month - 1, parts.day)
          date.setUTCHours(0, 0, 0, 0)

          return dateFormatter({
            calendar: 'gregory',
            dateStyle,
            timeZone: 'UTC',
          }).format(date)
        }
      }

      const instant = toInstant(value)
      if (!instant) return placeholder
      return dateFormatter({
        calendar: 'gregory',
        dateStyle,
        timeZone: context.timeZone,
      }).format(instant)
    }

    const parts = civilPartsOf(value)
    if (!parts) return placeholder
    return renderCivilDate(parts)
  }

  const formatWallTime = (
    value: string | Date | null | undefined,
    options?: WallTimeOptions,
  ): string => {
    if (value === null || value === undefined || value === '') return placeholder
    const parts = wallPartsOf(value)
    if (!parts) return placeholder
    return renderWallTime(parts, options?.seconds === true)
  }

  const formatDateTime = (
    value: string | Date | null | undefined,
    options?: WallTimeOptions,
  ): string => {
    if (value === null || value === undefined || value === '') return placeholder

    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (DATE_ONLY.test(trimmed)) return formatCivilDate(trimmed)
      if (TIME_ONLY.test(trimmed)) return formatWallTime(trimmed, options)

      // A stored business date and time keeps its day and its hour: it
      // carries no zone, so no zone of the reader may move it (decision D3).
      if (CIVIL_DATE_TIME.test(trimmed)) {
        const parts = civilPartsOf(trimmed)
        if (!parts) return placeholder
        const wall = wallPartsOf(trimmed)
        if (!wall) return placeholder
        return `${renderCivilDate(parts)} ${renderWallTime(wall, options?.seconds === true)}`
      }
    }

    const instant = toInstant(value)
    if (!instant) return placeholder

    const parts = civilPartsOf(instant)
    if (!parts) return placeholder
    return `${renderCivilDate(parts)} ${renderWallTime(wallPartsOfInstant(instant), options?.seconds === true)}`
  }

  const formatInstant = (
    value: string | Date | null | undefined,
    options?: WallTimeOptions,
  ): string => {
    if (value === null || value === undefined || value === '') return placeholder
    const instant = toInstant(value)
    if (!instant) return placeholder
    const parts = civilPartsOf(instant)
    if (!parts) return placeholder
    return `${renderCivilDate(parts)} ${renderWallTime(wallPartsOfInstant(instant), options?.seconds === true)}`
  }

  /** The moment of a calendar day, at the midnight of the epoch. */
  const dayMoment = (parts: CivilParts): Date => {
    // The year is set on its own, so the years before 1000 keep their own
    // value and do not become the years of the twentieth century.
    const date = new Date(0)
    date.setUTCFullYear(parts.year, parts.month - 1, parts.day)
    date.setUTCHours(0, 0, 0, 0)
    return date
  }

  const formatWeekday = (
    value: string | Date | null | undefined,
    options?: { style?: 'short' | 'long' },
  ): string => {
    if (value === null || value === undefined || value === '') return placeholder

    const parts = civilPartsOf(value)
    if (!parts) return placeholder

    return dateFormatter({
      calendar: 'gregory',
      timeZone: 'UTC',
      weekday: options?.style === 'long' ? 'long' : 'short',
    }).format(dayMoment(parts))
  }

  const formatMonth = (
    value: string | Date | null | undefined,
    options?: { style?: 'short' | 'long'; includeYear?: boolean },
  ): string => {
    if (value === null || value === undefined || value === '') return placeholder

    const parts = civilPartsOf(value)
    if (!parts) return placeholder

    return dateFormatter({
      calendar: 'gregory',
      timeZone: 'UTC',
      month: options?.style === 'long' ? 'long' : 'short',
      year: options?.includeYear ? 'numeric' : undefined,
    }).format(dayMoment(parts))
  }

  const formatDayNumber = (value: string | Date | null | undefined): number | null => {
    if (value === null || value === undefined || value === '') return null

    const parts = civilPartsOf(value)
    if (!parts) return null

    return Math.floor(dayMoment(parts).getTime() / 86_400_000)
  }

  const formatRelativeTime = (
    value: string | Date | null | undefined,
    now?: Date,
    policy: RelativeTimePolicy = DEFAULT_RELATIVE_TIME_POLICY,
  ): string => {
    const moment = toMoment(value)
    if (!moment) return placeholder

    const reference = now ?? context.referenceTime
    if (!(reference instanceof Date) || Number.isNaN(reference.getTime())) return placeholder

    // The distance from the reference to the moment: the past is negative.
    const difference = moment.getTime() - reference.getTime()
    const distance = Math.abs(difference)

    // Under a minute the moment is the moment that is now.
    if (distance < 60_000) return relativeFormatter('auto').format(0, 'second')

    // The ladder of the surface: the first step that holds the distance.
    for (const step of policy.steps) {
      if (distance < step.limit) {
        const count = Math.trunc(difference / RELATIVE_UNIT_MS[step.unit])
        return relativeFormatter('always').format(count, step.unit)
      }
    }

    return formatCivilDate(moment)
  }

  const formatMoney = (
    value: string | number | null | undefined,
    options?: MoneyFormatOptions,
  ): string => {
    // An empty stored amount is a value that is not there, not an amount of
    // zero: a document of a time when the column held nothing must not read as
    // 0.000 on the screen (review round 1, finding 3). The legacy helpers of
    // the money module keep reading an empty value as zero.
    if (value === null || value === undefined || value === '') return placeholder

    // The currency of the context is the currency of the amount, unless the
    // caller states the currency of its own document.
    const currency = options?.currency ?? context.currency ?? DEFAULT_CURRENCY_CODE

    // A number is read the way the helpers of the screens read it: the noise
    // of a float is dropped and the presentation rounds the amount once. A
    // number this layer cannot read exactly is still the placeholder.
    const amount = typeof value === 'number' ? displayAmount(value) : value

    try {
      return formatMoneyWith(amount, currency, moneyLocale(), {
        symbol: options?.symbol,
        decimals: options?.decimals,
      })
    } catch {
      // An amount that cannot be read is the placeholder of the layer, the
      // way a number that cannot be read is.
      return placeholder
    }
  }

  return {
    context,
    formatCount,
    formatQuantity,
    formatPercent,
    formatCompact,
    formatCivilDate,
    formatWallTime,
    formatDateTime,
    formatInstant,
    formatRelativeTime,
    formatWeekday,
    formatMonth,
    formatDayNumber,
    formatMoney,
  }
}

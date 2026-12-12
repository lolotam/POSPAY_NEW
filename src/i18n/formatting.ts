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
 * the branches, so the client bundle and the server build share it. It keeps
 * no global state: every formatter belongs to the context that built it.
 */

import { intlLocaleOf, type AppLocale } from './config'
import { isValidTimeZone } from '@/lib/branches/timezone'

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

/** The zone itself when the runtime knows it, null otherwise. */
function validZone(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (value.trim() === '') return null
  return isValidTimeZone(value) ? value : null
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

/** The presentation of a civil date. */
export interface CivilDateOptions {
  /** 'numeric' writes the tenant pattern, 'long' writes the name of the month. */
  style?: 'numeric' | 'long'
}

/** The presentation of a wall time. */
export interface WallTimeOptions {
  /** True writes the seconds of the value. */
  seconds?: boolean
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
  /** The calendar day, in the pattern of the tenant or in the long form. */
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
  /** The distance to a moment, in the words of the language. */
  formatRelativeTime(
    value: string | Date | null | undefined,
    now?: Date,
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
const DECIMAL_ONLY = /^([+-]?)(\d+)(?:\.(\d+))?$/
const INTEGER_ONLY = /^-?\d+$/
/** An instant carries Z or an offset; a bare date and time is not one. */
const INSTANT = /(Z|[+-]\d{2}:?\d{2})$/

/**
 * The formatting factory of station 2.7.
 *
 * Every formatter of the context is built once and kept inside it, so a
 * hundred rows of the same operation build the same formatters as one row.
 * The context is the only state; nothing is shared between two contexts.
 */
export function createFormatting(context: FormattingContext): Formatting {
  const intlLocale = intlLocaleOf(context.locale)
  const datePattern = context.dateFormat ?? LANGUAGE_DATE_FORMAT[context.locale]
  const placeholder = '-'
  const formatters = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat>()

  const numberFormatter = (
    key: string,
    options: Intl.NumberFormatOptions,
  ): Intl.NumberFormat => {
    const cached = formatters.get(key)
    if (cached) return cached as Intl.NumberFormat
    const formatter = new Intl.NumberFormat(intlLocale, options)
    formatters.set(key, formatter)
    return formatter
  }

  const dateFormatter = (
    key: string,
    options: Intl.DateTimeFormatOptions,
  ): Intl.DateTimeFormat => {
    const cached = formatters.get(key)
    if (cached) return cached as Intl.DateTimeFormat
    const formatter = new Intl.DateTimeFormat(intlLocale, options)
    formatters.set(key, formatter)
    return formatter
  }

  const relativeFormatter = (numeric: 'auto' | 'always'): Intl.RelativeTimeFormat => {
    const key = `relative:${numeric}`
    const cached = formatters.get(key)
    if (cached) return cached as Intl.RelativeTimeFormat
    const formatter = new Intl.RelativeTimeFormat(intlLocale, { numeric })
    formatters.set(key, formatter)
    return formatter
  }

  /** The decimal separator of the language. */
  const decimalSeparator = (): string => {
    const key = 'decimal'
    const cached = formatters.get(key)
    if (cached) return (cached as Intl.NumberFormat).formatToParts(1.1).find((part) => part.type === 'decimal')?.value ?? '.'
    const formatter = numberFormatter(key, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })
    return formatter.formatToParts(1.1).find((part) => part.type === 'decimal')?.value ?? '.'
  }

  /** The whole part of a decimal text, grouped for the language. */
  const groupWhole = (whole: string): string =>
    numberFormatter('group', { useGrouping: true, maximumFractionDigits: 0 }).format(BigInt(whole))

  /** The value as a finite number, or null when it is not one. */
  const toNumber = (value: number | string | null | undefined): number | null => {
    if (value === null || value === undefined || value === '') return null
    const parsed = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }

  /** The value as a moment, or null when it is not one. */
  const toMoment = (value: string | Date | null | undefined): Date | null => {
    if (value === null || value === undefined || value === '') return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
  }

  /** An instant that carries Z or an offset. */
  const toInstant = (value: string | Date | null | undefined): Date | null => {
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : value
    }
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    if (!INSTANT.test(trimmed)) return null
    const date = new Date(trimmed)
    return Number.isNaN(date.getTime()) ? null : date
  }

  /** The calendar day of a date-only text, when the calendar knows it. */
  const civilFromNumbers = (year: number, month: number, day: number): CivilParts | null => {
    const date = new Date(0)
    date.setUTCFullYear(year, month - 1, day)
    date.setUTCHours(0, 0, 0, 0)
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return null
    }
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
    }

    const instant = toInstant(value)
    if (!instant) return null

    const parts = dateFormatter(`civil:${context.timeZone}`, {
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
    const parts = dateFormatter(`wall:${context.timeZone}`, {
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

    const key = `render:${hour12 ?? 'locale'}:${seconds ? 's' : 'm'}`
    return dateFormatter(key, options).format(date)
  }

  /** The calendar day, written with the pattern of the tenant. */
  const renderCivilDate = (parts: CivilParts): string => {
    const day = String(parts.day).padStart(2, '0')
    const month = String(parts.month).padStart(2, '0')
    const year = String(parts.year)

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
    if (value === null || value === undefined || value === '') return placeholder

    const formatter = numberFormatter('count', {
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
    if (INTEGER_ONLY.test(trimmed)) return formatter.format(BigInt(trimmed))
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed)) return placeholder
    return formatter.format(Number.isInteger(parsed) ? BigInt(parsed) : parsed)
  }

  const formatQuantity = (
    value: number | string | null | undefined,
    options?: NumberFormatOptions,
  ): string => {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      const decimal = DECIMAL_ONLY.exec(trimmed)
      if (!decimal) return placeholder
      const negative = decimal[1] === '-'
      const whole = decimal[2]
      const fraction = decimal[3] ?? ''
      const separator = fraction ? decimalSeparator() : ''
      return `${negative ? '-' : ''}${groupWhole(whole)}${separator}${fraction}`
    }

    const number = toNumber(value)
    if (number === null) return placeholder

    const minimum = options?.minimumFractionDigits ?? 0
    const maximum = options?.maximumFractionDigits ?? 3
    return numberFormatter(`quantity:${minimum}:${maximum}`, {
      useGrouping: true,
      minimumFractionDigits: minimum,
      maximumFractionDigits: maximum,
    }).format(number)
  }

  const formatPercent = (
    value: number | string | null | undefined,
    options?: PercentFormatOptions,
  ): string => {
    const number = toNumber(value)
    if (number === null) return placeholder

    const minimum = options?.minimumFractionDigits ?? 0
    const maximum = options?.maximumFractionDigits ?? 2

    if (options?.ratio) {
      return numberFormatter(`percent:${minimum}:${maximum}`, {
        style: 'percent',
        minimumFractionDigits: minimum,
        maximumFractionDigits: maximum,
      }).format(number)
    }

    const points = numberFormatter(`points:${minimum}:${maximum}`, {
      useGrouping: true,
      minimumFractionDigits: minimum,
      maximumFractionDigits: maximum,
    }).format(number)

    // The sign of the language, with the direction marks it carries.
    const sign = numberFormatter('percent-sign', {
      style: 'percent',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })
      .formatToParts(1)
      .filter((part) => part.type !== 'integer')
      .map((part) => part.value)
      .join('')

    return `${points}${sign}`
  }

  const formatCompact = (
    value: number | bigint | null | undefined,
    options?: NumberFormatOptions,
  ): string => {
    if (value === null || value === undefined) return placeholder

    const minimum = options?.minimumFractionDigits ?? 0
    const maximum = options?.maximumFractionDigits ?? 1
    const formatter = numberFormatter(`compact:${minimum}:${maximum}`, {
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

    if (options?.style === 'long') {
      if (typeof value === 'string') {
        const dateOnly = DATE_ONLY.exec(value.trim())
        if (dateOnly) {
          const parts = civilFromNumbers(
            Number(dateOnly[1]),
            Number(dateOnly[2]),
            Number(dateOnly[3]),
          )
          if (!parts) return placeholder
          return dateFormatter('long:UTC', {
            calendar: 'gregory',
            dateStyle: 'long',
            timeZone: 'UTC',
          }).format(new Date(Date.UTC(parts.year, parts.month - 1, parts.day)))
        }
      }

      const instant = toInstant(value)
      if (!instant) return placeholder
      return dateFormatter(`long:${context.timeZone}`, {
        calendar: 'gregory',
        dateStyle: 'long',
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
      if (TIME_ONLY.test(trimmed)) return formatWallTime(trimmed)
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

  const formatRelativeTime = (
    value: string | Date | null | undefined,
    now?: Date,
  ): string => {
    const moment = toMoment(value)
    if (!moment) return placeholder

    const reference = now ?? context.referenceTime
    if (!(reference instanceof Date) || Number.isNaN(reference.getTime())) return placeholder

    // The distance from the reference to the moment: the past is negative.
    const difference = moment.getTime() - reference.getTime()
    const distance = Math.abs(difference)

    // The cutoffs of the account header: a minute, an hour, a day, a week.
    if (distance < 60_000) return relativeFormatter('auto').format(0, 'second')
    if (distance < 3_600_000) {
      return relativeFormatter('always').format(Math.trunc(difference / 60_000), 'minute')
    }
    if (distance < 86_400_000) {
      return relativeFormatter('always').format(Math.trunc(difference / 3_600_000), 'hour')
    }
    if (distance < 604_800_000) {
      return relativeFormatter('always').format(Math.trunc(difference / 86_400_000), 'day')
    }
    return formatCivilDate(moment)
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
  }
}

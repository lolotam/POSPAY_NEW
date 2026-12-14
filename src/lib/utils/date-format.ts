// X3: Consistent date/time formatting utilities

import {
  createFormatting,
  resolveDateFormat,
  resolveTimeFormat,
  resolveTimeZone,
  type FormattingContext,
  type TimeZoneCandidates,
} from '@/i18n/formatting'
import { DEFAULT_LOCALE, type AppLocale } from '@/i18n/config'

/**
 * The presentation inputs of the date helpers.
 *
 * The helpers of the module present through the shared layer of station 2.7:
 * the language of the presentation, the settings of the tenant and the
 * effective zone decide the text. A caller that states nothing gets the
 * language convention and the deterministic zone of Kuwait.
 *
 * Every helper builds the context of its call. A caller that presents many
 * values builds the context once and reuses its formatters — the hook of the
 * screen does exactly that.
 */
export interface DatePresentationOptions {
  /** The language of the presentation. */
  locale?: AppLocale
  /** The pattern of the tenant, as it is stored. */
  dateFormat?: string | null
  /** The clock of the tenant, as it is stored. */
  timeFormat?: string | null
  /** The zone of the tenant, as it is stored. */
  timeZone?: string | null
  /** The zones of the levels of PM5, when the presentation has them. */
  timeZoneCandidates?: TimeZoneCandidates
  /** The instant every relative time of the rendering is measured from. */
  referenceTime?: Date
}

/**
 * The effective zone of a presentation (PM5).
 *
 * The first valid candidate wins: the zone of the document or of the event,
 * then the zone of the authorized branch, then the zone of the tenant, then
 * Kuwait. A report that spans more than one branch takes the zone of the
 * tenant for the whole report.
 */
export function resolveEffectiveTimeZone(candidates: TimeZoneCandidates): string {
  return resolveTimeZone(candidates)
}

/** The context of the shared layer for these helpers. */
function presentationContext(options: DatePresentationOptions = {}): FormattingContext {
  const locale = options.locale ?? DEFAULT_LOCALE

  return {
    locale,
    channel: 'screen',
    // An empty or an unknown setting is not a choice: the language decides
    // (decision D4).
    dateFormat: resolveDateFormat(options.dateFormat, locale),
    timeFormat: resolveTimeFormat(options.timeFormat),
    timeZone: options.timeZoneCandidates
      ? resolveTimeZone(options.timeZoneCandidates)
      : resolveTimeZone({ tenantTimeZone: options.timeZone ?? null }),
    currency: null,
    referenceTime: options.referenceTime ?? new Date(),
  }
}

/**
 * Format a date using a tenant date format string like 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'
 * @param date - Date string, Date object, or null/undefined
 * @param dateFormatStr - Format string from tenant settings (default: 'DD/MM/YYYY')
 * @param options - The presentation of the value (station 2.7)
 * @returns Formatted date string or '-' if invalid
 */
export function formatTenantDate(
  date: string | Date | null | undefined,
  dateFormatStr: string = 'DD/MM/YYYY',
  options: DatePresentationOptions = {},
): string {
  const context = presentationContext({ ...options, dateFormat: dateFormatStr })
  return createFormatting(context).formatCivilDate(date)
}

/**
 * The order of the three parts of a date, for every pattern of the tenant.
 *
 * The pattern of the tenant decides which part of the text is the day, which
 * is the month and which is the year. The separator between them is not part
 * of the order: the three patterns of a day, a month and a year differ in
 * their order, not in their separator alone.
 */
const PARTS_OF_PATTERN: Record<string, Array<'day' | 'month' | 'year'>> = {
  'DD/MM/YYYY': ['day', 'month', 'year'],
  'MM/DD/YYYY': ['month', 'day', 'year'],
  'YYYY-MM-DD': ['year', 'month', 'day'],
  'DD.MM.YYYY': ['day', 'month', 'year'],
  'YYYY/MM/DD': ['year', 'month', 'day'],
}

/**
 * The text of a day in the order of the tenant.
 *
 * The whole text has to be the day: a day and a month of one or two digits,
 * a year of four, and nothing else around them. A word in the text, or a
 * part of a day in it, is not a day.
 */
function patternOf(order: Array<'day' | 'month' | 'year'>, separator: string): RegExp {
  const source = order
    .map((part) => (part === 'year' ? '(\\d{4})' : '(\\d{1,2})'))
    .join(separator.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&'))
  return new RegExp(`^${source}$`)
}

/** The digits of the Arabic-Indic and of the Eastern Arabic-Indic numerals. */
const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩']
const EASTERN_ARABIC_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹']

/**
 * The digits of a text, written the way the product writes them.
 *
 * The product shows Latin digits (decision D1), so a person who types the
 * digits of their own keyboard is read the same way as a person who types the
 * Latin ones.
 */
function latinDigits(text: string): string {
  let normalized = ''
  for (const character of text) {
    const arabic = ARABIC_DIGITS.indexOf(character)
    if (arabic >= 0) {
      normalized += String(arabic)
      continue
    }
    const eastern = EASTERN_ARABIC_DIGITS.indexOf(character)
    normalized += eastern >= 0 ? String(eastern) : character
  }
  return normalized
}

/**
 * The calendar day a person wrote, read in the pattern of the tenant.
 *
 * The pattern of the tenant decides the order of the three parts of the text,
 * the way the company writes its dates. The whole text has to be the day: a
 * word in it, or a day the calendar does not know, is not a date. The helper
 * answers null, and the screen keeps the text of the person for another try
 * (station 2.7).
 *
 * @param text - The text of the field.
 * @param dateFormatStr - The pattern of the tenant, as it is stored.
 * @returns The day as 'YYYY-MM-DD', or null when the text is not a date.
 */
export function parseTenantDate(
  text: string,
  dateFormatStr: string = 'DD/MM/YYYY',
): string | null {
  const known = dateFormatStr in PARTS_OF_PATTERN ? dateFormatStr : 'DD/MM/YYYY'
  const order = PARTS_OF_PATTERN[known]
  // The separator of the pattern of the tenant, and only that one.
  const separator = known.match(/[/.-]/)?.[0] ?? '/'
  const match = patternOf(order, separator).exec(latinDigits(text).trim())
  if (!match) return null

  const numbers: Record<string, number> = {}
  order.forEach((part, index) => {
    numbers[part] = Number(match[index + 1])
  })

  const year = numbers.year
  const month = numbers.month
  const day = numbers.day
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null
  if (year < 1000 || year > 9999) return null
  if (month < 1 || month > 12) return null
  if (day < 1 || day > 31) return null

  // The calendar knows the day of the month: the 31st of February is the
  // 1st of March for the runtime, and it is not a date a person wrote.
  const written = new Date(Date.UTC(year, month - 1, day))
  if (
    written.getUTCFullYear() !== year ||
    written.getUTCMonth() !== month - 1 ||
    written.getUTCDate() !== day
  ) {
    return null
  }

  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * Format a date and time using tenant settings
 * @param date - Date string, Date object, or null/undefined
 * @param dateFormatStr - Format string from tenant settings
 * @param timeFormatStr - '12h' or '24h' (default: '12h')
 * @param options - The presentation of the value (station 2.7)
 * @returns Formatted date-time string or '-' if invalid
 */
export function formatTenantDateTime(
  date: string | Date | null | undefined,
  dateFormatStr: string = 'DD/MM/YYYY',
  timeFormatStr: string = '12h',
  options: DatePresentationOptions = {},
): string {
  const context = presentationContext({
    ...options,
    dateFormat: dateFormatStr,
    timeFormat: timeFormatStr,
  })
  return createFormatting(context).formatDateTime(date)
}

/**
 * Format an instant in the effective zone (station 2.7).
 *
 * The civil day and the wall time of the value are read in the effective
 * zone of the presentation, so a reader in another zone reads the same
 * moment.
 *
 * The helper reads through the instant formatter of the layer, so the value
 * has to carry Z or an offset: a date and a time without a zone is the wall
 * time of an unknown place and is not an instant (review round 1, P3). A
 * stored business date and time is read by `formatTenantDateTime`, which
 * keeps its own day and its own hour.
 *
 * @param date - Date string, Date object, or null/undefined
 * @param options - The presentation of the value
 * @returns Formatted date-time string or '-' if invalid
 */
export function formatTenantInstant(
  date: string | Date | null | undefined,
  options: DatePresentationOptions = {},
): string {
  const context = presentationContext(options)
  return createFormatting(context).formatInstant(date)
}

/**
 * Format options for different use cases
 */
export const DATE_FORMATS = {
  // Short date: "Jan 28, 2026"
  short: { month: 'short', day: 'numeric', year: 'numeric' } as const,

  // Long date: "January 28, 2026"
  long: { month: 'long', day: 'numeric', year: 'numeric' } as const,

  // Full date with weekday: "Tuesday, January 28, 2026"
  full: { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' } as const,

  // Numeric: "01/28/2026"
  numeric: { month: '2-digit', day: '2-digit', year: 'numeric' } as const,

  // ISO date: "2026-01-28"
  iso: { year: 'numeric', month: '2-digit', day: '2-digit' } as const,
}

export const TIME_FORMATS = {
  // Short time: "2:30 PM"
  short: { hour: 'numeric', minute: '2-digit', hour12: true } as const,

  // With seconds: "2:30:45 PM"
  long: { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true } as const,

  // 24-hour: "14:30"
  military: { hour: '2-digit', minute: '2-digit', hour12: false } as const,
}

/**
 * The legacy exports of the module (station 2.7, part 2.7c).
 *
 * `formatDate`, `formatTime`, `formatDateTime` and `formatRelativeTime` read
 * the value in the zone of the machine and write it in English. Their
 * callers are the remaining screens of the station (part 2.7g, US6), which
 * migrate them to the shared layer when it reaches them. The exports stay
 * here with the same contract until then.
 *
 * The presentation of the tenant — `formatTenantDate`, `formatTenantDateTime`
 * and `formatTenantInstant` — already reads through the shared layer.
 */

/**
 * Format a date string or Date object to a readable date
 * @param date - Date string, Date object, or null/undefined
 * @param format - Format preset (default: 'short')
 * @returns Formatted date string or '-' if invalid
 */
export function formatDate(
  date: string | Date | null | undefined,
  format: keyof typeof DATE_FORMATS = 'short'
): string {
  if (!date) return '-'

  try {
    const dateObj = typeof date === 'string' ? new Date(date) : date
    if (isNaN(dateObj.getTime())) return '-'

    return dateObj.toLocaleDateString('en-US', DATE_FORMATS[format])
  } catch {
    return '-'
  }
}

/**
 * Format a date string or Date object to a readable time
 * @param date - Date string, Date object, or null/undefined
 * @param format - Format preset (default: 'short')
 * @returns Formatted time string or '-' if invalid
 */
export function formatTime(
  date: string | Date | null | undefined,
  format: keyof typeof TIME_FORMATS = 'short'
): string {
  if (!date) return '-'

  try {
    const dateObj = typeof date === 'string' ? new Date(date) : date
    if (isNaN(dateObj.getTime())) return '-'

    return dateObj.toLocaleTimeString('en-US', TIME_FORMATS[format])
  } catch {
    return '-'
  }
}

/**
 * Format a date string or Date object to date and time
 * @param date - Date string, Date object, or null/undefined
 * @param dateFormat - Date format preset (default: 'short')
 * @param timeFormat - Time format preset (default: 'short')
 * @returns Formatted date and time string or '-' if invalid
 */
export function formatDateTime(
  date: string | Date | null | undefined,
  dateFormat: keyof typeof DATE_FORMATS = 'short',
  timeFormat: keyof typeof TIME_FORMATS = 'short'
): string {
  if (!date) return '-'

  const formattedDate = formatDate(date, dateFormat)
  const formattedTime = formatTime(date, timeFormat)

  if (formattedDate === '-' || formattedTime === '-') return '-'

  return `${formattedDate} ${formattedTime}`
}

/**
 * Format a date as relative time (e.g., "2 hours ago", "in 3 days")
 * @param date - Date string, Date object, or null/undefined
 * @returns Relative time string or '-' if invalid
 */
export function formatRelativeTime(date: string | Date | null | undefined): string {
  if (!date) return '-'

  try {
    const dateObj = typeof date === 'string' ? new Date(date) : date
    if (isNaN(dateObj.getTime())) return '-'

    const now = new Date()
    const diffMs = dateObj.getTime() - now.getTime()
    const diffSec = Math.round(diffMs / 1000)
    const diffMin = Math.round(diffSec / 60)
    const diffHour = Math.round(diffMin / 60)
    const diffDay = Math.round(diffHour / 24)

    const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

    if (Math.abs(diffSec) < 60) {
      return rtf.format(diffSec, 'second')
    } else if (Math.abs(diffMin) < 60) {
      return rtf.format(diffMin, 'minute')
    } else if (Math.abs(diffHour) < 24) {
      return rtf.format(diffHour, 'hour')
    } else if (Math.abs(diffDay) < 30) {
      return rtf.format(diffDay, 'day')
    } else {
      return formatDate(dateObj, 'short')
    }
  } catch {
    return '-'
  }
}

/**
 * Check if a date is today
 */
export function isToday(date: string | Date | null | undefined): boolean {
  if (!date) return false

  try {
    const dateObj = typeof date === 'string' ? new Date(date) : date
    const today = new Date()

    return dateObj.toDateString() === today.toDateString()
  } catch {
    return false
  }
}

/**
 * Check if a date is in the past
 */
export function isPast(date: string | Date | null | undefined): boolean {
  if (!date) return false

  try {
    const dateObj = typeof date === 'string' ? new Date(date) : date
    return dateObj.getTime() < Date.now()
  } catch {
    return false
  }
}

/**
 * Check if a date is in the future
 */
export function isFuture(date: string | Date | null | undefined): boolean {
  if (!date) return false

  try {
    const dateObj = typeof date === 'string' ? new Date(date) : date
    return dateObj.getTime() > Date.now()
  } catch {
    return false
  }
}

/**
 * Get the start of day for a date
 */
export function startOfDay(date: string | Date): Date {
  const d = typeof date === 'string' ? new Date(date) : new Date(date)
  d.setHours(0, 0, 0, 0)
  return d
}

/**
 * Get the end of day for a date
 */
export function endOfDay(date: string | Date): Date {
  const d = typeof date === 'string' ? new Date(date) : new Date(date)
  d.setHours(23, 59, 59, 999)
  return d
}

/**
 * Format duration in minutes to human readable string
 * @param minutes - Duration in minutes
 * @returns Formatted duration (e.g., "1h 30m", "45m")
 */
export function formatDuration(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '-'

  const hours = Math.floor(minutes / 60)
  const mins = minutes % 60

  if (hours === 0) return `${mins}m`
  if (mins === 0) return `${hours}h`
  return `${hours}h ${mins}m`
}

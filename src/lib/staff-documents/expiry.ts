/**
 * The expiry of the documents of the staff file (station 4.13, T026).
 *
 * The expiry of a document is a CIVIL DATE: a day of the calendar of the
 * company, not an instant. The rules of the module are:
 *
 *   - the date is a Gregorian date of the years 0001 to 9999, written as
 *     YYYY-MM-DD, and the year 0000 does not exist;
 *   - the day of the company comes from the timezone of the company, with
 *     Asia/Kuwait as the fallback;
 *   - the number of days that are left is the difference of the two civil
 *     dates, counted in days and not in hours: the change of the hour of the
 *     day never changes it;
 *   - the state of a slot follows the number of days that are left, and the
 *     two windows of the reminder are counted INDEPENDENTLY of it.
 *
 * The arithmetic of the module is the proleptic Gregorian calendar of the
 * civil dates, so a leap day and a day of a month of thirty days are always
 * the same day, whatever the hour and whatever the timezone.
 */

import type { StaffDocumentStatus, StaffDocumentThreshold } from './types'
import { STAFF_DOCUMENT_THRESHOLDS } from './types'

/** The timezone of the company when it has none. */
export const DEFAULT_TENANT_TIME_ZONE = 'Asia/Kuwait'

import { resolveEffectiveTimeZone } from '@/lib/utils/date-format'

/** A day of the calendar, without a time and without a place. */
export interface CivilDate {
  year: number
  month: number
  day: number
}

/** The first day of the calendar that the module accepts. */
const FIRST_YEAR = 1
/** The last day of the calendar that the module accepts. */
const LAST_YEAR = 9999

/**
 * Reads a date of the form YYYY-MM-DD.
 *
 * The form is strict: four digits of the year, two of the month and two of
 * the day, and the date has to exist in the calendar.
 *
 * @param value - The text of the date
 * @returns The day of the calendar, or null when the text is not a date of
 *   the station
 */
export function parseGregorianDate(value: string): CivilDate | null {
  if (typeof value !== 'string') return null

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])

  if (year < FIRST_YEAR || year > LAST_YEAR) return null
  if (month < 1 || month > 12) return null
  if (day < 1 || day > daysInMonth(year, month)) return null

  return { year, month, day }
}

/**
 * True when the text is a date of the station.
 */
export function isValidGregorianDate(value: string): boolean {
  return parseGregorianDate(value) !== null
}

/**
 * The number of days of a month of the calendar.
 */
export function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 1:
    case 3:
    case 5:
    case 7:
    case 8:
    case 10:
    case 12:
      return 31
    case 4:
    case 6:
    case 9:
    case 11:
      return 30
    case 2:
      return isLeapYear(year) ? 29 : 28
    default:
      return 0
  }
}

/**
 * True when the year has a day of February that the other years do not have.
 *
 * The rule is the rule of the Gregorian calendar: the year is a leap year
 * when it is divisible by four, unless it is divisible by a hundred and not
 * by four hundred.
 */
export function isLeapYear(year: number): boolean {
  if (year % 4 !== 0) return false
  if (year % 100 !== 0) return true
  return year % 400 === 0
}

/**
 * The number of the day of the calendar, counted from the first day of the
 * proleptic Gregorian calendar.
 *
 * The algorithm is the one of the civil dates: it counts the days of the
 * completed years, then the days of the completed months, then the days of
 * the month. It never leaves the range of the years 0001 to 9999.
 */
function daysFromCivil({ year, month, day }: CivilDate): number {
  const shiftedYear = month <= 2 ? year - 1 : year
  const era = Math.floor(shiftedYear / 400)
  const yearOfEra = shiftedYear - era * 400
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1
  const dayOfEra =
    yearOfEra * 365 +
    Math.floor(yearOfEra / 4) -
    Math.floor(yearOfEra / 100) +
    dayOfYear
  return era * 146097 + dayOfEra - 719468
}

/**
 * The number of days between two days of the calendar.
 *
 * The result is negative when the second day is before the first one.
 *
 * @param from - The first day
 * @param to - The second day
 */
export function daysBetween(from: CivilDate, to: CivilDate): number {
  return daysFromCivil(to) - daysFromCivil(from)
}

/**
 * The day of the calendar of the company.
 *
 * The timezone of the company decides the day: two places with two
 * timezones may be on two different days at the same instant. A timezone the
 * runtime does not know falls back to Asia/Kuwait, and the calendar of the
 * company never breaks because of a typo in its settings.
 *
 * @param timeZone - The timezone of the company
 * @param now - The instant to read
 */
export function tenantLocalDate(
  timeZone: string | null | undefined,
  now: Date,
): CivilDate {
  const zone = usableTimeZone(timeZone)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)

  const year = Number(parts.find((part) => part.type === 'year')?.value ?? '0')
  const month = Number(parts.find((part) => part.type === 'month')?.value ?? '0')
  const day = Number(parts.find((part) => part.type === 'day')?.value ?? '0')

  return { year, month, day }
}

/**
 * The timezone of the company, or the fallback of the product.
 *
 * @param timeZone - The timezone of the company
 */
export function usableTimeZone(timeZone: string | null | undefined): string {
  // Station 4.13, P3-2: the zone of the company is read with the resolver
  // of the product: a numeric offset is not a zone name, and the station
  // falls back to the zone of the product exactly like the interface does.
  return resolveEffectiveTimeZone({ tenantTimeZone: timeZone ?? null })
}

/**
 * The day of the calendar as the text of the form YYYY-MM-DD.
 */
export function formatCivilDate(date: CivilDate): string {
  const year = String(date.year).padStart(4, '0')
  const month = String(date.month).padStart(2, '0')
  const day = String(date.day).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * The state of a slot of the file.
 *
 * @param daysRemaining - The number of days between the day of the company
 *   and the day of the expiry
 */
export function documentStatus(daysRemaining: number): StaffDocumentStatus {
  if (daysRemaining > 30) return 'valid'
  if (daysRemaining >= 1) return 'expiring_soon'
  if (daysRemaining === 0) return 'expires_today'
  return 'expired'
}

/**
 * The windows of the reminder that the number of days that are left makes
 * eligible.
 *
 * The windows are counted INDEPENDENTLY of each other: a document that was
 * told about the window of thirty days and that has seven days left is still
 * eligible for the window of seven days, and it is not eligible for the
 * window of thirty days any more.
 *
 * @param daysRemaining - The number of days that are left
 */
export function eligibleThresholds(daysRemaining: number): StaffDocumentThreshold[] {
  if (!Number.isInteger(daysRemaining)) return []
  if (daysRemaining < 1) return []
  return STAFF_DOCUMENT_THRESHOLDS.filter((threshold) => daysRemaining <= threshold)
}

/**
 * The windows of the reminder that are still outstanding for a document.
 *
 * The two windows are counted INDEPENDENTLY of each other and of the
 * delivery that already happened:
 *
 *   - a window is outstanding when 1 <= D <= threshold, so the window of
 *     thirty days is outstanding from D = 30 down to D = 1 and the window of
 *     seven days is outstanding from D = 7 down to D = 1;
 *   - a window that was already delivered for the current revision is not
 *     outstanding any more, so a document that was told about the window of
 *     thirty days only waits for the window of seven days;
 *   - the day of the expiry and the days after it are never outstanding: no
 *     advance reminder is published on the day of the expiry.
 *
 * @param daysRemaining - The number of days that are left
 * @param delivered - The windows that were already delivered for the revision
 */
export function outstandingThresholds(
  daysRemaining: number,
  delivered: readonly StaffDocumentThreshold[] = [],
): StaffDocumentThreshold[] {
  if (!Number.isInteger(daysRemaining)) return []
  if (daysRemaining < 1) return []
  return eligibleThresholds(daysRemaining).filter(
    (threshold) => !delivered.includes(threshold),
  )
}

/**
 * The number of days that are left for a document.
 *
 * @param expiresOn - The text of the day of the expiry
 * @param today - The day of the company
 * @returns The number of days, or null when the day of the expiry is not a
 *   date of the station
 */
export function daysRemaining(
  expiresOn: string,
  today: CivilDate,
): number | null {
  const expiry = parseGregorianDate(expiresOn)
  if (!expiry) return null
  return daysBetween(today, expiry)
}

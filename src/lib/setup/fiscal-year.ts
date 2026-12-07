/**
 * The fiscal year of a company is written to fiscal_years.start_date and
 * fiscal_years.end_date, which are date columns. A date that does not exist
 * (2026-02-30) or a date that cannot be parsed has to be refused before it
 * reaches Postgres, so the helper lives here and is shared by the request
 * schema and by the seed that writes the rows.
 */

/** A calendar date written as YYYY-MM-DD. */
export const ISO_CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/**
 * True when the value is a real calendar date written as YYYY-MM-DD.
 *
 * The date is read back from the value it was built from, so the year, the
 * month and the day have to be the ones that were written: a day that does
 * not exist in its month (2026-02-30, 2025-02-29) and a month that does not
 * exist (2026-13-01) are refused, while the leap day of a leap year
 * (2028-02-29) is accepted.
 */
export function isRealCalendarDate(value: string): boolean {
  if (!ISO_CALENDAR_DATE_PATTERN.test(value)) return false
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  // Postgres has no year 0, so the year starts at 1.
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return false
  // The date is built in a leap year and the year is set afterwards, so a
  // year before 100 is not shifted into the twentieth century.
  const date = new Date(Date.UTC(2000, month - 1, day))
  date.setUTCFullYear(year)
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

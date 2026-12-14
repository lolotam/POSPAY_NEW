/**
 * Station 4.13, T017: the expiry of the documents of the staff file.
 *
 * The suite pins the calendar of the station: the strict form of the date, the
 * range of the years, the impossible dates, the leap days, the boundaries of
 * the months and of the years, the midnight of the company, the change of the
 * hour of the day and the fallback of the timezone.
 */

import {
  DEFAULT_TENANT_TIME_ZONE,
  daysBetween,
  daysInMonth,
  daysRemaining,
  documentStatus,
  eligibleThresholds,
  formatCivilDate,
  isLeapYear,
  isValidGregorianDate,
  outstandingThresholds,
  parseGregorianDate,
  tenantLocalDate,
  usableTimeZone,
} from '@/lib/staff-documents/expiry'

describe('the expiry of the documents of the staff file (station 4.13)', () => {
  describe('the form of the date', () => {
    it('reads a date of the form YYYY-MM-DD', () => {
      expect(parseGregorianDate('2027-01-12')).toEqual({ year: 2027, month: 1, day: 12 })
    })

    it('refuses a year of four digits that is not there', () => {
      expect(parseGregorianDate('0000-01-01')).toBeNull()
      expect(parseGregorianDate('2027-1-12')).toBeNull()
      expect(parseGregorianDate('2027-01-1')).toBeNull()
      expect(parseGregorianDate('27-01-12')).toBeNull()
      expect(parseGregorianDate('20270-01-12')).toBeNull()
      expect(parseGregorianDate('2027/01/12')).toBeNull()
      expect(parseGregorianDate('2027-01-12T00:00:00Z')).toBeNull()
      expect(parseGregorianDate('')).toBeNull()
    })

    it('refuses a month or a day outside the calendar', () => {
      expect(parseGregorianDate('2027-00-12')).toBeNull()
      expect(parseGregorianDate('2027-13-12')).toBeNull()
      expect(parseGregorianDate('2027-01-00')).toBeNull()
      expect(parseGregorianDate('2027-01-32')).toBeNull()
      expect(parseGregorianDate('2027-04-31')).toBeNull()
    })

    it('refuses a day of February that the year does not have', () => {
      expect(parseGregorianDate('2027-02-29')).toBeNull()
      expect(parseGregorianDate('2028-02-29')).toEqual({ year: 2028, month: 2, day: 29 })
      expect(parseGregorianDate('1900-02-29')).toBeNull()
      expect(parseGregorianDate('2000-02-29')).toEqual({ year: 2000, month: 2, day: 29 })
    })

    it('accepts the first and the last day of the calendar', () => {
      expect(parseGregorianDate('0001-01-01')).toEqual({ year: 1, month: 1, day: 1 })
      expect(parseGregorianDate('9999-12-31')).toEqual({ year: 9999, month: 12, day: 31 })
      expect(isValidGregorianDate('0001-01-01')).toBe(true)
      expect(isValidGregorianDate('9999-12-31')).toBe(true)
      expect(isValidGregorianDate('0000-01-01')).toBe(false)
    })

    it('knows the leap years of the Gregorian calendar', () => {
      expect(isLeapYear(2028)).toBe(true)
      expect(isLeapYear(2027)).toBe(false)
      expect(isLeapYear(1900)).toBe(false)
      expect(isLeapYear(2000)).toBe(true)
      expect(daysInMonth(2028, 2)).toBe(29)
      expect(daysInMonth(2027, 2)).toBe(28)
      expect(daysInMonth(2027, 4)).toBe(30)
      expect(daysInMonth(2027, 1)).toBe(31)
    })
  })

  describe('the number of days that are left', () => {
    const today = { year: 2026, month: 12, day: 13 }

    it('counts the days of the calendar and not the hours', () => {
      expect(daysBetween(today, { year: 2027, month: 1, day: 12 })).toBe(30)
      expect(daysBetween(today, { year: 2027, month: 1, day: 13 })).toBe(31)
      expect(daysBetween(today, { year: 2026, month: 12, day: 12 })).toBe(-1)
      expect(daysBetween(today, today)).toBe(0)
    })

    it('counts the days across the end of a month and the end of a year', () => {
      expect(daysBetween({ year: 2026, month: 12, day: 31 }, { year: 2027, month: 1, day: 1 })).toBe(1)
      expect(daysBetween({ year: 2026, month: 2, day: 28 }, { year: 2026, month: 3, day: 1 })).toBe(1)
      expect(daysBetween({ year: 2028, month: 2, day: 28 }, { year: 2028, month: 3, day: 1 })).toBe(2)
    })

    it('counts the days of the first and the last year of the calendar', () => {
      expect(daysBetween({ year: 1, month: 1, day: 1 }, { year: 1, month: 1, day: 2 })).toBe(1)
      expect(daysBetween({ year: 9999, month: 12, day: 30 }, { year: 9999, month: 12, day: 31 })).toBe(1)
    })

    it('answers the number of days that are left of a document', () => {
      expect(daysRemaining('2027-01-12', today)).toBe(30)
      expect(daysRemaining('2027-01-13', today)).toBe(31)
      expect(daysRemaining('2026-12-13', today)).toBe(0)
      expect(daysRemaining('2026-12-12', today)).toBe(-1)
      expect(daysRemaining('0000-01-01', today)).toBeNull()
    })
  })

  describe('the state of a slot', () => {
    it('knows the five states of the file', () => {
      expect(documentStatus(31)).toBe('valid')
      expect(documentStatus(32)).toBe('valid')
      expect(documentStatus(30)).toBe('expiring_soon')
      expect(documentStatus(29)).toBe('expiring_soon')
      expect(documentStatus(8)).toBe('expiring_soon')
      expect(documentStatus(7)).toBe('expiring_soon')
      expect(documentStatus(6)).toBe('expiring_soon')
      expect(documentStatus(1)).toBe('expiring_soon')
      expect(documentStatus(0)).toBe('expires_today')
      expect(documentStatus(-1)).toBe('expired')
    })
  })

  describe('the windows of the reminder', () => {
    it('counts the two windows independently of each other', () => {
      expect(eligibleThresholds(31)).toEqual([])
      expect(eligibleThresholds(30)).toEqual([30])
      expect(eligibleThresholds(29)).toEqual([30])
      expect(eligibleThresholds(8)).toEqual([30])
      expect(eligibleThresholds(7)).toEqual([30, 7])
      expect(eligibleThresholds(6)).toEqual([30, 7])
      expect(eligibleThresholds(1)).toEqual([30, 7])
      expect(eligibleThresholds(0)).toEqual([])
      expect(eligibleThresholds(-1)).toEqual([])
    })
  })

  describe('the windows that are still outstanding (station 4.13, T047)', () => {
    it('counts the two windows independently of the delivery of the other one', () => {
      expect(outstandingThresholds(30, [])).toEqual([30])
      expect(outstandingThresholds(29, [])).toEqual([30])
      expect(outstandingThresholds(8, [])).toEqual([30])
      expect(outstandingThresholds(7, [])).toEqual([30, 7])
      expect(outstandingThresholds(6, [])).toEqual([30, 7])
      expect(outstandingThresholds(1, [])).toEqual([30, 7])
      expect(outstandingThresholds(31, [])).toEqual([])
    })

    it('drops the windows that were already delivered', () => {
      expect(outstandingThresholds(20, [30])).toEqual([])
      expect(outstandingThresholds(5, [30])).toEqual([7])
      expect(outstandingThresholds(5, [7])).toEqual([30])
      expect(outstandingThresholds(5, [30, 7])).toEqual([])
      expect(outstandingThresholds(1, [30, 7])).toEqual([])
    })

    it('progresses normally from the far day to the day of the expiry', () => {
      const today = { year: 2026, month: 12, day: 13 }
      const far = daysRemaining('2027-02-12', today)!
      const thirty = daysRemaining('2027-01-12', today)!
      const eight = daysRemaining('2026-12-21', today)!
      const seven = daysRemaining('2026-12-20', today)!
      const one = daysRemaining('2026-12-14', today)!

      expect(far).toBeGreaterThan(30)
      expect(outstandingThresholds(far, [])).toEqual([])
      expect(outstandingThresholds(thirty, [])).toEqual([30])
      expect(outstandingThresholds(eight, [])).toEqual([30])
      expect(outstandingThresholds(seven, [])).toEqual([30, 7])
      expect(outstandingThresholds(one, [])).toEqual([30, 7])
    })

    it('evaluates a late filing against every window that is still outstanding', () => {
      // A document filed with three days left missed the thirty-day window:
      // both windows are outstanding and both are published at once.
      expect(outstandingThresholds(3, [])).toEqual([30, 7])
      expect(outstandingThresholds(3, [30])).toEqual([7])
    })

    it('keeps the window of a filing made immediately before the midnight', () => {
      const beforeMidnight = new Date('2026-12-13T20:59:59.000Z')
      const afterMidnight = new Date('2026-12-13T21:00:00.000Z')

      const before = daysRemaining(
        '2026-12-14',
        tenantLocalDate('Asia/Kuwait', beforeMidnight),
      )!
      const after = daysRemaining(
        '2026-12-14',
        tenantLocalDate('Asia/Kuwait', afterMidnight),
      )!

      expect(before).toBe(1)
      expect(outstandingThresholds(before, [])).toEqual([30, 7])
      expect(after).toBe(0)
      expect(outstandingThresholds(after, [])).toEqual([])
    })

    it('suppresses the advance reminder on the day of the expiry and after it', () => {
      expect(outstandingThresholds(0, [])).toEqual([])
      expect(outstandingThresholds(-1, [])).toEqual([])
      expect(outstandingThresholds(0, [30])).toEqual([])
    })

    it('refuses a number of days that is not a whole number', () => {
      expect(outstandingThresholds(7.5, [])).toEqual([])
    })
  })

  describe('the day of the company', () => {
    it('reads the day of the timezone of the company', () => {
      // 2026-12-13T21:30:00Z is the 14th of December in Kuwait and the 13th
      // in a place that is eight hours behind.
      const instant = new Date('2026-12-13T21:30:00.000Z')
      expect(formatCivilDate(tenantLocalDate('Asia/Kuwait', instant))).toBe('2026-12-14')
      expect(formatCivilDate(tenantLocalDate('America/New_York', instant))).toBe('2026-12-13')
    })

    it('falls back to the timezone of the product', () => {
      expect(usableTimeZone(null)).toBe(DEFAULT_TENANT_TIME_ZONE)
      expect(usableTimeZone(undefined)).toBe(DEFAULT_TENANT_TIME_ZONE)
      expect(usableTimeZone('')).toBe(DEFAULT_TENANT_TIME_ZONE)
      expect(usableTimeZone('Not/AZone')).toBe(DEFAULT_TENANT_TIME_ZONE)
      expect(usableTimeZone('Asia/Kuwait')).toBe('Asia/Kuwait')
      expect(formatCivilDate(tenantLocalDate('Not/AZone', new Date('2026-12-13T21:30:00.000Z')))).toBe(
        '2026-12-14',
      )
    })

    it('refuses a numeric offset as the timezone of the company', () => {
      // Station 4.13, P3-2: a numeric offset is not a zone name, and the
      // station falls back to the zone of the product exactly like the
      // interface does: the day of the company is the day of the product.
      expect(usableTimeZone('+05:00')).toBe(DEFAULT_TENANT_TIME_ZONE)
      expect(usableTimeZone('+05:00')).not.toBe('+05:00')
      expect(formatCivilDate(tenantLocalDate('+05:00', new Date('2026-12-13T19:30:00.000Z')))).toBe(
        '2026-12-13',
      )
      expect(formatCivilDate(tenantLocalDate('Asia/Kuwait', new Date('2026-12-13T19:30:00.000Z')))).toBe(
        '2026-12-13',
      )
    })

    it('keeps the day of the company across the midnight and the change of the hour', () => {
      const midnight = new Date('2026-12-13T21:00:00.000Z')
      expect(formatCivilDate(tenantLocalDate('Asia/Kuwait', midnight))).toBe('2026-12-14')
      const oneMinuteLater = new Date('2026-12-13T21:01:00.000Z')
      expect(formatCivilDate(tenantLocalDate('Asia/Kuwait', oneMinuteLater))).toBe('2026-12-14')
    })

    it('keeps the day of the company across the change of the hour of the summer', () => {
      // Europe/Berlin moves its clock forward on the last Sunday of March: the
      // day of the company never jumps by an hour, it only moves by a day.
      const before = new Date('2026-03-29T00:30:00.000Z')
      const after = new Date('2026-03-30T00:30:00.000Z')
      expect(formatCivilDate(tenantLocalDate('Europe/Berlin', before))).toBe('2026-03-29')
      expect(formatCivilDate(tenantLocalDate('Europe/Berlin', after))).toBe('2026-03-30')
    })
  })
})

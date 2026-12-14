/**
 * Station 2.7 (2.7c, T027) — the temporal helpers of the shared layer.
 *
 * The five patterns of the tenant, the two clocks, the fallback of the
 * language, the leap days, the invalid values, the three kinds of value (a
 * civil date, a wall time and an instant) and the validated zone precedence
 * of PM5. The operational helpers of the module keep their meaning.
 *
 * The new exports are read at runtime, so a missing one is a real assertion
 * failure and not a compile error (the precedent of 2.7b, deviation 10).
 */
import * as dateFormat from '../date-format'

/** The exports of the module that the shared layer added. */
interface DateFormatApi {
  resolveEffectiveTimeZone: (candidates: Record<string, unknown>) => string
  formatTenantDate: (
    date: string | Date | null | undefined,
    pattern?: string,
    options?: Record<string, unknown>,
  ) => string
  formatTenantDateTime: (
    date: string | Date | null | undefined,
    pattern?: string,
    clock?: string,
    options?: Record<string, unknown>,
  ) => string
  formatTenantInstant: (
    date: string | Date | null | undefined,
    options?: Record<string, unknown>,
  ) => string
}

const api = dateFormat as unknown as DateFormatApi

/** The three levels of PM5, plus the aggregate report. */
const ZONES = {
  document: 'Europe/Paris',
  branch: 'Asia/Dubai',
  tenant: 'Asia/Kuwait',
}

describe('the shared temporal helpers', () => {
  it('exposes the shared presentation of the module', () => {
    expect(typeof api.resolveEffectiveTimeZone).toBe('function')
    expect(typeof api.formatTenantDate).toBe('function')
    expect(typeof api.formatTenantDateTime).toBe('function')
    expect(typeof api.formatTenantInstant).toBe('function')
  })

  describe('the five patterns of the tenant', () => {
    it('writes the day of a civil date in the pattern of the tenant', () => {
      expect(api.formatTenantDate('2026-01-02', 'DD/MM/YYYY')).toBe('02/01/2026')
      expect(api.formatTenantDate('2026-01-02', 'MM/DD/YYYY')).toBe('01/02/2026')
      expect(api.formatTenantDate('2026-01-02', 'YYYY-MM-DD')).toBe('2026-01-02')
      expect(api.formatTenantDate('2026-01-02', 'DD.MM.YYYY')).toBe('02.01.2026')
      expect(api.formatTenantDate('2026-01-02', 'YYYY/MM/DD')).toBe('2026/01/02')
    })

    it('keeps the leap day and refuses the day that never was', () => {
      expect(api.formatTenantDate('2024-02-29', 'DD/MM/YYYY')).toBe('29/02/2024')
      expect(api.formatTenantDate('2023-02-29', 'DD/MM/YYYY')).toBe('-')
    })

    it('lets the language decide when the setting is not a pattern', () => {
      expect(api.formatTenantDate('2026-01-02', 'nonsense', { locale: 'en' })).toBe('01/02/2026')
      expect(api.formatTenantDate('2026-01-02', '', { locale: 'en' })).toBe('01/02/2026')
      expect(api.formatTenantDate('2026-01-02', 'nonsense', { locale: 'ar' })).toBe('02/01/2026')
    })

    it('writes the placeholder of the layer for a value that cannot be read', () => {
      expect(api.formatTenantDate('not-a-date', 'DD/MM/YYYY')).toBe('-')
      expect(api.formatTenantDate('2026-13-01', 'DD/MM/YYYY')).toBe('-')
      expect(api.formatTenantDate('', 'DD/MM/YYYY')).toBe('-')
      expect(api.formatTenantDate(null, 'DD/MM/YYYY')).toBe('-')
      expect(api.formatTenantDate(undefined, 'DD/MM/YYYY')).toBe('-')
    })
  })

  describe('the two clocks of the tenant', () => {
    it('writes the wall time of the tenant clock', () => {
      expect(
        api.formatTenantDateTime('2026-01-01T21:05:00Z', 'DD/MM/YYYY', '24h', {
          timeZone: 'Asia/Kuwait',
        }),
      ).toBe('02/01/2026 00:05')
      expect(
        api.formatTenantDateTime('2026-01-01T21:05:00Z', 'DD/MM/YYYY', '12h', {
          timeZone: 'Asia/Kuwait',
          locale: 'en',
        }),
      ).toBe('02/01/2026 12:05 AM')
    })

    it('writes the day period in the language of the presentation', () => {
      expect(
        api.formatTenantDateTime('2026-01-01T21:05:00Z', 'DD/MM/YYYY', '12h', {
          timeZone: 'Asia/Kuwait',
          locale: 'ar',
        }),
      ).toBe('02/01/2026 12:05 ص')
    })

    it('keeps the hour of a stored wall time', () => {
      expect(api.formatTenantDateTime('09:05', 'DD/MM/YYYY', '24h')).toBe('09:05')
      expect(api.formatTenantDateTime('09:05', 'DD/MM/YYYY', '12h', { locale: 'en' })).toBe('9:05 AM')
    })

    it('lets the language decide when the setting is not a clock', () => {
      expect(api.formatTenantDateTime('09:05', 'DD/MM/YYYY', 'nonsense', { locale: 'en' })).toBe(
        '9:05 AM',
      )
    })
  })

  describe('the three kinds of value', () => {
    it('keeps the day of a civil date, whatever the zone of the reader is', () => {
      expect(api.formatTenantDate('2026-01-02', 'DD/MM/YYYY', { timeZone: 'UTC' })).toBe('02/01/2026')
      expect(api.formatTenantDate('2026-01-02', 'DD/MM/YYYY', { timeZone: 'Asia/Kuwait' })).toBe(
        '02/01/2026',
      )
    })

    it('reads an instant in the effective zone', () => {
      expect(
        api.formatTenantInstant('2026-01-01T21:05:00Z', {
          timeZone: 'Asia/Kuwait',
          timeFormat: '24h',
        }),
      ).toBe('02/01/2026 00:05')
      expect(
        api.formatTenantInstant('2026-01-01T21:05:00Z', { timeZone: 'UTC', timeFormat: '24h' }),
      ).toBe('01/01/2026 21:05')
    })

    it('reads an instant in the zone of the reader when no zone is known', () => {
      expect(api.formatTenantInstant('2026-01-01T21:05:00Z', { timeFormat: '24h' })).toBe(
        '02/01/2026 00:05',
      )
    })

    it('writes the placeholder for an instant that cannot be read', () => {
      expect(api.formatTenantInstant('not-an-instant')).toBe('-')
      expect(api.formatTenantInstant('')).toBe('-')
    })

    it('refuses a value that carries no zone: it is not an instant', () => {
      // A date and a time without a zone is the wall time of an unknown
      // place, so the reader of an instant must never be handed one. The
      // helper reads through the instant formatter of the layer, and that one
      // accepts Z and an offset only (review round 1, finding P3).
      expect(api.formatTenantInstant('2026-01-01T21:05:00', { timeFormat: '24h' })).toBe('-')
      expect(api.formatTenantInstant('2026-01-01 21:05', { timeFormat: '24h' })).toBe('-')
      expect(api.formatTenantInstant('2026-01-01', { timeFormat: '24h' })).toBe('-')
      // A value that carries a zone is still read in the effective zone.
      expect(
        api.formatTenantInstant('2026-01-01T21:05:00+03:00', {
          timeZone: 'UTC',
          timeFormat: '24h',
        }),
      ).toBe('01/01/2026 18:05')
    })

    it('keeps the day and the hour of a stored business date and time', () => {
      // The tenant stores the date and the time of its business without a
      // zone: the value keeps its own day wherever it is read (D3).
      expect(api.formatTenantDate('2026-12-03T12:00:00', 'DD/MM/YYYY', { timeZone: 'UTC' })).toBe(
        '03/12/2026',
      )
      expect(
        api.formatTenantDate('2026-12-03T12:00:00', 'DD/MM/YYYY', { timeZone: 'Asia/Kuwait' }),
      ).toBe('03/12/2026')
      expect(
        api.formatTenantDateTime('2026-12-03T12:00:00', 'DD/MM/YYYY', '24h', { locale: 'en' }),
      ).toBe('03/12/2026 12:00')
    })
  })

  describe('the zone precedence of PM5', () => {
    it('takes the zone of the document', () => {
      expect(
        api.resolveEffectiveTimeZone({
          documentTimeZone: ZONES.document,
          branchTimeZone: ZONES.branch,
          tenantTimeZone: ZONES.tenant,
        }),
      ).toBe('Europe/Paris')
    })

    it('falls back to the branch when the zone of the document is invalid', () => {
      expect(
        api.resolveEffectiveTimeZone({
          documentTimeZone: 'Mars/Olympus',
          branchTimeZone: ZONES.branch,
          tenantTimeZone: ZONES.tenant,
        }),
      ).toBe('Asia/Dubai')
    })

    it('falls back to the tenant when the zone of the branch is invalid', () => {
      expect(
        api.resolveEffectiveTimeZone({
          documentTimeZone: '',
          branchTimeZone: 'Mars/Olympus',
          tenantTimeZone: ZONES.tenant,
        }),
      ).toBe('Asia/Kuwait')
    })

    it('falls back to Kuwait when the zone of the tenant is invalid', () => {
      expect(
        api.resolveEffectiveTimeZone({
          documentTimeZone: null,
          branchTimeZone: null,
          tenantTimeZone: 'Mars/Olympus',
        }),
      ).toBe('Asia/Kuwait')
      expect(api.resolveEffectiveTimeZone({})).toBe('Asia/Kuwait')
    })

    it('takes the zone of the tenant for a report that spans the branches', () => {
      expect(
        api.resolveEffectiveTimeZone({
          documentTimeZone: ZONES.document,
          branchTimeZone: ZONES.branch,
          tenantTimeZone: ZONES.tenant,
          aggregate: true,
        }),
      ).toBe('Asia/Kuwait')
    })
  })

  describe('the operational helpers of the module', () => {
    it('keeps the meaning of the day helpers', () => {
      expect(dateFormat.isToday(new Date())).toBe(true)
      expect(dateFormat.isToday('2020-01-01T00:00:00Z')).toBe(false)
      expect(dateFormat.isPast('2020-01-01T00:00:00Z')).toBe(true)
      expect(dateFormat.isPast('2999-01-01T00:00:00Z')).toBe(false)
      expect(dateFormat.isFuture('2999-01-01T00:00:00Z')).toBe(true)
      expect(dateFormat.isFuture('2020-01-01T00:00:00Z')).toBe(false)
      expect(dateFormat.isToday(null)).toBe(false)
      expect(dateFormat.isPast(null)).toBe(false)
      expect(dateFormat.isFuture(null)).toBe(false)
    })

    it('keeps the meaning of the day bounds', () => {
      const start = dateFormat.startOfDay('2026-01-02T10:00:00Z')
      const end = dateFormat.endOfDay('2026-01-02T10:00:00Z')

      expect(start.getHours()).toBe(0)
      expect(start.getMinutes()).toBe(0)
      expect(start.getSeconds()).toBe(0)
      expect(end.getHours()).toBe(23)
      expect(end.getMinutes()).toBe(59)
      expect(end.getSeconds()).toBe(59)
      expect(end.getMilliseconds()).toBe(999)
    })

    it('keeps the meaning of the duration', () => {
      expect(dateFormat.formatDuration(90)).toBe('1h 30m')
      expect(dateFormat.formatDuration(45)).toBe('45m')
      expect(dateFormat.formatDuration(120)).toBe('2h')
      expect(dateFormat.formatDuration(null)).toBe('-')
    })

    it('keeps the legacy exports of the module', () => {
      expect(typeof dateFormat.formatDate).toBe('function')
      expect(typeof dateFormat.formatTime).toBe('function')
      expect(typeof dateFormat.formatDateTime).toBe('function')
      expect(typeof dateFormat.formatRelativeTime).toBe('function')
      expect(dateFormat.formatDate(null)).toBe('-')
      expect(dateFormat.formatTime(null)).toBe('-')
      expect(dateFormat.formatDateTime(null)).toBe('-')
      expect(dateFormat.formatRelativeTime(null)).toBe('-')
    })
  })

  describe('the day a person writes (2.7-gap item 1)', () => {
    it('reads the day in the pattern of the tenant', () => {
      expect(dateFormat.parseTenantDate('02/01/2026', 'DD/MM/YYYY')).toBe('2026-01-02')
      expect(dateFormat.parseTenantDate('01/02/2026', 'MM/DD/YYYY')).toBe('2026-01-02')
      expect(dateFormat.parseTenantDate('2026-01-02', 'YYYY-MM-DD')).toBe('2026-01-02')
      expect(dateFormat.parseTenantDate('02.01.2026', 'DD.MM.YYYY')).toBe('2026-01-02')
      expect(dateFormat.parseTenantDate('2026/01/02', 'YYYY/MM/DD')).toBe('2026-01-02')
    })

    it('reads the digits of the person in the digits of the product', () => {
      expect(dateFormat.parseTenantDate('٠٢/٠١/٢٠٢٦', 'DD/MM/YYYY')).toBe('2026-01-02')
    })

    it('refuses a text that is not a day of the calendar', () => {
      expect(dateFormat.parseTenantDate('', 'DD/MM/YYYY')).toBeNull()
      expect(dateFormat.parseTenantDate('02/01', 'DD/MM/YYYY')).toBeNull()
      expect(dateFormat.parseTenantDate('32/01/2026', 'DD/MM/YYYY')).toBeNull()
      expect(dateFormat.parseTenantDate('02/13/2026', 'DD/MM/YYYY')).toBeNull()
      expect(dateFormat.parseTenantDate('30/02/2026', 'DD/MM/YYYY')).toBeNull()
      expect(dateFormat.parseTenantDate('31/02/2026', 'DD/MM/YYYY')).toBeNull()
      expect(dateFormat.parseTenantDate('29/02/2024', 'DD/MM/YYYY')).toBe('2024-02-29')
      expect(dateFormat.parseTenantDate('02/01/2026', 'MM/DD/YYYY')).toBe('2026-02-01')
    })

    it('reads the whole text of the field, and nothing else', () => {
      // A word in the text, or a part of a day in it, is not a day.
      expect(dateFormat.parseTenantDate('abc02x01x2026', 'DD/MM/YYYY')).toBeNull()
      expect(dateFormat.parseTenantDate('02/01/2026 extra', 'DD/MM/YYYY')).toBeNull()
      expect(dateFormat.parseTenantDate('02/01/26', 'DD/MM/YYYY')).toBeNull()
      expect(dateFormat.parseTenantDate('2026-13-01', 'YYYY-MM-DD')).toBeNull()
      expect(dateFormat.parseTenantDate('2026-01-32', 'YYYY-MM-DD')).toBeNull()
      expect(dateFormat.parseTenantDate('2026/02/30', 'YYYY/MM/DD')).toBeNull()
      // A day and a month of one digit are a day of the tenant.
      expect(dateFormat.parseTenantDate('2/1/2026', 'DD/MM/YYYY')).toBe('2026-01-02')
      expect(dateFormat.parseTenantDate('2026-1-2', 'YYYY-MM-DD')).toBe('2026-01-02')
      // The order of the tenant decides what the parts are.
      expect(dateFormat.parseTenantDate('02/01/2026', 'MM/DD/YYYY')).toBe('2026-02-01')
      expect(dateFormat.parseTenantDate('2026/01/02', 'YYYY/MM/DD')).toBe('2026-01-02')
    })
  })
})

describe('parseTenantDate separators (2.7-gap round 2)', () => {
  it('reads only the separator of the tenant pattern', () => {
    expect(dateFormat.parseTenantDate('02/01/2026', 'DD/MM/YYYY')).toBe('2026-01-02')
    expect(dateFormat.parseTenantDate('02.01-2026', 'DD/MM/YYYY')).toBeNull()
    expect(dateFormat.parseTenantDate('02.01.2026', 'DD.MM.YYYY')).toBe('2026-01-02')
    expect(dateFormat.parseTenantDate('02/01/2026', 'DD.MM.YYYY')).toBeNull()
    expect(dateFormat.parseTenantDate('2026-01-02', 'YYYY-MM-DD')).toBe('2026-01-02')
  })
})

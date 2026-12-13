/**
 * Station 2.7 (2.7a, T009) — the shared formatting factory.
 *
 * Both approved formatting tags, the Gregorian calendar, integer grouping,
 * quantity precision, percentage points versus ratios, compact notation, the
 * invalid-value contract and the validated time zone precedence of PM5.
 */
import { getLocale } from 'next-intl/server'
import { utcTimestampToIso } from '@/lib/db/utc-timestamp'
import type { AppLocale } from '../config'
import {
  createFormatting,
  FALLBACK_TIME_ZONE,
  resolveDateFormat,
  resolveTimeFormat,
  resolveTimeZone,
  TENANT_DATE_FORMATS,
  type FormattingContext,
} from '../formatting'
import { getServerFormatting } from '../formatting-server'

jest.mock('next-intl/server', () => ({ getLocale: jest.fn() }))

const localeOfRequest = getLocale as unknown as jest.Mock

/** The Arabic percent sign carries the left-to-right marks of the locale. */
const LRM = '\u200E'

function context(overrides: Partial<FormattingContext> = {}): FormattingContext {
  return {
    locale: 'en',
    channel: 'screen',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
    timeZone: 'Asia/Kuwait',
    currency: 'KWD',
    referenceTime: new Date('2026-01-02T09:00:00Z'),
    ...overrides,
  }
}

describe('the formatting tags of the two languages', () => {
  it('keeps Latin digits in Arabic and in English', () => {
    expect(createFormatting(context({ locale: 'ar' })).formatCount(1234567)).toBe('1,234,567')
    expect(createFormatting(context({ locale: 'en' })).formatCount(1234567)).toBe('1,234,567')
  })

  it('keeps the Arabic month name in Arabic', () => {
    const arabic = createFormatting(context({ locale: 'ar' }))
    expect(arabic.formatCivilDate('2026-01-02', { style: 'long' })).toBe('2 يناير 2026')
    expect(arabic.formatCivilDate('2026-01-02', { style: 'long' })).not.toContain('January')
  })

  it('keeps the English month name in English', () => {
    const english = createFormatting(context({ locale: 'en' }))
    expect(english.formatCivilDate('2026-01-02', { style: 'long' })).toBe('January 2, 2026')
  })
})

describe('the Gregorian civil date', () => {
  it('writes the day of a date-only value in the tenant pattern', () => {
    expect(createFormatting(context()).formatCivilDate('2026-01-02')).toBe('02/01/2026')
  })

  it('supports the five tenant date patterns', () => {
    const cases: Array<[string, string]> = [
      ['DD/MM/YYYY', '02/01/2026'],
      ['MM/DD/YYYY', '01/02/2026'],
      ['YYYY-MM-DD', '2026-01-02'],
      ['DD.MM.YYYY', '02.01.2026'],
      ['YYYY/MM/DD', '2026/01/02'],
    ]
    for (const [pattern, expected] of cases) {
      expect(createFormatting(context({ dateFormat: pattern as FormattingContext['dateFormat'] })).formatCivilDate('2026-01-02')).toBe(expected)
    }
    expect(TENANT_DATE_FORMATS).toHaveLength(5)
  })

  it('keeps the calendar day of a date-only value whatever the zone is', () => {
    const kuwait = createFormatting(context({ timeZone: 'Asia/Kuwait' }))
    const newYork = createFormatting(context({ timeZone: 'America/New_York' }))
    expect(kuwait.formatCivilDate('2026-01-02')).toBe('02/01/2026')
    expect(newYork.formatCivilDate('2026-01-02')).toBe('02/01/2026')
  })

  it('accepts a real leap day and refuses an impossible one', () => {
    expect(createFormatting(context()).formatCivilDate('2024-02-29')).toBe('29/02/2024')
    expect(createFormatting(context()).formatCivilDate('2023-02-29')).toBe('-')
  })

  it('refuses a value that is not a date', () => {
    expect(createFormatting(context()).formatCivilDate('not-a-date')).toBe('-')
    expect(createFormatting(context()).formatCivilDate(null)).toBe('-')
    expect(createFormatting(context()).formatCivilDate(undefined)).toBe('-')
  })

  it('writes the years before 1000 with their four digits', () => {
    expect(createFormatting(context()).formatCivilDate('0099-01-02')).toBe('02/01/0099')
    expect(createFormatting(context()).formatCivilDate('0001-01-02')).toBe('02/01/0001')
  })

  it('writes the long form of a year before 1000 without the twentieth century', () => {
    const long = createFormatting(context()).formatCivilDate('0099-01-02', { style: 'long' })
    expect(long).not.toContain('1999')
    expect(long).toContain('99')
  })
})

describe('the strict instant', () => {
  it('formats a zone-less PostgreSQL timestamp after UTC serialization', () => {
    const timestamp = utcTimestampToIso('2026-12-01 22:00:00.123456')
    const formatting = createFormatting(context({ timeFormat: '24h' }))

    expect(timestamp).toBe('2026-12-01T22:00:00.123Z')
    expect(formatting.formatCivilDate(timestamp)).toBe('02/12/2026')
    expect(formatting.formatInstant(timestamp)).toBe('02/12/2026 01:00')
  })

  it('refuses an instant without a zone', () => {
    expect(createFormatting(context()).formatInstant('2026-01-01T21:05:00')).toBe('-')
  })

  it('refuses a day the calendar does not know', () => {
    expect(createFormatting(context()).formatInstant('2023-02-29T12:30:00Z')).toBe('-')
    expect(createFormatting(context()).formatInstant('2024-02-29T12:30:00Z')).not.toBe('-')
  })

  it('refuses a time outside the clock', () => {
    expect(createFormatting(context()).formatInstant('2026-01-01T24:05:00Z')).toBe('-')
    expect(createFormatting(context()).formatInstant('2026-01-01T21:60:00Z')).toBe('-')
    expect(createFormatting(context()).formatInstant('2026-01-01T21:05:60Z')).toBe('-')
  })

  it('reads an instant with an offset', () => {
    const utc = createFormatting(context({ timeZone: 'UTC', timeFormat: '24h' }))
    expect(utc.formatInstant('2026-01-01T21:05:00+00:00')).toBe('01/01/2026 21:05')
    expect(utc.formatInstant('2026-01-02T00:05:00+03:00')).toBe('01/01/2026 21:05')
    expect(utc.formatInstant('2026-01-02T00:05:00+0300')).toBe('01/01/2026 21:05')
  })

  it('reads an instant with the seconds of the fraction', () => {
    expect(
      createFormatting(context({ timeZone: 'UTC', timeFormat: '24h' })).formatInstant(
        '2026-01-01T21:05:00.250Z',
        { seconds: true },
      ),
    ).toBe('01/01/2026 21:05:00')
  })

  it('measures a relative time only from an instant', () => {
    const now = new Date('2026-01-02T09:00:00Z')
    expect(createFormatting(context()).formatRelativeTime('2026-01-02T08:57:00', now)).toBe('-')
    expect(createFormatting(context()).formatRelativeTime('2026-01-02T08:57:00Z', now)).toBe('3 minutes ago')
  })
})

describe('integer grouping', () => {
  it('groups the whole part of a count', () => {
    expect(createFormatting(context()).formatCount(1234567)).toBe('1,234,567')
    expect(createFormatting(context()).formatCount(0)).toBe('0')
  })

  it('groups a count that is bigger than a safe integer', () => {
    expect(createFormatting(context()).formatCount(BigInt('1234567890123'))).toBe('1,234,567,890,123')
    expect(createFormatting(context()).formatCount('1234567890123')).toBe('1,234,567,890,123')
  })

  it('keeps every digit of a signed whole text', () => {
    expect(createFormatting(context()).formatCount('+9007199254740993')).toBe('9,007,199,254,740,993')
    expect(createFormatting(context()).formatCount('-9007199254740993')).toBe('-9,007,199,254,740,993')
  })

  it('refuses a count that is not a number', () => {
    expect(createFormatting(context()).formatCount(null)).toBe('-')
    expect(createFormatting(context()).formatCount(undefined)).toBe('-')
    expect(createFormatting(context()).formatCount(Number.NaN)).toBe('-')
    expect(createFormatting(context()).formatCount('abc')).toBe('-')
  })

  it('never writes a blank as a zero', () => {
    expect(createFormatting(context()).formatCount('')).toBe('-')
    expect(createFormatting(context()).formatCount('   ')).toBe('-')
    expect(createFormatting(context()).formatPercent('')).toBe('-')
    expect(createFormatting(context()).formatPercent('   ')).toBe('-')
    expect(createFormatting(context()).formatQuantity('   ')).toBe('-')
  })
})

describe('quantity precision', () => {
  it('keeps the precision of the value', () => {
    expect(createFormatting(context()).formatQuantity(2.5)).toBe('2.5')
    expect(createFormatting(context()).formatQuantity(2)).toBe('2')
    expect(createFormatting(context()).formatQuantity(0.125)).toBe('0.125')
  })

  it('keeps the digits of a canonical decimal text', () => {
    expect(createFormatting(context()).formatQuantity('12.500')).toBe('12.500')
    expect(createFormatting(context()).formatQuantity('1234.5')).toBe('1,234.5')
  })

  it('applies the precision to a text and to a number alike', () => {
    expect(createFormatting(context()).formatQuantity('1.2345', { maximumFractionDigits: 2 })).toBe('1.23')
    expect(createFormatting(context()).formatQuantity(1.2345, { maximumFractionDigits: 2 })).toBe('1.23')
    expect(createFormatting(context()).formatQuantity('1.2345', { maximumFractionDigits: 4 })).toBe('1.2345')
    expect(createFormatting(context()).formatQuantity('1.2', { minimumFractionDigits: 3 })).toBe('1.200')
    expect(createFormatting(context()).formatQuantity(1.2, { minimumFractionDigits: 3 })).toBe('1.200')
  })

  it('keeps the precision of the value when no precision is asked for', () => {
    expect(createFormatting(context()).formatQuantity('1.2345')).toBe('1.2345')
    expect(createFormatting(context()).formatQuantity(1.2345)).toBe('1.2345')
  })

  it('keeps every digit of a signed whole text', () => {
    expect(createFormatting(context()).formatQuantity('+9007199254740993')).toBe('9,007,199,254,740,993')
  })

  it('refuses a value that is not a quantity', () => {
    expect(createFormatting(context()).formatQuantity(null)).toBe('-')
    expect(createFormatting(context()).formatQuantity('abc')).toBe('-')
  })
})

describe('percentage points versus ratios', () => {
  it('reads percentage points as they are', () => {
    expect(createFormatting(context()).formatPercent(12.5)).toBe('12.5%')
  })

  it('scales a ratio exactly once', () => {
    expect(createFormatting(context()).formatPercent(0.125, { ratio: true })).toBe('12.5%')
  })

  it('scales a number that is not a ratio only when it is asked for', () => {
    expect(createFormatting(context()).formatPercent(12.5, { ratio: true })).toBe('1,250%')
  })

  it('writes the Arabic percent sign of the locale', () => {
    expect(createFormatting(context({ locale: 'ar' })).formatPercent(12.5)).toBe(`12.5${LRM}%${LRM}`)
  })

  it('refuses a value that is not a number', () => {
    expect(createFormatting(context()).formatPercent(null)).toBe('-')
    expect(createFormatting(context()).formatPercent(Number.NaN)).toBe('-')
  })
})

describe('compact notation', () => {
  it('shortens a large count in the language of the screen', () => {
    expect(createFormatting(context()).formatCompact(1234567)).toBe('1.2M')
    expect(createFormatting(context({ locale: 'ar' })).formatCompact(1234567)).toMatch(/^1\.2\sمليون$/)
  })
})

describe('the clock', () => {
  it('writes a wall time in the twelve-hour clock', () => {
    expect(createFormatting(context({ timeFormat: '12h' })).formatWallTime('14:30')).toBe('2:30 PM')
  })

  it('writes a wall time in the twenty-four-hour clock', () => {
    expect(createFormatting(context({ timeFormat: '24h' })).formatWallTime('14:30')).toBe('14:30')
  })

  it('keeps the stored hour and minute whatever the zone is', () => {
    const kuwait = createFormatting(context({ timeZone: 'Asia/Kuwait', timeFormat: '24h' }))
    const newYork = createFormatting(context({ timeZone: 'America/New_York', timeFormat: '24h' }))
    expect(kuwait.formatWallTime('14:30')).toBe('14:30')
    expect(newYork.formatWallTime('14:30')).toBe('14:30')
  })

  it('follows the language convention when the tenant has no valid clock', () => {
    expect(createFormatting(context({ timeFormat: null })).formatWallTime('14:30')).toBe('2:30 PM')
    expect(createFormatting(context({ locale: 'ar', timeFormat: null })).formatWallTime('14:30')).toBe('2:30 م')
  })

  it('refuses a value that is not a time', () => {
    expect(createFormatting(context()).formatWallTime(null)).toBe('-')
    expect(createFormatting(context()).formatWallTime('99:99')).toBe('-')
  })
})

describe('an instant in the effective zone', () => {
  it('reads an instant in Kuwait', () => {
    expect(createFormatting(context({ timeFormat: '24h' })).formatDateTime('2026-01-01T21:05:00Z')).toBe('02/01/2026 00:05')
  })

  it('reads the same instant in UTC', () => {
    expect(createFormatting(context({ timeZone: 'UTC', timeFormat: '24h' })).formatDateTime('2026-01-01T21:05:00Z')).toBe('01/01/2026 21:05')
  })

  it('refuses a value that carries no zone', () => {
    expect(createFormatting(context()).formatInstant('2026-01-01T21:05:00')).toBe('-')
  })
})

describe('the time zone precedence of PM5', () => {
  it('takes the document or event zone first', () => {
    expect(
      resolveTimeZone({
        documentTimeZone: 'Europe/Paris',
        branchTimeZone: 'Asia/Dubai',
        tenantTimeZone: 'UTC',
      }),
    ).toBe('Europe/Paris')
  })

  it('skips an invalid document or event zone and takes the branch', () => {
    expect(
      resolveTimeZone({
        documentTimeZone: 'Not/AZone',
        branchTimeZone: 'Asia/Dubai',
        tenantTimeZone: 'UTC',
      }),
    ).toBe('Asia/Dubai')
  })

  it('skips an invalid branch zone and takes the tenant', () => {
    expect(
      resolveTimeZone({
        documentTimeZone: 'Not/AZone',
        branchTimeZone: 'GMT+3',
        tenantTimeZone: 'UTC',
      }),
    ).toBe('UTC')
  })

  it('falls back to Kuwait when every candidate is invalid', () => {
    expect(
      resolveTimeZone({
        documentTimeZone: 'Not/AZone',
        branchTimeZone: '+03:00',
        tenantTimeZone: 'Nowhere/Special',
      }),
    ).toBe(FALLBACK_TIME_ZONE)
  })

  it('inherits through empty and missing values', () => {
    expect(resolveTimeZone({ documentTimeZone: null, branchTimeZone: '', tenantTimeZone: 'UTC' })).toBe('UTC')
    expect(resolveTimeZone({})).toBe(FALLBACK_TIME_ZONE)
  })

  it('uses the tenant zone for the whole aggregate report', () => {
    expect(
      resolveTimeZone({
        documentTimeZone: 'Europe/Paris',
        branchTimeZone: 'America/New_York',
        tenantTimeZone: 'UTC',
        aggregate: true,
      }),
    ).toBe('UTC')
  })

  it('falls back to Kuwait for an aggregate report without a valid tenant zone', () => {
    expect(resolveTimeZone({ tenantTimeZone: 'Nowhere/Special', aggregate: true })).toBe(FALLBACK_TIME_ZONE)
  })
})

describe('the tenant date and clock settings', () => {
  it('accepts the five date patterns and refuses anything else', () => {
    expect(resolveDateFormat('DD/MM/YYYY', 'en')).toBe('DD/MM/YYYY')
    expect(resolveDateFormat('YYYY/MM/DD', 'en')).toBe('YYYY/MM/DD')
    expect(resolveDateFormat('DD.MM.YYYY', 'en')).toBe('DD.MM.YYYY')
    expect(resolveDateFormat('nonsense', 'en')).toBe('MM/DD/YYYY')
    expect(resolveDateFormat(null, 'en')).toBe('MM/DD/YYYY')
    expect(resolveDateFormat('nonsense', 'ar')).toBe('DD/MM/YYYY')
  })

  it('lets the language decide when the setting is empty', () => {
    expect(resolveDateFormat('', 'en')).toBe('MM/DD/YYYY')
    expect(resolveDateFormat('', 'ar')).toBe('DD/MM/YYYY')
    expect(resolveDateFormat('   ', 'en')).toBe('MM/DD/YYYY')
  })

  it('lets the language decide when the clock is empty', () => {
    expect(resolveTimeFormat('')).toBeNull()
    expect(resolveTimeFormat('   ')).toBeNull()
  })

  it('accepts the two clocks and refuses anything else', () => {
    expect(resolveTimeFormat('12h')).toBe('12h')
    expect(resolveTimeFormat('24h')).toBe('24h')
    expect(resolveTimeFormat('military')).toBeNull()
    expect(resolveTimeFormat(null)).toBeNull()
  })
})

describe('relative time', () => {
  const now = new Date('2026-01-02T09:00:00Z')

  it('reads a moment of the past', () => {
    expect(createFormatting(context()).formatRelativeTime('2026-01-02T08:57:00Z', now)).toBe('3 minutes ago')
  })

  it('reads a moment of the future', () => {
    expect(createFormatting(context()).formatRelativeTime('2026-01-02T09:03:00Z', now)).toBe('in 3 minutes')
  })

  it('reads the same moment in Arabic', () => {
    expect(createFormatting(context({ locale: 'ar' })).formatRelativeTime('2026-01-02T08:57:00Z', now)).toBe('قبل 3 دقائق')
  })

  it('reads the present', () => {
    expect(createFormatting(context()).formatRelativeTime('2026-01-02T08:59:30Z', now)).toBe('now')
  })

  it('reads the days of the past', () => {
    expect(createFormatting(context()).formatRelativeTime('2025-12-27T09:00:00Z', now)).toBe('6 days ago')
  })

  it('falls back to an absolute date after seven days', () => {
    expect(createFormatting(context()).formatRelativeTime('2025-12-26T09:00:00Z', now)).toBe('26/12/2025')
  })

  it('uses the reference time of the context when no clock is given', () => {
    const formatting = createFormatting(context({ referenceTime: now }))
    expect(formatting.formatRelativeTime('2026-01-02T08:57:00Z')).toBe('3 minutes ago')
  })

  it('refuses a value that is not a moment', () => {
    expect(createFormatting(context()).formatRelativeTime('nonsense', now)).toBe('-')
  })

  it('refuses a moment that carries no zone', () => {
    expect(createFormatting(context()).formatRelativeTime('2026-01-02T08:57:00', now)).toBe('-')
  })
})

describe('the server adapter', () => {
  const referenceTime = new Date('2026-01-02T09:00:00Z')

  beforeEach(() => {
    localeOfRequest.mockReset()
    localeOfRequest.mockResolvedValue('en')
  })

  it.each(['ar', 'en'])('reads the same values as the factory in %s', async (locale) => {
    localeOfRequest.mockResolvedValue(locale)

    const server = await getServerFormatting({
      dateFormat: 'DD/MM/YYYY',
      timeFormat: '24h',
      timeZone: 'Asia/Kuwait',
      currency: 'KWD',
      referenceTime,
    })

    const factory = createFormatting(
      context({ locale: locale as AppLocale, timeFormat: '24h', referenceTime }),
    )

    expect(server.formatCount(1234567)).toBe(factory.formatCount(1234567))
    expect(server.formatQuantity(2.5)).toBe(factory.formatQuantity(2.5))
    expect(server.formatPercent(0.125, { ratio: true })).toBe(
      factory.formatPercent(0.125, { ratio: true }),
    )
    expect(server.formatCivilDate('2026-01-02')).toBe(factory.formatCivilDate('2026-01-02'))
    expect(server.formatDateTime('2026-01-01T21:05:00Z')).toBe(
      factory.formatDateTime('2026-01-01T21:05:00Z'),
    )
    expect(server.formatRelativeTime('2026-01-02T08:57:00Z')).toBe(
      factory.formatRelativeTime('2026-01-02T08:57:00Z'),
    )
  })

  it('takes the zone of the document over the branch and the tenant', async () => {
    const server = await getServerFormatting({
      timeZone: 'Asia/Kuwait',
      documentTimeZone: 'Europe/Paris',
      branchTimeZone: 'Asia/Dubai',
      referenceTime,
    })

    expect(server.context.timeZone).toBe('Europe/Paris')
  })

  it('takes the zone of the tenant for a report that spans the branches', async () => {
    const server = await getServerFormatting({
      timeZone: 'Asia/Kuwait',
      documentTimeZone: 'Europe/Paris',
      branchTimeZone: 'Asia/Dubai',
      aggregate: true,
      referenceTime,
    })

    expect(server.context.timeZone).toBe('Asia/Kuwait')
  })

  it('falls back to Kuwait when no zone is known', async () => {
    const server = await getServerFormatting({ referenceTime })
    expect(server.context.timeZone).toBe(FALLBACK_TIME_ZONE)
  })

  it('keeps the clock of the caller and reads the language of the request', async () => {
    localeOfRequest.mockResolvedValue('ar')
    const server = await getServerFormatting({
      dateFormat: 'DD/MM/YYYY',
      timeFormat: '24h',
      referenceTime,
    })

    expect(server.context.locale).toBe('ar')
    expect(server.context.timeFormat).toBe('24h')
    expect(server.context.referenceTime.getTime()).toBe(referenceTime.getTime())
  })
})

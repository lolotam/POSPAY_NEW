/** @jest-environment node */
jest.mock('../delivery/audit', () => ({
  recordDeliveryPolicyAudit: jest.fn(),
}))
import {
  classifyDeliveryPolicyIssues,
  effectiveDeliveryTimeZone,
  parseDeliveryPolicyConfig,
} from '../delivery/policy'
import {
  duplicateActiveDeliveryAreaNames,
  normalizeDeliveryAreaName,
  normalizedDeliveryAreaIdentity,
} from '../delivery/coverage'
import type { DeliveryDayHours, WeeklyHours } from '../delivery/types'

const closed: DeliveryDayHours = { mode: 'closed' }

function weekly(overrides: Partial<WeeklyHours> = {}): Record<string, DeliveryDayHours> {
  return {
    sunday: closed,
    monday: closed,
    tuesday: closed,
    wednesday: closed,
    thursday: closed,
    friday: closed,
    saturday: closed,
    ...overrides,
  }
}

function area(overrides: Record<string, unknown> = {}) {
  return {
    nameAr: 'السالمية',
    nameEn: 'Salmiya',
    fee: '0.750',
    minimumOrder: '3.000',
    freeDeliveryFrom: '10.000',
    isActive: true,
    ...overrides,
  }
}

function config(overrides: Record<string, unknown> = {}) {
  return {
    expectedRevision: 0,
    isActive: false,
    weeklyHours: weekly(),
    areas: [area()],
    calendarExceptions: [],
    ...overrides,
  }
}

describe('delivery area identity normalisation', () => {
  it('normalises Unicode, trims, collapses whitespace and folds case while keeping labels apart', () => {
    expect(normalizeDeliveryAreaName('  Salmiya   City ')).toBe('salmiya city')
    expect(normalizeDeliveryAreaName('ﻡﺩﻴﻨﺔ  ﺍﻟﺴﺎﻟﻤﻴﺔ')).toBe(normalizeDeliveryAreaName('مدينة السالمية'))
    expect(normalizedDeliveryAreaIdentity({ nameAr: '  حولي ', nameEn: 'Hawally  ' })).toEqual({
      normalizedNameAr: 'حولي',
      normalizedNameEn: 'hawally',
    })
  })

  it('detects duplicate active names across Arabic and English labels, ignoring inactive areas', () => {
    expect(duplicateActiveDeliveryAreaNames([
      area({ nameAr: 'السالمية', nameEn: 'Salmiya' }),
      area({ nameAr: ' السالمية ', nameEn: 'Hawally' }),
    ])).toEqual(['السالمية'])

    expect(duplicateActiveDeliveryAreaNames([
      area({ nameAr: 'حولي', nameEn: 'Hawally' }),
      area({ nameAr: ' HAWALLY ', nameEn: 'Mishref' }),
    ])).toEqual(['hawally'])

    expect(duplicateActiveDeliveryAreaNames([
      area({ nameAr: ' Hawally ', nameEn: '  HAWALLY ' }),
    ])).toEqual([])

    expect(duplicateActiveDeliveryAreaNames([
      area({ nameAr: 'السالمية', nameEn: 'Salmiya' }),
      area({ id: 'old', nameAr: 'السالمية', nameEn: 'Salmiya', isActive: false }),
    ])).toEqual([])
  })
})

describe('delivery policy configuration validity', () => {
  it('accepts a complete inactive draft and canonicalises KWD three-decimal amounts', () => {
    const result = parseDeliveryPolicyConfig('KWD', config({
      areas: [area({ fee: '0.75', minimumOrder: '3', freeDeliveryFrom: '10' })],
    }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.config.areas[0].fee).toBe('0.750')
    expect(result.config.areas[0].minimumOrder).toBe('3.000')
    expect(result.config.areas[0].freeDeliveryFrom).toBe('10.000')
  })

  it.each([
    ['negative fee', { fee: '-0.001' }],
    ['excessive precision', { fee: '0.7501' }],
    ['empty Arabic name', { nameAr: '   ' }],
    ['empty English name', { nameEn: '' }],
    ['free threshold below minimum', { minimumOrder: '3.000', freeDeliveryFrom: '2.000' }],
    ['free threshold below minimum when minimum has decimals', { minimumOrder: '3.500', freeDeliveryFrom: '3.499' }],
  ])('rejects %s as DELIVERY_ZONE_INVALID', (_label, overrides) => {
    const result = parseDeliveryPolicyConfig('KWD', config({ areas: [area(overrides)] }))
    expect(result).toMatchObject({ ok: false, code: 'DELIVERY_ZONE_INVALID' })
  })

  it('rejects negative minimum and free threshold amounts', () => {
    expect(parseDeliveryPolicyConfig('KWD', config({
      areas: [area({ minimumOrder: '-1.000', freeDeliveryFrom: null })],
    }))).toMatchObject({ ok: false, code: 'DELIVERY_ZONE_INVALID' })
    expect(parseDeliveryPolicyConfig('KWD', config({
      areas: [area({ minimumOrder: null, freeDeliveryFrom: '-0.001' })],
    }))).toMatchObject({ ok: false, code: 'DELIVERY_ZONE_INVALID' })
  })

  it('rejects duplicate active normalised area names and allows inactive duplicates', () => {
    const duplicate = parseDeliveryPolicyConfig('KWD', config({
      areas: [
        area({ nameAr: 'السالمية', nameEn: 'Salmiya' }),
        area({ nameAr: '  السالمية  ', nameEn: 'Hawally' }),
      ],
    }))
    expect(duplicate).toMatchObject({ ok: false, code: 'DELIVERY_ZONE_OVERLAP' })

    const englishDuplicate = parseDeliveryPolicyConfig('KWD', config({
      areas: [
        area({ nameAr: 'السالمية', nameEn: 'Salmiya' }),
        area({ nameAr: 'حولي', nameEn: '  salmiya ' }),
      ],
    }))
    expect(englishDuplicate).toMatchObject({ ok: false, code: 'DELIVERY_ZONE_OVERLAP' })

    const inactiveDuplicate = parseDeliveryPolicyConfig('KWD', config({
      areas: [
        area({ nameAr: 'السالمية', nameEn: 'Salmiya' }),
        area({ id: undefined, nameAr: 'السالمية', nameEn: 'Salmiya', isActive: false }),
      ],
    }))
    expect(inactiveDuplicate.ok).toBe(true)
  })

  it('rejects unsupported currencies without throwing', () => {
    expect(parseDeliveryPolicyConfig('XYZ', config())).toMatchObject({
      ok: false,
      code: 'DELIVERY_ZONE_INVALID',
    })
  })

  it('accepts KWD, BHD and SAR precision according to the currency minor unit', () => {
    expect(parseDeliveryPolicyConfig('BHD', config({ areas: [area({ fee: '0.755' })] })).ok).toBe(true)
    expect(parseDeliveryPolicyConfig('SAR', config({
      areas: [area({ fee: '1.25', minimumOrder: '3.00', freeDeliveryFrom: '10.00' })],
    })).ok).toBe(true)
    expect(parseDeliveryPolicyConfig('SAR', config({
      areas: [area({ fee: '1.255', minimumOrder: '3.00', freeDeliveryFrom: '10.00' })],
    }))).toMatchObject({
      ok: false,
      code: 'DELIVERY_ZONE_INVALID',
    })
  })
})

describe('delivery weekly calendar and dated replacements', () => {
  it('accepts closed days, all-day service, overnight periods and dated replacements', () => {
    const result = parseDeliveryPolicyConfig('KWD', config({
      weeklyHours: weekly({
        sunday: { mode: 'periods', periods: [{ open: '10:00', close: '23:00' }] },
        monday: { mode: 'all_day' },
        tuesday: { mode: 'periods', periods: [{ open: '18:00', close: '02:00' }] },
      }),
      calendarExceptions: [
        { localDate: '2026-12-31', hours: { mode: 'closed' } },
        { localDate: '2027-01-01', hours: { mode: 'periods', periods: [{ open: '14:00', close: '23:00' }] } },
      ],
    }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.config.weeklyHours?.saturday).toEqual({ mode: 'closed' })
    expect(result.config.calendarExceptions).toHaveLength(2)
  })

  it('rejects equal opening and closing times, overlapping periods and missing weekdays', () => {
    expect(parseDeliveryPolicyConfig('KWD', config({
      weeklyHours: weekly({
        sunday: { mode: 'periods', periods: [{ open: '10:00', close: '10:00' }] },
      }),
    }))).toMatchObject({ ok: false, code: 'DELIVERY_HOURS_INVALID' })

    expect(parseDeliveryPolicyConfig('KWD', config({
      weeklyHours: weekly({
        sunday: {
          mode: 'periods',
          periods: [
            { open: '10:00', close: '15:00' },
            { open: '14:30', close: '23:00' },
          ],
        },
      }),
    }))).toMatchObject({ ok: false, code: 'DELIVERY_HOURS_INVALID' })

    expect(parseDeliveryPolicyConfig('KWD', config({
      weeklyHours: weekly({
        monday: { mode: 'periods', periods: [{ open: '22:00', close: '02:00' }] },
        tuesday: { mode: 'periods', periods: [{ open: '01:00', close: '04:00' }] },
      }),
    }))).toMatchObject({ ok: false, code: 'DELIVERY_HOURS_INVALID' })

    const missingDay = weekly()
    delete missingDay.friday
    expect(parseDeliveryPolicyConfig('KWD', config({ weeklyHours: missingDay }))).toMatchObject({
      ok: false,
      code: 'DELIVERY_HOURS_INVALID',
    })
  })

  it('rejects invalid and duplicate dated replacements', () => {
    expect(parseDeliveryPolicyConfig('KWD', config({
      calendarExceptions: [
        { localDate: '2026-12-31', hours: { mode: 'closed' } },
        { localDate: '2026-12-31', hours: { mode: 'all_day' } },
      ],
    }))).toMatchObject({ ok: false, code: 'DELIVERY_HOURS_INVALID' })

    expect(parseDeliveryPolicyConfig('KWD', config({
      calendarExceptions: [
        { localDate: 'not-a-date', hours: { mode: 'closed' } },
      ],
    }))).toMatchObject({ ok: false, code: 'DELIVERY_HOURS_INVALID' })

    expect(parseDeliveryPolicyConfig('KWD', config({
      calendarExceptions: [
        {
          localDate: '2026-12-31',
          hours: { mode: 'periods', periods: [{ open: '12:00', close: '12:00' }] },
        },
      ],
    }))).toMatchObject({ ok: false, code: 'DELIVERY_HOURS_INVALID' })
  })
})

describe('delivery policy activation', () => {
  it('requires a complete weekly calendar and at least one active area', () => {
    expect(parseDeliveryPolicyConfig('KWD', config({ isActive: true, weeklyHours: null }))).toMatchObject({
      ok: false,
      code: 'DELIVERY_CONFIG_INCOMPLETE',
    })
    expect(parseDeliveryPolicyConfig('KWD', config({
      isActive: true,
      areas: [area({ isActive: false })],
    }))).toMatchObject({ ok: false, code: 'DELIVERY_CONFIG_INCOMPLETE' })
    expect(parseDeliveryPolicyConfig('KWD', config({
      isActive: true,
      areas: [],
    }))).toMatchObject({ ok: false, code: 'DELIVERY_CONFIG_INCOMPLETE' })
  })

  it('allows an incomplete inactive draft but an active complete configuration passes', () => {
    expect(parseDeliveryPolicyConfig('KWD', config({
      isActive: false,
      weeklyHours: null,
      areas: [],
    })).ok).toBe(true)

    expect(parseDeliveryPolicyConfig('KWD', config({ isActive: true })).ok).toBe(true)
  })
})

describe('delivery policy error classification and time zone fallback', () => {
  it('classifies issue lists deterministically', () => {
    expect(classifyDeliveryPolicyIssues([
      { field: 'weeklyHours', message: 'An active policy requires the complete weekly calendar' },
    ])).toBe('DELIVERY_CONFIG_INCOMPLETE')
    expect(classifyDeliveryPolicyIssues([
      { field: 'weeklyHours.sunday.periods', message: 'Opening periods must not overlap' },
    ])).toBe('DELIVERY_HOURS_INVALID')
    expect(classifyDeliveryPolicyIssues([
      { field: 'areas.0', message: 'Active delivery area names must be unique' },
    ])).toBe('DELIVERY_ZONE_OVERLAP')
    expect(classifyDeliveryPolicyIssues([
      { field: 'areas.0.fee', message: 'Amount must have at most 3 decimal places' },
    ])).toBe('DELIVERY_ZONE_INVALID')
  })

  it('uses the valid branch zone first, then the valid tenant zone, else null', () => {
    expect(effectiveDeliveryTimeZone('Asia/Kuwait', 'Asia/Riyadh')).toBe('Asia/Kuwait')
    expect(effectiveDeliveryTimeZone('+03:00', 'Asia/Riyadh')).toBe('Asia/Riyadh')
    expect(effectiveDeliveryTimeZone('Invalid/Zone', 'UTC')).toBe('UTC')
    expect(effectiveDeliveryTimeZone(null, '')).toBeNull()
    expect(effectiveDeliveryTimeZone('GMT+3', 'Mars/Phobos')).toBeNull()
  })
})

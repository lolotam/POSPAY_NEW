/**
 * Station 2.7b, Codex review round 2: the defects the next fix must remove.
 *
 * These tests fail on 9ee0622e:
 * - the amount of a screen is pre-rounded with `Number(value.toPrecision(15))`
 *   before the money module reads it, so the amount is rounded twice: an amount
 *   at the limit of the currency column shows a different value, an amount next
 *   to the rounding boundary rounds the wrong way, and a whole number wider than
 *   fifteen significant digits throws through `displayMoney` and reads as zero
 *   through `fCurrency`;
 * - nothing proves that the locale cache of the money module is bounded: removing
 *   the eviction leaves every tag in the map.
 *
 * The behaviour of a value that cannot be read (NaN and the infinities) is
 * asserted here as well, so the fix keeps it as it is.
 */
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { IntlTestProvider } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
import { useCurrency } from '@/hooks/useCurrency'
import { moneyLocaleOf } from '@/lib/money/format'
import { displayMoney } from '@/lib/utils/money-values'
import { createFormatting, type FormattingContext } from '../formatting'

const REFERENCE = new Date('2026-01-02T09:00:00Z')

const COMPANY: CompanyContext = {
  tenantId: 'tenant-a',
  tenantSlug: 'tenant-a',
  tenantName: 'Tenant A',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  timezone: 'Asia/Kuwait',
  locale: 'en',
}

function Providers({ children, locale }: { children: ReactNode; locale: 'en' | 'ar' }) {
  return (
    <IntlTestProvider locale={locale}>
      <CompanyContextProvider value={{ ...COMPANY, locale }}>
        <FormattingClockProvider referenceTime={REFERENCE}>{children}</FormattingClockProvider>
      </CompanyContextProvider>
    </IntlTestProvider>
  )
}

const CONTEXT: FormattingContext = {
  locale: 'en',
  channel: 'screen',
  dateFormat: 'DD/MM/YYYY' as FormattingContext['dateFormat'],
  timeFormat: '24h' as FormattingContext['timeFormat'],
  timeZone: 'Asia/Kuwait',
  currency: 'KWD',
  referenceTime: REFERENCE,
}

/** The amount of the payment entry detail, as the screen reads it from the row. */
const WIDE_AMOUNT = Number('9999999999999.998')
/**
 * An amount whose shortest text is a float artifact: `1.2344999999999997`.
 *
 * Review round 4 changed what this value means. The presentation drops the
 * representation noise of a float below the twelfth decimal, so the amount is
 * read as `1.2345` — the half of the third decimal — and the money module
 * rounds it away from zero to `1.235`. The expectation of round 2 (`1.234`)
 * read the shortest round-trip text, which is a different amount from the one
 * a screen computes; the wrong class of case is replaced by the amount of the
 * rule of the round (see review-2-7b-round4).
 */
const BOUNDARY_AMOUNT = 1.2344999999999997

function fCurrencyOf(locale: 'en' | 'ar' = 'en'): (amount: number | string | null | undefined, decimals?: number) => string {
  const { result } = renderHook(() => useCurrency(), {
    wrapper: ({ children }) => <Providers locale={locale}>{children}</Providers>,
  })
  return result.current.fCurrency
}

describe('2.7b review round 2: a number reaches the presentation as its exact decimal text', () => {
  it('displayMoney keeps the thirteen whole digits and the third decimal of the amount', () => {
    expect(displayMoney(WIDE_AMOUNT, 'KWD')).toBe('9,999,999,999,999.998')
  })

  it('fCurrency keeps the thirteen whole digits and the third decimal of the amount', () => {
    const text = fCurrencyOf()(WIDE_AMOUNT)
    expect(text).toContain('9,999,999,999,999.998')
    expect(text).not.toContain('10,000,000,000,000')
  })

  it('displayMoney reads the float artifact as the amount it means, 1.235 on both sides', () => {
    expect(displayMoney(BOUNDARY_AMOUNT, 'KWD')).toBe('1.235')
    expect(displayMoney(-BOUNDARY_AMOUNT, 'KWD')).toBe('-1.235')
  })

  it('fCurrency reads the float artifact as the amount it means, 1.235 on both sides', () => {
    const fCurrency = fCurrencyOf()
    expect(fCurrency(BOUNDARY_AMOUNT)).toContain('1.235')
    expect(fCurrency(BOUNDARY_AMOUNT)).not.toContain('1.234')
    expect(fCurrency(-BOUNDARY_AMOUNT)).toContain('-1.235')
    expect(fCurrency(-BOUNDARY_AMOUNT)).not.toContain('-1.234')
  })

  it('displayMoney shows the whole of Number.MAX_SAFE_INTEGER', () => {
    expect(displayMoney(Number.MAX_SAFE_INTEGER, 'KWD')).toBe('9,007,199,254,740,991.000')
  })

  it.each([['en', 'KWD'], ['ar', 'د.ك']] as const)('fCurrency shows the whole of Number.MAX_SAFE_INTEGER in %s', (locale, prefix) => {
    expect(fCurrencyOf(locale)(Number.MAX_SAFE_INTEGER)).toBe(`${prefix} 9,007,199,254,740,991.000`)
  })

  it('reads the exponent form of a number as the decimal it stands for', () => {
    expect(displayMoney(1e21, 'KWD')).toBe('1,000,000,000,000,000,000,000.000')
    expect(displayMoney(1e-7, 'KWD')).toBe('0.000')
    // An amount that rounds to zero never keeps a minus sign.
    expect(displayMoney(-1e-7, 'KWD')).toBe('0.000')
  })
})

describe('2.7b review round 2: a value that cannot be read keeps its behaviour', () => {
  it('displayMoney refuses NaN and the infinities', () => {
    expect(() => displayMoney(Number.NaN, 'KWD')).toThrow(TypeError)
    expect(() => displayMoney(Number.POSITIVE_INFINITY, 'KWD')).toThrow(TypeError)
    expect(() => displayMoney(Number.NEGATIVE_INFINITY, 'KWD')).toThrow(TypeError)
  })

  it('fCurrency reads NaN and the infinities as zero', () => {
    const fCurrency = fCurrencyOf()
    expect(fCurrency(Number.NaN)).toBe('KWD 0.000')
    expect(fCurrency(Number.POSITIVE_INFINITY)).toBe('KWD 0.000')
    expect(fCurrency(Number.NEGATIVE_INFINITY)).toBe('KWD 0.000')
  })

  it('the factory shows the placeholder for NaN and the infinities', () => {
    const formatting = createFormatting(CONTEXT)
    expect(formatting.formatMoney(Number.NaN)).toBe('-')
    expect(formatting.formatMoney(Number.POSITIVE_INFINITY)).toBe('-')
    expect(formatting.formatMoney(Number.NEGATIVE_INFINITY)).toBe('-')
  })
})

describe('2.7b review round 2: the locale cache of the money module is bounded', () => {
  const Original = Intl.NumberFormat
  let spy: jest.SpyInstance

  beforeEach(() => {
    spy = jest
      .spyOn(Intl, 'NumberFormat')
      .mockImplementation(
        ((locale?: string, options?: Intl.NumberFormatOptions) =>
          new Original(locale, options)) as unknown as typeof Intl.NumberFormat,
      )
  })

  afterEach(() => spy.mockRestore())

  it('drops the resources of an old tag once more than 32 tags are asked for', () => {
    // The tag is in the map before the cache is filled.
    const first = moneyLocaleOf('en-US')
    expect(moneyLocaleOf('en-US')).toBe(first)

    // More tags than the cache keeps: the map cannot hold them all.
    for (let index = 0; index < 40; index += 1) moneyLocaleOf(`en-US-x-pp${index}`)

    spy.mockClear()
    const again = moneyLocaleOf('en-US')

    // An unbounded map would still answer with the very same resources.
    expect(again).not.toBe(first)
    expect(spy.mock.calls.length).toBeGreaterThan(0)
  })
})

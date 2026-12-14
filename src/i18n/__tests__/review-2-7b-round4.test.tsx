/**
 * Station 2.7b, review round 4: the defects the next fix must remove.
 *
 * These tests fail on 74cdf63d:
 * - a float amount reaches the presentation as its shortest round-trip text, so
 *   the representation noise of a float product survives and the amount rounds
 *   down: 10.09 * 15 / 100 shows 1.513 while the server posts 1.514, and
 *   0.255 * 2.3 shows 0.586 instead of 0.587;
 * - the factory of the formatting layer refuses a number it cannot read
 *   exactly, so 0.1 + 0.2 shows the placeholder instead of KWD 0.300.
 *
 * The last block states the limits of the display rule this round established.
 * They are accepted for this station and are not defects: the rule drops what
 * no amount carries below the twelfth decimal, and the presentation rounds
 * once, so a product of large floats may read one fil under the decimal
 * product, and the float artifact 1.2344999999999997 is read as the amount it
 * means (1.2345) and rounds away from zero.
 *
 * The screen-math scanner of this round ("a screen computes money with the
 * money module") was removed with the revert of the fourteen screens: the
 * screens compute their amounts the way pospay/main computes them, and the
 * money of the screens moves to a later part of the station.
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

function fCurrencyOf(locale: 'en' | 'ar' = 'en'): (amount: number | string | null | undefined, decimals?: number) => string {
  const { result } = renderHook(() => useCurrency(), {
    wrapper: ({ children }) => <Providers locale={locale}>{children}</Providers>,
  })
  return result.current.fCurrency
}

/** The amount of a fifteen percent refund of 10.090, computed the way a screen computes it. */
const FLOAT_PERCENT = (10.09 * 15) / 100
/** The amount of 2.3 units at 0.255, computed the way a screen computes it. */
const FLOAT_PRODUCT = 0.255 * 2.3
/** A product of large floats: 10000.255 at 0.7, whose decimal product is 7000.1785. */
const LARGE_FLOAT_PRODUCT = 10000.255 * 0.7
/** An amount whose shortest text is a float artifact: 1.2344999999999997. */
const BOUNDARY_AMOUNT = 1.2344999999999997

describe('2.7b review round 4: a float amount reaches the presentation without its noise', () => {
  it('displayMoney shows the percentage the server posts', () => {
    // percentOf('10.090', 15, 'KWD') is 1.514: the half rounds away from zero.
    expect(displayMoney(FLOAT_PERCENT, 'KWD')).toBe('1.514')
  })

  it('fCurrency shows the percentage the server posts', () => {
    const text = fCurrencyOf()(FLOAT_PERCENT)
    expect(text).toContain('1.514')
    expect(text).not.toContain('1.513')
  })

  it('displayMoney shows the product the server posts', () => {
    // mulMoney('0.255', '2.3', 'KWD') is 0.587.
    expect(displayMoney(FLOAT_PRODUCT, 'KWD')).toBe('0.587')
  })

  it('fCurrency shows the product the server posts', () => {
    const text = fCurrencyOf()(FLOAT_PRODUCT)
    expect(text).toContain('0.587')
    expect(text).not.toContain('0.586')
  })

  it('displayMoney still rounds an amount below the half once, to 1.234', () => {
    expect(displayMoney(1.2344999, 'KWD')).toBe('1.234')
  })

  it('displayMoney keeps every digit of a wide amount', () => {
    expect(displayMoney(Number('9999999999999.998'), 'KWD')).toBe('9,999,999,999,999.998')
    expect(displayMoney(Number.MAX_SAFE_INTEGER, 'KWD')).toBe('9,007,199,254,740,991.000')
  })

  it.each([['en', 'KWD'], ['ar', 'د.ك']] as const)('fCurrency keeps every digit of a wide amount in %s', (locale, prefix) => {
    const fCurrency = fCurrencyOf(locale)
    expect(fCurrency(Number('9999999999999.998'))).toContain('9,999,999,999,999.998')
    expect(fCurrency(Number.MAX_SAFE_INTEGER)).toBe(`${prefix} 9,007,199,254,740,991.000`)
  })

  it('reads the exponent form of a number as the decimal it stands for', () => {
    expect(displayMoney(1e21, 'KWD')).toBe('1,000,000,000,000,000,000,000.000')
    expect(displayMoney(1e-7, 'KWD')).toBe('0.000')
    expect(displayMoney(-1e-7, 'KWD')).toBe('0.000')
  })

  it('keeps the behaviour of a value that cannot be read', () => {
    expect(() => displayMoney(Number.NaN, 'KWD')).toThrow(TypeError)
    expect(() => displayMoney(Number.POSITIVE_INFINITY, 'KWD')).toThrow(TypeError)
    expect(() => displayMoney(Number.NEGATIVE_INFINITY, 'KWD')).toThrow(TypeError)

    const fCurrency = fCurrencyOf()
    expect(fCurrency(Number.NaN)).toBe('KWD 0.000')
    expect(fCurrency(Number.POSITIVE_INFINITY)).toBe('KWD 0.000')
    expect(fCurrency(Number.NEGATIVE_INFINITY)).toBe('KWD 0.000')
  })
})

describe('2.7b review round 4: the factory reads a number the way the screen helpers do', () => {
  it('shows the amount of a float sum instead of the placeholder', () => {
    const formatting = createFormatting(CONTEXT)
    expect(formatting.formatMoney(0.1 + 0.2, { symbol: true })).toBe('KWD 0.300')
    expect(createFormatting({ ...CONTEXT, locale: 'ar' }).formatMoney(0.1 + 0.2, { symbol: true })).toBe('د.ك 0.300')
  })

  it('shows the amount of a float product', () => {
    const formatting = createFormatting(CONTEXT)
    expect(formatting.formatMoney(FLOAT_PERCENT)).toBe('KWD 1.514')
  })

  it('keeps the placeholder of a value it cannot read', () => {
    const formatting = createFormatting(CONTEXT)
    expect(formatting.formatMoney(Number.NaN)).toBe('-')
    expect(formatting.formatMoney(Number.POSITIVE_INFINITY)).toBe('-')
    expect(formatting.formatMoney(Number.NEGATIVE_INFINITY)).toBe('-')
  })
})

describe('2.7b review round 4: the documented limits of the display rule', () => {
  it('reads a product of large floats one fil under its decimal product', () => {
    // Documented limit, accepted for this station (owner card 2026-12-12).
    // The decimal product of 10000.255 and 0.7 is 7000.1785, which the money
    // module rounds away from zero to 7000.179. The float product is
    // 7000.178499999999: the noise sits in the seventh to the twelfth decimal,
    // which the rule keeps, because a wide amount may not lose a digit there.
    // The presentation rounds that amount once, to 7000.178: one fil under the
    // decimal product. A screen that needs the decimal product asks the money
    // module for it (mulMoney) instead of multiplying floats; the screen money
    // of this station moves to a later part.
    expect(String(LARGE_FLOAT_PRODUCT)).toBe('7000.178499999999')
    expect(displayMoney(LARGE_FLOAT_PRODUCT, 'KWD')).toBe('7,000.178')
  })

  it('reads the float artifact 1.2344999999999997 as the amount it means', () => {
    // Documented limit, accepted for this station (owner card 2026-12-12).
    // The shortest text of the float is 1.2344999999999997, which would round
    // to 1.234; the rule drops the noise below the twelfth decimal, so the
    // amount is read as 1.2345 — the half of the third decimal — and the
    // presentation rounds it away from zero, to 1.235 on both sides.
    expect(displayMoney(BOUNDARY_AMOUNT, 'KWD')).toBe('1.235')
    expect(displayMoney(-BOUNDARY_AMOUNT, 'KWD')).toBe('-1.235')
  })
})

describe('2.7b review round 5: a wide integer keeps its shortest text', () => {
  it('shows 1000000000000000100 KWD as written, not its binary value', () => {
    expect(displayMoney(1000000000000000100, 'KWD')).toBe('1,000,000,000,000,000,100.000')
  })
})

describe('2.7b GitHub bot P2: a short decimal keeps the value it was written as', () => {
  it('shows 10000.015 SAR as 10,000.02, not the binary 10000.014999999999', () => {
    expect(displayMoney(10000.015, 'SAR')).toContain('10,000.02')
  })
})

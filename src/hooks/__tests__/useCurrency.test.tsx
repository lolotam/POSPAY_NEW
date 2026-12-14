import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { formatMoney, roundMoney } from '@/lib/money'
import { useCurrency } from '../useCurrency'

// The money module is the real one; its formatter is wrapped, so a test can
// read the locale tag the hook hands to the presentation.
jest.mock('@/lib/money', () => {
  const actual: typeof import('@/lib/money') = jest.requireActual('@/lib/money')
  return { ...actual, formatMoney: jest.fn(actual.formatMoney) }
})

const formatMoneyMock = formatMoney as unknown as jest.Mock

const COMPANY = {
  tenantId: '33333333-3333-4333-8333-333333333333',
  tenantSlug: 'scale-guard-store',
  tenantName: 'Scale Guard Store',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/**
 * The company of a screen in Arabic and in English.
 *
 * The language of the screen travels with the shared context, so the hook
 * presents the amount in the language of the screen (station 2.7b).
 */
const ARABIC_COMPANY = { ...COMPANY, locale: 'ar' } as CompanyContext
const ENGLISH_COMPANY = { ...COMPANY, locale: 'en' } as CompanyContext

function wrapper({ children }: { children: ReactNode }) {
  return <CompanyContextProvider value={COMPANY}>{children}</CompanyContextProvider>
}

function wrapperOf(company: CompanyContext) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <CompanyContextProvider value={company}>{children}</CompanyContextProvider>
  }
}

describe('useCurrency', () => {
  it('exposes the tenant currency and its symbol', () => {
    const { result } = renderHook(() => useCurrency(), { wrapper })

    expect(result.current.currency).toBe('KWD')
    expect(result.current.currencySymbol).toBe('د.ك')
  })

  it('formats an amount with the currency decimals', () => {
    const { result } = renderHook(() => useCurrency(), { wrapper })

    expect(result.current.fCurrency(1500)).toBe('د.ك 1,500.000')
    expect(result.current.fCurrency('12.5')).toBe('د.ك 12.500')
    expect(result.current.fCurrency(null)).toBe('د.ك 0.000')
  })

  it('honours an explicit number of decimals', () => {
    const { result } = renderHook(() => useCurrency(), { wrapper })

    expect(result.current.fCurrency(1500, 0)).toBe('د.ك 1,500')
    expect(result.current.fCurrency(1500, 2)).toBe('د.ك 1,500.00')
  })

  it('keeps the third decimal of a KWD amount', () => {
    const { result } = renderHook(() => useCurrency(), { wrapper })

    expect(result.current.fCurrency('0.001')).toBe('د.ك 0.001')
    expect(result.current.fCurrency('1234.500')).toBe('د.ك 1,234.500')
    expect(result.current.fCurrency('1234.566')).toBe('د.ك 1,234.566')
  })

  it('writes the display policy of every currency at its own minor unit', () => {
    // The three-minor-digit currencies keep the third decimal.
    const kwd = renderHook(() => useCurrency(), { wrapper })
    expect(kwd.result.current.fCurrency('1234.566')).toBe('د.ك 1,234.566')

    // The two-minor-digit currencies round at their own minor unit.
    const sar = renderHook(() => useCurrency(), {
      wrapper: wrapperOf({ ...COMPANY, currency: 'SAR' } as CompanyContext),
    })
    expect(sar.result.current.fCurrency('1234.566')).toBe('﷼ 1,234.57')

    const aed = renderHook(() => useCurrency(), {
      wrapper: wrapperOf({ ...COMPANY, currency: 'AED' } as CompanyContext),
    })
    expect(aed.result.current.fCurrency('1234.566')).toBe('د.إ 1,234.57')

    const qar = renderHook(() => useCurrency(), {
      wrapper: wrapperOf({ ...COMPANY, currency: 'QAR' } as CompanyContext),
    })
    expect(qar.result.current.fCurrency('1234.566')).toBe('ر.ق 1,234.57')
  })

  it('rounds half away from zero at the decimals of the currency', () => {
    const { result } = renderHook(() => useCurrency(), {
      wrapper: wrapperOf({ ...COMPANY, currency: 'SAR' } as CompanyContext),
    })

    // Below the half.
    expect(result.current.fCurrency('1234.564')).toBe('﷼ 1,234.56')
    // The half itself, away from zero.
    expect(result.current.fCurrency('1234.565')).toBe('﷼ 1,234.57')
    // Above the half.
    expect(result.current.fCurrency('1234.566')).toBe('﷼ 1,234.57')
    // A negative amount keeps its sign and rounds away from zero.
    expect(result.current.fCurrency('-1234.565')).toBe('﷼ -1,234.57')
  })

  it('localizes the amount prefix and the standalone symbol', () => {
    const arabic = renderHook(() => useCurrency(), { wrapper: wrapperOf(ARABIC_COMPANY) })
    const english = renderHook(() => useCurrency(), { wrapper: wrapperOf(ENGLISH_COMPANY) })

    expect(arabic.result.current.fCurrency('1234.500')).toBe('د.ك 1,234.500')
    expect(english.result.current.fCurrency('1234.500')).toBe('KWD 1,234.500')
    expect(arabic.result.current.currencySymbol).toBe('د.ك')
    expect(english.result.current.currencySymbol).toBe('KWD')
    expect(english.result.current.fCurrency('abc')).toBe('KWD 0.000')
    expect(arabic.result.current.currency).toBe(english.result.current.currency)
  })

  it('uses the locale tag of the screen after the language switches', () => {
    let company = ARABIC_COMPANY
    function SwitchingWrapper({ children }: { children: ReactNode }) {
      return <CompanyContextProvider value={company}>{children}</CompanyContextProvider>
    }

    const { result, rerender } = renderHook(() => useCurrency(), { wrapper: SwitchingWrapper })

    expect(result.current.fCurrency('1234.500')).toBe('د.ك 1,234.500')
    expect(formatMoneyMock).toHaveBeenLastCalledWith(
      '1234.500',
      'KWD',
      expect.objectContaining({ locale: 'ar-KW-u-nu-latn' }),
    )

    // The same hook instance, after the language of the screen changed.
    company = ENGLISH_COMPANY
    rerender()

    expect(result.current.fCurrency('1234.500')).toBe('KWD 1,234.500')
    expect(formatMoneyMock).toHaveBeenLastCalledWith(
      '1234.500',
      'KWD',
      expect.objectContaining({ locale: 'en-US' }),
    )
  })

  it('does not change the amount it is given', () => {
    const { result } = renderHook(() => useCurrency(), { wrapper })

    const source = '1234.566'
    result.current.fCurrency(source)

    // The source and the financial rounding of the money module are untouched.
    expect(source).toBe('1234.566')
    expect(roundMoney(source, 'KWD')).toBe('1234.566')
    expect(roundMoney('1234.566', 'SAR')).toBe('1234.57')
  })

  it('reads an amount it cannot use as zero', () => {
    const { result } = renderHook(() => useCurrency(), { wrapper })

    expect(result.current.fCurrency('abc')).toBe('د.ك 0.000')
  })
})

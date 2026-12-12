/**
 * Station 2.7b, Codex review round 1: the defects the next fix must remove.
 *
 * These tests are written before the fix and fail on 173037e7:
 * - a float amount is rounded twice (toFixed(6), then the currency), so
 *   1.2344999 KWD shows 1.235 instead of 1.234;
 * - the factory shows an empty money string as 0.000 instead of "-";
 * - a screen of a hundred rows builds a hundred times the number formatters of
 *   one row when every row reads the formatting through the hook.
 */
import { render, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { IntlTestProvider } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
import { useFormatting } from '@/hooks/useFormatting'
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

function Providers({ children }: { children: ReactNode }) {
  return (
    <IntlTestProvider>
      <CompanyContextProvider value={COMPANY}>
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

describe('2.7b review round 1: money is rounded once at display', () => {
  it('displayMoney rounds 1.2344999 KWD once, to 1.234', () => {
    expect(displayMoney(1.2344999, 'KWD')).toBe('1.234')
  })

  it('fCurrency rounds 1.2344999 KWD once, to 1.234', () => {
    const { result } = renderHook(() => useCurrency(), { wrapper: Providers })
    const text = result.current.fCurrency(1.2344999)
    expect(text).toContain('1.234')
    expect(text).not.toContain('1.235')
  })
})

describe('2.7b review round 1: an empty money value is absent, not zero', () => {
  it('the factory shows "-" for an empty string, like for null', () => {
    const formatting = createFormatting(CONTEXT)
    expect(formatting.formatMoney(null as unknown as string)).toBe('-')
    expect(formatting.formatMoney('')).toBe('-')
  })
})

describe('2.7b review round 1: the hook reuses number formatters across rows', () => {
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

  function Row({ amount }: { amount: string }) {
    const formatting = useFormatting()
    return <span>{formatting.formatMoney(amount)}</span>
  }

  function constructionsFor(count: number): number {
    spy.mockClear()
    const { unmount } = render(
      <Providers>
        {Array.from({ length: count }, (_, index) => (
          <Row key={index} amount="1234.500" />
        ))}
      </Providers>,
    )
    const made = spy.mock.calls.length
    unmount()
    return made
  }

  it('builds the same number formatters for one row and for a hundred rows', () => {
    // Warm the module-level caches the first render may fill.
    constructionsFor(1)
    const one = constructionsFor(1)
    const many = constructionsFor(100)
    expect(many).toBe(one)
  })
})

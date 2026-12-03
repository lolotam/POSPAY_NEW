import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { useCurrency } from '../useCurrency'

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

function wrapper({ children }: { children: ReactNode }) {
  return <CompanyContextProvider value={COMPANY}>{children}</CompanyContextProvider>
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
})

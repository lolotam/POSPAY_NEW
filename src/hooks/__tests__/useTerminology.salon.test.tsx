import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { getTerms } from '@/lib/terminology'
import { useTerminology } from '@/hooks/useTerminology'

const base: CompanyContext = {
  tenantId: 't', tenantSlug: 's', tenantName: 'n', businessType: 'salon', role: 'owner',
  isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h',
}

function wrap(value: CompanyContext) {
  return function CompanyWrapper({ children }: { children: ReactNode }) {
    return <CompanyContextProvider value={value}>{children}</CompanyContextProvider>
  }
}

describe('useTerminology', () => {
  it('returns the translated terms the layout put in the company context', () => {
    const terms = { ...getTerms('salon'), currentSale: 'الزيارة الحالية' }
    const { result } = renderHook(() => useTerminology(), { wrapper: wrap({ ...base, terms }) })
    expect(result.current.currentSale).toBe('الزيارة الحالية')
  })

  it('falls back to the English map when the context has no translated terms', () => {
    const { result } = renderHook(() => useTerminology(), { wrapper: wrap({ ...base, businessType: 'retail' }) })
    expect(result.current).toEqual(getTerms('retail'))
  })
})

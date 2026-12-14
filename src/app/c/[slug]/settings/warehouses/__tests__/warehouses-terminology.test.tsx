import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'

/**
 * The words of the warehouses screen (2.7-gap item 2).
 *
 * The screen belongs to the module of the stock, and the module keeps the
 * word of the business type: the stock of a restaurant is its pantry, the
 * stock of a shop is its stock. The word of the module is read in the
 * language of the screen.
 */

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (fetchFn: () => void | Promise<void>) => {
    const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react')
    const ref = useRef(fetchFn)
    ref.current = fetchFn
    useEffect(() => {
      void ref.current()
    }, [])
  },
}))

import WarehousesPage from '../page'

const BASE_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

describe('the warehouses screen (2.7-gap item 2)', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => [],
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it.each([
    ['en', 'retail', 'Stock'],
    ['en', 'restaurant', 'Pantry'],
    ['ar', 'retail', 'المخزون'],
    ['ar', 'restaurant', 'المؤونة'],
  ] as const)('names the stock module of a %s %s company "%s"', async (locale, businessType, module) => {
    renderWithIntl(
      <CompanyContextProvider value={{ ...BASE_COMPANY, businessType }}>
        <WarehousesPage />
      </CompanyContextProvider>,
      { locale },
    )

    expect(await screen.findByRole('link', { name: module })).toBeInTheDocument()
  })
})

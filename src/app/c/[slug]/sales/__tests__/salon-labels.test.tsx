/**
 * QA-023: the words of the salon are the same words in the menu and in the
 * page.
 *
 * The menu of the selling module says "the visits", and the page of the sales
 * said "the sales": the same screen used two words for the same thing. The
 * terms of the salon travel with the company context (settings.salonTerms),
 * and the page reads them.
 */

import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import arSettings from '../../../../../../messages/ar/settings.json'
import SalesPage from '../page'

// DeliveryQuote imports usePermission, whose role helpers import next/server,
// which the jsdom runtime has no Request for.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), refresh: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop' }),
}))

// The page reads its rows through the pagination hook and the realtime hook.
jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [],
    pagination: { page: 1, pageSize: 25, total: 0, totalPages: 0 },
    loading: false,
    error: null,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    setAdditionalParams: jest.fn(),
    refresh: jest.fn(),
    isRealtime: false,
    isConnected: false,
  }),
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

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

function renderInCompany(company: CompanyContext) {
  return renderWithIntl(
    <CompanyContextProvider value={company}>
      <SalesPage />
    </CompanyContextProvider>,
    { locale: 'ar' },
  )
}

describe('the page of the sales of a salon', () => {
  it('names the visit with the word of the menu', async () => {
    renderInCompany({
      ...BASE_COMPANY,
      businessType: 'salon',
      terms: arSettings.salonTerms,
    })

    const heading = await screen.findByRole('heading', { level: 1 })
    expect(heading.textContent).toBe(arSettings.salonTerms.sale)
    expect(screen.queryByText('المبيعات')).toBeNull()
  })

  it('keeps the words of a retail company', async () => {
    renderInCompany(BASE_COMPANY)

    const heading = await screen.findByRole('heading', { level: 1 })
    expect(heading.textContent).toBe('عملية بيع')
  })
})

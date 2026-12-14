/**
 * QA-023: the words of the salon are the same words in the menu and in the
 * page.
 *
 * The menu of the selling module says "the clients" and "the visits", and the
 * pages of the clients and of the sales said "the customer" and "the sales":
 * the same screen used two words for the same thing. The terms of the salon
 * travel with the company context (settings.salonTerms), and the pages read
 * them.
 */

import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import arSettings from '../../../../../../messages/ar/settings.json'
import CustomersPage from '../page'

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

// The import and the export of the page are not the subject of this test.
jest.mock('@/components/import-export/ImportWizard', () => ({
  ImportWizard: () => null,
}))
jest.mock('@/components/import-export/ExportDialog', () => ({
  ExportDialog: () => null,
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
      <CustomersPage />
    </CompanyContextProvider>,
    { locale: 'ar' },
  )
}

describe('the page of the clients of a salon', () => {
  it('names the client with the word of the menu', async () => {
    renderInCompany({
      ...BASE_COMPANY,
      businessType: 'salon',
      terms: arSettings.salonTerms,
    })

    // The menu says "the clients" and the page says the same word.
    const heading = await screen.findByRole('heading', { level: 1 })
    expect(heading.textContent).toBe(arSettings.salonTerms.customer)
    expect(screen.queryByText('العميل')).toBeNull()
  })

  it('names the new client with the word of the salon', async () => {
    renderInCompany({
      ...BASE_COMPANY,
      businessType: 'salon',
      terms: arSettings.salonTerms,
    })

    expect(
      (await screen.findAllByText(arSettings.salonTerms.newCustomer)).length,
    ).toBeGreaterThan(0)
    expect(screen.queryByText('عميل جديد')).toBeNull()
  })

  it('keeps the words of a retail company', async () => {
    renderInCompany(BASE_COMPANY)

    const heading = await screen.findByRole('heading', { level: 1 })
    expect(heading.textContent).toBe('العميل')
    expect((await screen.findAllByText('عميل جديد')).length).toBeGreaterThan(0)
  })
})

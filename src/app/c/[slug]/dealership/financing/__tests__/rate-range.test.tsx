import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import FinancingOptionsPage from '../page'

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'dealership',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [
      {
        id: 'f1',
        lenderName: 'Gulf Bank',
        contactInfo: null,
        loanType: 'new_vehicle',
        minAmount: '1000.000',
        maxAmount: '20000.000',
        minTermMonths: 12,
        maxTermMonths: 84,
        // the names the route returns (the database columns)
        interestRateMin: '4.50',
        interestRateMax: '9.00',
        isActive: true,
        notes: null,
        createdAt: '2026-12-01T00:00:00Z',
      },
    ],
    pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
    loading: false,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    refresh: jest.fn(),
  }),
}))
jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD', symbol: 'KWD' }) }))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

describe('Financing options list rate range', () => {
  it('shows the minimum and the maximum rate the route returns', () => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <FinancingOptionsPage />
      </CompanyContextProvider>,
    )
    expect(screen.getByText('4.5% - 9.0%')).toBeInTheDocument()
  })
})

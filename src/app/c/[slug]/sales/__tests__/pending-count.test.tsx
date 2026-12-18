/**
 * The pending count of the list of the sales is the total of the very query
 * the list runs when its pending filter is on: the same endpoint, the same
 * status, the same search and the same tenant and branch scope of the person.
 * Counting the rows of the current page is wrong as soon as the list has a
 * second page.
 */
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'

const usePaginatedData = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
}))

jest.mock('@/hooks', () => ({
  usePaginatedData: (options: unknown) => usePaginatedData(options),
}))

jest.mock('@/hooks/useExport', () => ({
  useExport: () => ({ showExportDialog: false, openExport: jest.fn(), closeExport: jest.fn() }),
}))

jest.mock('@/components/pos', () => ({ SalesDashboard: () => null }))
jest.mock('@/components/pos/BillSplitPanel', () => ({ BillSplitPanel: () => null }))
jest.mock('@/components/import-export/ExportDialog', () => ({ ExportDialog: () => null }))
jest.mock('@/components/modals', () => ({ CancellationReasonModal: () => null }))
jest.mock('@/components/layout/ListPageLayout', () => ({
  ListPageLayout: ({
    filterContent,
    children,
  }: {
    filterContent?: React.ReactNode
    children?: React.ReactNode
  }) => (
    <div>
      {filterContent}
      {children}
    </div>
  ),
}))

import SalesPage from '../page'

const KWD_COMPANY: CompanyContext = {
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

interface HookOptions {
  endpoint?: string
  additionalParams?: Record<string, string>
  defaultPageSize?: number
}

const listSetSearch = jest.fn()
const pendingSetSearch = jest.fn()
const calls: HookOptions[] = []

/** The answer of the list: no row on this page, two sales in the scope. */
const LIST_TOTAL = 2
/** The answer of the pending query of the same scope. */
let pendingTotal = 42

function answer(total: number, pageSize: number, setSearch: jest.Mock) {
  return {
    data: [],
    pagination: { page: 1, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    loading: false,
    error: null,
    search: '',
    setSearch,
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    setAdditionalParams: jest.fn(),
    refresh: jest.fn(),
    isRealtime: false,
  }
}

beforeEach(() => {
  calls.length = 0
  listSetSearch.mockClear()
  pendingSetSearch.mockClear()
  pendingTotal = 42
  usePaginatedData.mockImplementation((options: HookOptions) => {
    calls.push(options)
    if (options.additionalParams?.status === 'pending') {
      return answer(pendingTotal, options.defaultPageSize ?? 25, pendingSetSearch)
    }
    return answer(LIST_TOTAL, 25, listSetSearch)
  })
})

function renderSalesPage() {
  return renderWithIntl(
    <CompanyContextProvider value={KWD_COMPANY}>
      <SalesPage />
    </CompanyContextProvider>,
  )
}

describe('the pending count of the list of the sales', () => {
  it('is the total of the query of the pending filter, not the rows of the page', async () => {
    renderSalesPage()

    // The list answered two sales and no row on this page; the pending query
    // of the same scope answered forty-two.
    expect(await screen.findByRole('option', { name: 'Pending (42)' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Pending (2)' })).toBeNull()
    expect(screen.queryByRole('option', { name: 'Pending' })).toBeNull()
  })

  it('asks the endpoint of the list for the pending status and reads its total', () => {
    renderSalesPage()

    expect(calls).toContainEqual(
      expect.objectContaining({
        endpoint: '/api/sales',
        additionalParams: { status: 'pending' },
        defaultPageSize: 1,
      }),
    )
  })

  it('hands the search of the list to the pending query', async () => {
    renderSalesPage()

    expect(await screen.findByRole('option', { name: 'Pending (42)' })).toBeInTheDocument()
    expect(pendingSetSearch).toHaveBeenCalledWith('')
  })

  it('shows no count when the pending query answers nothing', async () => {
    pendingTotal = 0
    renderSalesPage()

    expect(await screen.findByRole('option', { name: 'Pending' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Pending \(/ })).toBeNull()
  })
})

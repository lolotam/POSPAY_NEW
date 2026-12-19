/**
 * Station 1.9c.ii, Part B (R-B9): the two windows that collect a payment on
 * the list of the sales.
 *
 * The server answers a scoped person the money of their own branches and a
 * flag that says the figures are partial. The window has to label the figure
 * it shows, so the person never reads the money of their branches as the
 * money of the company.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import DashboardSalesPage from '../page'
import CompanySalesPage from '@/app/c/[slug]/sales/page'

// The permission hooks of the screen read the session of next-auth, which
// ships ESM: the session of a test is always empty.
jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

// The permission helpers of the roles module import the server runtime, which
// jsdom does not provide; the screen itself never calls it.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn(), back: jest.fn() }),
  usePathname: () => '/sales',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}))

// The list of the screen comes from the hook of the paginated data; the test
// reads one pending sale and nothing else.
jest.mock('@/hooks/usePaginatedData', () => ({
  usePaginatedData: () => ({
    data: [
      {
        id: 'sale-1',
        invoiceNo: 'INV-1',
        subtotal: '100.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        total: '100.000',
        paidAmount: '40.000',
        paymentMethod: 'cash',
        status: 'pending',
        createdAt: '2026-12-10T10:00:00.000Z',
        customer: { id: 'customer-1', name: 'Customer', balance: '0.000' },
        user: { fullName: 'Cashier' },
        items: [
          {
            id: 'item-row-1',
            quantity: '1',
            unitPrice: '100.000',
            total: '100.000',
            item: { name: 'Item' },
            itemName: 'Item',
          },
        ],
        isReturn: false,
      },
    ],
    pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    loading: false,
    error: null,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    setAdditionalParams: jest.fn(),
    refresh: jest.fn(),
    isRealtime: false,
  }),
}))

// The dashboard of the company screen is not what this test reads.
jest.mock('@/components/pos', () => ({
  SalesDashboard: () => null,
}))

// jsdom lacks the APIs the components of the screen use.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'manager',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** The answer of the payments route to a person scoped to some branches. */
const SCOPED_PAYMENTS = {
  payments: [],
  paymentEntries: [],
  journalEntryAllocations: [],
  totalPaid: '50',
  balanceDue: '20',
  scope: { mode: 'scoped', partial: true },
}

/** The answer of the payments route to a company person. */
const COMPANY_PAYMENTS = {
  payments: [],
  paymentEntries: [],
  journalEntryAllocations: [],
  totalPaid: '50',
  balanceDue: '20',
}

const fetchMock = jest.fn()

function answer(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as unknown as Response
}

function mockFetch(paymentsAnswer: unknown) {
  fetchMock.mockImplementation(async (input: unknown) => {
    const url = typeof input === 'string' ? input : String(input)
    if (url.startsWith('/api/sales/sale-1/payments')) return answer(paymentsAnswer)
    if (url.startsWith('/api/customers/')) return answer({ balance: '0.000' })
    return answer([])
  })
  global.fetch = fetchMock as unknown as typeof fetch
}

async function openWindow(page: React.ReactElement) {
  renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      {page}
    </CompanyContextProvider>,
  )
  const button = await screen.findByRole('button', { name: /add payment/i })
  fireEvent.click(button)
}

beforeEach(() => {
  fetchMock.mockReset()
})

describe('Station 1.9c.ii: the window that collects a payment', () => {
  it('rounds the dashboard cash balance after credit to the selected KWD step', async () => {
    mockFetch(COMPANY_PAYMENTS)
    fetchMock.mockResolvedValueOnce(answer(COMPANY_PAYMENTS)).mockResolvedValueOnce(answer({ balance: '7.000' }))
    await openWindow(<DashboardSalesPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Use Credit' }))
    const cash = screen.getByDisplayValue('13')
    fireEvent.click(screen.getByRole('button', { name: 'Round to 5 KWD' }))
    expect(cash).toHaveValue(15)
  })

  it('labels the figure of a scoped person on the dashboard screen', async () => {
    mockFetch(SCOPED_PAYMENTS)
    await openWindow(<DashboardSalesPage />)

    expect(await screen.findByText('Paid in your branches:')).toBeInTheDocument()
    expect(screen.queryByText('Paid:')).toBeNull()
  })

  it('shows a company person the label of today on the dashboard screen', async () => {
    mockFetch(COMPANY_PAYMENTS)
    await openWindow(<DashboardSalesPage />)

    await waitFor(() => {
      expect(screen.getByText('Paid:')).toBeInTheDocument()
    })
    expect(screen.queryByText('Paid in your branches:')).toBeNull()
  })

  it('labels the figure of a scoped person on the company screen', async () => {
    mockFetch(SCOPED_PAYMENTS)
    await openWindow(<CompanySalesPage />)

    expect(await screen.findByText('Paid in your branches:')).toBeInTheDocument()
    expect(screen.queryByText('Paid:')).toBeNull()
  })

  it('shows a company person the label of today on the company screen', async () => {
    mockFetch(COMPANY_PAYMENTS)
    await openWindow(<CompanySalesPage />)

    await waitFor(() => {
      expect(screen.getByText('Paid:')).toBeInTheDocument()
    })
    expect(screen.queryByText('Paid in your branches:')).toBeNull()
  })
})

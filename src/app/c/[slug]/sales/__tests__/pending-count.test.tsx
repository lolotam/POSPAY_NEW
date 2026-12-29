/**
 * The pending count of the list of the sales is the total of the very query
 * the list runs when its pending filter is on: the same endpoint, the same
 * status, the same search and the same tenant and branch scope of the person.
 * Counting the rows of the current page is wrong as soon as the list has a
 * second page.
 *
 * The count is also never stale: collecting a pending invoice, voiding one and
 * the refresh button read the pending query again (fix round 1, P2-2), and
 * when the pending filter is on the list itself is that query, so no second
 * request is sent for it.
 */
import { useState } from 'react'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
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
// The dialog of the reason of a void: the page asks for it and the test
// confirms it, so the void really runs.
jest.mock('@/components/modals', () => ({
  CancellationReasonModal: ({
    isOpen,
    onConfirm,
  }: {
    isOpen: boolean
    onConfirm: (reason: string) => void
  }) => (isOpen ? <button onClick={() => onConfirm('a mistake')}>confirm-void</button> : null),
}))
// The layout of the list is the one that owns the search field and the refresh
// button: the mock keeps them, so the page really is asked to search and to
// refresh (a mock that dropped them would pass on a page that syncs nothing).
jest.mock('@/components/layout/ListPageLayout', () => ({
  ListPageLayout: ({
    filterContent,
    children,
    search,
    setSearch,
    onRefresh,
  }: {
    filterContent?: React.ReactNode
    children?: React.ReactNode
    search?: string
    setSearch?: (value: string) => void
    onRefresh?: () => void
  }) => (
    <div>
      <input aria-label="search" value={search ?? ''} onChange={(event) => setSearch?.(event.target.value)} />
      <button onClick={() => onRefresh?.()}>refresh</button>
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
  enabled?: boolean
}

const listSetSearch = jest.fn()
const pendingSetSearch = jest.fn()
const listRefresh = jest.fn()
const pendingRefresh = jest.fn()
const calls: HookOptions[] = []

/** The answer of the list: no row on this page, two sales in the scope. */
const LIST_TOTAL = 2
/** The answer of the pending query of the same scope. */
let pendingTotal = 42

/** A pending invoice with a balance the cashier may collect or void. */
const SALE = {
  id: 'sale-1',
  invoiceNo: 'INV-1',
  subtotal: '5.000',
  discountAmount: '0.000',
  taxAmount: '0.000',
  total: '5.000',
  balanceDue: '5.000',
  paymentMethod: 'cash',
  status: 'pending',
  createdAt: '2026-01-01T08:00:00Z',
  customer: null,
  user: { fullName: 'Cashier' },
  items: [],
}

/** The rows of the list. */
let listRows: unknown[] = []

const originalFetch = global.fetch
const originalSupports = Object.getOwnPropertyDescriptor(CSS, 'supports')

beforeAll(() => {
  // The real modal checks CSS support when locking scroll; jsdom omits it.
  if (typeof CSS.supports !== 'function') {
    Object.defineProperty(CSS, 'supports', { configurable: true, value: () => false })
  }
})

afterAll(() => {
  if (originalSupports) {
    Object.defineProperty(CSS, 'supports', originalSupports)
  } else {
    Reflect.deleteProperty(CSS, 'supports')
  }
})

/** The reads and the writes of the payment and of the void of an invoice. */
function mockSaleFetch(): void {
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    const method = (init?.method || 'GET').toUpperCase()
    if (url.endsWith('/payments')) {
      if (method === 'POST') return { ok: true, status: 200, json: async () => ({}) } as Response
      return {
        ok: true,
        status: 200,
        json: async () => ({ payments: [], totalPaid: '0.000', balanceDue: '5.000' }),
      } as Response
    }
    if (method === 'PUT') return { ok: true, status: 200, json: async () => ({}) } as Response
    return { ok: true, status: 200, json: async () => ({}) } as Response
  }) as unknown as typeof fetch
}

afterEach(() => {
  global.fetch = originalFetch
})

beforeEach(() => {
  calls.length = 0
  listSetSearch.mockClear()
  pendingSetSearch.mockClear()
  listRefresh.mockClear()
  pendingRefresh.mockReset()
  pendingTotal = 42
  listRows = []
  // The mock keeps the search of each query as a state, the way the hook does:
  // the page hands the search of the list to the pending query.
  usePaginatedData.mockImplementation((options: HookOptions) => {
    calls.push(options)
    // The query of the count is the one that asks for a single row; the list
    // itself carries the pending status too once that filter is on.
    const isPending = options.defaultPageSize === 1
    const [search, setSearchState] = useState('')
    const total = isPending ? pendingTotal : LIST_TOTAL
    const pageSize = options.defaultPageSize ?? 25
    return {
      data: isPending ? [] : listRows,
      pagination: { page: 1, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      loading: false,
      error: null,
      search,
      setSearch: (value: string) => {
        ;(isPending ? pendingSetSearch : listSetSearch)(value)
        setSearchState(value)
      },
      setPage: jest.fn(),
      setPageSize: jest.fn(),
      setAdditionalParams: jest.fn(),
      refresh: isPending ? pendingRefresh : listRefresh,
      isRealtime: false,
    }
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
    expect(pendingSetSearch).toHaveBeenLastCalledWith('')

    // A search typed by the person reaches the pending query: a page that
    // handed it a constant would count the pending invoices of every search.
    fireEvent.change(screen.getByLabelText('search'), { target: { value: 'INV-104' } })
    expect(pendingSetSearch).toHaveBeenLastCalledWith('INV-104')
  })

  it('reads the count again when the list is refreshed by hand', async () => {
    renderSalesPage()

    expect(await screen.findByRole('option', { name: 'Pending (42)' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'refresh' }))

    expect(listRefresh).toHaveBeenCalledTimes(1)
    // A pending invoice that was collected elsewhere leaves the count: the
    // pending query is read again with the list.
    expect(pendingRefresh).toHaveBeenCalledTimes(1)
  })

  it('is the total of the list itself when the pending filter is on, and asks for no second query', async () => {
    renderSalesPage()

    expect(await screen.findByRole('option', { name: 'Pending (42)' })).toBeInTheDocument()
    // The filter of the status is the select that carries the pending option
    // (the pagination of the list carries a select of its own).
    const statusFilter = (await screen.findByRole('option', { name: 'Pending (42)' })).closest('select')!
    fireEvent.change(statusFilter, { target: { value: 'pending' } })

    // The list runs the pending query now: its own total is the count.
    expect(await screen.findByRole('option', { name: 'Pending (2)' })).toBeInTheDocument()
    const pendingCalls = calls.filter((call) => call.defaultPageSize === 1)
    expect(pendingCalls.at(-1)).toMatchObject({ enabled: false })
  })

  it('shows no count when the pending query answers nothing', async () => {
    pendingTotal = 0
    renderSalesPage()

    expect(await screen.findByRole('option', { name: 'Pending' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Pending \(/ })).toBeNull()
  })

  it('reads the count again when a pending invoice is collected', async () => {
    listRows = [SALE]
    mockSaleFetch()
    pendingRefresh.mockImplementationOnce(() => { pendingTotal = 41 })
    renderSalesPage()
    expect(await screen.findByRole('option', { name: 'Pending (42)' })).toBeInTheDocument()

    fireEvent.click(await screen.findByRole('button', { name: 'Add payment to sale INV-1' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Payment' })
    await waitFor(() => {
      expect(dialog).not.toHaveAttribute('data-starting-style')
      expect(dialog.contains(document.activeElement)).toBe(true)
    })
    fireEvent.click(within(dialog).getByRole('button', { name: /Add Payment - / }))

    await waitFor(() => expect(listRefresh).toHaveBeenCalled())
    // The invoice left the pending list: the count of the filter is read
    // again, or it keeps the number it had before the payment.
    expect(pendingRefresh).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('option', { name: 'Pending (41)' })).toBeInTheDocument()
  })

  it('reads the count again when an invoice is voided', async () => {
    listRows = [SALE]
    mockSaleFetch()
    renderSalesPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Void sale INV-1' }))
    fireEvent.click(await screen.findByRole('button', { name: 'confirm-void' }))

    await waitFor(() => expect(listRefresh).toHaveBeenCalled())
    expect(pendingRefresh).toHaveBeenCalledTimes(1)
  })
})

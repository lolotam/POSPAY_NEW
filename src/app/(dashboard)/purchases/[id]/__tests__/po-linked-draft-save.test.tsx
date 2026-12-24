import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import PurchaseDetailPage from '@/app/(dashboard)/purchases/[id]/page'

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { id: 'user-1', accountId: null, role: 'owner' } },
    status: 'authenticated',
  }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    prefetch: jest.fn(),
    back: jest.fn(),
    refresh: jest.fn(),
  }),
  usePathname: () => '/c/test-shop/purchases/purchase-1',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: 'purchase-1' }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (callback: () => unknown) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react')
    useEffect(() => {
      void callback()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return {
      isRealtime: false,
      isConnected: false,
      refresh: jest.fn(),
      refreshAll: jest.fn(),
    }
  },
  useRealtimeDataMultiple: () => {},
  useRealtimeDataDocument: () => {},
}))

jest.mock('@/hooks/useSmartWarnings', () => ({
  useSmartWarnings: () => ({
    warnings: [],
    loading: false,
    checkWarnings: jest.fn(async () => []),
    clearWarnings: jest.fn(),
  }),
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
  timeFormat: '24h',
  timezone: 'Asia/Kuwait',
}

const PO_LINKED_DRAFT = {
  id: 'purchase-1',
  purchaseNo: 'PI-2026-0001',
  purchaseOrderId: 'po-1',
  purchaseOrderNo: 'PO-2026-0001',
  supplierId: 'supplier-1',
  supplierName: 'Al Rawabi',
  warehouseId: 'warehouse-1',
  warehouseName: 'Main Warehouse',
  costCenterId: null,
  supplierInvoiceNo: 'INV-1',
  supplierBillDate: '2026-01-03',
  paymentTerm: 'cash',
  subtotal: '12.000',
  taxAmount: '0.000',
  total: '12.000',
  paidAmount: '0.000',
  status: 'draft' as const,
  notes: null,
  isReturn: false,
  createdBy: 'user-1',
  createdByName: 'Dana Root',
  cancellationReason: null,
  cancelledAt: null,
  createdAt: '2026-01-01T21:05:00.000Z',
  updatedAt: '2026-01-01T21:05:00.000Z',
  items: [
    {
      id: 'item-row-1',
      itemId: 'item-1',
      itemName: 'Widget',
      itemSku: 'WDG-001',
      itemBarcode: null,
      itemOemPartNumber: null,
      itemPluCode: null,
      quantity: '2.000',
      unitPrice: '6.000',
      tax: '0.000',
      total: '12.000',
      purchaseReceiptItemId: 'pri-1',
      purchaseOrderItemId: 'poi-1',
      baseQuantity: '48.000',
      conversionFactor: '24.000000000',
      unitCode: 'carton',
    },
  ],
  payments: [],
}

function answer(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response
}

function urlOf(input: RequestInfo | URL): string {
  return typeof input === 'string' ? input : input.toString()
}

describe('PurchaseDetailPage PO-linked draft save', () => {
  const originalFetch = global.fetch
  let fetchMock: jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

  beforeAll(() => {
    Element.prototype.getAnimations = (() => []) as unknown as typeof Element.prototype.getAnimations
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
  })

  beforeEach(() => {
    fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input)
        const method = init?.method ?? 'GET'
        if (method === 'PUT' && url === '/api/purchases/purchase-1/items/item-row-1') {
          return answer({
            ...PO_LINKED_DRAFT.items[0],
            quantity: '1.000',
            baseQuantity: '24.000',
            total: '6.000',
            success: true,
          })
        }
        if (method === 'PUT' && url === '/api/purchases/purchase-1') {
          return answer(PO_LINKED_DRAFT)
        }
        if (url.startsWith('/api/purchases/purchase-1/payments')) {
          return answer({ payments: [], paymentEntries: [], journalEntryAllocations: [] })
        }
        if (url.startsWith('/api/purchases/purchase-1/attachments')) {
          return answer([])
        }
        if (url === '/api/purchases/purchase-1') {
          return answer(PO_LINKED_DRAFT)
        }
        if (url === '/api/accounting/cost-centers?all=true') {
          return answer([])
        }
        return answer([])
      },
    )
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    cleanup()
    jest.clearAllMocks()
    global.fetch = originalFetch
  })

  function renderPage() {
    return renderWithIntl(
      <CompanyContextProvider value={BASE_COMPANY}>
        <PurchaseDetailPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )
  }

  it('skips item PUT calls on header-only save and keeps PO-linked line unit and structure read-only', async () => {
    renderPage()

    const invoiceInput = await screen.findByDisplayValue('INV-1')
    const itemName = await screen.findByText(/Widget/)
    const itemRow = itemName.closest('tr')
    expect(itemRow).not.toBeNull()

    expect(within(itemRow!).getByText('carton')).toBeInTheDocument()
    expect(within(itemRow!).queryAllByRole('spinbutton')).toHaveLength(1)
    expect(within(itemRow!).queryByDisplayValue('6')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add Row' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove item row' })).not.toBeInTheDocument()

    fireEvent.change(invoiceInput, { target: { value: 'INV-2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument()
    })

    const headerPuts = fetchMock.mock.calls.filter(
      ([input, init]) => (init?.method ?? 'GET') === 'PUT' && urlOf(input) === '/api/purchases/purchase-1',
    )
    expect(headerPuts).toHaveLength(1)

    const itemCalls = fetchMock.mock.calls.filter(([input]) =>
      urlOf(input).startsWith('/api/purchases/purchase-1/items/'),
    )
    expect(itemCalls).toHaveLength(0)
  })

  it('sends claimEdit payload without tax or unitPrice when editing quantity on a PO-linked draft', async () => {
    renderPage()

    const itemName = await screen.findByText(/Widget/)
    const itemRow = itemName.closest('tr')
    expect(itemRow).not.toBeNull()

    const qtyInput = within(itemRow!).getByRole('spinbutton')
    expect(qtyInput).toHaveValue(2)

    fireEvent.change(qtyInput, { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument()
    })

    const headerPuts = fetchMock.mock.calls.filter(
      ([input, init]) => (init?.method ?? 'GET') === 'PUT' && urlOf(input) === '/api/purchases/purchase-1',
    )
    expect(headerPuts).toHaveLength(1)

    const itemPuts = fetchMock.mock.calls.filter(
      ([input, init]) =>
        (init?.method ?? 'GET') === 'PUT' && urlOf(input) === '/api/purchases/purchase-1/items/item-row-1',
    )
    expect(itemPuts).toHaveLength(1)
    const body = JSON.parse(String(itemPuts[0][1]?.body))
    expect(body).toEqual({
      uomContractVersion: 1,
      purchaseReceiptItemId: 'pri-1',
      baseQuantity: '24.000',
    })
  })
})

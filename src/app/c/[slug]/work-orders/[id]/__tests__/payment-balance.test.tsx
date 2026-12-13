import * as React from 'react'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

jest.setTimeout(20000)

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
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

const mockPush = jest.fn()
const mockRouter = {
  push: mockPush,
  replace: jest.fn(),
  prefetch: jest.fn(),
  back: jest.fn(),
}
const mockUseRealtimeDataMultiple = jest.fn()

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/acme/work-orders/wo-1',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        name: 'Owner',
        role: 'owner',
        businessType: 'auto_service',
        accountId: 'acct-1',
        tenantName: 'Acme Auto',
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Auto',
    businessType: 'auto_service',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
  useCompanyOptional: () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Auto',
    businessType: 'auto_service',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeDataMultiple: (...args: unknown[]) => mockUseRealtimeDataMultiple(...args),
  useRealtimeData: jest.fn(() => ({ refresh: jest.fn(), isRealtime: false, isConnected: false })),
  useRealtimeDocument: jest.fn(() => ({ refresh: jest.fn(), otherUsers: [], isRealtime: false, isConnected: false })),
}))

jest.mock('@/components/print', () => ({
  PrintPreview: () => null,
  WorkOrderTemplate: () => null,
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/inspection', () => ({
  InspectionSummaryCard: () => null,
  InspectionModal: () => null,
}))

jest.mock('@/components/modals', () => ({
  ServiceTypeModal: () => null,
  ItemModal: () => null,
  CancellationReasonModal: () => null,
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

import WorkOrderDetailPage from '@/app/c/[slug]/work-orders/[id]/page'

const T1 = '2026-01-01T10:00:00.000Z'

/**
 * The invoice of the work order: 100.000, settled with a receipt of 40.000
 * that pins the money of the header of the old sale and a receipt of 20.000.
 * The pin row is not answered to a scoped person, so the screen sees only the
 * 20.000 receipt, while the server says that 40.000 is still due.
 */
const INVOICE_TOTAL = '100.000'
const SERVER_BALANCE_DUE = '40.000'
const VISIBLE_PAYMENT = '20.000'

interface WorkOrderFixture {
  id: string
  orderNo: string
  status: 'draft' | 'confirmed' | 'in_progress' | 'completed' | 'invoiced' | 'cancelled'
  priority: string
  odometerIn: number | null
  customerComplaint: string | null
  diagnosis: string | null
  subtotal: string
  taxAmount: string
  total: string
  saleId: string | null
  customerId: string | null
  vehicleId: string | null
  warehouseId: string | null
  costCenterId: string | null
  createdAt: string
  updatedAt: string | null
  customer: { id: string; name: string; phone: string | null; email: string | null } | null
  vehicle: null
  warehouse: null
  assignedUser: null
  createdByUser: null
  services: []
  parts: []
  cancellationReason: string | null
}

function makeInvoicedWorkOrder(): WorkOrderFixture {
  return {
    id: 'wo-1',
    orderNo: 'WO-0001',
    status: 'invoiced',
    priority: 'normal',
    odometerIn: 45000,
    customerComplaint: null,
    diagnosis: null,
    subtotal: INVOICE_TOTAL,
    taxAmount: '0.000',
    total: INVOICE_TOTAL,
    saleId: 'sale-1',
    customerId: 'cust-1',
    vehicleId: 'veh-1',
    warehouseId: 'wh-1',
    costCenterId: null,
    createdAt: '2026-01-01T09:00:00.000Z',
    updatedAt: T1,
    customer: { id: 'cust-1', name: 'John Doe', phone: '555-0100', email: null },
    vehicle: null,
    warehouse: null,
    assignedUser: null,
    createdByUser: null,
    services: [],
    parts: [],
    cancellationReason: null,
  }
}

interface SalePaymentsFixture {
  payments: Array<{ id: string; amount: string; method: string; reference: string | null; receivedBy: string | null; createdAt: string }>
  paymentEntries: Array<{ id: string; paymentEntryId: string; entryNumber: string; postingDate: string; allocatedAmount: string; status: string }>
  balanceDue: string
}

function makeSalePayments(overrides: Partial<SalePaymentsFixture> = {}): SalePaymentsFixture {
  return {
    payments: [
      {
        id: 'pay-2',
        amount: VISIBLE_PAYMENT,
        method: 'cash',
        reference: null,
        receivedBy: 'Cashier',
        createdAt: T1,
      },
    ],
    paymentEntries: [],
    balanceDue: SERVER_BALANCE_DUE,
    ...overrides,
  }
}

let workOrder: WorkOrderFixture
let salePayments: SalePaymentsFixture

function setupFetchMock() {
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    const method = (init?.method || 'GET').toUpperCase()

    if (url === '/api/work-orders/wo-1' && method === 'GET') {
      return { ok: true, status: 200, json: async () => workOrder } as Response
    }

    if (url === '/api/sales/sale-1/payments' && method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          sale: {
            id: 'sale-1',
            invoiceNo: 'INV-0001',
            total: INVOICE_TOTAL,
            status: 'partial',
            paidAmountInScope: VISIBLE_PAYMENT,
          },
          // The row that pins the money of the header of the old sale is not
          // answered to a scoped person: the screen never sees it.
          payments: salePayments.payments,
          paymentEntries: salePayments.paymentEntries,
          journalEntryAllocations: [],
          totalPaid: VISIBLE_PAYMENT,
          balanceDue: salePayments.balanceDue,
          settledOutsideScope: true,
          scope: { mode: 'scoped', partial: true },
        }),
      } as Response
    }

    return { ok: true, status: 200, json: async () => [] } as Response
  }) as unknown as typeof fetch
}

async function renderInvoicedWorkOrder() {
  const params = Promise.resolve({ slug: 'acme', id: 'wo-1' })
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(
      <React.Suspense fallback={null}>
        <WorkOrderDetailPage params={params} />
      </React.Suspense>,
    )
  })
  await screen.findByRole('heading', { name: 'WO-0001' })
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Get Payment' })).toBeInTheDocument()
  })
  return view
}

/** The amount the receipt of the payment entry is opened with. */
function prefilledAmount(): string | null {
  expect(mockPush).toHaveBeenCalledTimes(1)
  const target = mockPush.mock.calls[0][0] as string
  const params = new URL(target, 'http://localhost').searchParams
  expect(params.get('referenceType')).toBe('sale')
  expect(params.get('referenceId')).toBe('sale-1')
  return params.get('amount')
}

beforeEach(() => {
  jest.clearAllMocks()
  workOrder = makeInvoicedWorkOrder()
  salePayments = makeSalePayments()
  mockUseRealtimeDataMultiple.mockImplementation(() => ({
    refreshAll: jest.fn(),
    isRealtime: false,
    isConnected: false,
  }))
  setupFetchMock()
})

afterEach(() => {
  cleanup()
})

describe('WorkOrderDetailPage amount that is still due', () => {
  it('opens the receipt for the balance the server computed, not for the sum of the rows the screen can see', async () => {
    const user = userEvent.setup({ delay: null })
    await renderInvoicedWorkOrder()

    // The screen sees one receipt of 20.000. The server says that 40.000 is
    // still due: the receipt that pins the money of the header of the old sale
    // is not answered to a scoped person, and it paid the invoice too.
    await user.click(screen.getByRole('button', { name: 'Get Payment' }))

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledTimes(1)
    })
    expect(prefilledAmount()).toBe('40')
  })

  it('does not add the visible payment entries to the balance the server computed', async () => {
    const user = userEvent.setup({ delay: null })
    salePayments = makeSalePayments({
      payments: [],
      paymentEntries: [
        {
          id: 'pe-1',
          paymentEntryId: 'pe-1',
          entryNumber: 'PE-0001',
          postingDate: '2026-01-01',
          allocatedAmount: '20.000',
          status: 'posted',
        },
      ],
      balanceDue: '40.000',
    })
    await renderInvoicedWorkOrder()

    await user.click(screen.getByRole('button', { name: 'Get Payment' }))

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledTimes(1)
    })
    expect(prefilledAmount()).toBe('40')
  })
})

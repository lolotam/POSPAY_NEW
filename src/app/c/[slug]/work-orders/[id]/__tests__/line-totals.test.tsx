/**
 * Station 2.7d (PM money rule, review round 1): the totals of the lines of a
 * work order.
 *
 * The routes of the parts and of the services round the amount of every line
 * at the decimals of the currency and add the rounded lines, so two lines of
 * 2.300 at 0.255 are 1.174. The screen added the lines as floats and showed
 * 1.173, a total the work order never carries.
 */

import * as React from 'react'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import { mulMoney, sumMoney } from '@/lib/money'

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

const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  prefetch: jest.fn(),
  back: jest.fn(),
}

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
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
  useRealtimeDataMultiple: () => ({ refreshAll: jest.fn(), isRealtime: false, isConnected: false }),
  useRealtimeData: jest.fn(() => ({ refresh: jest.fn(), isRealtime: false, isConnected: false })),
  useRealtimeDocument: jest.fn(() => ({
    refresh: jest.fn(),
    otherUsers: [],
    isRealtime: false,
    isConnected: false,
  })),
}))

jest.mock('@/components/print', () => ({
  PrintPreview: ({ children, isOpen, branchTimeZone, currencyCode }: { children: React.ReactNode; isOpen: boolean; branchTimeZone: string; currencyCode: string }) => isOpen && <>
    <output data-testid="print-document-context">{branchTimeZone} {currencyCode}</output>
    {children}
  </>,
  WorkOrderTemplate: ({ workOrder }: { workOrder: { parts: Array<{ id: string; quantity: string }> } }) => (
    <output data-testid="print-quantities">{JSON.stringify(workOrder.parts.map(part => part.quantity))}</output>
  ),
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

/** The lines of the work order: two parts of 2.300 at 0.255. */
const PARTS = [
  {
    id: 'part-1',
    itemId: 'item-1',
    quantity: '2.300',
    unitPrice: '0.255',
    total: '0.587',
    coreCharge: null,
    item: {
      id: 'item-1',
      name: 'Brake pad',
      sellingPrice: '0.255',
      availableStock: '100.000',
      currentStock: '100.000',
      reservedStock: '0',
    },
  },
  {
    id: 'part-2',
    itemId: 'item-2',
    quantity: '2.300',
    unitPrice: '0.255',
    total: '0.587',
    coreCharge: null,
    item: {
      id: 'item-2',
      name: 'Oil filter',
      sellingPrice: '0.255',
      availableStock: '100.000',
      currentStock: '100.000',
      reservedStock: '0',
    },
  },
]

const WORK_ORDER = {
  id: 'wo-1',
  orderNo: 'WO-0001',
  status: 'draft' as const,
  priority: 'normal',
  odometerIn: 45000,
  customerComplaint: null,
  diagnosis: null,
  subtotal: '1.174',
  taxAmount: '0.000',
  total: '1.174',
  saleId: null,
  customerId: 'cust-1',
  vehicleId: null,
  warehouseId: 'wh-1',
  costCenterId: null,
  createdAt: '2026-01-01T09:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  customer: { id: 'cust-1', name: 'John Doe', phone: '555-0100', email: null },
  vehicle: null,
  warehouse: null,
  assignedUser: null,
  createdByUser: null,
  services: [],
  parts: PARTS,
  cancellationReason: null,
}

beforeEach(() => {
  jest.clearAllMocks()
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/work-orders/wo-1') {
      return { ok: true, status: 200, json: async () => WORK_ORDER } as Response
    }
    return { ok: true, status: 200, json: async () => [] } as Response
  }) as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
})

describe('The totals of the lines of a work order (station 2.7d)', () => {
  it('passes the stored decimal quantity through the print preview entry point', async () => {
    const originalFetch = global.fetch
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input === '/api/work-orders/wo-1') {
        return { ok: true, json: async () => ({
          ...WORK_ORDER, branchTimeZone: 'Asia/Dubai', currencyCode: 'BHD', parts: [{ ...PARTS[0], quantity: '0.500' }],
        }) } as Response
      }
      return originalFetch(input, init)
    })
    const params = Promise.resolve({ slug: 'acme', id: 'wo-1' })
    await act(async () => {
      render(<React.Suspense fallback={null}><WorkOrderDetailPage params={params} /></React.Suspense>)
    })

    fireEvent.click(await screen.findByRole('button', { name: 'Print' }))
    expect(screen.getByTestId('print-document-context')).toHaveTextContent('Asia/Dubai BHD')
    expect(screen.getByTestId('print-quantities')).toHaveTextContent('["0.500"]')
  })
  it('shows the stored approved service amount and server total after estimate conversion', async () => {
    const template = { id: 'vat', name: 'VAT', items: [
      { id: 'component', taxName: 'VAT', rate: '10', accountId: null, includedInPrice: false },
    ] }
    const originalFetch = global.fetch
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input === '/api/work-orders/wo-1') {
        return { ok: true, json: async () => ({
          ...WORK_ORDER,
          services: [{ id: 'service-1', description: 'Converted labour', hours: '3', rate: '0.411', amount: '1.234' }],
          parts: [],
          subtotal: '1.234',
          taxAmount: '0.123',
          total: '1.357',
        }) } as Response
      }
      if (input === '/api/sales/tax-context') {
        return { ok: true, json: async () => ({
          templates: [template], defaultTemplateId: template.id,
        }) } as Response
      }
      return originalFetch(input, init)
    })
    const params = Promise.resolve({ slug: 'acme', id: 'wo-1' })
    await act(async () => {
      render(<React.Suspense fallback={null}><WorkOrderDetailPage params={params} /></React.Suspense>)
    })

    const serviceRow = await screen.findByRole('row', { name: /Converted labour/ })
    expect(serviceRow).toHaveTextContent('1.234')
    expect(screen.getByText('1.357')).toBeVisible()

    fireEvent.change(screen.getByPlaceholderText('Enter diagnosis...'), { target: { value: 'Unsaved edit' } })
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(serviceRow).toHaveTextContent('1.234')
    expect(screen.getByText('1.357')).toBeVisible()
  })

  it('prices a loaded part with its own tax template and translates the tax label', async () => {
    const itemTemplate = { id: 'item-vat', name: 'Item VAT', items: [
      { id: 'component', taxName: 'VAT', rate: '10', accountId: null, includedInPrice: false },
    ] }
    const defaultTemplate = { ...itemTemplate, id: 'default-vat', items: [
      { ...itemTemplate.items[0], id: 'default-component', rate: '5' },
    ] }
    const originalFetch = global.fetch
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input === '/api/work-orders/wo-1') {
        return { ok: true, json: async () => ({
          ...WORK_ORDER,
          parts: [{ ...PARTS[0], quantity: '1', unitPrice: '1.000', total: '1.000',
            item: { ...PARTS[0].item, taxTemplateId: itemTemplate.id } }],
        }) } as Response
      }
      if (input === '/api/sales/tax-context') {
        return { ok: true, json: async () => ({
          templates: [itemTemplate, defaultTemplate], defaultTemplateId: defaultTemplate.id,
        }) } as Response
      }
      return originalFetch(input, init)
    })
    const params = Promise.resolve({ slug: 'acme', id: 'wo-1' })
    await act(async () => {
      render(<React.Suspense fallback={null}><WorkOrderDetailPage params={params} /></React.Suspense>, { locale: 'ar' })
    })
    expect(await screen.findByText('1.100')).toBeVisible()
    expect(screen.getByText('الضريبة')).toBeVisible()
  })

  it('adds the rounded amount of every line, the way the route of the parts does', async () => {
    const params = Promise.resolve({ slug: 'acme', id: 'wo-1' })
    await act(async () => {
      render(
        <React.Suspense fallback={null}>
          <WorkOrderDetailPage params={params} />
        </React.Suspense>,
      )
    })

    await screen.findByRole('heading', { name: 'WO-0001' })

    // The route of the parts: the amount of every line is rounded at the
    // decimals of the currency, and the rounded lines are added.
    const routeTotal = sumMoney(
      PARTS.map((part) => mulMoney(part.unitPrice, part.quantity, 'KWD')),
      'KWD',
    )
    expect(routeTotal).toBe('1.174')

    await waitFor(() => {
      expect(screen.getAllByText('1.174').length).toBeGreaterThan(0)
    })
    // The total of the floats is never the total of the work order.
    expect(screen.queryByText('1.173')).toBeNull()
  })
})

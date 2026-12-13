/**
 * Station 2.7d (PM money rule, review round 1): the total of the lines of a
 * sales order.
 *
 * The route (`src/app/api/sales-orders/[id]/route.ts`) rounds the subtotal of
 * every line at the decimals of the currency and adds the rounded lines, so
 * two lines of 2.300 at 0.255 are 1.174. The screen multiplied the floats and
 * added them, so it showed 1.173 — a total the order never carries.
 */

import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { addMoney, mulMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'so-1', slug: 'test-shop' }),
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    prefetch: jest.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/c/test-shop/sales-orders/so-1',
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
  ItemModal: () => null,
  CustomerFormModal: () => null,
  CreateSalesInvoiceModal: () => null,
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

// The real hook reads on mount; the socket it listens on is not part of this flow.
jest.mock('@/hooks/useRealtimeData', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react') as typeof import('react')
  return {
    useRealtimeData: (fetchFn: () => unknown, options?: { enabled?: boolean }) => {
      const enabled = options?.enabled ?? true
      React.useEffect(() => {
        if (enabled) void fetchFn()
        // The read of the mount is the only one this flow needs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [enabled])
      return { refresh: jest.fn(), isRealtime: false, isConnected: false }
    },
  }
})

import SalesOrderDetailPage from '../page'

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
  timezone: 'Asia/Kuwait',
}

/** The two lines of the order, before the cashier changes the quantity. */
const ORDER_ITEMS = [
  {
    id: 'soi-1',
    itemId: 'item-1',
    itemName: 'Brake pad',
    itemSku: 'BP-1',
    itemBarcode: null,
    itemOemPartNumber: null,
    itemPluCode: null,
    quantity: '1.000',
    fulfilledQuantity: '0',
    unitPrice: '0.255',
    discount: '0',
    discountType: null,
    tax: '0',
    taxAmount: '0',
    taxRate: '0',
    total: '0.255',
  },
  {
    id: 'soi-2',
    itemId: 'item-2',
    itemName: 'Oil filter',
    itemSku: 'OF-1',
    itemBarcode: null,
    itemOemPartNumber: null,
    itemPluCode: null,
    quantity: '1.000',
    fulfilledQuantity: '0',
    unitPrice: '0.255',
    discount: '0',
    discountType: null,
    tax: '0',
    taxAmount: '0',
    taxRate: '0',
    total: '0.255',
  },
]

const ORDER = {
  id: 'so-1',
  orderNo: 'SO-0001',
  customerId: null,
  customerName: null,
  vehicleId: null,
  vehiclePlate: null,
  vehicleDescription: null,
  warehouseId: 'wh-1',
  warehouseName: 'Main',
  expectedDeliveryDate: null,
  deliveryAddress: null,
  subtotal: '0.510',
  discountAmount: '0.000',
  discountType: null,
  taxAmount: '0.000',
  total: '0.510',
  status: 'draft' as const,
  notes: null as string | null,
  createdBy: null,
  createdByName: null,
  confirmedBy: null,
  confirmedAt: null,
  cancellationReason: null,
  cancelledAt: null,
  createdAt: '2026-01-01T20:30:00.000Z',
  branchTimeZone: 'Asia/Dubai',
  currencyCode: 'BHD',
  updatedAt: '2026-01-01T10:00:00.000Z',
  items: ORDER_ITEMS,
  linkedInvoices: [],
}

/** The quantity the cashier types in both rows. */
const QUANTITY = '2.300'

/**
 * The total the route computes from the items of a request, read the way the
 * route reads it: the subtotal of every line is rounded at the decimals of the
 * currency, the rounded lines are added, the discounts and the taxes follow.
 */
function routeTotalOf(items: Array<Record<string, unknown>>, currency: string): string {
  const lineSubtotals = items.map((item) =>
    mulMoney(toAmountText(item.unitPrice as number), item.quantity as number, currency),
  )
  const discounts = items.map((item) =>
    roundMoney(toAmountText(Math.max(0, (item.discount as number) || 0)), currency),
  )
  const taxes = items.map((item) =>
    roundMoney(toAmountText(Math.max(0, (item.taxAmount as number) || 0)), currency),
  )
  return addMoney(
    subMoney(sumMoney(lineSubtotals, currency), sumMoney(discounts, currency), currency),
    sumMoney(taxes, currency),
    currency,
  )
}

const fetchMock = jest.fn()
let orderResponse: typeof ORDER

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

beforeEach(() => {
  orderResponse = ORDER
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/sales-orders/so-1' && (!init?.method || init.method === 'GET')) {
      return { ok: true, status: 200, json: async () => orderResponse } as Response
    }
    return { ok: true, status: 200, json: async () => [] } as Response
  })
})

it('keeps the sales order print currency through a currency switch and captures the new read on reopening', async () => {
  const user = userEvent.setup({ delay: null })
  const page = (company: CompanyContext) => (
    <CompanyContextProvider value={company}><SalesOrderDetailPage /></CompanyContextProvider>
  )
  const { rerender } = renderWithIntl(page(KWD_COMPANY), { locale: 'en' })
  await screen.findByRole('heading', { name: 'SO-0001' })

  const openPreview = async () => {
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    await user.click(screen.getByRole('button', { name: 'Print' }))
    return within(await screen.findByRole('dialog'))
  }
  const preview = await openPreview()
  expect(await preview.findByText(/02\/01\/2026 12:30 AM/)).toBeVisible()
  expect(preview.getAllByText('BHD 0.510').length).toBeGreaterThan(0)

  const newCompany = { ...KWD_COMPANY, currency: 'AED' }
  rerender(page(newCompany))
  expect(preview.getAllByText('BHD 0.510').length).toBeGreaterThan(0)

  await user.click(preview.getByRole('button', { name: 'Close print preview' }))
  orderResponse = { ...ORDER, currencyCode: 'SAR', notes: 'Refreshed order' }
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  await screen.findByDisplayValue('Refreshed order')
  const reopened = await openPreview()
  expect(await reopened.findAllByText('SAR 0.51')).not.toHaveLength(0)
})

afterEach(() => {
  cleanup()
})

describe('The total of the lines of a sales order (station 2.7d)', () => {
  it('adds the rounded amount of every line, the way the route of the order does', async () => {
    const user = userEvent.setup({ delay: null })

    const { container } = renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <SalesOrderDetailPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await screen.findByRole('heading', { name: 'SO-0001' })

    // The cashier sets the quantity of both lines to 2.300.
    const quantityInputs = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="number"][min="0"][step="any"]'),
    )
    expect(quantityInputs).toHaveLength(2)
    for (const input of quantityInputs) {
      fireEvent.change(input, { target: { value: QUANTITY } })
    }

    // The route rounds the subtotal of every line at the decimals of the
    // currency and adds the rounded lines: 0.587 + 0.587.
    const expected = routeTotalOf(
      ORDER_ITEMS.map((item) => ({ ...item, quantity: Number(QUANTITY) })),
      'KWD',
    )
    expect(expected).toBe('1.174')

    await waitFor(() => {
      expect(screen.getAllByText(expected).length).toBeGreaterThan(0)
    })
    // The total of the floats is never the total of the order.
    expect(screen.queryByText('1.173')).toBeNull()

    // The request the screen sends carries the same lines, and the total the
    // route computes from it is the total the screen shows.
    await user.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT'),
      ).toBe(true)
    })

    const putCall = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'PUT',
    )
    const body = JSON.parse((putCall?.[1] as RequestInit).body as string)
    expect(routeTotalOf(body.items, 'KWD')).toBe(expected)
  })
})

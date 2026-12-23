/**
 * Station 2.7d (PM money rule): the money of the lines of the order drawer.
 *
 * The route of the items of an order
 * (`src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`) reads the
 * price of a line as the price of the item times the quantity, rounded once at
 * the decimals of the currency. The drawer must read the same line the same
 * way: the order of the rounding decides the amount (a unit price of 0.005 in
 * SAR is 0.01 before it is multiplied, so two of them are 0.02).
 */

import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { mulMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

// The drawer reads the permissions of the person; this suite is about the money of the lines, so the person may do everything.
jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useResolvedPermission: () => true,
  usePermissionsPending: () => false,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway', 'delivery', 'drive_through'],
}))

jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
}))

import { OrderDetailDrawer } from '../OrderDetailDrawer'

const SAR_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'restaurant',
  role: 'owner',
  isOwner: true,
  currency: 'SAR',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** The line of the order: a unit price with a third decimal in SAR. */
const ORDER = {
  id: 'order-1',
  orderNo: 'ORD-1',
  tableId: null,
  customerId: null,
  orderType: 'dine_in',
  status: 'open',
  customerCount: 2,
  subtotal: '0.02',
  taxAmount: '0.00',
  tipAmount: '0.00',
  total: '0.02',
  cancellationReason: null,
  createdAt: '2026-12-05T08:00:00.000Z',
  updatedAt: '2026-12-05T08:00:00.000Z',
  table: null,
  customer: null,
  items: [
    {
      id: 'item-1',
      itemId: 'menu-1',
      itemName: 'Mint tea',
      quantity: 2,
      unitPrice: '0.005',
      modifiers: [],
      notes: null,
      status: 'pending',
    },
  ],
}

const fetchMock = jest.fn()

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.scrollIntoView = jest.fn()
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
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/restaurant-orders/order-1')) {
      return { ok: true, status: 200, json: async () => ORDER } as Response
    }
    return { ok: true, status: 200, json: async () => [] } as Response
  })
})

afterEach(() => {
  cleanup()
})

describe('The money of the lines of the order drawer (station 2.7d)', () => {
  it.each([
    ['delivery', '1.25', '1.27'],
    ['delivery', '0.00', '0.02'],
    ['takeaway', '1.25', '0.02'],
  ])('includes a positive delivery fee in the totals for %s with fee %s', async (orderType, deliveryFee, total) => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ...ORDER, orderType, deliveryFee }) })
    renderWithIntl(
      <CompanyContextProvider value={SAR_COMPANY}>
        <OrderDetailDrawer orderId="order-1" isOpen onClose={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )
    const totalRow = (await screen.findByText('Total', { exact: true })).parentElement
    expect(totalRow).toHaveTextContent(total)
    if (orderType === 'delivery' && deliveryFee === '1.25') {
      expect(screen.getByText('Delivery fee').parentElement).toHaveTextContent('1.25')
    } else {
      expect(screen.queryByText('Delivery fee')).not.toBeInTheDocument()
    }
  })

  it('shows the delivery invoice total when loyalty covers more than the items', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({
      ...ORDER,
      orderType: 'delivery',
      status: 'completed',
      paid: true,
      saleId: 'sale-1',
      subtotal: '2.50',
      total: '0.00',
      deliveryFee: '0.75',
      invoiceTotal: '0.25',
      outstanding: '0.00',
    }) })
    renderWithIntl(
      <CompanyContextProvider value={SAR_COMPANY}>
        <OrderDetailDrawer orderId="order-1" isOpen onClose={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )
    expect((await screen.findByText('Total', { exact: true })).parentElement).toHaveTextContent('0.25')
    expect(screen.getByText('Delivery fee').parentElement).toHaveTextContent('0.75')
  })

  it('gives Open in POS a 44px minimum touch target', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ...ORDER, canOpenPos: true }) })
    renderWithIntl(
      <CompanyContextProvider value={SAR_COMPANY}>
        <OrderDetailDrawer orderId="order-1" isOpen posPath="/c/test-shop/pos" onClose={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )
    expect(await screen.findByRole('button', { name: 'Open in POS' })).toHaveClass('min-h-[44px]', 'min-w-[44px]')
  })

  it('hides collection while an offline payment is protected', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({
      ...ORDER, status: 'closed', pendingOfflineActionId: 'protected',
    }) } as Response)
    renderWithIntl(
      <CompanyContextProvider value={SAR_COMPANY}>
        <OrderDetailDrawer orderId="order-1" isOpen onClose={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )
    expect(await screen.findByText('Payment under review. Do not collect again.')).toBeVisible()
    expect(screen.queryByRole('button', {name: /complete order/i})).toBeNull()
  })

  it('reads the line the way the route of the order items reads it', async () => {
    renderWithIntl(
      <CompanyContextProvider value={SAR_COMPANY}>
        <OrderDetailDrawer orderId="order-1" isOpen onClose={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    expect(await screen.findByText('Mint tea')).toBeInTheDocument()

    // The route of the order items: the price of the item is read at the
    // decimals of the currency first, then it is multiplied by the quantity.
    const expected = mulMoney(
      moneyText(ORDER.items[0].unitPrice, 'SAR'),
      ORDER.items[0].quantity,
      'SAR',
    )
    expect(expected).toBe('0.02')

    await waitFor(() => {
      expect(screen.getAllByText(expected).length).toBeGreaterThan(0)
    })
  })

  it('uses the saved quantity and version for a second increase while the order refresh is pending', async () => {
    const savedVersion = '2026-12-05T08:00:01.000Z'
    const writes: { quantity: number; expectedUpdatedAt: string }[] = []
    const pendingRefresh = new Promise<Response>(() => {})
    let orderReads = 0
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/restaurant-orders/order-1/items/item-1' && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body))
        writes.push(body)
        return { ok: true, json: async () => ({
          ...ORDER,
          updatedAt: writes.length === 1 ? savedVersion : '2026-12-05T08:00:02.000Z',
          items: [{ ...ORDER.items[0], quantity: body.quantity }],
        }) }
      }
      if (url === '/api/restaurant-orders/order-1') {
        orderReads += 1
        return orderReads === 1 ? { ok: true, json: async () => ORDER } : pendingRefresh
      }
      return { ok: true, json: async () => [] }
    })

    renderWithIntl(
      <CompanyContextProvider value={SAR_COMPANY}>
        <OrderDetailDrawer orderId="order-1" isOpen onClose={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const increase = await screen.findByRole('button', { name: 'Increase Mint tea' })
    await act(async () => { fireEvent.click(increase) })
    expect(orderReads).toBe(2)
    await act(async () => { fireEvent.click(increase) })

    expect(writes).toEqual([
      { quantity: 3, expectedUpdatedAt: ORDER.updatedAt },
      { quantity: 4, expectedUpdatedAt: savedVersion },
    ])
  })
})

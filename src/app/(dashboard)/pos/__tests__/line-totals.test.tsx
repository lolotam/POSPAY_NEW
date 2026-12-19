/**
 * Station 2.7d (PM money rule, review round 1): the totals of the register of the
 * old POS.
 *
 * The route of the sale (`src/app/api/sales/route.ts`) rounds the total of every
 * line at the decimals of the currency and adds the rounded lines, then refuses
 * a subtotal and a total that are not the ones it computed ("Cart total
 * mismatch"). A hold that carries two lines of 2.300 at 0.255 was recalled into
 * a cart whose lines were multiplied as floats, so the register showed 1.173
 * and sent that total to the checkout.
 */

import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { compareMoney, mulMoney, subMoney, sumMoney } from '@/lib/money'
import { computePosTotal } from '@/lib/pos/cart-money'
import { toAmountText } from '@/lib/utils/money-values'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/pos',
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('@/components/modals', () => ({
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

jest.mock('@/components/pos', () => ({
  ShiftOpenModal: () => null,
}))

jest.mock('@/components/pos/PendingAttemptDialog', () => ({
  PendingAttemptDialog: () => null,
}))

jest.mock('@/components/ai/SmartWarningBanner', () => ({
  SmartWarningBanner: () => null,
}))

jest.mock('@/components/ui/warehouse-selector', () => ({
  useUserWarehouse: () => ({
    warehouse: { id: 'wh-1', name: 'Main' },
    loading: false,
    needsSetup: false,
    availableWarehouses: [],
    selectWarehouse: jest.fn(),
  }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

jest.mock('@/hooks/useSmartWarnings', () => ({
  useSmartWarnings: () => ({
    warnings: [],
    loading: false,
    checkWarnings: jest.fn(async () => []),
    dismissWarning: jest.fn(),
    bypassWarnings: jest.fn(),
  }),
}))

jest.mock('@/hooks/useUnsavedChangesWarning', () => ({
  useUnsavedChangesWarning: () => undefined,
}))

import POSPage from '../page'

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

const ITEMS = [
  {
    id: 'item-1',
    name: 'Brake pad',
    sku: 'BP-1',
    barcode: null,
    sellingPrice: '0.255',
    currentStock: '100.000',
    reservedStock: '0',
    availableStock: '100.000',
    trackStock: false,
    oemPartNumber: null,
    supplierPartNumber: null,
    alternatePartNumbers: null,
    categoryId: null,
    taxTemplateId: null,
  },
  {
    id: 'item-2',
    name: 'Oil filter',
    sku: 'OF-1',
    barcode: null,
    sellingPrice: '0.255',
    currentStock: '100.000',
    reservedStock: '0',
    availableStock: '100.000',
    trackStock: false,
    oemPartNumber: null,
    supplierPartNumber: null,
    alternatePartNumbers: null,
    categoryId: null,
    taxTemplateId: null,
  },
]

/** The items the register reads; a test may give a line a template of its own. */
const itemsState: { value: unknown } = { value: ITEMS }

/** The hold the cashier recalls: two lines of 2.300 at 0.255. */
const HELD_SALE = {
  id: 'hold-1',
  holdNumber: 'H-0001',
  createdAt: '2026-01-01T09:00:00.000Z',
  expiresAt: '2026-01-02T09:00:00.000Z',
  subtotal: '1.174',
  warehouseId: 'wh-1',
  customerId: null,
  customer: null,
  vehicle: null,
  cartItems: [
    { cartLineId: 'line-1', itemId: 'item-1', name: 'Brake pad', quantity: 2.3, unitPrice: 0.255 },
    { cartLineId: 'line-2', itemId: 'item-2', name: 'Oil filter', quantity: 2.3, unitPrice: 0.255 },
  ],
}

/** The subtotal the route computes from the lines of the request. */
function routeSubtotalOf(
  cartItems: Array<{ quantity: number; unitPrice: number }>,
  currency: string,
): string {
  return sumMoney(
    cartItems.map((item) => mulMoney(toAmountText(item.unitPrice), item.quantity, currency)),
    currency,
  )
}

const fetchMock = jest.fn()

/**
 * The tax context of the company (review round 2, P2-6).
 *
 * The old register priced the cart with the setting of the tenant (a rate
 * that was often zero), while the route of the sale prices the lines with the
 * templates of the company.
 */
const taxContextState: { value: unknown } = {
  value: { templates: [], defaultTemplateId: null },
}
let tenantTaxRate: string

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
  window.localStorage.clear()
  taxContextState.value = { templates: [], defaultTemplateId: null }
  tenantTaxRate = '0'
  itemsState.value = ITEMS
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.startsWith('/api/items')) {
      return { ok: true, status: 200, json: async () => ({ data: itemsState.value }) } as Response
    }
    if (url === '/api/held-sales') {
      return { ok: true, status: 200, json: async () => [HELD_SALE] } as Response
    }
    if (url === '/api/tenant') {
      return { ok: true, status: 200, json: async () => ({ taxRate: tenantTaxRate, taxInclusive: false }) } as Response
    }
    if (url.startsWith('/api/sales/tax-context')) {
      return { ok: true, status: 200, json: async () => taxContextState.value } as Response
    }
    if (url === '/api/pos-opening-entries?current=true') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ shift: { id: 'shift-1', warehouseId: 'wh-1' } }),
      } as Response
    }
    if (url === '/api/auth/session') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ user: { id: 'user-1', tenantId: 'tenant-1' } }),
      } as Response
    }
    if (url === '/api/sales' && init?.method === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 'sale-1', invoiceNo: 'INV-0001', total: '1.174' }),
      } as Response
    }
    return { ok: true, status: 200, json: async () => [] } as Response
  })
})

afterEach(() => {
  cleanup()
})

describe('The totals of the register of the old POS (station 2.7d)', () => {
  it('rounds the cash left after credit using the selected KWD step', async () => {
    const customer = { id: 'customer-1', name: 'Customer' }
    const defaultFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (url, init) => {
      if (url === '/api/customers?all=true') return { ok: true, json: async () => [customer] }
      if (url === '/api/held-sales') {
        return { ok: true, json: async () => [{ ...HELD_SALE, customerId: customer.id, customer }] }
      }
      if (url === '/api/customers/customer-1/credit') return { ok: true, json: async () => ({ balance: '0.500' }) }
      return defaultFetch(url, init)
    })

    const user = userEvent.setup({ delay: null })
    renderWithIntl(<CompanyContextProvider value={KWD_COMPANY}><POSPage /></CompanyContextProvider>)
    await user.click(await screen.findByRole('button', { name: /Held Sale/i }))
    await user.click(await screen.findByRole('button', { name: /Recall/i }))
    await user.click(screen.getByRole('button', { name: 'Pay' }))
    await user.click(await screen.findByRole('button', { name: 'Use Credit' }))
    const cash = screen.getByDisplayValue('0.674')
    await user.click(screen.getByRole('button', { name: 'Round to 1 KWD' }))
    expect(cash).toHaveValue(1)
  })

  it('does not display an estimated tax from the tenant rate when tax lookup fails', async () => {
    taxContextState.value = null
    tenantTaxRate = '5'
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<CompanyContextProvider value={KWD_COMPANY}><POSPage /></CompanyContextProvider>)
    await screen.findByRole('button', { name: 'Retry tax lookup' })
    await user.click(await screen.findByRole('button', { name: /Held Sale/i }))
    await user.click(await screen.findByRole('button', { name: /Recall/i }))

    expect((await screen.findAllByText('1.174')).length).toBeGreaterThan(0)
    expect(screen.queryByText('1.233')).not.toBeInTheDocument()
  })

  it('blocks payment when tax context cannot be read and retries successfully', async () => {
    taxContextState.value = null
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<CompanyContextProvider value={KWD_COMPANY}><POSPage /></CompanyContextProvider>)
    const retry = await screen.findByRole('button', { name: 'Retry tax lookup' })
    expect(retry).toHaveClass('min-h-[44px]', 'xl:min-h-0')
    await user.click(await screen.findByRole('button', { name: /Held Sale/i }))
    await user.click(await screen.findByRole('button', { name: /Recall/i }))
    expect(screen.getByRole('button', { name: 'Pay' })).toBeDisabled()
    expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/sales' && init?.method === 'POST')).toBe(false)

    taxContextState.value = { templates: [], defaultTemplateId: null }
    await user.click(retry)
    const pay = screen.getByRole('button', { name: 'Pay' })
    await waitFor(() => expect(pay).toBeEnabled())
    await user.click(pay)
    expect(await screen.findByRole('button', { name: 'Complete Sale' })).toBeVisible()
  })

  it('sends the subtotal and the total the route of the sale computes', async () => {
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    // The cashier recalls the hold into the cart.
    const heldButton = await screen.findByRole('button', { name: /Held Sale/i })
    await user.click(heldButton)
    await user.click(await screen.findByRole('button', { name: /Recall/i }))

    // The route rounds the total of every line at the decimals of the currency
    // and adds the rounded lines: 0.587 + 0.587.
    const expected = routeSubtotalOf(HELD_SALE.cartItems, 'KWD')
    expect(expected).toBe('1.174')

    await waitFor(() => {
      expect(screen.getAllByText(expected).length).toBeGreaterThan(0)
    })
    // The total of the floats is never the total of the sale.
    expect(screen.queryByText('1.173')).toBeNull()

    // The checkout sends the body of the cart; the route refuses a subtotal or a
    // total that is not the one it computed.
    await user.click(screen.getByRole('button', { name: 'Pay' }))
    await user.click(await screen.findByRole('button', { name: /Complete Sale/i }))

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => url === '/api/sales' && (init as RequestInit | undefined)?.method === 'POST',
        ),
      ).toBe(true)
    })

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/sales' && (init as RequestInit | undefined)?.method === 'POST',
    )
    const body = JSON.parse((postCall?.[1] as RequestInit).body as string)

    expect(routeSubtotalOf(body.cartItems, 'KWD')).toBe(expected)
    expect(compareMoney(body.subtotal, expected, 'KWD')).toBe(0)
    expect(compareMoney(body.total, expected, 'KWD')).toBe(0)

    // The route adds the rounded lines, takes the discount off and adds the
    // exclusive part of the breakdown that travelled with the request
    // (`computePosTotal` of `src/lib/pos/cart-money.ts`, the helper the
    // route uses). The legacy register prices the tax from the settings of
    // the company and sends no breakdown of its own, so the breakdown of the
    // request is empty.
    const routeTotal = computePosTotal(
      subMoney(routeSubtotalOf(body.cartItems, 'KWD'), toAmountText(body.discount), 'KWD'),
      body.taxBreakdown ?? [],
      'KWD',
    )
    expect(compareMoney(body.total, routeTotal, 'KWD')).toBe(0)
  })

  /**
   * Review round 2, P2-6: the register of the old POS prices the cart with
   * the templates of the company, the way the route of the sale prices it.
   *
   * The old setting of the tenant (a rate of zero) priced the cart at
   * 1.174, while the route applies the template of the company and asks for
   * 1.232: the sale was refused with "Cart total mismatch".
   */
  it('prices the cart with the templates of the company, the way the route prices it', async () => {
    taxContextState.value = {
      templates: [
        {
          id: 'tt-vat',
          name: 'VAT',
          items: [
            {
              id: 'ttc-1',
              taxName: 'VAT',
              rate: '5',
              accountId: null,
              includedInPrice: false,
            },
          ],
        },
      ],
      defaultTemplateId: 'tt-vat',
    }

    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const heldButton = await screen.findByRole('button', { name: /Held Sale/i })
    await user.click(heldButton)
    await user.click(await screen.findByRole('button', { name: /Recall/i }))

    // The tax of the two lines of 0.587 is 5% of every one of them.
    await waitFor(() => {
      expect(screen.getAllByText('1.232').length).toBeGreaterThan(0)
    })
    // The tax of the cart is the tax of the templates of the company.
    expect(screen.getAllByText('0.058').length).toBeGreaterThan(0)

    await user.click(screen.getByRole('button', { name: 'Pay' }))
    await user.click(await screen.findByRole('button', { name: /Complete Sale/i }))

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => url === '/api/sales' && (init as RequestInit | undefined)?.method === 'POST',
        ),
      ).toBe(true)
    })

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/sales' && (init as RequestInit | undefined)?.method === 'POST',
    )
    const body = JSON.parse((postCall?.[1] as RequestInit).body as string)

    // The breakdown travels with the request, so the route adds the same
    // exclusive tax to the total it accepts.
    expect(body.taxBreakdown).toHaveLength(1)
    expect(compareMoney(String(body.tax), '0.058', 'KWD')).toBe(0)
    expect(compareMoney(String(body.total), '1.232', 'KWD')).toBe(0)

    const routeTotal = computePosTotal(
      subMoney(routeSubtotalOf(body.cartItems, 'KWD'), toAmountText(body.discount), 'KWD'),
      body.taxBreakdown ?? [],
      'KWD',
    )
    expect(compareMoney(String(body.total), routeTotal, 'KWD')).toBe(0)
  })

  /**
   * Review round 2, P2-6: the route of the sale prices a line with the
   * template of its own item, and with the template of the company when the
   * item has none.
   *
   * The register priced every line with the template of the company, so a
   * line with a template of its own was priced at 5% while the route priced
   * it at 10%: the route refused the sale with "Cart total mismatch".
   */
  it('prices a line with the template of its own item, the way the route prices it', async () => {
    taxContextState.value = {
      templates: [
        {
          id: 'tt-vat',
          name: 'VAT',
          items: [
            {
              id: 'ttc-1',
              taxName: 'VAT',
              rate: '5',
              accountId: null,
              includedInPrice: false,
            },
          ],
        },
        {
          id: 'tt-vat-10',
          name: 'VAT 10',
          items: [
            {
              id: 'ttc-2',
              taxName: 'VAT10',
              rate: '10',
              accountId: null,
              includedInPrice: false,
            },
          ],
        },
      ],
      defaultTemplateId: 'tt-vat',
    }

    // The second line has a template of its own.
    itemsState.value = ITEMS.map((item) =>
      item.id === 'item-2' ? { ...item, taxTemplateId: 'tt-vat-10' } : item,
    )

    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const heldButton = await screen.findByRole('button', { name: /Held Sale/i })
    await user.click(heldButton)
    await user.click(await screen.findByRole('button', { name: /Recall/i }))

    await user.click(screen.getByRole('button', { name: 'Pay' }))
    await user.click(await screen.findByRole('button', { name: /Complete Sale/i }))

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => url === '/api/sales' && (init as RequestInit | undefined)?.method === 'POST',
        ),
      ).toBe(true)
    })

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/sales' && (init as RequestInit | undefined)?.method === 'POST',
    )
    const body = JSON.parse((postCall?.[1] as RequestInit).body as string)

    // The first line is priced with the template of the company (5% of
    // 0.587 = 0.029), the second with the template of its own item (10% of
    // 0.587 = 0.059).
    expect(compareMoney(String(body.cartItems[0].taxAmount), '0.029', 'KWD')).toBe(0)
    expect(compareMoney(String(body.cartItems[1].taxAmount), '0.059', 'KWD')).toBe(0)
    // The breakdown of the document is the summary of the lines: one entry
    // per account of the tax.
    expect(body.taxBreakdown).toHaveLength(1)
    expect(compareMoney(String(body.taxBreakdown[0].amount), '0.088', 'KWD')).toBe(0)
    expect(compareMoney(String(body.tax), '0.088', 'KWD')).toBe(0)
    expect(compareMoney(String(body.total), '1.262', 'KWD')).toBe(0)
    // The line travels with the template it was priced with.
    expect(body.cartItems[0].taxTemplateId).toBe('tt-vat')
    expect(body.cartItems[1].taxTemplateId).toBe('tt-vat-10')

    // The route adds the exclusive tax of the breakdown to the subtotal.
    const routeTotal = computePosTotal(
      subMoney(routeSubtotalOf(body.cartItems, 'KWD'), toAmountText(body.discount), 'KWD'),
      body.taxBreakdown ?? [],
      'KWD',
    )
    expect(compareMoney(String(body.total), routeTotal, 'KWD')).toBe(0)
  })
})

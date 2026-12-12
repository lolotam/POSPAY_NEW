/**
 * Station 2.7d (review round 1, P1-1): the invoice the cashier creates with a
 * value added tax.
 *
 * The route of the sale (`src/app/api/sales/route.ts`) computes the tax of the
 * document from the tax templates and adds the exclusive part of it to the
 * total it accepts; a total that is not the one it computed is refused with
 * "Cart total mismatch". A line of 1.000 KWD with a 5% exclusive VAT is 1.050
 * for the route, while the screen used to show and send 1.000.
 *
 * The body the screen really sends is asserted here, character for character,
 * and the route test of `src/app/api/__tests__/sales-screen-body.pglite.test.ts`
 * drives that very body into the route: the total the screen shows is the
 * total the route accepts.
 */

import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { compareMoney } from '@/lib/money'
import { SCREEN_SALE_IDS, SCREEN_VAT_SALE_BODY } from '@/lib/pos/test-support/screen-sale-bodies'

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'new', slug: 'test-shop' }),
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    prefetch: jest.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/c/test-shop/sales/new',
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
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

import SalesInvoiceDetailPage from '../page'

const KWD_COMPANY: CompanyContext = {
  tenantId: SCREEN_SALE_IDS.tenantId,
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** The template of the company: a 5% value added tax that is not in the price. */
const TAX_TEMPLATES = [
  {
    id: SCREEN_SALE_IDS.taxTemplateId,
    name: 'VAT 5%',
    isActive: true,
    items: [
      {
        id: SCREEN_SALE_IDS.taxComponentId,
        taxName: 'VAT',
        rate: '5',
        accountId: null,
        includedInPrice: false,
      },
    ],
  },
]

const CUSTOMERS = [
  { id: SCREEN_SALE_IDS.customerId, name: 'John Doe', phone: null, email: null, taxExempt: false },
]

const WAREHOUSES = [{ id: SCREEN_SALE_IDS.warehouseId, name: 'Main' }]

/** The item of the line: it is priced at 1.000 KWD. */
const ITEMS = [
  {
    id: SCREEN_SALE_IDS.itemId,
    name: 'Widget',
    sku: 'WDG-1',
    barcode: null,
    sellingPrice: '1.000',
    costPrice: '0.500',
    availableStock: '100.000',
    trackStock: false,
    oemPartNumber: null,
    supplierPartNumber: null,
    alternatePartNumbers: null,
    categoryId: null,
  },
]

const fetchMock = jest.fn()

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
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.startsWith('/api/sales/tax-context')) {
      // The tax context of the company: the templates every person who is
      // allowed to price a document can read (review round 2, P1-1).
      return {
        ok: true,
        status: 200,
        json: async () => ({
          templates: TAX_TEMPLATES,
          defaultTemplateId: SCREEN_SALE_IDS.taxTemplateId,
        }),
      } as Response
    }
    if (url.startsWith('/api/customers')) {
      return { ok: true, status: 200, json: async () => CUSTOMERS } as Response
    }
    if (url.startsWith('/api/warehouses')) {
      return { ok: true, status: 200, json: async () => WAREHOUSES } as Response
    }
    if (url.startsWith('/api/items')) {
      return { ok: true, status: 200, json: async () => ({ data: ITEMS }) } as Response
    }
    if (url === '/api/sales' && init?.method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ id: 'sale-1', invoiceNo: 'INV-0001' }) } as Response
    }
    return { ok: true, status: 200, json: async () => [] } as Response
  })
})

afterEach(() => {
  cleanup()
})

describe('The invoice the cashier creates with a value added tax (review round 1, P1-1)', () => {
  it('shows and sends the total the route of the sale accepts', async () => {
    const user = userEvent.setup({ delay: null })

    const { container } = renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <SalesInvoiceDetailPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    expect(await screen.findByText('New Sales Invoice')).toBeInTheDocument()

    // The customer and the warehouse of the invoice.
    const customerField = screen.getByLabelText('Select Customer')
    await user.click(customerField)
    await user.type(customerField, 'John')
    await user.click(await screen.findByRole('option', { name: /John Doe/ }))

    await waitFor(() => {
      expect(container.querySelectorAll('select').length).toBeGreaterThan(0)
    })
    const warehouseSelect = Array.from(container.querySelectorAll('select')).find((select) =>
      Array.from(select.options).some((option) => option.value === SCREEN_SALE_IDS.warehouseId),
    )
    expect(warehouseSelect).toBeDefined()
    await user.selectOptions(warehouseSelect as HTMLSelectElement, SCREEN_SALE_IDS.warehouseId)

    // One line: the item of the catalogue, priced at 1.000 KWD.
    await user.click(screen.getByRole('button', { name: /Add Row/i }))
    const itemSearch = screen.getByPlaceholderText('Search items...')
    await user.type(itemSearch, 'Widget')
    await user.click(await screen.findByRole('option', { name: /Widget/ }))

    // The tax of the template is 5% of 1.000, and the total of the invoice is
    // the total the route accepts.
    await waitFor(() => {
      expect(screen.getAllByText('1.050').length).toBeGreaterThan(0)
    })
    expect(screen.getAllByText('0.050').length).toBeGreaterThan(0)

    // The request the screen sends carries the same total.
    await user.click(screen.getByRole('button', { name: 'Create Invoice' }))
    // The confirmation of the invoice carries the same label as the button that
    // opened it.
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Create Invoice' })).toHaveLength(2)
    })
    const confirmButtons = screen.getAllByRole('button', { name: 'Create Invoice' })
    await user.click(confirmButtons[confirmButtons.length - 1])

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

    // The body of the screen is the body the route test drives into the route.
    expect(body).toEqual(SCREEN_VAT_SALE_BODY)

    // The breakdown of the tax is in the request, so the route adds the same
    // exclusive tax to the total it accepts.
    expect(Array.isArray(body.taxBreakdown)).toBe(true)
    expect(body.taxBreakdown).toHaveLength(1)
    expect(compareMoney(body.tax, '0.050', 'KWD')).toBe(0)
    expect(compareMoney(body.total, '1.050', 'KWD')).toBe(0)
  })

  /**
   * Review round 2, P1-1 and P1-2: the cashier of a company without the
   * accounting module cannot read the tax templates. The screen then asks
   * the server to price the invoice, and it sends the tax of every line with
   * the request, so the route stores the tax of the lines.
   */
  it('asks the server to price the invoice when the tax templates cannot be read', async () => {
    const user = userEvent.setup({ delay: null })

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/sales/tax-context')) {
        // The accounting module refuses the read: the cashier has no
        // `viewAccounting`.
        return { ok: false, status: 403, json: async () => ({ error: 'Forbidden' }) } as Response
      }
      if (url.startsWith('/api/customers')) {
        return { ok: true, status: 200, json: async () => CUSTOMERS } as Response
      }
      if (url.startsWith('/api/warehouses')) {
        return { ok: true, status: 200, json: async () => WAREHOUSES } as Response
      }
      if (url.startsWith('/api/items')) {
        return { ok: true, status: 200, json: async () => ({ data: ITEMS }) } as Response
      }
      if (url === '/api/sales' && init?.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ id: 'sale-1', invoiceNo: 'INV-0001' }) } as Response
      }
      return { ok: true, status: 200, json: async () => [] } as Response
    })

    const { container } = renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <SalesInvoiceDetailPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    expect(await screen.findByText('New Sales Invoice')).toBeInTheDocument()

    const customerField = screen.getByLabelText('Select Customer')
    await user.click(customerField)
    await user.type(customerField, 'John')
    await user.click(await screen.findByRole('option', { name: /John Doe/ }))

    await waitFor(() => {
      expect(container.querySelectorAll('select').length).toBeGreaterThan(0)
    })
    const warehouseSelect = Array.from(container.querySelectorAll('select')).find((select) =>
      Array.from(select.options).some((option) => option.value === SCREEN_SALE_IDS.warehouseId),
    )
    await user.selectOptions(warehouseSelect as HTMLSelectElement, SCREEN_SALE_IDS.warehouseId)

    await user.click(screen.getByRole('button', { name: /Add Row/i }))
    const itemSearch = screen.getByPlaceholderText('Search items...')
    await user.type(itemSearch, 'Widget')
    await user.click(await screen.findByRole('option', { name: /Widget/ }))

    // The screen says that the tax is added when the invoice is saved.
    await waitFor(() => {
      expect(screen.getAllByText(/added when the invoice is saved/i).length).toBeGreaterThan(0)
    })

    await user.click(screen.getByRole('button', { name: 'Create Invoice' }))
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Create Invoice' })).toHaveLength(2)
    })
    const confirmButtons = screen.getAllByRole('button', { name: 'Create Invoice' })
    await user.click(confirmButtons[confirmButtons.length - 1])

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

    // The screen sends no tax and no total of its own: the server prices the
    // invoice.
    expect(body.taxComputedOnServer).toBe(true)
    expect(body.taxBreakdown).toBeUndefined()
    expect(compareMoney(body.tax, '0', 'KWD')).toBe(0)
    expect(body.total).toBe(0)
  })
})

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

import { cleanup, screen, waitFor, within } from '@testing-library/react'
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
  ItemModal: ({ isOpen, onCreated }: { isOpen: boolean; onCreated: (item: typeof mockCreatedItem) => void }) =>
    isOpen ? <button onClick={() => onCreated(mockCreatedItem)}>Save new item</button> : null,
  CustomerFormModal: ({ isOpen, onSaved }: { isOpen: boolean; onSaved: (customer: typeof mockCreatedCustomer) => void }) =>
    isOpen ? <button onClick={() => onSaved(mockCreatedCustomer)}>Save new customer</button> : null,
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

jest.mock('@/lib/utils/item-display', () => {
  const actual = jest.requireActual<typeof import('@/lib/utils/item-display')>('@/lib/utils/item-display')
  return {
    ...actual,
    buildItemSearchOption: (
      item: Parameters<typeof actual.buildItemSearchOption>[0] & { taxTemplateId?: string },
      ...options: [Parameters<typeof actual.buildItemSearchOption>[1], Parameters<typeof actual.buildItemSearchOption>[2]]
    ) => {
      const option = actual.buildItemSearchOption(item, ...options)
      return { ...option, data: { ...option.data, taxTemplateId: item.taxTemplateId } }
    },
  }
})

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

const mockCreatedCustomer = { ...CUSTOMERS[0], id: 'new-customer', name: 'New customer', taxExempt: true }
const mockCreatedItem = { id: 'new-item', name: 'New item', sellingPrice: '2.000', taxTemplateId: null as string | null }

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
  it.each([true, false])('uses the saved customer exemption of %s', async (taxExempt) => {
    CUSTOMERS[0].taxExempt = !taxExempt
    mockCreatedCustomer.taxExempt = taxExempt
    try {
      const user = userEvent.setup({ delay: null })
      renderWithIntl(
        <CompanyContextProvider value={KWD_COMPANY}><SalesInvoiceDetailPage /></CompanyContextProvider>,
        { locale: 'en' },
      )
      const customerField = screen.getByLabelText('Select Customer')
      await user.type(customerField, 'John')
      await user.click(await screen.findByRole('option', { name: /John Doe/ }))
      await user.click(screen.getByRole('button', { name: /Add Row/i }))
      await user.type(screen.getByPlaceholderText('Search items...'), 'Widget')
      await user.click(await screen.findByRole('option', { name: /Widget/ }))
      expect((await screen.findAllByText(taxExempt ? '1.050' : '1.000')).length).toBeGreaterThan(0)

      await user.click(customerField)
      await user.click(await screen.findByText('Create new customer'))
      await user.click(screen.getByRole('button', { name: 'Save new customer' }))

      const total = taxExempt ? '1.000' : '1.050'
      const row = screen.getAllByRole('row').at(-1)!
      expect(within(row).getByText(total)).toBeInTheDocument()
    } finally {
      CUSTOMERS[0].taxExempt = false
    }
  })

  it.each([
    { taxTemplateId: null, total: '2.100' },
    { taxTemplateId: 'vat-15', total: '2.300' },
  ])('replaces the old item template with $taxTemplateId', async ({ taxTemplateId, total }) => {
    mockCreatedItem.taxTemplateId = taxTemplateId
    const user = userEvent.setup({ delay: null })
    const originalFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith('/api/items')) {
        return { ok: true, json: async () => ({ data: [{ ...ITEMS[0], taxTemplateId: 'vat-10' }] }) } as Response
      }
      if (String(input).startsWith('/api/sales/tax-context')) {
        return { ok: true, json: async () => ({
          templates: [
            ...TAX_TEMPLATES,
            ...[10, 15].map(rate => ({
              ...TAX_TEMPLATES[0],
              id: `vat-${rate}`,
              items: [{ ...TAX_TEMPLATES[0].items[0], id: `vat-component-${rate}`, rate: String(rate) }],
            })),
          ],
          defaultTemplateId: SCREEN_SALE_IDS.taxTemplateId,
        }) } as Response
      }
      return originalFetch(input, init)
    })
    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}><SalesInvoiceDetailPage /></CompanyContextProvider>,
      { locale: 'en' },
    )
    await user.click(screen.getByRole('button', { name: /Add Row/i }))
    const itemSearch = screen.getByPlaceholderText('Search items...')
    await user.type(itemSearch, 'Widget')
    await user.click(await screen.findByRole('option', { name: /Widget/ }))
    expect((await screen.findAllByText('1.100')).length).toBeGreaterThan(0)

    await user.click(itemSearch)
    await user.click(await screen.findByText('Create new item'))
    await user.click(screen.getByRole('button', { name: 'Save new item' }))

    expect(await screen.findAllByText(total)).not.toHaveLength(0)
  })

  it.each([
    { lineDiscount: 0, subtotal: '1.000', tax: '0.050', total: '1.050' },
    { lineDiscount: 0.1, subtotal: '0.900', tax: '0.045', total: '0.945' },
  ])('shows and sends the total with a line discount of $lineDiscount', async ({ lineDiscount, subtotal, tax, total }) => {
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

    if (lineDiscount > 0) {
      const discount = screen.getAllByRole('spinbutton').at(-1)!
      await user.clear(discount)
      await user.type(discount, String(lineDiscount))
    }

    // The tax of the template is 5% of the net line, and the total of the invoice is
    // the total the route accepts.
    await waitFor(() => {
      expect(screen.getAllByText(total).length).toBeGreaterThan(0)
    })
    expect(screen.getAllByText(tax).length).toBeGreaterThan(0)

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
    if (lineDiscount === 0) expect(body).toEqual(SCREEN_VAT_SALE_BODY)
    expect(body.cartItems[0].discount).toBe(lineDiscount)
    expect(body.subtotal).toBe(subtotal)
    expect(compareMoney(body.discount, '0', 'KWD')).toBe(0)

    // The breakdown of the tax is in the request, so the route adds the same
    // exclusive tax to the total it accepts.
    expect(Array.isArray(body.taxBreakdown)).toBe(true)
    expect(body.taxBreakdown).toHaveLength(1)
    expect(compareMoney(body.tax, tax, 'KWD')).toBe(0)
    expect(compareMoney(body.total, total, 'KWD')).toBe(0)
  })

  it('blocks invoice creation while tax context is unavailable', async () => {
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

    const retry = await screen.findByRole('button', { name: 'Retry tax lookup' })
    expect(retry).toBeVisible()
    expect(retry).toHaveClass('min-h-[44px]', 'xl:min-h-0')
    expect(screen.getByRole('button', { name: 'Create Invoice' })).toBeDisabled()
    expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/sales' && init?.method === 'POST')).toBe(false)
  })
})

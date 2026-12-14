import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl as render } from '@/test-utils/intl'

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { ItemFormModal } from '@/components/modals/ItemFormModal'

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

const SALON_COMPANY: CompanyContext = {
  tenantId: 'tenant-salon',
  tenantSlug: 'salon-shop',
  tenantName: 'Salon Shop',
  businessType: 'salon',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

function createFetchMock() {
  return jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/categories?all=true') {
      return { ok: true, status: 200, json: async () => [] } as Response
    }
    if (url === '/api/suppliers?all=true') {
      return { ok: true, status: 200, json: async () => [] } as Response
    }
    if (url === '/api/accounting/tax-templates?all=true') {
      return { ok: true, status: 200, json: async () => [] } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

describe('ItemFormModal service kind toggle', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it.each([
    ['en', 'Name', 'SKU', 'Inventory', 'Unit', 'Pieces (pcs)'],
    ['ar', 'الاسم', 'رمز الصنف', 'المخزون', 'وحدة القياس', 'قطعة'],
  ] as const)('associates labels and presents units in %s', async (locale, name, sku, inventory, unit, pieces) => {
    const user = userEvent.setup({ delay: null })
    render(
      <CompanyContextProvider value={SALON_COMPANY}>
        <ItemFormModal isOpen={true} onClose={jest.fn()} onSaved={jest.fn()} editItem={null} />
      </CompanyContextProvider>,
      { locale },
    )
    expect(screen.getByRole('textbox', { name: new RegExp(name) })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: sku })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: inventory }))
    expect(screen.getByLabelText(unit)).toHaveValue('pcs')
    expect(screen.getByRole('option', { name: pieces })).toHaveValue('pcs')
  })

  it('opens a new item of a salon as a service', async () => {
    // The dialog of a salon is the dialog of a service: the kind of a new
    // item is a service, and not a product.
    render(
      <CompanyContextProvider value={SALON_COMPANY}>
        <ItemFormModal
          isOpen={true}
          onClose={jest.fn()}
          onSaved={jest.fn()}
          editItem={null}
        />
      </CompanyContextProvider>,
    )

    expect(await screen.findByPlaceholderText('e.g. 30')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Non-Inventory Item/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Track Batches\/Lots/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Track Serial Numbers/i)).not.toBeInTheDocument()
  })

  it('opens a new item of a retail company as a product', async () => {
    render(
      <CompanyContextProvider value={{ ...SALON_COMPANY, businessType: 'retail' }}>
        <ItemFormModal
          isOpen={true}
          onClose={jest.fn()}
          onSaved={jest.fn()}
          editItem={null}
        />
      </CompanyContextProvider>,
    )

    expect(await screen.findByLabelText(/Non-Inventory Item/i)).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('e.g. 30')).not.toBeInTheDocument()
  })

  it('shows duration and hides stock, batch, and serial fields when switching to service', async () => {
    const user = userEvent.setup({ delay: null })

    render(
      <CompanyContextProvider value={SALON_COMPANY}>
        <ItemFormModal
          isOpen={true}
          onClose={jest.fn()}
          onSaved={jest.fn()}
          editItem={null}
        />
      </CompanyContextProvider>,
    )

    // A salon opens on a service: the duration is asked and the flags of the
    // stock are not.
    expect(await screen.findByPlaceholderText('e.g. 30')).toBeInTheDocument()

    // Switch to product: the flags of the stock come back.
    await user.click(screen.getByText('Product'))

    await waitFor(() => {
      expect(screen.getByLabelText(/Non-Inventory Item/i)).toBeInTheDocument()
    })
    expect(screen.queryByPlaceholderText('e.g. 30')).not.toBeInTheDocument()

    // Switch back to service: the duration shows again and the stock flags of
    // the product are hidden (Salon 4.2 review item 6).
    await user.click(screen.getByText('Service'))

    await waitFor(() => {
      expect(screen.getByPlaceholderText('e.g. 30')).toBeInTheDocument()
    })
    expect(screen.queryByLabelText(/Non-Inventory Item/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Track Batches\/Lots/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Track Serial Numbers/i)).not.toBeInTheDocument()
  })

  it('sends a service without the flags of a stock when a salon creates an item', async () => {
    const user = userEvent.setup({ delay: null })
    const bodies: Array<Record<string, unknown>> = []

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/categories?all=true') {
        return { ok: true, status: 200, json: async () => [] } as Response
      }
      if (url === '/api/accounting/tax-templates?all=true') {
        return { ok: true, status: 200, json: async () => [] } as Response
      }
      if (url === '/api/items') {
        bodies.push(JSON.parse(String(init?.body ?? '{}')))
        return { ok: true, status: 200, json: async () => ({ id: 'item-1' }) } as Response
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: 'Unexpected URL: ' + url }),
      } as Response
    })

    render(
      <CompanyContextProvider value={SALON_COMPANY}>
        <ItemFormModal
          isOpen={true}
          onClose={jest.fn()}
          onSaved={jest.fn()}
          editItem={null}
        />
      </CompanyContextProvider>,
    )

    await user.type(await screen.findByRole('textbox', { name: /Name/i }), 'Haircut')
    await user.type(await screen.findByPlaceholderText('e.g. 30'), '30')

    await user.click(screen.getByRole('button', { name: /Create Service/i }))

    // The API refuses a service that tracks a stock, so the payload of a new
    // item of a salon carries the kind and the flags that go with it.
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toMatchObject({
      kind: 'service',
      durationMinutes: 30,
      trackStock: false,
      trackBatches: false,
      trackSerialNumbers: false,
    })
  })
})

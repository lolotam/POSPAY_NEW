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

    // Initially a product: stock/batch/serial checkboxes are shown and duration is hidden.
    expect(await screen.findByLabelText(/Non-Inventory Item/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Track Batches\/Lots/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Track Serial Numbers/i)).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('e.g. 30')).not.toBeInTheDocument()

    // Switch to service.
    await user.click(screen.getByText('Service'))

    await waitFor(() => {
      expect(screen.getByPlaceholderText('e.g. 30')).toBeInTheDocument()
    })
    expect(screen.queryByLabelText(/Non-Inventory Item/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Track Batches\/Lots/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Track Serial Numbers/i)).not.toBeInTheDocument()

    // Switch back to product: duration hides and the stock flags of the product
    // are restored (Salon 4.2 review item 6), so the item is tracked again and
    // the batch/serial options come back.
    await user.click(screen.getByText('Product'))

    await waitFor(() => {
      expect(screen.queryByPlaceholderText('e.g. 30')).not.toBeInTheDocument()
    })
    const nonInventoryCheckbox = screen.getByLabelText(/Non-Inventory Item/i)
    expect(nonInventoryCheckbox).toBeInTheDocument()
    expect(nonInventoryCheckbox).not.toBeChecked()

    expect(screen.getByLabelText(/Track Batches\/Lots/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Track Serial Numbers/i)).toBeInTheDocument()
  })
})

import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

// Importing `@/hooks` barrel transitively evaluates `usePermission` -> `next-auth/react` (ESM) & `next/server`.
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

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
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

const EDIT_ITEM: NonNullable<React.ComponentProps<typeof ItemFormModal>['editItem']> = {
  id: 'item-1',
  name: 'Brake Pad',
  sku: 'BP-001',
  barcode: null,
  categoryId: null,
  costPrice: '2',
  sellingPrice: '3.13',
  currentStock: '10',
  minStock: '2',
  unit: 'pcs',
  isActive: true,
  trackStock: true,
  trackBatches: false,
  trackSerialNumbers: false,
  oemPartNumber: null,
  alternatePartNumbers: null,
  brand: null,
  condition: 'new',
  supplierId: null,
  supplierPartNumber: null,
  leadTimeDays: null,
  weight: null,
  dimensions: null,
  warrantyMonths: null,
  imageUrl: null,
  supersededBy: null,
  preparationTime: null,
  allergens: null,
  calories: null,
  isVegetarian: false,
  isVegan: false,
  isGlutenFree: false,
  spiceLevel: null,
  availableFrom: null,
  availableTo: null,
  pluCode: null,
  shelfLifeDays: null,
  storageTemp: null,
  expiryDate: null,
  isGiftCard: false,
  taxTemplateId: null,
}

function createFetchMock() {
  return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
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
    if (url === '/api/ai/validate-action' && init?.method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ warnings: [] }) } as Response
    }
    if (url === '/api/items/item-1' && init?.method === 'PUT') {
      return { ok: true, status: 200, json: async () => ({ id: 'item-1' }) } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

describe('ItemFormModal pricing tab', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('displays Margin 36.1% and Markup 56.5% for cost 2 and selling 3.13, then submits updated sellingPrice 3.125', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    const onSaved = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ItemFormModal
          isOpen={true}
          onClose={onClose}
          onSaved={onSaved}
          editItem={EDIT_ITEM}
        />
      </CompanyContextProvider>,
    )

    const pricingTab = await screen.findByRole('button', { name: 'Pricing' })
    await user.click(pricingTab)

    expect(screen.getByText('Margin')).toBeInTheDocument()
    expect(screen.getByText('36.1%')).toBeInTheDocument()
    expect(screen.getByText('Markup')).toBeInTheDocument()
    expect(screen.getByText('56.5%')).toBeInTheDocument()

    const [costInput, sellingInput] = screen.getAllByRole('spinbutton')
    expect(costInput).toBeDisabled()
    expect(costInput).toHaveValue(2)
    expect(sellingInput).toHaveValue(3.13)

    await user.clear(sellingInput)
    await user.type(sellingInput, '3.125')
    expect(sellingInput).toHaveValue(3.125)

    await user.click(screen.getByRole('button', { name: 'Update Product' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/items/item-1',
        expect.objectContaining({
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    })

    const putCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/items/item-1' && init?.method === 'PUT',
    )
    const payload = JSON.parse(putCall[1].body)
    expect(payload.costPrice).toBe(2)
    expect(payload.sellingPrice).toBe(3.125)

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith({ id: 'item-1' })
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })
})

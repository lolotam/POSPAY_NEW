/**
 * The supplier picker of the item form (security review, round 2).
 *
 * The options of the supplier are capped at 50 rows, so a company with more
 * suppliers could never reach the 51st one from the form: the picker has to
 * search the server, and it has to load the supplier an item already carries
 * by id.
 */

// The modal pulls the ui-sdk and the message catalogues in, so the render of a
// whole suite run is slower than the default timeout of a test.
jest.setTimeout(30000)

import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

jest.mock('@/hooks', () => ({
  useTerminology: () => ({
    item: 'Item',
    editItem: 'Edit Item',
    newItem: 'New Item',
    category: 'Category',
    categoryPlaceholder: 'Select Category',
  }),
  useSmartWarnings: () => ({
    warnings: [],
    loading: false,
    checkWarnings: jest.fn(async () => []),
    clearWarnings: jest.fn(),
  }),
}))

jest.mock('@/hooks/useCurrency', () => ({
  useCurrency: () => ({ currency: 'KWD', fCurrency: () => '', currencySymbol: 'KWD' }),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => null,
}))

jest.mock('@/components/modals/CategoryModal', () => ({ CategoryModal: () => null }))
jest.mock('@/components/modals/SupplierModal', () => ({ SupplierModal: () => null }))
jest.mock('@/components/modals/VehicleMakeModal', () => ({ VehicleMakeModal: () => null }))
jest.mock('@/components/modals/VehicleModelModal', () => ({ VehicleModelModal: () => null }))
jest.mock('@/components/ai/SmartWarningBanner', () => ({ SmartWarningBanner: () => null }))

import { ItemFormModal } from '@/components/modals/ItemFormModal'
import { clearAsyncSelectCache } from '@/components/ui/async-creatable-select'

// jsdom lacks the APIs the ui-sdk Modal uses.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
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
  // The ui-sdk style layer reads the paint timing entries.
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      writable: true,
      value: () => [],
    })
  }
})

const FIRST_FIFTY = Array.from({ length: 50 }, (_, index) => ({
  id: `sup-${index + 1}`,
  name: `Supplier ${String(index + 1).padStart(2, '0')}`,
}))
const FIFTY_FIRST = { id: 'sup-51', name: 'Supplier 51' }
const ALL_SUPPLIERS = [...FIRST_FIFTY, FIFTY_FIRST]

let fetchMock: jest.Mock

function jsonResponse(body: unknown) {
  return { ok: true, status: 200, json: async () => body }
}

beforeEach(() => {
  clearAsyncSelectCache()
  fetchMock = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/api/suppliers/options')) {
      const params = new URL(url, 'http://localhost').searchParams
      const id = params.get('id')
      if (id) {
        const found = ALL_SUPPLIERS.find((s) => s.id === id)
        return jsonResponse(found ? [found] : [])
      }
      const search = params.get('search')?.toLowerCase() || ''
      // The server answers the whole list, filtered by name; the picker of the
      // form asks for it instead of filtering the first 50 rows it loaded once.
      const rows = search
        ? ALL_SUPPLIERS.filter((s) => s.name.toLowerCase().includes(search))
        : FIRST_FIFTY
      return jsonResponse(rows)
    }
    return jsonResponse([])
  })
  global.fetch = fetchMock as unknown as typeof fetch
})

const EDIT_ITEM = {
  id: 'item-1',
  name: 'Brake pad',
  sku: 'BP-1',
  barcode: null,
  categoryId: null,
  costPrice: '10.000',
  sellingPrice: '20.000',
  currentStock: '0',
  minStock: '0',
  unit: 'pcs',
  isActive: true,
  trackStock: true,
  trackBatches: false,
  trackSerialNumbers: false,
  oemPartNumber: null,
  alternatePartNumbers: null,
  brand: null,
  condition: null,
  supplierId: FIFTY_FIRST.id,
  supplierPartNumber: null,
  leadTimeDays: null,
  weight: null,
  dimensions: null,
  warrantyMonths: null,
  imageUrl: null,
  supersededBy: null,
  isGiftCard: false,
  taxTemplateId: null,
} as never

describe('the supplier picker of the item form', () => {
  it('reaches the 51st supplier of the company by a server-side search', async () => {
    const user = userEvent.setup()
    render(<ItemFormModal isOpen onClose={() => {}} onSaved={() => {}} />)

    await user.click(await screen.findByRole('button', { name: 'Supplier' }))

    const input = (await screen.findByLabelText('Select Supplier')) as HTMLInputElement
    await user.click(input)
    await user.type(input, 'Supplier 51')

    const option = await screen.findByText('Supplier 51', {}, { timeout: 4000 })
    await user.click(option)

    // The search went to the server, and the supplier that the first 50 rows
    // never carry is the one the form now holds.
    await waitFor(() => {
      const searched = fetchMock.mock.calls
        .map((call) => String(call[0]))
        .filter((url) => url.includes('search=Supplier'))
      expect(searched.length).toBeGreaterThan(0)
    })
    await waitFor(() => expect(input.value).toBe('Supplier 51'))
  })

  it('loads the supplier the item already carries when editing', async () => {
    const user = userEvent.setup()
    render(<ItemFormModal isOpen onClose={() => {}} onSaved={() => {}} editItem={EDIT_ITEM} />)

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(`/api/suppliers/options?id=${FIFTY_FIRST.id}`)
    })

    await user.click(await screen.findByRole('button', { name: 'Supplier' }))

    const input = (await screen.findByLabelText('Select Supplier')) as HTMLInputElement
    await waitFor(() => expect(input.value).toBe(FIFTY_FIRST.name))
  })
})

import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import POSPage from '../page'
import { toast } from '@/components/ui/toast'

/**
 * PR #427 Codex P1 (PRRT_kwDOWEI51s7IPHew): barcode packaging-unit scan gate.
 *
 * Until unit-aware checkout exists, scanning a non-base packaging barcode
 * (for example a carton of 24) must warn the cashier, clear the search input,
 * and add zero lines to the cart instead of adding 1 base piece at base price.
 */

const itemId = '10000000-0000-4000-8000-000000000010'
const warehouseId = '10000000-0000-4000-8000-000000000005'
const cartonItemUnitId = '20000000-0000-4000-8000-000000000001'
const pcsItemUnitId = '20000000-0000-4000-8000-000000000002'

const mockPermissions: Record<string, boolean> = {
  takeRestaurantOrders: false,
  processReturns: true,
  createSales: true,
}

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'super-shop' }),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/super-shop/pos',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'staff-1' } }, status: 'authenticated' }),
}))

jest.mock('@/hooks/usePermission', () => ({
  usePermission: (permission: string) => mockPermissions[permission] ?? false,
  useAllowedOrderTypes: () => [],
}))

jest.mock('@/hooks/usePrint', () => ({
  quickPrint: jest.fn(async () => true),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

jest.mock('@/components/modals', () => ({
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

interface MockCartLine {
  cartLineId: string
  name: string
  quantity: number
  unitPrice: number
}

jest.mock('@/components/pos', () => ({
  ShiftOpenModal: () => null,
  ShiftCloseModal: () => null,
  DiscountModal: () => null,
  HeldSalesModal: () => null,
  ReturnLookupModal: () => null,
  VehicleMismatchDialog: () => null,
  PendingAttemptDialog: () => null,
  ProductGrid: ({
    search,
    onSearchChange,
    posWarehouseName,
  }: {
    search: string
    onSearchChange: (value: string) => void
    posWarehouseName: string | null
  }) => (
    <div>
      <span data-testid="pos-warehouse-name">{posWarehouseName ?? ''}</span>
      <input
        data-testid="pos-search-input"
        aria-label="Scan barcode or search items"
        value={search}
        onChange={(event) => onSearchChange(event.target.value)}
      />
    </div>
  ),
  CartPanel: ({ cart }: { cart: MockCartLine[] }) => (
    <div data-testid="pos-cart-panel">
      <span data-testid="cart-count">{cart.length}</span>
      {cart.map((line) => (
        <div key={line.cartLineId} data-testid="cart-line">
          <span data-testid="cart-line-name">{line.name}</span>
          <span data-testid="cart-line-qty">{line.quantity}</span>
          <span data-testid="cart-line-price">{line.unitPrice.toFixed(3)}</span>
        </div>
      ))}
    </div>
  ),
  POSPaymentModal: () => null,
  SaleSuccessModal: () => null,
}))

const SUPERMARKET_COMPANY: CompanyContext = {
  tenantId: 'tenant-super',
  tenantSlug: 'super-shop',
  tenantName: 'Super Shop',
  businessType: 'supermarket',
  role: 'cashier',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

describe('POS barcode packaging scan gate (PR #427 Codex P1)', () => {
  const fetchMock = jest.fn()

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
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }))
    if (typeof performance.getEntriesByType !== 'function') {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: () => [],
      })
    }
  })

  beforeEach(() => {
    localStorage.clear()
    jest.clearAllMocks()
    global.fetch = fetchMock as unknown as typeof fetch
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : String(input)
      const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
      if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
      if (url.startsWith('/api/warehouses')) {
        return ok([{ id: warehouseId, name: 'Main WH', isActive: true }])
      }
      if (url.startsWith('/api/pos-profiles')) return ok([])
      if (url.startsWith('/api/pos-opening-entries?current=true')) {
        return ok({
          shift: {
            id: '10000000-0000-4000-8000-000000000004',
            entryNumber: 'OPEN-1',
            branchId: 'branch-1',
            openingTime: '2026-12-18T08:00:00.000Z',
            status: 'open',
            warehouse: { id: warehouseId, name: 'Main WH' },
            posProfile: {
              id: 'prof-1',
              name: 'Main',
              costCenterId: null,
              applyDiscountOn: 'subtotal',
              allowRateChange: true,
              allowDiscountChange: true,
              maxDiscountPercent: '100',
              requirePayment: false,
              printReceiptOnComplete: false,
              skipPrintPreview: true,
              printReceiptFormat: '80mm',
              receiptHeader: null,
              receiptFooter: null,
              showLogoOnReceipt: false,
              paymentMethods: [
                { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
              ],
            },
          },
        })
      }
      if (url.startsWith('/api/items/barcode-lookup')) {
        if (url.includes('barcode=000124')) {
          return ok({
            id: itemId,
            name: 'Water',
            sku: 'WD',
            sellingPrice: '0.350',
            resolvedPrice: '7.800',
            isBase: false,
            conversionFactor: '24',
            itemUnitId: cartonItemUnitId,
            unitCode: 'carton',
            allowSale: true,
            isActive: true,
            isWeighable: false,
            trackSerialNumbers: false,
            requiresWholeQuantity: false,
            currentStock: '48',
            availableStock: '48',
            trackStock: true,
          })
        }
        if (url.includes('barcode=000123')) {
          return ok({
            id: itemId,
            name: 'Water',
            sku: 'WD',
            sellingPrice: '0.350',
            resolvedPrice: '0.350',
            isBase: true,
            conversionFactor: '1',
            itemUnitId: pcsItemUnitId,
            unitCode: 'pcs',
            allowSale: true,
            isActive: true,
            isWeighable: false,
            trackSerialNumbers: false,
            requiresWholeQuantity: false,
            currentStock: '48',
            availableStock: '48',
            trackStock: true,
            quantityIncrement: '1',
          })
        }
        if (url.includes('barcode=000125')) {
          return {
            ok: false,
            status: 400,
            json: async () => ({
              code: 'UOM_CONTEXT_NOT_ALLOWED',
              error: 'The selected unit is not allowed for this transaction context',
            }),
          }
        }
        if (url.includes('barcode=000126')) {
          return ok({
            id: itemId,
            name: 'Water',
            sku: 'WD',
            sellingPrice: '0.350',
            resolvedPrice: '0.350',
            isBase: true,
            conversionFactor: '1',
            itemUnitId: pcsItemUnitId,
            unitCode: 'pcs',
            allowSale: false,
            isActive: true,
            isWeighable: false,
            trackSerialNumbers: false,
            requiresWholeQuantity: false,
            currentStock: '48',
            availableStock: '48',
            trackStock: true,
            quantityIncrement: '1',
          })
        }
        return { ok: false, status: 404, json: async () => ({}) }
      }
      if (url.startsWith('/api/pos/performers')) return ok([{ id: 'staff-1', name: 'Amina' }])
      if (url.startsWith('/api/items')) return ok({ data: [], pagination: { total: 0 } })
      if (url.startsWith('/api/tenant')) {
        return ok({ name: 'Super Shop', currency: 'KWD', taxRate: '0', taxInclusive: false })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/settings')) return ok({})
      return ok([])
    })
  })

  async function renderAndWaitReady(): Promise<HTMLInputElement> {
    renderWithIntl(
      <CompanyContextProvider value={SUPERMARKET_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )
    await waitFor(() => {
      expect(screen.getByTestId('pos-warehouse-name')).toHaveTextContent('Main WH')
    })
    return screen.getByTestId('pos-search-input') as HTMLInputElement
  }

  it('blocks a non-base packaging barcode, warns with the unit code, clears search, and adds no cart line', async () => {
    const searchInput = await renderAndWaitReady()
    fireEvent.change(searchInput, { target: { value: '000124' } })

    await waitFor(
      () => {
        expect(
          fetchMock.mock.calls.some(([url]) =>
            String(url) === `/api/items/barcode-lookup?barcode=000124&warehouseId=${warehouseId}`,
          ),
        ).toBe(true)
        expect(toast.warning).toHaveBeenCalled()
      },
      { timeout: 3000 },
    )

    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('carton'))
    await waitFor(() => {
      expect(searchInput.value).toBe('')
    })
    expect(screen.getByTestId('cart-count')).toHaveTextContent('0')
    expect(screen.queryByTestId('cart-line')).not.toBeInTheDocument()
  }, 20000)

  it('adds a base-unit barcode scan to the cart at 0.350 without warning', async () => {
    const searchInput = await renderAndWaitReady()
    fireEvent.change(searchInput, { target: { value: '000123' } })

    await waitFor(
      () => {
        expect(screen.getByTestId('cart-count')).toHaveTextContent('1')
      },
      { timeout: 3000 },
    )

    expect(toast.warning).not.toHaveBeenCalled()
    expect(screen.getByTestId('cart-line-name')).toHaveTextContent('Water')
    expect(screen.getByTestId('cart-line-qty')).toHaveTextContent('1')
    expect(screen.getByTestId('cart-line-price')).toHaveTextContent('0.350')
    await waitFor(() => {
      expect(searchInput.value).toBe('')
    })
  }, 20000)

  it('shows toast.error for a purchase-only barcode (UOM_CONTEXT_NOT_ALLOWED), clears search, and adds no cart line', async () => {
    const searchInput = await renderAndWaitReady()
    fireEvent.change(searchInput, { target: { value: '000125' } })

    await waitFor(
      () => {
        expect(toast.error).toHaveBeenCalledWith(
          'The selected unit is not allowed for this transaction context',
        )
      },
      { timeout: 3000 },
    )

    await waitFor(() => {
      expect(searchInput.value).toBe('')
    })
    expect(screen.getByTestId('cart-count')).toHaveTextContent('0')
    expect(screen.queryByTestId('cart-line')).not.toBeInTheDocument()
  }, 20000)

  it('ignores a stale barcode lookup response after the search input changes', async () => {
    const defaultImpl = fetchMock.getMockImplementation()
    type MockFetchResponse = { ok: boolean; status: number; json: () => Promise<unknown> }
    let lookupStarted = false
    let resolveLookup!: (value: Response | MockFetchResponse) => void

    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      if (url === `/api/items/barcode-lookup?barcode=000124&warehouseId=${warehouseId}`) {
        lookupStarted = true
        return new Promise<Response | MockFetchResponse>((resolve) => {
          resolveLookup = resolve
        })
      }
      return defaultImpl ? defaultImpl(input, init) : Promise.resolve({ ok: false, status: 404, json: async () => ({}) })
    })

    const searchInput = await renderAndWaitReady()
    fireEvent.change(searchInput, { target: { value: '000124' } })

    await waitFor(
      () => {
        expect(lookupStarted).toBe(true)
      },
      { timeout: 3000 },
    )

    fireEvent.change(searchInput, { target: { value: 'Milk' } })
    expect(searchInput.value).toBe('Milk')

    await act(async () => {
      resolveLookup({
        ok: true,
        status: 200,
        json: async () => ({
          id: itemId,
          name: 'Water',
          sku: 'WD',
          sellingPrice: '0.350',
          resolvedPrice: '7.800',
          isBase: false,
          conversionFactor: '24',
          itemUnitId: cartonItemUnitId,
          unitCode: 'carton',
          allowSale: true,
          isActive: true,
          isWeighable: false,
          trackSerialNumbers: false,
          requiresWholeQuantity: false,
          currentStock: '48',
          availableStock: '48',
          trackStock: true,
        }),
      })
      for (let tick = 0; tick < 5; tick += 1) {
        await Promise.resolve()
      }
    })

    expect(toast.warning).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
    expect(searchInput.value).toBe('Milk')
    expect(screen.getByTestId('cart-count')).toHaveTextContent('0')
    expect(screen.queryByTestId('cart-line')).not.toBeInTheDocument()
  }, 20000)

  it('refuses a barcode lookup with allowSale: false on the client, clears search, and adds no cart line', async () => {
    const searchInput = await renderAndWaitReady()
    fireEvent.change(searchInput, { target: { value: '000126' } })

    await waitFor(
      () => {
        expect(toast.error).toHaveBeenCalledWith(
          'The selected unit is not allowed for this transaction context',
        )
      },
      { timeout: 3000 },
    )

    await waitFor(() => {
      expect(searchInput.value).toBe('')
    })
    expect(screen.getByTestId('cart-count')).toHaveTextContent('0')
    expect(screen.queryByTestId('cart-line')).not.toBeInTheDocument()
  }, 20000)

  it('stays silent on a 404 barcode lookup when the cashier types an item name', async () => {
    const searchInput = await renderAndWaitReady()
    fireEvent.change(searchInput, { target: { value: 'UnknownItem' } })

    await waitFor(
      () => {
        expect(
          fetchMock.mock.calls.some(
            ([url]) =>
              String(url) === `/api/items/barcode-lookup?barcode=UnknownItem&warehouseId=${warehouseId}`,
          ),
        ).toBe(true)
      },
      { timeout: 3000 },
    )

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.warning).not.toHaveBeenCalled()
    expect(searchInput.value).toBe('UnknownItem')
    expect(screen.getByTestId('cart-count')).toHaveTextContent('0')
    expect(screen.queryByTestId('cart-line')).not.toBeInTheDocument()
  }, 20000)

  it('re-runs the lookup when the same barcode is cleared and scanned again within 300ms', async () => {
    const defaultImpl = fetchMock.getMockImplementation()
    if (!defaultImpl) {
      throw new Error('Expected default fetchMock implementation')
    }
    let lookupCalls = 0
    let resolveFirst!: (value: { ok: boolean; status: number; json: () => Promise<unknown> }) => void
    const firstLookup = new Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>((resolve) => {
      resolveFirst = resolve
    })

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      if (url === `/api/items/barcode-lookup?barcode=000124&warehouseId=${warehouseId}`) {
        lookupCalls += 1
        if (lookupCalls === 1) {
          return firstLookup
        }
      }
      return defaultImpl(input, init)
    })

    const searchInput = await renderAndWaitReady()
    fireEvent.change(searchInput, { target: { value: '000124' } })

    await waitFor(
      () => {
        expect(lookupCalls).toBe(1)
      },
      { timeout: 3000 },
    )

    fireEvent.change(searchInput, { target: { value: '' } })
    await act(async () => {
      resolveFirst({
        ok: true,
        status: 200,
        json: async () => ({
          id: itemId,
          name: 'Water',
          sku: 'WD',
          sellingPrice: '0.350',
          resolvedPrice: '7.800',
          isBase: false,
          conversionFactor: '24',
          itemUnitId: cartonItemUnitId,
          unitCode: 'carton',
          allowSale: true,
          isActive: true,
          isWeighable: false,
          trackSerialNumbers: false,
          requiresWholeQuantity: false,
          currentStock: '48',
          availableStock: '48',
          trackStock: true,
        }),
      })
      for (let i = 0; i < 5; i += 1) {
        await Promise.resolve()
      }
    })

    expect(toast.warning).not.toHaveBeenCalled()

    // Re-scan the same barcode immediately (well within 300ms)
    fireEvent.change(searchInput, { target: { value: '000124' } })

    await waitFor(
      () => {
        expect(lookupCalls).toBe(2)
        expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('carton'))
      },
      { timeout: 3000 },
    )

    await waitFor(() => {
      expect(searchInput.value).toBe('')
    })
    expect(screen.getByTestId('cart-count')).toHaveTextContent('0')
    expect(screen.queryByTestId('cart-line')).not.toBeInTheDocument()
  }, 20000)

  it('aborts and ignores an in-flight barcode lookup when POS unmounts', async () => {
    const defaultImpl = fetchMock.getMockImplementation()
    if (!defaultImpl) {
      throw new Error('Expected default fetchMock implementation')
    }
    let lookupStarted = false
    let capturedSignal: AbortSignal | undefined
    let resolveLookup!: (value: { ok: boolean; status: number; json: () => Promise<unknown> }) => void
    const pendingLookup = new Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>((resolve) => {
      resolveLookup = resolve
    })

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      if (url === `/api/items/barcode-lookup?barcode=000124&warehouseId=${warehouseId}`) {
        lookupStarted = true
        capturedSignal = init?.signal ?? undefined
        return pendingLookup
      }
      return defaultImpl(input, init)
    })

    const { unmount } = renderWithIntl(
      <CompanyContextProvider value={SUPERMARKET_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )
    await waitFor(() => {
      expect(screen.getByTestId('pos-warehouse-name')).toHaveTextContent('Main WH')
    })

    const searchInput = screen.getByTestId('pos-search-input') as HTMLInputElement
    fireEvent.change(searchInput, { target: { value: '000124' } })

    await waitFor(
      () => {
        expect(lookupStarted).toBe(true)
      },
      { timeout: 3000 },
    )

    unmount()
    expect(capturedSignal?.aborted).toBe(true)

    await act(async () => {
      resolveLookup({
        ok: true,
        status: 200,
        json: async () => ({
          id: itemId,
          name: 'Water',
          sku: 'WD',
          sellingPrice: '0.350',
          resolvedPrice: '7.800',
          isBase: false,
          conversionFactor: '24',
          itemUnitId: cartonItemUnitId,
          unitCode: 'carton',
          allowSale: true,
          isActive: true,
          isWeighable: false,
          trackSerialNumbers: false,
          requiresWholeQuantity: false,
          currentStock: '48',
          availableStock: '48',
          trackStock: true,
        }),
      })
      for (let i = 0; i < 5; i += 1) {
        await Promise.resolve()
      }
    })

    expect(toast.warning).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  }, 20000)
})

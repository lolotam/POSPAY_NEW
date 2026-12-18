import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import POSPage from '../page'
import { toast } from '@/components/ui/toast'

/**
 * A return is not an order of the restaurant.
 *
 * The role of the sales manager of a company processes the returns and never
 * takes the orders of the restaurant. While a return is built, the lines of
 * the return are the lines of the invoice that is returned, so the role that
 * processes the returns may add them. Outside the return the gate of the
 * taking of the orders stays the one it was: a restaurant order is never
 * written by a role that may not take it.
 */

const saleId = '10000000-0000-4000-8000-000000000001'
const saleLineId = '10000000-0000-4000-8000-000000000002'
const itemId = '10000000-0000-4000-8000-000000000003'

/** The permissions of the person, as the screen reads them. */
const mockPermissions: Record<string, boolean> = {
  takeRestaurantOrders: false,
  processReturns: true,
  createSales: true,
}

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'resto-shop' }),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/resto-shop/pos',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'staff-1' } }, status: 'authenticated' }),
}))

jest.mock('@/hooks/usePermission', () => ({
  usePermission: (permission: string) => mockPermissions[permission] ?? false,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway', 'delivery', 'drive_through'],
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

jest.mock('@/components/pos', () => ({
  ShiftOpenModal: () => null,
  ShiftCloseModal: () => null,
  DiscountModal: () => null,
  HeldSalesModal: () => null,
  ReturnLookupModal: ({
    onLoadSaleForReturn,
  }: {
    onLoadSaleForReturn: (sale: unknown) => void
  }) => (
    <button
      type="button"
      onClick={() =>
        onLoadSaleForReturn({
          id: '10000000-0000-4000-8000-000000000001',
          invoiceNo: 'INV-100',
          createdAt: '2026-12-18T10:00:00.000Z',
          total: '15.000',
          customer: null,
          items: [
            {
              id: '10000000-0000-4000-8000-000000000002',
              itemId: '10000000-0000-4000-8000-000000000003',
              itemName: 'Hummus',
              quantity: '1.000',
              unitPrice: '15.000',
              total: '15.000',
              item: { isGiftCard: false, kind: 'product' },
              performers: [],
            },
          ],
        })
      }
    >
      load-return-sale
    </button>
  ),
  VehicleMismatchDialog: () => null,
  PendingAttemptDialog: () => null,
  ProductGrid: ({ onAddToCart }: { onAddToCart: (item: unknown) => void }) => (
    <button
      type="button"
      onClick={() =>
        onAddToCart({
          id: '10000000-0000-4000-8000-000000000003',
          name: 'Hummus',
          sku: null,
          barcode: null,
          sellingPrice: '15.000',
          currentStock: '100.000',
          reservedStock: '0',
          availableStock: '100.000',
          trackStock: true,
          alternatePartNumbers: null,
          categoryId: null,
        })
      }
    >
      add-item
    </button>
  ),
  CartPanel: ({
    cart,
    onRemoveFromCart,
  }: {
    cart: { cartLineId: string; name: string; quantity: number }[]
    onRemoveFromCart: (cartLineId: string) => void
  }) => (
    <div>
      <span data-testid="cart-count">{cart.length}</span>
      {cart.map(line => (
        <div key={line.cartLineId}>
          <span data-testid="cart-line">{line.name}</span>
          <button type="button" onClick={() => onRemoveFromCart(line.cartLineId)}>
            remove-line
          </button>
        </div>
      ))}
    </div>
  ),
  POSPaymentModal: () => null,
  SaleSuccessModal: () => null,
}))

const RESTAURANT_COMPANY: CompanyContext = {
  tenantId: 'tenant-resto',
  tenantSlug: 'resto-shop',
  tenantName: 'Resto Shop',
  businessType: 'restaurant',
  role: 'sales_manager',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

describe('the register of the restaurant and the lines of a return', () => {
  const fetchMock = jest.fn()

  beforeAll(async () => {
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
    // The modifiers of the menu are off in this suite: the line of the grid
    // goes straight to the cart, so the gate of the permissions is the only
    // thing that can stop it.
    const config = await import('@/hooks/usePOSBusinessConfig')
    const original = config.usePOSBusinessConfig
    jest.spyOn(config, 'usePOSBusinessConfig').mockImplementation(() => ({
      ...original(),
      enableModifiers: false,
    }))
  })

  beforeEach(() => {
    localStorage.clear()
    jest.clearAllMocks()
    global.fetch = fetchMock as unknown as typeof fetch
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : String(input)
      const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
      if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
      if (url.startsWith('/api/pos-opening-entries?current=true')) {
        return ok({
          shift: {
            id: '10000000-0000-4000-8000-000000000004',
            entryNumber: 'OPEN-1',
            branchId: 'branch-1',
            openingTime: '2026-12-18T08:00:00.000Z',
            status: 'open',
            warehouse: { id: '10000000-0000-4000-8000-000000000005', name: 'Main WH' },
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
      if (url.startsWith('/api/sales/' + saleId)) {
        // The invoice that is returned: one line of hummus, nothing returned
        // against it yet.
        return ok({
          total: '15.000',
          subtotal: '15.000',
          discountAmount: '0.000',
          refundableTenders: [],
          items: [
            {
              id: saleLineId,
              itemId,
              itemName: 'Hummus',
              unitPrice: '15.000',
              quantity: '1.000',
              total: '15.000',
            },
          ],
          returns: [],
        })
      }
      if (url.startsWith('/api/pos/performers')) return ok([{ id: 'staff-1', name: 'Amina' }])
      if (url.startsWith('/api/items')) return ok({ data: [], pagination: { total: 0 } })
      if (url.startsWith('/api/tenant')) {
        return ok({ name: 'Resto Shop', currency: 'KWD', taxRate: '0', taxInclusive: false })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/settings')) return ok({})
      return ok([])
    })
  })

  it('lets the role that processes the returns add a line of the return', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={RESTAURANT_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    // The invoice of the return is loaded: the cart of the return holds the
    // line of the invoice.
    await user.click(await screen.findByRole('button', { name: 'load-return-sale' }))
    await waitFor(() => {
      expect(screen.getByTestId('cart-count')).toHaveTextContent('1')
    })

    // The cashier takes the line out of the return.
    await user.click(screen.getByRole('button', { name: 'remove-line' }))
    await waitFor(() => {
      expect(screen.getByTestId('cart-count')).toHaveTextContent('0')
    })

    // And he takes it back from the grid of the products: the line of a
    // return is the work of the role that processes the returns.
    await user.click(screen.getByRole('button', { name: 'add-item' }))
    await waitFor(() => {
      expect(screen.getByTestId('cart-count')).toHaveTextContent('1')
    })
    expect(screen.getByTestId('cart-line')).toHaveTextContent('Hummus')
    expect(toast.success).toHaveBeenCalled()
  }, 20000)

  it('keeps the order of the restaurant with the role that takes the orders', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={RESTAURANT_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    // Outside the return, the role that never takes the orders of the
    // restaurant writes no order of the restaurant.
    await user.click(await screen.findByRole('button', { name: 'add-item' }))
    await waitFor(() => {
      expect(screen.getByTestId('cart-count')).toHaveTextContent('0')
    })
    expect(screen.queryByTestId('cart-line')).not.toBeInTheDocument()
  }, 20000)
})

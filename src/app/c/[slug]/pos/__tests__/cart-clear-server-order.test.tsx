import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { beginIntent, persistAttempt } from '@/lib/pos/checkout-intent'
import POSPage from '../page'

/**
 * Clearing a cart that belongs to an open restaurant order asks what to do
 * with the server order: Park keeps it open and clears the local cart; Cancel
 * cancels it through the API and clears the cart only when the server agrees.
 */

const ORDER_ID = '20000000-0000-4000-8000-000000000001'
const ITEM_ID = '20000000-0000-4000-8000-000000000002'
const SHIFT_ID = '20000000-0000-4000-8000-000000000004'
const ORDER_UPDATED_AT = '2026-12-19T08:00:00.000Z'
const ORDER_LATEST_UPDATED_AT = '2026-12-19T09:00:00.000Z'

const mockPermissions: Record<string, boolean> = {
  takeRestaurantOrders: true,
  manageRestaurantOrders: true,
  createSales: true,
  processReturns: true,
}
let mockPermissionsPending = false
let mockPermissionsStale = false
let mockAllowedOrderTypes: Array<'dine_in' | 'takeaway' | 'delivery' | 'drive_through'> =
  ['dine_in', 'takeaway', 'delivery', 'drive_through']

let orderHasSent = false
let orderType = 'dine_in'
let orderTableId: string | null = 'table-1'
let orderGetUpdatedAt = ORDER_UPDATED_AT
let cancelFailure: { status: number; body: unknown } | null = null
let cancelNetworkFailures = 0
let cancelPutDelay: Promise<void> | null = null
let cancelGetCount = 0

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
  useResolvedPermission: (permission: string) =>
    !mockPermissionsPending && !mockPermissionsStale && (mockPermissions[permission] ?? false),
  usePermissionsPending: () => mockPermissionsPending || mockPermissionsStale,
  useAllowedOrderTypes: () => mockAllowedOrderTypes,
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

jest.mock('@/components/restaurant/KitchenPrintActions', () => ({
  CashierBatches: () => null,
}))

jest.mock('@/components/restaurant/KitchenAutoPrintToggle', () => ({
  CashierAutoPrint: () => null,
}))

jest.mock('@/components/pos/OfflineReview', () => ({ OfflineReview: () => null }))
jest.mock('@/components/pos/OfflinePreparation', () => ({ OfflinePreparation: () => null }))

jest.mock('@/components/pos', () => {
  const { CartPanel } = jest.requireActual('@/components/pos/CartPanel')
  return {
    ShiftOpenModal: () => null,
    ShiftCloseModal: () => null,
    DiscountModal: () => null,
    HeldSalesModal: () => null,
    ReturnLookupModal: () => null,
    VehicleMismatchDialog: () => null,
    PendingAttemptDialog: () => null,
    SaleSuccessModal: () => null,
    POSPaymentModal: () => null,
    ProductGrid: ({ onAddToCart }: { onAddToCart: (item: unknown) => void }) => (
      <button
        type="button"
        data-testid="add-item"
        onClick={() =>
          onAddToCart({
            id: ITEM_ID,
            name: 'Shawarma',
            sku: null,
            barcode: null,
            sellingPrice: '1.500',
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
    CartPanel,
  }
})

const RESTAURANT_COMPANY: CompanyContext = {
  tenantId: 'tenant-resto',
  tenantSlug: 'resto-shop',
  tenantName: 'Resto Shop',
  businessType: 'restaurant',
  role: 'manager',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const RETAIL_COMPANY: CompanyContext = {
  ...RESTAURANT_COMPANY,
  tenantSlug: 'retail-shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
}

function orderResponse() {
  return {
    id: ORDER_ID,
    orderNo: 'ORD-1',
    status: 'open',
    orderType,
    tableId: orderTableId,
    updatedAt: orderGetUpdatedAt,
    canOpenPos: true,
    paid: false,
    hasSent: orderHasSent,
    items: [
      {
        id: 'line-1',
        itemId: ITEM_ID,
        itemName: 'Shawarma',
        quantity: 1,
        unitPrice: '1.500',
        sentQuantity: orderHasSent ? 1 : 0,
        unsentQuantity: orderHasSent ? 0 : 1,
        voidedQuantity: 0,
      },
    ],
    subtotal: '1.500',
    discountType: null,
    discountValue: '0',
    discountReason: null,
    tipAmount: '0',
    customer: null,
  }
}

describe('clearing a cart bound to a server restaurant order', () => {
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
    sessionStorage.clear()
    orderHasSent = false
    orderType = 'dine_in'
    orderTableId = 'table-1'
    orderGetUpdatedAt = ORDER_UPDATED_AT
    cancelFailure = null
    cancelNetworkFailures = 0
    cancelPutDelay = null
    cancelGetCount = 0
    mockPermissionsPending = false
    mockPermissionsStale = false
    mockAllowedOrderTypes = ['dine_in', 'takeaway', 'delivery', 'drive_through']
    mockPermissions.takeRestaurantOrders = true
    mockPermissions.manageRestaurantOrders = true
    jest.clearAllMocks()
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
      if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
      if (url.startsWith('/api/pos-opening-entries?current=true')) {
        return ok({
          shift: {
            id: SHIFT_ID,
            entryNumber: 'OPEN-1',
            branchId: 'branch-1',
            openingTime: '2026-12-19T08:00:00.000Z',
            status: 'open',
            warehouse: { id: 'wh-1', name: 'Main WH' },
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
              paymentMethods: [{ paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 }],
            },
          },
        })
      }
      if (url === '/api/restaurant-orders/' + ORDER_ID) {
        if (init?.method === 'PUT') {
          if (cancelPutDelay) await cancelPutDelay
          if (cancelNetworkFailures > 0) {
            cancelNetworkFailures -= 1
            throw new TypeError('Failed to fetch')
          }
          if (cancelFailure) {
            return { ok: false, status: cancelFailure.status, json: async () => cancelFailure!.body }
          }
          return ok({ id: ORDER_ID, status: 'cancelled' })
        }
        cancelGetCount += 1
        return ok(orderResponse())
      }
      if (url.startsWith('/api/cancellation-reasons')) return ok([{ reason: 'Customer request' }])
      if (url.startsWith('/api/restaurant-tables')) return ok([])
      if (url.startsWith('/api/pos/performers')) return ok([{ id: 'staff-1', name: 'Amina' }])
      if (url.startsWith('/api/branches/options')) {
        return ok([{ id: 'branch-1', name: 'Main', timezone: 'Asia/Kuwait', isDefault: true }])
      }
      if (url.startsWith('/api/customers')) return ok([])
      if (url.startsWith('/api/items')) return ok({ data: [], pagination: { total: 0 } })
      if (url.startsWith('/api/tenant')) {
        return ok({ name: 'Resto Shop', currency: 'KWD', taxRate: '0', taxInclusive: false })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/tax-templates')) return ok([])
      if (url.startsWith('/api/accounting/settings')) return ok({ defaultTaxTemplateId: null })
      if (url.startsWith('/api/accounting/cost-centers')) return ok([])
      if (url.startsWith('/api/sales/tax-context')) {
        return ok({ templates: [], defaultTemplateId: null, hasCostCenters: false })
      }
      return ok([])
    })
  })

  afterEach(() => {
    window.history.replaceState({}, '', '/')
  })

  function renderPOS(company: CompanyContext, locale: 'en' | 'ar' = 'en') {
    return renderWithIntl(
      <CompanyContextProvider value={company}>
        <POSPage />
      </CompanyContextProvider>,
      { locale },
    )
  }

  async function renderBoundOrder(locale: 'en' | 'ar' = 'en') {
    window.history.replaceState({}, '', '/c/resto-shop/pos?restaurantOrderId=' + ORDER_ID)
    renderPOS(RESTAURANT_COMPANY, locale)
    expect(await screen.findByText('Shawarma')).toBeInTheDocument()
    const clearLabel = locale === 'ar' ? 'تفريغ' : 'Clear'
    await waitFor(() => expect(screen.getByRole('button', { name: clearLabel })).toBeEnabled())
  }

  function cancelPuts() {
    return fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url) === '/api/restaurant-orders/' + ORDER_ID &&
        (init as RequestInit | undefined)?.method === 'PUT',
    )
  }

  it('clears a cart with no server order immediately and without a dialog', async () => {
    window.history.replaceState({}, '', '/c/retail-shop/pos')
    const user = userEvent.setup({ delay: null })
    renderPOS(RETAIL_COMPANY)

    await user.click(await screen.findByTestId('add-item'))
    expect(await screen.findByText('Shawarma')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Shawarma')).not.toBeInTheDocument())
  }, 30000)

  it('keeps the server order open on Park without sending a cancel request', async () => {
    const user = userEvent.setup({ delay: null })
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    expect(within(dialog).getByRole('button', { name: 'Park order' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Cancel order' })).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Park order' }))

    await waitFor(() => expect(screen.queryByText('Shawarma')).not.toBeInTheDocument())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(cancelPuts()).toHaveLength(0)
  }, 30000)

  it('parks a takeaway order and clears the cart (GR-006)', async () => {
    const user = userEvent.setup({ delay: null })
    orderType = 'takeaway'
    orderTableId = null
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    await user.click(within(dialog).getByRole('button', { name: 'Park order' }))

    await waitFor(() => expect(screen.queryByText('Shawarma')).not.toBeInTheDocument())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(cancelPuts()).toHaveLength(0)
  }, 30000)

  it('keeps the clear dialog open when Park is refused by a pending order action (GR-006)', async () => {
    const user = userEvent.setup({ delay: null })
    orderType = 'takeaway'
    orderTableId = null
    await renderBoundOrder()

    const scope = {
      tenantId: 'tenant-resto',
      userId: 'staff-1',
      kind: 'sale' as const,
      billId: 'command-' + ORDER_ID,
    }
    const intent = beginIntent(scope)
    expect(persistAttempt(intent, {
      endpoint: '/api/restaurant-orders/' + ORDER_ID,
      method: 'PUT',
      body: { status: 'cancelled' },
    })).toBe(true)

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    await user.click(within(dialog).getByRole('button', { name: 'Park order' }))

    expect(toast.error).toHaveBeenCalledWith('Resolve the pending action for this order first.')
    expect(screen.getByRole('dialog', { name: 'Keep or cancel this order?' })).toBeInTheDocument()
    expect(screen.getByText('Shawarma')).toBeInTheDocument()
  }, 30000)

  it('closes the clear dialog when the cart is cleared externally (GR-006)', async () => {
    const user = userEvent.setup({ delay: null })
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect(await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })).toBeInTheDocument()

    act(() => {
      window.dispatchEvent(new CustomEvent('pos:split-completed', {
        detail: { orderId: ORDER_ID, saleId: 'sale-1' },
      }))
    })

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }, 30000)

  it('sends the cancel request and clears the cart on success', async () => {
    const user = userEvent.setup({ delay: null })
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel order' }))

    await waitFor(() => expect(cancelPuts()).toHaveLength(1))
    const [, init] = cancelPuts()[0] as [RequestInfo | URL, RequestInit]
    expect(init.method).toBe('PUT')
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json' })
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy()
    expect(JSON.parse(String(init.body))).toEqual({
      status: 'cancelled',
      cancellationReason: 'Customer request',
      expectedUpdatedAt: ORDER_UPDATED_AT,
    })

    await waitFor(() => expect(screen.queryByText('Shawarma')).not.toBeInTheDocument())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledWith('Order cancelled')
  }, 30000)

  it('sends one PUT when Cancel order is tapped twice in the same frame (GR-002)', async () => {
    const user = userEvent.setup({ delay: null })
    let releasePut!: () => void
    cancelPutDelay = new Promise<void>((resolve) => { releasePut = resolve })
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    const cancelButton = within(dialog).getByRole('button', { name: 'Cancel order' })

    act(() => {
      cancelButton.click()
      cancelButton.click()
    })

    await waitFor(() => expect(cancelPuts()).toHaveLength(1))
    releasePut()
    await waitFor(() => expect(screen.queryByText('Shawarma')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(cancelPuts()).toHaveLength(1)
  }, 30000)

  it('reuses the same Idempotency-Key when Cancel is retried after a lost response (GR-002)', async () => {
    const user = userEvent.setup({ delay: null })
    cancelNetworkFailures = 1
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    const cancelButton = within(dialog).getByRole('button', { name: 'Cancel order' })

    await user.click(cancelButton)
    await waitFor(() => expect(cancelPuts()).toHaveLength(1))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not cancel the order')

    await user.click(cancelButton)
    await waitFor(() => expect(cancelPuts()).toHaveLength(2))

    const keys = cancelPuts().map(([, init]) =>
      ((init as RequestInit).headers as Record<string, string>)['Idempotency-Key'],
    )
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBe(keys[0])
    await waitFor(() => expect(screen.queryByText('Shawarma')).not.toBeInTheDocument())
  }, 30000)

  it('resends the identical cancel body and key when the retry reasons read fails (GR-002)', async () => {
    const user = userEvent.setup({ delay: null })
    let reasonRequests = 0
    const baseImplementation = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      if (url.startsWith('/api/cancellation-reasons')) {
        reasonRequests += 1
        if (reasonRequests === 1) {
          return { ok: true, status: 200, json: async () => [{ reason: 'Kitchen closed' }] }
        }
        throw new TypeError('Failed to fetch')
      }
      return baseImplementation(input, init)
    })
    cancelNetworkFailures = 1
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    const cancelButton = within(dialog).getByRole('button', { name: 'Cancel order' })

    await user.click(cancelButton)
    await waitFor(() => expect(cancelPuts()).toHaveLength(1))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not cancel the order')

    await user.click(cancelButton)
    await waitFor(() => expect(cancelPuts()).toHaveLength(2))

    const [first, second] = cancelPuts().map(([, init]) => init as RequestInit)
    const firstHeaders = first.headers as Record<string, string>
    const secondHeaders = second.headers as Record<string, string>
    expect(firstHeaders['Idempotency-Key']).toBeTruthy()
    expect(secondHeaders['Idempotency-Key']).toBe(firstHeaders['Idempotency-Key'])
    expect(JSON.parse(String(first.body)).cancellationReason).toBe('Kitchen closed')
    expect(second.body).toBe(first.body)
    await waitFor(() => expect(screen.queryByText('Shawarma')).not.toBeInTheDocument())
  }, 30000)

  it('keeps the cart and shows the translated refusal when the cancel is refused with 403 (GR-004)', async () => {
    const user = userEvent.setup({ delay: null })
    cancelFailure = {
      status: 403,
      body: {
        error: 'Only the station of the restaurant may cancel an order that was sent to the kitchen',
        code: 'INSUFFICIENT_PERMISSIONS',
      },
    }
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel order' }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('You do not have permission to cancel this order.')
    expect(alert).not.toHaveTextContent('Only the station of the restaurant')
    expect(cancelPuts()).toHaveLength(1)
    expect(screen.getByText('Shawarma')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Keep or cancel this order?' })).toBeInTheDocument()
    expect(toast.success).not.toHaveBeenCalledWith('Order cancelled')
  }, 30000)

  it('shows the translated conflict and refreshes the Order version on 409 (GR-004)', async () => {
    const user = userEvent.setup({ delay: null })
    cancelFailure = {
      status: 409,
      body: {
        error: 'This order was modified by another user. Please refresh and try again.',
        code: 'CONFLICT',
      },
    }
    await renderBoundOrder()
    orderGetUpdatedAt = ORDER_LATEST_UPDATED_AT
    const getsBefore = cancelGetCount

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel order' }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('The order changed by someone else. Refresh and try again.')
    expect(alert).not.toHaveTextContent('This order was modified by another user')
    await waitFor(() => expect(cancelGetCount).toBeGreaterThan(getsBefore))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Reload the order and review changes' })).toBeInTheDocument(),
    )
  }, 30000)

  it('shows Arabic labels and the translated refusal, including ركن الطلب (GR-004/GR-007)', async () => {
    const user = userEvent.setup({ delay: null })
    cancelFailure = {
      status: 403,
      body: {
        error: 'Only the station of the restaurant may cancel an order that was sent to the kitchen',
        code: 'INSUFFICIENT_PERMISSIONS',
      },
    }
    await renderBoundOrder('ar')

    await user.click(screen.getByRole('button', { name: 'تفريغ' }))
    const dialog = await screen.findByRole('dialog', { name: 'إبقاء الطلب أم إلغاؤه؟' })
    expect(within(dialog).getByRole('button', { name: 'ركن الطلب' })).toBeInTheDocument()
    expect(dialog).toHaveTextContent('الركن يبقي الطلب مفتوحاً ويفرّغ السلة.')
    await user.click(within(dialog).getByRole('button', { name: 'إلغاء الطلب' }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('ليست لديك صلاحية إلغاء هذا الطلب.')
    expect(alert).not.toHaveTextContent('Only the station of the restaurant')
  }, 30000)

  it('hides Cancel for a sent order when the role has no manage permission', async () => {
    const user = userEvent.setup({ delay: null })
    orderHasSent = true
    mockPermissions.manageRestaurantOrders = false
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    expect(within(dialog).getByRole('button', { name: 'Park order' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument()
  }, 30000)

  it('hides Cancel for a waiter on a takeaway order (GR-001)', async () => {
    const user = userEvent.setup({ delay: null })
    orderType = 'takeaway'
    orderTableId = null
    mockAllowedOrderTypes = ['dine_in', 'drive_through']
    mockPermissions.takeRestaurantOrders = true
    mockPermissions.manageRestaurantOrders = false
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    expect(within(dialog).getByRole('button', { name: 'Park order' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument()
  }, 30000)

  it('hides Cancel when the role has no takeRestaurantOrders permission (GR-001)', async () => {
    const user = userEvent.setup({ delay: null })
    orderHasSent = false
    mockPermissions.takeRestaurantOrders = false
    mockPermissions.manageRestaurantOrders = true
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    expect(within(dialog).queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument()
  }, 30000)

  it('hides Cancel while permissions are pending (GR-001)', async () => {
    const user = userEvent.setup({ delay: null })
    mockPermissionsPending = true
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    expect(within(dialog).queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument()
  }, 30000)

  it('hides Cancel while permissions are stale (GR-001)', async () => {
    const user = userEvent.setup({ delay: null })
    mockPermissionsStale = true
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    expect(within(dialog).queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument()
  }, 30000)

  it('shows Cancel to a cashier on an unsent order (GR-001)', async () => {
    const user = userEvent.setup({ delay: null })
    orderHasSent = false
    mockPermissions.takeRestaurantOrders = true
    mockPermissions.manageRestaurantOrders = false
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    expect(within(dialog).getByRole('button', { name: 'Cancel order' })).toBeInTheDocument()
  }, 30000)

  it('hides Cancel from a cashier on a sent order (GR-001)', async () => {
    const user = userEvent.setup({ delay: null })
    orderHasSent = true
    mockPermissions.takeRestaurantOrders = true
    mockPermissions.manageRestaurantOrders = false
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    expect(within(dialog).queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument()
  }, 30000)

  it('shows Cancel to a manager on a sent order (GR-001)', async () => {
    const user = userEvent.setup({ delay: null })
    orderHasSent = true
    mockPermissions.takeRestaurantOrders = true
    mockPermissions.manageRestaurantOrders = true
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    expect(within(dialog).getByRole('button', { name: 'Cancel order' })).toBeInTheDocument()
  }, 30000)

  it('retries the cancellation reasons read once before falling back (GR-008)', async () => {
    const user = userEvent.setup({ delay: null })
    let reasonRequests = 0
    const baseImplementation = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      if (url.startsWith('/api/cancellation-reasons')) {
        reasonRequests += 1
        if (reasonRequests === 1) throw new TypeError('Failed to fetch')
        return { ok: true, status: 200, json: async () => [{ reason: 'Kitchen closed' }] }
      }
      return baseImplementation(input, init)
    })
    await renderBoundOrder()

    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel order' }))

    await waitFor(() => expect(cancelPuts()).toHaveLength(1))
    expect(reasonRequests).toBe(2)
    const [, init] = cancelPuts()[0] as [RequestInfo | URL, RequestInit]
    expect(JSON.parse(String(init.body)).cancellationReason).toBe('Kitchen closed')
  }, 30000)
})

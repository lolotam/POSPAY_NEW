import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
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
  removeServiceCharge: false,
}
let mockPermissionsPending = false
let mockPermissionsStale = false
let mockAllowedOrderTypes: Array<'dine_in' | 'takeaway' | 'delivery' | 'drive_through'> =
  ['dine_in', 'takeaway', 'delivery', 'drive_through']

let orderHasSent = false
let orderType = 'dine_in'
let orderTableId: string | null = 'table-1'
let orderGetUpdatedAt = ORDER_UPDATED_AT
let orderOverride: Record<string, unknown> | null = null
let orderOverrides: Record<string, unknown> = {}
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

let mockRefreshOrder: () => Promise<void>

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (refresh: () => Promise<void>, options?: { entityType: string }) => {
    if (options?.entityType === 'restaurant-order') mockRefreshOrder = refresh
    return { refresh: jest.fn(), isRealtime: false, isConnected: false }
  },
}))

jest.mock('@/components/modals', () => ({
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

jest.mock('@/components/ui/creatable-select', () => ({
  CreatableSelect: ({ value, onChange }: { value: string; onChange: (id: string) => void }) =>
    <button type="button" data-testid="customer" onClick={() => onChange('B')}>{value}</button>,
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
    ReturnLookupModal: ({ isOpen }: { isOpen: boolean }) => isOpen ? <div data-testid="lookup" /> : null,
    VehicleMismatchDialog: () => null,
    PendingAttemptDialog: () => null,
    SaleSuccessModal: () => null,
    POSPaymentModal: ({ isOpen, customerCredit }: { isOpen: boolean; customerCredit: number }) =>
      isOpen ? <output data-testid="credit">{customerCredit}</output> : null,
    ProductGrid: ({ onAddToCart, onReturnModeConfirm, onOpenReturnLookup, cartHasItems }: {
      onAddToCart: (item: unknown) => void
      onReturnModeConfirm: () => void
      onOpenReturnLookup: () => void
      cartHasItems: boolean
    }) => (<>
      {/* Exercise the handler even if the real grid hides the action. */}
      <button type="button" data-testid="pos-returns"
        onClick={cartHasItems ? onReturnModeConfirm : onOpenReturnLookup}>Return</button>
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
    </>),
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
    ...orderOverride,
    ...orderOverrides,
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
    orderOverrides = {}
    mockPermissions.createSales = true
    orderHasSent = false
    orderType = 'dine_in'
    orderTableId = 'table-1'
    orderGetUpdatedAt = ORDER_UPDATED_AT
    orderOverride = null
    cancelFailure = null
    cancelNetworkFailures = 0
    cancelPutDelay = null
    cancelGetCount = 0
    mockPermissionsPending = false
    mockPermissionsStale = false
    mockAllowedOrderTypes = ['dine_in', 'takeaway', 'delivery', 'drive_through']
    mockPermissions.takeRestaurantOrders = true
    mockPermissions.manageRestaurantOrders = true
    mockPermissions.removeServiceCharge = false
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
          if (JSON.parse(String(init.body)).customerId === 'B') {
            return ok({ ...orderResponse(), updatedAt: ORDER_LATEST_UPDATED_AT })
          }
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
      if (url === '/api/restaurant-orders/' + ORDER_ID + '/service-charge/remove' && init?.method === 'POST') {
        orderGetUpdatedAt = ORDER_LATEST_UPDATED_AT
        orderOverride = {
          ...(orderOverride ?? {}),
          updatedAt: ORDER_LATEST_UPDATED_AT,
          total: '10.000',
          serviceAmount: '0.000',
          serviceRemovedAt: ORDER_LATEST_UPDATED_AT,
          serviceRemovedAmount: '1.000',
          serviceRemovalId: 'removal-1',
        }
        return ok({
          id: ORDER_ID,
          updatedAt: ORDER_LATEST_UPDATED_AT,
          serviceCharge: {
            percentage: '10.00',
            base: '10.000',
            amount: '0.000',
            removed: true,
            removalId: 'removal-1',
          },
          total: '10.000',
        })
      }
      if (url.startsWith('/api/cancellation-reasons')) return ok([{ reason: 'Customer request' }])
      if (url.startsWith('/api/restaurant-tables')) return ok([])
      if (url.startsWith('/api/pos/performers')) return ok([{ id: 'staff-1', name: 'Amina' }])
      if (url.startsWith('/api/branches/options')) {
        return ok([{ id: 'branch-1', name: 'Main', timezone: 'Asia/Kuwait', isDefault: true }])
      }
      if (url === '/api/customers?all=true') return ok([{ id: 'B', name: 'Buyer B' }])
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

  function removalPosts() {
    return fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url) === '/api/restaurant-orders/' + ORDER_ID + '/service-charge/remove' &&
        (init as RequestInit | undefined)?.method === 'POST',
    )
  }

  async function choose(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, name = 'Customer request') {
    await user.click(await within(dialog).findByRole('button', { name }))
  }

  async function clearDialog(user: ReturnType<typeof userEvent.setup>) {
    await renderBoundOrder()
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    return screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
  }

  async function startCreditLookup() {
    const user = userEvent.setup({ delay: null })
    orderOverrides = { customer: { id: 'A', name: 'Buyer A' } }
    let finish!: () => void
    const delay = new Promise<void>(resolve => { finish = resolve })
    const base = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (url, init) => {
      if (url === '/api/customers/A/credit') {
        await delay
        return { ok: true, json: async () => ({ balance: '5.000' }) }
      }
      return base(url, init)
    })
    await renderBoundOrder()
    const pay = screen.getByTestId('pos-payment')
    await waitFor(() => expect(pay).toBeEnabled())
    await user.click(pay)
    expect(fetchMock).toHaveBeenCalledWith('/api/customers/A/credit')
    return { user, pay, finish }
  }

  it('GR-003 ignores credit when a realtime update requires bill review', async () => {
    const { pay, finish } = await startCreditLookup()
    orderGetUpdatedAt = ORDER_LATEST_UPDATED_AT
    await act(async () => { await mockRefreshOrder() })
    expect(pay).toBeDisabled()
    await act(async () => { finish() })
    expect(screen.queryByTestId('credit')).toBeNull()
  }, 30000)

  it('T02 ignores credit returned after switching customers on the same order', async () => {
    const { user, pay, finish } = await startCreditLookup()
    await user.click(screen.getByTestId('customer'))
    await waitFor(() => expect(screen.getByTestId('customer')).toHaveTextContent('B'))
    await act(async () => { finish() })
    expect(screen.queryByTestId('credit')).toBeNull()
    await user.click(pay)
    expect(await screen.findByTestId('credit')).toHaveTextContent('0')
  }, 30000)

  it('T04 shows item tax and the confirmed total without allowing payment', async () => {
    mockPermissions.createSales = false
    orderOverrides = {
      items: [{ ...orderResponse().items[0], unitPrice: '10.000', item: { taxTemplateId: 'vat' } }],
      subtotal: '10.000', total: '10.500',
    }
    const base = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (url, init) => {
      if (url === '/api/sales/tax-context') return { ok: true, json: async () => ({
        templates: [{ id: 'vat', name: 'VAT', items: [{ taxName: 'VAT', rate: '5', includedInPrice: false }] }],
        defaultTemplateId: null,
      }) }
      return base(url, init)
    })
    await renderBoundOrder()
    await waitFor(() => expect(screen.getByText('Tax').parentElement).toHaveTextContent('0.500'))
    expect(screen.getByText(/10\.500/)).toBeInTheDocument()
    expect(screen.queryByTestId('pos-payment')).toBeNull()
  }, 30000)

  it('C01 keeps a bill after an ambiguous cancel even if Park is tapped', async () => {
    const user = userEvent.setup({ delay: null })
    cancelNetworkFailures = 1
    const dialog = await clearDialog(user)
    expect(within(dialog).getByRole('button', { name: 'Cancel order' })).toBeDisabled()
    await choose(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Cancel order' }))
    await within(dialog).findByRole('alert')
    const park = within(dialog).getByRole('button', { name: 'Park order' })
    await user.click(park)
    expect(park).toBeDisabled()
    expect(screen.getByText('Shawarma')).toBeInTheDocument()
  }, 30000)

  async function dismissAmbiguousCancel() {
    const user = userEvent.setup({ delay: null })
    cancelNetworkFailures = 1
    const dialog = await clearDialog(user)
    await choose(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Cancel order' }))
    await within(dialog).findByRole('alert')
    await user.click(within(dialog).getByRole('button', { name: 'Close dialog' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Keep or cancel this order?' })).toBeNull())
    return user
  }

  it('GR-001 unlocks Park and reason selection after a confirmed order update', async () => {
    const user = await dismissAmbiguousCancel()
    orderGetUpdatedAt = ORDER_LATEST_UPDATED_AT
    await act(async () => { await mockRefreshOrder() })
    await user.click(await screen.findByRole('button', { name: 'Reload the order and review changes' }))
    await waitFor(() => expect(screen.getByTestId('bill-split')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    expect(within(dialog).getByRole('button', { name: 'Park order' })).toBeEnabled()
    expect(await within(dialog).findByRole('button', { name: 'Customer request' })).toBeEnabled()
  }, 30000)

  it('GR-002 blocks payment and switching bills after closing an ambiguous cancel', async () => {
    await dismissAmbiguousCancel()
    expect(screen.getByTestId('pos-payment')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Running bills' })).toBeDisabled()
  }, 30000)

  it.each([409, 404])('unlocks the register when the retried cancel gets a final %i after an ambiguous outcome', async status => {
    const user = await dismissAmbiguousCancel()
    expect(screen.getByTestId('pos-payment')).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    const retry = within(dialog).getByRole('button', { name: 'Cancel order' })
    expect(retry).toBeEnabled()
    cancelFailure = { status, body: { code: status === 409 ? 'CONFLICT' : 'NOT_FOUND' } }
    await user.click(retry)
    await within(dialog).findByRole('alert')
    await user.click(within(dialog).getByRole('button', { name: 'Close dialog' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Running bills' })).toBeEnabled())
  }, 30000)

  it('starts without the in-memory cancel attempt after a reload and keeps the server bill', async () => {
    await dismissAmbiguousCancel()
    expect(screen.getByTestId('pos-payment')).toBeDisabled()
    cleanup()
    await renderBoundOrder()
    expect(screen.getByText('Shawarma')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Running bills' })).toBeEnabled())
  }, 30000)

  it('GR-R2-001 ignores late split events and keeps the original cancel available', async () => {
    const user = await dismissAmbiguousCancel()
    expect(screen.queryByTestId('bill-split')).toBeNull()
    act(() => {
      window.dispatchEvent(new CustomEvent('pos:split-version', { detail: {
        orderId: ORDER_ID, expectedUpdatedAt: ORDER_UPDATED_AT, updatedAt: ORDER_LATEST_UPDATED_AT, splitMode: 'equal',
      } }))
      window.dispatchEvent(new CustomEvent('pos:split-completed', { detail: { orderId: ORDER_ID, saleId: 'sale-1' } }))
    })
    expect(screen.getByText('Shawarma')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    expect(within(dialog).getByRole('button', { name: 'Cancel order' })).toBeEnabled()
    expect(within(dialog).getByRole('button', { name: 'Park order' })).toBeDisabled()
  }, 30000)

  it('GR-R2-002 blocks Return, customer changes and additions without losing the retry', async () => {
    const user = await dismissAmbiguousCancel()
    await user.click(screen.getByTestId('pos-returns'))
    expect(screen.queryByText('Start Return')).toBeNull()
    expect(screen.queryByTestId('lookup')).toBeNull()
    await user.click(screen.getByTestId('customer'))
    await user.click(screen.getByTestId('add-item'))
    expect(screen.getByText('Shawarma')).toBeInTheDocument()
    expect(cancelPuts()).toHaveLength(1)
    expect(fetchMock).not.toHaveBeenCalledWith('/api/restaurant-orders/' + ORDER_ID + '/items', expect.anything())
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel order' }))
    await waitFor(() => expect(screen.queryByText('Shawarma')).toBeNull())
    expect(cancelPuts()).toHaveLength(2)
    expect(cancelPuts()[1]).toEqual(cancelPuts()[0])
  }, 30000)

  it('C03 requires the cashier to choose the reason sent to the kitchen', async () => {
    const user = userEvent.setup({ delay: null })
    orderHasSent = true
    const base = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (url, init) =>
      String(url).startsWith('/api/cancellation-reasons')
        ? { ok: true, json: async () => [{ reason: 'Sold out' }, { reason: 'Duplicate ticket' }] }
        : base(url, init))
    const dialog = await clearDialog(user)
    const cancel = within(dialog).getByRole('button', { name: 'Cancel order' })
    expect(cancel).toBeDisabled()
    await choose(user, dialog, 'Duplicate ticket')
    await user.click(cancel)
    await waitFor(() => expect(cancelPuts()).toHaveLength(1))
    expect(JSON.parse(cancelPuts()[0][1].body).cancellationReason).toBe('Duplicate ticket')
  }, 30000)

  it('C04 hides Cancel while a split allocation is active', async () => {
    orderOverrides = { splitMode: 'equal' }
    const dialog = await clearDialog(userEvent.setup({ delay: null }))
    expect(within(dialog).queryByRole('button', { name: 'Cancel order' })).toBeNull()
  }, 30000)

  it('C05 replays the original cancel after a lost reply and a 429', async () => {
    const user = userEvent.setup({ delay: null })
    cancelNetworkFailures = 1
    const dialog = await clearDialog(user)
    expect(within(dialog).getByRole('button', { name: 'Cancel order' })).toBeDisabled()
    await choose(user, dialog)
    const cancel = within(dialog).getByRole('button', { name: 'Cancel order' })
    await user.click(cancel)
    await within(dialog).findByRole('alert')
    cancelFailure = { status: 429, body: {} }
    await user.click(cancel)
    await waitFor(() => expect(cancelPuts()).toHaveLength(2))
    await within(dialog).findByRole('alert')
    cancelFailure = null
    await user.click(cancel)
    await waitFor(() => expect(cancelPuts()).toHaveLength(3))
    const requests = cancelPuts().map(([, init]) => init as RequestInit)
    expect(requests[2].headers).toEqual(requests[0].headers)
    expect(requests[2].body).toBe(requests[0].body)
    await waitFor(() => expect(screen.queryByText('Shawarma')).toBeNull())
  }, 30000)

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
    await choose(user, dialog)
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
    await choose(user, dialog)
    const cancelButton = within(dialog).getByRole('button', { name: 'Cancel order' })

    act(() => {
      cancelButton.click()
      cancelButton.click()
      window.dispatchEvent(new CustomEvent('pos:split-completed', {
        detail: { orderId: ORDER_ID, saleId: 'late-sale' },
      }))
    })

    await waitFor(() => expect(cancelPuts()).toHaveLength(1))
    expect(screen.getByText('Shawarma')).toBeInTheDocument()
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
    await choose(user, dialog)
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
    await choose(user, dialog, 'Kitchen closed')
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
    await choose(user, dialog)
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
    await choose(user, dialog)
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
    await choose(user, dialog, 'طلب العميل')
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
    await choose(user, dialog, 'Kitchen closed')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel order' }))

    await waitFor(() => expect(cancelPuts()).toHaveLength(1))
    expect(reasonRequests).toBe(2)
    const [, init] = cancelPuts()[0] as [RequestInfo | URL, RequestInit]
    expect(JSON.parse(String(init.body)).cancellationReason).toBe('Kitchen closed')
  }, 30000)

  const REMOVAL_ACTION_NAME = /remove service charge/i

  function serviceChargeBillOverride() {
    return {
      items: [
        {
          id: 'line-1',
          itemId: ITEM_ID,
          itemName: 'Shawarma',
          quantity: 1,
          unitPrice: '10.000',
          sentQuantity: 0,
          unsentQuantity: 1,
          voidedQuantity: 0,
        },
      ],
      subtotal: '10.000',
      total: '11.000',
      servicePolicyRevision: 1,
      serviceRateBps: 1000,
      serviceBase: '10.000',
      serviceAmount: '1.000',
      serviceCurrency: 'KWD',
      serviceRemovedAt: null,
      serviceRemovedAmount: null,
      serviceRemovalId: null,
    }
  }

  it('removes the service charge through the real dialog on an open unpaid unsplit dine-in bill', async () => {
    const user = userEvent.setup({ delay: null })
    orderHasSent = false
    orderType = 'dine_in'
    orderTableId = 'table-1'
    orderOverride = serviceChargeBillOverride()
    mockPermissions.takeRestaurantOrders = true
    mockPermissions.manageRestaurantOrders = false
    mockPermissions.removeServiceCharge = true
    await renderBoundOrder()

    const serviceRowBefore = await screen.findByTestId('service-charge-row')
    expect(within(serviceRowBefore).getByTestId('service-charge-amount')).toHaveTextContent(/1\.000/)
    expect(screen.getByText(/^total(?:\s+payable)?:?$/i).parentElement).toHaveTextContent(/11\.000/)

    await user.click(screen.getByRole('button', { name: REMOVAL_ACTION_NAME }))
    const dialog = await screen.findByTestId('remove-service-charge-dialog')
    expect(within(dialog).getByTestId('service-charge-removal-current')).toHaveTextContent(/1\.000/)
    expect(within(dialog).getByTestId('service-charge-removal-rate')).toHaveTextContent(/10(\.00)?%/)
    expect(within(dialog).getByTestId('service-charge-removal-payable')).toHaveTextContent(/10\.000/)

    await user.type(within(dialog).getByTestId('service-charge-removal-reason'), '  Guest complaint  ')
    await user.click(within(dialog).getByTestId('service-charge-removal-submit'))

    await waitFor(() => expect(removalPosts()).toHaveLength(1))
    const [, init] = removalPosts()[0] as [RequestInfo | URL, RequestInit]
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json' })
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy()
    expect(JSON.parse(String(init.body))).toEqual({
      expectedUpdatedAt: ORDER_UPDATED_AT,
      reason: 'Guest complaint',
    })

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: REMOVAL_ACTION_NAME })).not.toBeInTheDocument(),
    )
    await waitFor(() =>
      expect(screen.queryByTestId('remove-service-charge-dialog')).not.toBeInTheDocument(),
    )
    await waitFor(() => expect(screen.queryByText(/11\.000/)).not.toBeInTheDocument())
    const serviceRowAfter = await screen.findByTestId('service-charge-row')
    expect(serviceRowAfter).toHaveTextContent(/removed/i)
    const removedAmount = within(serviceRowAfter).getByTestId('service-charge-amount')
    expect(removedAmount).toHaveTextContent(/(^|\D)1\.000(\D|$)/)
    expect(removedAmount).not.toHaveTextContent(/(^|\D)0\.000(\D|$)/)
    expect(serviceRowAfter).not.toHaveTextContent(/\(10(\.00)?%\)/)
    expect(screen.getByText(/^total(?:\s+payable)?:?$/i).parentElement).toHaveTextContent(/10\.000/)
  }, 30000)

  it('hides the service charge removal action while permissions are pending', async () => {
    orderHasSent = false
    orderType = 'dine_in'
    orderTableId = 'table-1'
    orderOverride = serviceChargeBillOverride()
    mockPermissions.takeRestaurantOrders = true
    mockPermissions.manageRestaurantOrders = false
    mockPermissions.removeServiceCharge = true
    mockPermissionsPending = true
    await renderBoundOrder()

    expect(await screen.findByTestId('service-charge-row')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: REMOVAL_ACTION_NAME })).not.toBeInTheDocument()
    expect(removalPosts()).toHaveLength(0)
  }, 30000)

  it('blocks service charge removal while cancellation is pending or unresolved and re-enables it after a 403 refusal', async () => {
    const user = userEvent.setup({ delay: null })
    let releasePut!: () => void
    cancelPutDelay = new Promise<void>((resolve) => { releasePut = resolve })
    try {
      cancelNetworkFailures = 1
      orderHasSent = false
      orderType = 'dine_in'
      orderTableId = 'table-1'
      orderOverride = serviceChargeBillOverride()
      mockPermissions.takeRestaurantOrders = true
      mockPermissions.manageRestaurantOrders = false
      mockPermissions.removeServiceCharge = true
      await renderBoundOrder()

      const serviceRow = await screen.findByTestId('service-charge-row')
      expect(within(serviceRow).getByTestId('service-charge-amount')).toHaveTextContent(/(^|\D)1\.000(\D|$)/)
      expect(screen.getByRole('button', { name: REMOVAL_ACTION_NAME })).toBeEnabled()

      await user.click(screen.getByRole('button', { name: 'Clear' }))
      const dialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
      await choose(user, dialog)
      await user.click(within(dialog).getByRole('button', { name: 'Cancel order' }))
      await waitFor(() => expect(cancelPuts()).toHaveLength(1))
      const [firstUrl, firstInit] = cancelPuts()[0] as [RequestInfo | URL, RequestInit]
      const firstHeaders = firstInit.headers as Record<string, string>
      expect(String(firstUrl)).toBe('/api/restaurant-orders/' + ORDER_ID)
      expect(firstHeaders['Idempotency-Key']).toBeTruthy()
      expect(JSON.parse(String(firstInit.body))).toEqual({
        status: 'cancelled',
        cancellationReason: 'Customer request',
        expectedUpdatedAt: ORDER_UPDATED_AT,
      })

      const pendingRemoval = screen.queryByRole('button', { name: REMOVAL_ACTION_NAME, hidden: true })
      if (pendingRemoval) {
        expect(pendingRemoval).toBeDisabled()
        act(() => { pendingRemoval.click() })
      }
      expect(screen.queryByTestId('remove-service-charge-dialog')).not.toBeInTheDocument()
      expect(removalPosts()).toHaveLength(0)

      releasePut()
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not cancel the order')
      await user.click(within(dialog).getByRole('button', { name: 'Close dialog' }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Keep or cancel this order?' })).toBeNull())

      const unresolvedRemoval = screen.queryByRole('button', { name: REMOVAL_ACTION_NAME })
      if (unresolvedRemoval) {
        expect(unresolvedRemoval).toBeDisabled()
        act(() => { unresolvedRemoval.click() })
      }
      expect(screen.queryByTestId('remove-service-charge-dialog')).not.toBeInTheDocument()
      expect(removalPosts()).toHaveLength(0)

      cancelPutDelay = null
      cancelFailure = {
        status: 403,
        body: {
          error: 'Only the station of the restaurant may cancel an order that was sent to the kitchen',
          code: 'INSUFFICIENT_PERMISSIONS',
        },
      }
      await user.click(screen.getByRole('button', { name: 'Clear' }))
      const reopenedDialog = await screen.findByRole('dialog', { name: 'Keep or cancel this order?' })
      await user.click(within(reopenedDialog).getByRole('button', { name: 'Cancel order' }))
      await waitFor(() => expect(cancelPuts()).toHaveLength(2))
      const [, secondInit] = cancelPuts()[1] as [RequestInfo | URL, RequestInit]
      const secondHeaders = secondInit.headers as Record<string, string>
      expect(secondHeaders['Idempotency-Key']).toBe(firstHeaders['Idempotency-Key'])
      expect(secondInit.body).toBe(firstInit.body)
      expect(await within(reopenedDialog).findByRole('alert')).toHaveTextContent('You do not have permission to cancel this order.')
      await user.click(within(reopenedDialog).getByRole('button', { name: 'Close dialog' }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Keep or cancel this order?' })).toBeNull())

      const removalButton = screen.getByRole('button', { name: REMOVAL_ACTION_NAME })
      expect(removalButton).toBeEnabled()
      expect(screen.getByText('Shawarma')).toBeInTheDocument()
      expect(removalPosts()).toHaveLength(0)

      await user.click(removalButton)
      const removalDialog = await screen.findByTestId('remove-service-charge-dialog')
      expect(within(removalDialog).getByTestId('service-charge-removal-current')).toHaveTextContent(/(^|\D)1\.000(\D|$)/)
      expect(within(removalDialog).getByTestId('service-charge-removal-payable')).toHaveTextContent(/(^|\D)10\.000(\D|$)/)
      expect(removalPosts()).toHaveLength(0)
    } finally {
      releasePut()
    }
  }, 30000)
})

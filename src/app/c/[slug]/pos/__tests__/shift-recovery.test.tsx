import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { getPendingAttempt, IDEMPOTENCY_KEY_HEADER } from '@/lib/pos/checkout-intent'
import type { SplitVersionChange } from '@/lib/pos/restaurant-queue'
import POSPage from '../page'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/test-shop/pos',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'user-1' } }, status: 'authenticated' }),
}))

// The page reads the permissions of the person; this suite is about the
// recovery of the shift, so the person may do everything.
jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway', 'delivery', 'drive_through'],
}))
jest.mock('@/hooks/usePrint', () => ({
  quickPrint: jest.fn(async () => true),
}))

// The refreshers the register subscribes with are kept by the type of entity
// they listen to, so a suite can make the register read a thing again.
const mockRealtimeRefreshers: Record<string, () => void | Promise<void>> = {}

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (refresh: () => void | Promise<void>, options?: { entityType?: string | string[] }) => {
    const entityType = Array.isArray(options?.entityType) ? options?.entityType[0] : options?.entityType
    if (entityType) mockRealtimeRefreshers[entityType] = refresh
    return { refresh: jest.fn(), isRealtime: false, isConnected: false }
  },
}))

jest.mock('@/components/modals', () => ({
  CustomerFormModal: ({ isOpen, onSaved, onClose }: {
    isOpen: boolean
    onSaved: (customer: { id: string; name: string }) => void
    onClose: () => void
  }) => isOpen ? <button onClick={() => {
    onSaved({ id: 'new-customer', name: 'New Guest' })
    onClose()
  }}>save-customer</button> : null,
  VehicleModal: () => null,
}))

// The register panes are not what this suite exercises: the recovery of a
// refused cash checkout is. The dialog that opens a shift stands in for the real
// one so that the suite can answer it.
jest.mock('@/components/pos', () => {
  const { CartPanel } = jest.requireActual('@/components/pos/CartPanel')
  const { PendingAttemptDialog } = jest.requireActual('@/components/pos/PendingAttemptDialog')
  const { POSPaymentModal } = jest.requireActual('@/components/pos/POSPaymentModal')
  // The real dialog of the shift is a modal of its own: it stacks over the
  // payment screen, which stays open under it.
  const { Modal } = jest.requireActual('@/components/ui/modal')
  return {
    ShiftOpenModal: ({
      isOpen,
      onShiftOpened,
    }: {
      isOpen: boolean
      onShiftOpened: (shift: unknown) => void
    }) => (
      <Modal isOpen={isOpen} onClose={() => {}} title="Open shift">
        <button type="button" onClick={() => onShiftOpened(OPENED_SHIFT)}>
          confirm-shift-opened
        </button>
      </Modal>
    ),
    ShiftCloseModal: () => null,
    DiscountModal: () => null,
    HeldSalesModal: () => null,
    ReturnLookupModal: () => null,
    VehicleMismatchDialog: () => null,
    PendingAttemptDialog: (props: import('@/components/pos/PendingAttemptDialog').PendingAttemptDialogProps) => {
      if (props.resendLabel) return <PendingAttemptDialog {...props} />
      const { isOpen, onResend, onDiscard, processing } = props
      return isOpen ? <>
        <button type="button" onClick={onResend} disabled={processing}>Resend</button>
        {onDiscard && <button type="button" onClick={onDiscard} disabled={processing}>Discard</button>}
      </> : null
    },
    ProductGrid: ({ onAddToCart }: { onAddToCart: (item: unknown) => void }) => (
      <button
        type="button"
        onClick={() =>
          onAddToCart({
            id: 'item-1',
            name: 'Espresso Beans',
            sku: null,
            barcode: null,
            sellingPrice: '10.000',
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
    CartPanel: (props: React.ComponentProps<typeof import('@/components/pos/CartPanel').CartPanel>) => <>
      {props.config.enableKitchenSend && <button onClick={() => props.onCreateCustomer('New Guest')}>create-customer</button>}
      <CartPanel {...props} />
    </>,
    POSPaymentModal,
    SaleSuccessModal: () => null,
  }
})

const OPENED_SHIFT = {
  id: 'shift-2',
  entryNumber: 'POS-OPEN-2',
  openingTime: '2026-12-05T08:00:00.000Z',
  status: 'open',
  warehouse: { id: 'wh-1', name: 'Main Warehouse' },
  posProfile: {
    id: 'profile-1',
    name: 'Main Profile',
    costCenterId: null,
    applyDiscountOn: 'subtotal',
    allowDiscountChange: true,
    maxDiscountPercent: '100',
    allowRateChange: false,
    printReceiptOnComplete: false,
    skipPrintPreview: true,
    receiptPrintFormat: '80mm',
    receiptHeader: null,
    receiptFooter: null,
    showLogoOnReceipt: false,
    paymentMethods: [
      { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
      { paymentMethod: 'card', isDefault: false, allowInReturns: true, sortOrder: 2 },
    ],
  },
}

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

const RESTAURANT_COMPANY: CompanyContext = { ...KWD_COMPANY, businessType: 'restaurant' }
const OPEN_BILL = {
  id: 'bill-1',
  branchId: 'branch-1',
  orderNo: 'ORD-1',
  orderType: 'takeaway',
  status: 'open',
  tableId: null,
  paid: false,
  canOpenPos: true,
  updatedAt: '2026-12-05T08:00:00.000Z',
  total: '10.000',
  items: [{
    id: 'line-1', itemId: 'item-1', itemName: 'Espresso Beans', unitPrice: '10.000',
    quantity: 1, sentQuantity: 1, unsentQuantity: 0, voidedQuantity: 0,
  }],
}

function jsonResponse(data: unknown, status = 200) {
  const response = {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  }
  return { ...response, clone: () => ({ ...response }) }
}

describe('the register recovers from a cash checkout the server refused for want of an open shift', () => {
  const fetchMock = jest.fn()

  function restaurantRegisterFetch() {
    const fallback = fetchMock.getMockImplementation()!
    return (url: string, init?: RequestInit) => {
      if (url === '/api/pos-opening-entries?current=true') {
        return jsonResponse({ shift: { ...OPENED_SHIFT, branchId: OPEN_BILL.branchId } })
      }
      if (url === '/api/branches/options?includeInactive=true') {
        return jsonResponse([{ id: OPEN_BILL.branchId, timezone: 'Asia/Kuwait' }])
      }
      if (url === `/api/pos/performers?branchId=${OPEN_BILL.branchId}` ||
          url === '/api/restaurant-tables?all=true' || url === '/api/kitchen-orders?activeOnly=true&sortOrder=asc') {
        return jsonResponse([])
      }
      if (url === '/api/kitchen-orders?view=outputs') return jsonResponse({ branches: [] })
      if (url === '/api/health') {
        return jsonResponse({ status: 'ok', timestamp: OPEN_BILL.updatedAt, version: 'test' })
      }
      if (url === '/api/sales/tax-context') return jsonResponse({ templates: [], defaultTemplateId: null })
      return fallback(url, init)
    }
  }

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
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
    let shiftReads = 0
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      const method = (init?.method || 'GET').toUpperCase()
      const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
      // The register waits for the branch scope of the caller before it opens
      // the payment (station 1.9c.iii): a company person reads the accounting
      // rows, and an unknown scope keeps the payment closed.
      if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
      if (url.startsWith('/api/pos-opening-entries?current=true')) {
        shiftReads += 1
        // The first read answers with the shift the checkout named. Every read
        // after the refusal answers with nothing: the cashier has no shift any
        // more, and the register must still not throw the cart away.
        return ok({ shift: shiftReads === 1 ? OPENED_SHIFT : null })
      }
      if (url === '/api/sales' && method === 'POST') {
        return {
          ok: false,
          status: 400,
          json: async () => ({
            code: 'OPEN_SHIFT_REQUIRED',
            error: 'no open shift of the cashier matches this checkout',
          }),
        }
      }
      if (url.startsWith('/api/items')) return ok({ data: [], pagination: { total: 0 } })
      if (url.startsWith('/api/categories')) return ok([])
      if (url.startsWith('/api/customers')) return ok([])
      if (url.startsWith('/api/held-sales')) return ok([])
      if (url.startsWith('/api/tenant')) {
        return ok({ name: 'Test Shop', currency: 'KWD', taxRate: '0', taxInclusive: false })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/cost-centers')) return ok([])
      if (url.startsWith('/api/accounting/tax-templates')) return ok([])
      if (url.startsWith('/api/accounting/settings')) return ok({})
      if (url.startsWith('/api/print-settings')) return ok({})
      return ok([])
    })
  })

  it('persists a newly created customer on the bill before checkout uses its new version', async () => {
    const user = userEvent.setup({ delay: null })
    const bill = {
      id: 'bill-1', status: 'open', orderType: 'takeaway', canOpenPos: true,
      updatedAt: '2026-12-05T08:00:00.000Z', total: '10.000',
      items: [{ id: 'line-1', itemId: 'item-1', itemName: 'Espresso Beans', unitPrice: '10.000',
        quantity: 1, sentQuantity: 1, unsentQuantity: 0, voidedQuantity: 0 }],
    }
    const updatedAt = '2026-12-05T08:01:00.000Z'
    const fallback = fetchMock.getMockImplementation()!
    const save = jest.fn()
    let confirm!: () => void
    const pending = new Promise<void>(resolve => { confirm = resolve })
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url !== '/api/restaurant-orders/bill-1') return fallback(url, init)
      if (init?.method !== 'PUT') return { ok: true, json: async () => bill }
      const fields = JSON.parse(String(init.body))
      save(fields)
      await pending
      return { ok: true, json: async () => ({ ...bill, customerId: fields.customerId, updatedAt }) }
    })
    const originalUrl = window.location.href
    window.history.replaceState(null, '', '?restaurantOrderId=bill-1')
    try {
      renderWithIntl(
        <CompanyContextProvider value={{ ...KWD_COMPANY, businessType: 'restaurant' }}>
          <POSPage />
        </CompanyContextProvider>, { locale: 'en' },
      )
      expect(await screen.findByText('Espresso Beans')).toBeVisible()
      await user.click(screen.getByText('create-customer'))
      await user.click(screen.getByText('save-customer'))
      await waitFor(() => expect(save).toHaveBeenCalledWith({
        customerId: 'new-customer', expectedUpdatedAt: bill.updatedAt,
      }))
      const pay = screen.getByRole('button', { name: 'Pay Bill' })
      expect(pay).toBeDisabled()
      await act(async () => { confirm() })
      await waitFor(() => expect(pay).toBeEnabled())
      await user.click(pay)
      await user.click(await screen.findByRole('button', { name: 'Complete Sale' }))
      await waitFor(() => {
        const sale = fetchMock.mock.calls.find(([url, init]) => url === '/api/sales' && init?.method === 'POST')
        expect(sale).toBeDefined()
        expect(JSON.parse(sale![1].body)).toMatchObject({
          restaurantOrderId: bill.id, customerId: 'new-customer', expectedUpdatedAt: updatedAt,
        })
      })
    } finally {
      confirm()
      window.history.replaceState(null, '', originalUrl)
    }
  }, 20000)

  it('reloads the accepted bill by id after reapplying a rejected change', async () => {
    const user = userEvent.setup({ delay: null })
    const billUrl = `/api/restaurant-orders/${OPEN_BILL.id}`
    const latest = { ...OPEN_BILL, updatedAt: '2026-12-05T08:01:00.000Z' }
    const accepted = { ...latest, updatedAt: '2026-12-05T08:02:00.000Z', customerId: 'new-customer' }
    const reloaded = {
      ...accepted,
      items: [{ ...OPEN_BILL.items[0], itemName: 'Reloaded Espresso Beans' }],
    }
    const fallback = restaurantRegisterFetch()
    let bill = OPEN_BILL
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url !== billUrl) return fallback(url, init)
      if (init?.method === 'PUT') {
        if (bill === OPEN_BILL) {
          bill = latest
          return jsonResponse({ error: 'Order has changed', code: 'CONFLICT' }, 409)
        }
        bill = reloaded
        return jsonResponse(accepted)
      }
      return jsonResponse(bill)
    })

    const originalUrl = window.location.href
    window.history.replaceState(null, '', `?restaurantOrderId=${OPEN_BILL.id}`)
    try {
      renderWithIntl(
        <CompanyContextProvider value={RESTAURANT_COMPANY}>
          <POSPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )
      await screen.findByRole('button', { name: 'Open orders' })
      expect(await screen.findByText('Espresso Beans')).toBeVisible()
      // A deep link could otherwise supply the ID even if Reapply lost it.
      window.history.replaceState(null, '', window.location.pathname)
      await user.click(screen.getByText('create-customer'))
      await user.click(screen.getByText('save-customer'))
      const reload = await screen.findByRole('button', { name: 'Reload the order and review changes' })
      await waitFor(() => expect(reload).toBeEnabled())
      await user.click(reload)
      await user.click(await screen.findByRole('button', { name: 'Review rejected change' }))
      const review = await screen.findByRole('dialog', { name: 'Unfinished Checkout' })
      expect(review).toHaveTextContent('Compare the current order with your last change. Apply it only if it is still needed.')

      const callsBeforeReapply = fetchMock.mock.calls.length
      await user.click(within(review).getByRole('button', { name: 'Apply my change' }))

      await waitFor(() => {
        expect(fetchMock.mock.calls.slice(callsBeforeReapply)
          .filter(([url]) => url === billUrl)
          .map(([url, init]) => [url, init?.method ?? 'GET'])).toEqual([
          [billUrl, 'PUT'],
          [`/api/restaurant-orders/${accepted.id}`, 'GET'],
        ])
      })
      const [, reapply] = fetchMock.mock.calls.slice(callsBeforeReapply)
        .find(([url, init]) => url === billUrl && init?.method === 'PUT')!
      expect(JSON.parse(String(reapply.body))).toEqual({
        customerId: 'new-customer', expectedUpdatedAt: latest.updatedAt,
      })
      expect(await screen.findByText('Reloaded Espresso Beans')).toBeVisible()
    } finally {
      window.history.replaceState(null, '', originalUrl)
    }
  })

  it('saves the tip and opens the payment on the first tap of Pay Bill', async () => {
    const user = userEvent.setup({ delay: null })
    const billUrl = `/api/restaurant-orders/${OPEN_BILL.id}`
    const tipBill = {
      ...OPEN_BILL,
      subtotal: '10.000',
      discountAmount: '0.000',
      taxAmount: '0.000',
      tipAmount: '0.000',
    }
    const updatedAt = '2026-12-05T08:01:00.000Z'
    const accepted = { ...tipBill, tipAmount: '1.500', total: '11.500', updatedAt }
    const fallback = restaurantRegisterFetch()
    const saves: Record<string, unknown>[] = []
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url !== billUrl) return fallback(url, init)
      if (init?.method !== 'PUT') return jsonResponse(tipBill)
      const fields = JSON.parse(String(init.body))
      saves.push(fields)
      return jsonResponse(accepted)
    })

    const originalUrl = window.location.href
    window.history.replaceState(null, '', `?restaurantOrderId=${OPEN_BILL.id}`)
    try {
      renderWithIntl(
        <CompanyContextProvider value={RESTAURANT_COMPANY}>
          <POSPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )
      expect(await screen.findByText('Espresso Beans')).toBeVisible()
      const pay = await screen.findByRole('button', { name: 'Pay Bill' })
      await waitFor(() => expect(pay).toBeEnabled())

      const tip = screen.getByRole('spinbutton', { name: 'Tip' })
      await user.clear(tip)
      await user.type(tip, '1.5')
      await user.click(pay)

      expect(await screen.findByRole('button', { name: 'Complete Sale' })).toBeInTheDocument()
      expect(saves).toHaveLength(1)
      expect(saves[0]).toMatchObject({
        tipAmount: '1.5',
        expectedUpdatedAt: tipBill.updatedAt,
      })
    } finally {
      window.history.replaceState(null, '', originalUrl)
    }
  }, 20000)

  it('keeps the payment closed when the tip save fails and saves a later tip on blur', async () => {
    const user = userEvent.setup({ delay: null })
    const billUrl = `/api/restaurant-orders/${OPEN_BILL.id}`
    const tipBill = {
      ...OPEN_BILL,
      subtotal: '10.000',
      discountAmount: '0.000',
      taxAmount: '0.000',
      tipAmount: '0.000',
    }
    const updatedAt = '2026-12-05T08:01:00.000Z'
    const fallback = restaurantRegisterFetch()
    const saves: Record<string, unknown>[] = []
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url !== billUrl) return fallback(url, init)
      if (init?.method !== 'PUT') return jsonResponse(tipBill)
      const fields = JSON.parse(String(init.body))
      saves.push(fields)
      if (saves.length === 1) {
        // A deterministic refusal, not a 5xx: a server error leaves the
        // command attempt pending (its outcome is unknown) and the register
        // refuses a different body until it is resolved.
        return jsonResponse({ error: 'Could not save the tip' }, 400)
      }
      return jsonResponse({ ...tipBill, tipAmount: fields.tipAmount, total: '12.000', updatedAt })
    })

    const originalUrl = window.location.href
    window.history.replaceState(null, '', `?restaurantOrderId=${OPEN_BILL.id}`)
    try {
      renderWithIntl(
        <CompanyContextProvider value={RESTAURANT_COMPANY}>
          <POSPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )
      expect(await screen.findByText('Espresso Beans')).toBeVisible()
      const pay = await screen.findByRole('button', { name: 'Pay Bill' })
      await waitFor(() => expect(pay).toBeEnabled())

      const tip = screen.getByRole('spinbutton', { name: 'Tip' })
      await user.clear(tip)
      await user.type(tip, '1.5')
      await user.click(pay)

      await waitFor(() => expect(saves).toHaveLength(1))
      // The failed save settles before the next edit.
      await waitFor(() => expect(pay).toBeEnabled())
      expect(screen.queryByRole('button', { name: 'Complete Sale' })).toBeNull()

      // The failed tap is over: a later edit of the tip saves on blur again.
      await user.clear(tip)
      await user.type(tip, '2')
      await user.tab()
      await waitFor(() => expect(saves).toHaveLength(2))
      expect(saves[1]).toMatchObject({ tipAmount: '2' })
    } finally {
      window.history.replaceState(null, '', originalUrl)
    }
  }, 20000)

  it('prices the payment from the total of the bill the tip save returned', async () => {
    const user = userEvent.setup({ delay: null })
    const billUrl = `/api/restaurant-orders/${OPEN_BILL.id}`
    const tipBill = {
      ...OPEN_BILL,
      subtotal: '10.000',
      discountAmount: '0.000',
      taxAmount: '0.000',
      tipAmount: '0.000',
    }
    const updatedAt = '2026-12-05T08:01:00.000Z'
    const accepted = { ...tipBill, tipAmount: '1.500', total: '13.000', updatedAt }
    const fallback = restaurantRegisterFetch()
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url !== billUrl) return fallback(url, init)
      if (init?.method !== 'PUT') return jsonResponse(tipBill)
      return jsonResponse(accepted)
    })

    const originalUrl = window.location.href
    window.history.replaceState(null, '', `?restaurantOrderId=${OPEN_BILL.id}`)
    try {
      renderWithIntl(
        <CompanyContextProvider value={RESTAURANT_COMPANY}>
          <POSPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )
      expect(await screen.findByText('Espresso Beans')).toBeVisible()
      const pay = await screen.findByRole('button', { name: 'Pay Bill' })
      await waitFor(() => expect(pay).toBeEnabled())

      const tip = screen.getByRole('spinbutton', { name: 'Tip' })
      await user.clear(tip)
      await user.type(tip, '1.5')
      await user.click(pay)

      expect(await screen.findByRole('button', { name: 'Complete Sale' })).toBeInTheDocument()
      expect(screen.getByDisplayValue('13.000')).toBeInTheDocument()
    } finally {
      window.history.replaceState(null, '', originalUrl)
    }
  }, 20000)

  it('shows review only for a newer server version after confirming and undoing a split', async () => {
    const billUrl = `/api/restaurant-orders/${OPEN_BILL.id}`
    const fallback = restaurantRegisterFetch()
    let serverUpdatedAt = OPEN_BILL.updatedAt
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url === billUrl ? jsonResponse({ ...OPEN_BILL, updatedAt: serverUpdatedAt }) : fallback(url, init),
    )

    async function applySplit(updatedAt: string, splitMode: string | null) {
      const expectedUpdatedAt = serverUpdatedAt
      serverUpdatedAt = updatedAt
      fetchMock.mockClear()
      await act(async () => {
        window.dispatchEvent(new CustomEvent<SplitVersionChange>('pos:split-version', {
          detail: { orderId: OPEN_BILL.id, expectedUpdatedAt, updatedAt, splitMode },
        }))
      })
      expect(fetchMock).toHaveBeenCalledWith(billUrl, { cache: 'no-store' })
    }

    const originalUrl = window.location.href
    window.history.replaceState(null, '', `?restaurantOrderId=${OPEN_BILL.id}`)
    try {
      renderWithIntl(
        <CompanyContextProvider value={RESTAURANT_COMPANY}>
          <POSPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )
      expect(await screen.findByText('Espresso Beans')).toBeVisible()
      const reviewButton = { name: 'Reload the order and review changes' }

      await applySplit('2026-12-05T08:01:00.000Z', 'equal')
      expect(screen.queryByRole('button', reviewButton)).not.toBeInTheDocument()
      const undoneAt = '2026-12-05T08:02:00.000Z'
      await applySplit(undoneAt, null)
      expect(screen.queryByRole('button', reviewButton)).not.toBeInTheDocument()

      serverUpdatedAt = '2026-12-05T08:03:00.000Z'
      await act(async () => { await mockRealtimeRefreshers['restaurant-order']() })
      expect(screen.getByRole('button', reviewButton)).toBeVisible()

      serverUpdatedAt = undoneAt
      await act(async () => { await mockRealtimeRefreshers['restaurant-order']() })
      expect(screen.queryByRole('button', reviewButton)).not.toBeInTheDocument()
    } finally {
      window.history.replaceState(null, '', originalUrl)
    }
  })

  it('loads the selected open bill by id after resuming it', async () => {
    const user = userEvent.setup({ delay: null })
    const billUrl = `/api/restaurant-orders/${OPEN_BILL.id}`
    const openOrdersUrl = `/api/restaurant-orders?openRegisterBranchId=${OPEN_BILL.branchId}&page=1&pageSize=20`
    const { id, orderNo, orderType, updatedAt } = OPEN_BILL
    const resumed = { ...OPEN_BILL, updatedAt: '2026-12-05T08:01:00.000Z' }
    const fallback = restaurantRegisterFetch()
    let bill = OPEN_BILL
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === openOrdersUrl) {
        return jsonResponse({ data: [{ id, orderNo, orderType, updatedAt, stale: false, blocked: false }], hasNext: false })
      }
      if (url === billUrl + '/resume' && init?.method === 'POST') {
        bill = resumed
        return jsonResponse({ id: bill.id, updatedAt: bill.updatedAt })
      }
      if (url === billUrl && (init?.method ?? 'GET') === 'GET') return jsonResponse(bill)
      return fallback(url, init)
    })

    const originalUrl = window.location.href
    window.history.replaceState(null, '', window.location.pathname)
    try {
      renderWithIntl(
        <CompanyContextProvider value={RESTAURANT_COMPANY}>
          <POSPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )
      await user.click(await screen.findByRole('button', { name: 'Open orders' }))
      const openOrders = await screen.findByRole('dialog', { name: 'Open orders' })
      const resume = await within(openOrders).findByRole('button', { name: 'Resume order ORD-1' })
      expect(resume).toBeEnabled()
      const callsBeforeResume = fetchMock.mock.calls.length
      await user.click(resume)

      await waitFor(() => {
        expect(fetchMock.mock.calls.slice(callsBeforeResume)
          .filter(([url]) => url === billUrl || url === billUrl + '/resume')
          .map(([url, init]) => [url, init?.method ?? 'GET'])).toEqual([
          [billUrl + '/resume', 'POST'],
          [billUrl, 'GET'],
        ])
      })
      const [, resumeRequest] = fetchMock.mock.calls.slice(callsBeforeResume)
        .find(([url, init]) => url === billUrl + '/resume' && init?.method === 'POST')!
      expect(JSON.parse(String(resumeRequest.body))).toEqual({
        branchId: OPEN_BILL.branchId, expectedUpdatedAt: OPEN_BILL.updatedAt,
      })
      expect(await screen.findByText('Espresso Beans')).toBeVisible()
    } finally {
      window.history.replaceState(null, '', originalUrl)
    }
  })

  it('keeps the cart and the tenders, offers to open a shift and sends nothing again by itself', async () => {
    const errorSpy = jest.spyOn(toast, 'error').mockImplementation(() => '')
    const successSpy = jest.spyOn(toast, 'success').mockImplementation(() => '')

    try {
      const user = userEvent.setup({ delay: null })
      renderWithIntl(
        <CompanyContextProvider value={KWD_COMPANY}>
          <POSPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )

      await user.click(await screen.findByRole('button', { name: 'add-item' }))
      await user.click(screen.getByRole('button', { name: 'Pay Now' }))

      // A split of two tenders of the drawer: 4.000 and the rest on a second
      // tender. A tender that is paid with a terminal is protected on the
      // server before the sale is posted (NON-SPLIT-TERMINAL-PROTECTION), so
      // the checkout of this suite carries no terminal leg: it stays the cash
      // checkout the describe is about.
      const payment = await screen.findByRole('dialog')
      const amount = within(payment).getByRole('spinbutton')
      await user.clear(amount)
      await user.type(amount, '4')
      await user.click(within(payment).getByRole('button', { name: 'Add another payment method' }))

      const rows = await within(payment).findAllByRole('listitem')
      expect(rows).toHaveLength(2)
      expect(rows[0]).toHaveTextContent('4.000')
      expect(rows[1]).toHaveTextContent('6.000')

      await user.click(within(payment).getByRole('button', { name: 'Complete Sale' }))

      // The cashier is told why, in the words of the screen and not in the
      // sentence of the server.
      await waitFor(() => {
        expect(errorSpy).toHaveBeenCalledWith('Open a shift on this register to accept cash.')
      })

      // The register offers to open a shift...
      expect(await screen.findByRole('dialog', { name: 'Open shift' })).toBeInTheDocument()

      // ...and the cart and the tenders of the refused checkout are still there.
      expect(screen.getByText('Espresso Beans')).toBeInTheDocument()
      const keptRows = within(payment).getAllByRole('listitem')
      expect(keptRows).toHaveLength(2)
      expect(keptRows[0]).toHaveTextContent('4.000')
      expect(keptRows[1]).toHaveTextContent('6.000')

      const salePosts = () =>
        fetchMock.mock.calls.filter(
          ([url, init]) => url === '/api/sales' && (init as RequestInit | undefined)?.method === 'POST',
        )
      expect(salePosts()).toHaveLength(1)

      // The shift is opened: the payment is confirmed again by the cashier, it
      // is never sent for them.
      await user.click(screen.getByRole('button', { name: 'confirm-shift-opened' }))

      await waitFor(() => {
        expect(successSpy).toHaveBeenCalledWith('Shift opened. Confirm the payment again.')
      })
      const afterRows = within(payment).getAllByRole('listitem')
      expect(afterRows).toHaveLength(2)
      expect(afterRows[0]).toHaveTextContent('4.000')
      expect(afterRows[1]).toHaveTextContent('6.000')
      expect(salePosts()).toHaveLength(1)
    } finally {
      errorSpy.mockRestore()
      successSpy.mockRestore()
    }
  }, 20000)
})

describe('the register answers a refusal it does not know in the words of the screen', () => {
  const fetchMock = jest.fn()
  const unknownRefusal = {
    code: 'SHIFT_REQUIRED_LATER',
    reason: 'SHIFT_REQUIRED_LATER',
    error: 'The register refused this payment because of its shift state',
  }
  const creditLimitRefusal = {
    code: 'CREDIT_LIMIT_EXCEEDED',
    error: 'Raw credit-limit refusal',
  }
  const creditLimitMessage = "This sale would exceed the customer's credit limit."
  let refusal: Record<string, unknown>
  let loseFirstResponse: boolean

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
    refusal = unknownRefusal
    loseFirstResponse = false
    localStorage.clear()
    sessionStorage.clear()
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      const method = (init?.method || 'GET').toUpperCase()
      const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
      // The register waits for the branch scope of the caller before it opens
      // the payment (station 1.9c.iii).
      if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
      if (url.startsWith('/api/pos-opening-entries?current=true')) return ok({ shift: OPENED_SHIFT })
      if (url === '/api/sales' && method === 'POST') {
        if (loseFirstResponse) {
          loseFirstResponse = false
          return { ok: false, status: 503, json: async () => ({}) }
        }
        return {
          ok: false,
          status: refusal.code === 'INSUFFICIENT_STOCK' ? 400 : 409,
          json: async () => refusal,
        }
      }
      if (url.startsWith('/api/items')) return ok({ data: [], pagination: { total: 0 } })
      if (url.startsWith('/api/categories')) return ok([])
      if (url.startsWith('/api/customers')) return ok([])
      if (url.startsWith('/api/held-sales')) return ok([])
      if (url.startsWith('/api/tenant')) {
        return ok({ name: 'Test Shop', currency: 'KWD', taxRate: '0', taxInclusive: false })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/cost-centers')) return ok([])
      if (url.startsWith('/api/accounting/tax-templates')) return ok([])
      if (url.startsWith('/api/accounting/settings')) return ok({})
      if (url.startsWith('/api/print-settings')) return ok({})
      return ok([])
    })
  })

  it.each([
    ['unknown reason', unknownRefusal, 'The server refused this payment. Check the last sale and try again.', false],
    ['credit limit', creditLimitRefusal, creditLimitMessage, false],
    ['credit limit after resend', creditLimitRefusal, creditLimitMessage, true],
  ] as const)('shows the local message for a sale refused for %s', async (_reason, body, message, resend) => {
    refusal = body
    loseFirstResponse = resend
    const errorSpy = jest.spyOn(toast, 'error').mockImplementation(() => '')
    const successSpy = jest.spyOn(toast, 'success').mockImplementation(() => '')

    try {
      const user = userEvent.setup({ delay: null })
      renderWithIntl(
        <CompanyContextProvider value={KWD_COMPANY}>
          <POSPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )

      await user.click(await screen.findByRole('button', { name: 'add-item' }))
      await user.click(screen.getByRole('button', { name: 'Pay Now' }))
      const payment = await screen.findByRole('dialog')
      await user.click(within(payment).getByRole('button', { name: 'Complete Sale' }))

      if (resend) await user.click(await screen.findByRole('button', { name: 'Resend' }))
      await waitFor(() => {
        expect(errorSpy).toHaveBeenCalledWith(message)
      })

      const messages = errorSpy.mock.calls.map((call) => call[0])
      expect(messages).not.toContain(body.error)
    } finally {
      errorSpy.mockRestore()
      successSpy.mockRestore()
    }
  }, 20000)

  it('keeps the protected card checkout after a reserved-stock refusal and lets the cashier finish it again', async () => {
    refusal = { code: 'INSUFFICIENT_STOCK', reason: 'INSUFFICIENT_STOCK', error: 'Insufficient stock: the selected serial is reserved' }
    const scope = { tenantId: KWD_COMPANY.tenantId, userId: 'user-1', kind: 'sale' } as const
    const user = userEvent.setup({ delay: null })
    const salePosts = () => fetchMock.mock.calls.filter(([url, init]) => url === '/api/sales' && init?.method === 'POST')
    const errorSpy = jest.spyOn(toast, 'error').mockImplementation(() => '')
    const fallback = fetchMock.getMockImplementation()!
    // The attempt the server protected: the terminal approved it, so the sale
    // of its snapshot may be created (NON-SPLIT-TERMINAL-PROTECTION).
    let attemptState = 'approved'
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      if (url.startsWith('/api/pos/payment-attempts')) {
        const attemptKey = new URL(url, 'http://localhost').searchParams.get('attemptKey') ?? ''
        return {
          ok: true,
          status: 200,
          json: async () => ({
            attemptKey, attemptRevision: 2, state: attemptState, saleId: null, canResolve: false,
            terms: { currency: 'KWD', payments: [], sale: {} }, results: {},
          }),
        }
      }
      return fallback(input, init)
    })

    try {
      renderWithIntl(
        <CompanyContextProvider value={KWD_COMPANY}>
          <POSPage />
        </CompanyContextProvider>, { locale: 'en' },
      )
      await user.click(await screen.findByRole('button', { name: 'add-item' }))
      await user.click(screen.getByRole('button', { name: 'Pay Now' }))
      const payment = await screen.findByRole('dialog')
      await user.click(within(payment).getByRole('button', { name: 'Card' }))
      // A leg that is paid with a terminal carries no typed reference: the
      // reference of the terminal evidence is the one that is recorded, and two
      // references would be refused by the server.
      expect(within(payment).queryByLabelText('Terminal Reference')).not.toBeInTheDocument()
      await user.click(within(payment).getByRole('button', { name: 'Complete Sale' }))

      // The card payment is protected on the server first: no sale is posted
      // before the terminal approved the attempt.
      await waitFor(() => expect(getPendingAttempt(scope)).not.toBeNull())
      expect(salePosts()).toHaveLength(0)
      const stored = getPendingAttempt(scope)!
      expect(stored.body).toMatchObject({ payments: [{ method: 'card', amount: '10.000' }] })
      expect((stored.body as { terminalProtection?: boolean }).terminalProtection).toBe(true)

      // The terminal approved the attempt: the cashier records the approved
      // payment and the sale of the snapshot is created with the key of the
      // attempt.
      const finish = await screen.findByTestId('pending-resend')
      await user.click(finish)
      await waitFor(() => expect(salePosts()).toHaveLength(1))
      const first = salePosts()[0][1] as RequestInit
      expect((first.headers as Record<string, string>)[IDEMPOTENCY_KEY_HEADER]).toBe(stored.key)
      const firstBody = JSON.parse(String(first.body))
      expect(firstBody.attemptKey).toBe(stored.key)
      expect(firstBody.payments[0].reference).toBeUndefined()

      // The sale was refused for want of stock: the evidence of the terminal
      // is still saved, the attempt stays pending and the cashier is told so.
      await waitFor(() => expect(getPendingAttempt(scope)?.state).toBe('unknown'))
      expect(salePosts()).toHaveLength(1)
      expect(errorSpy).toHaveBeenCalledWith('The sale could not be confirmed. The terminal evidence is still saved.')

      // The cashier may record the approved payment again: the very same
      // request goes out, never a second sale with another key.
      await waitFor(() => expect(screen.getByTestId('pending-resend')).toBeEnabled())
      await user.click(screen.getByTestId('pending-resend'))
      await waitFor(() => expect(salePosts()).toHaveLength(2))
      expect(salePosts()[1][1]).toEqual(first)
      expect(getPendingAttempt(scope)?.key).toBe(stored.key)

      // The terminal refused the charge: the cashier releases the checkout and
      // the client evidence of the attempt is dropped.
      attemptState = 'declined'
      await user.click(screen.getByRole('button', { name: 'Refresh attempt' }))
      await user.click(await screen.findByRole('button', { name: 'Release checkout' }))
      expect(getPendingAttempt(scope)).toBeNull()
    } finally {
      errorSpy.mockRestore()
    }
  }, 20000)
})

/** The shift the refused checkout named: the same methods as the shift that opens later. */
const SHIFT_BEFORE_REFUSAL = {
  ...OPENED_SHIFT,
  id: 'shift-1',
  entryNumber: 'POS-OPEN-1',
}

/** The browser stubs the register needs under jsdom. */
function installBrowserStubs() {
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
}

describe('the tenders of the cashier survive a refused cash checkout', () => {
  const fetchMock = jest.fn()
  /** The shift every read of the register answers with; a suite may replace it. */
  let shiftForRead: (read: number) => unknown

  beforeAll(installBrowserStubs)

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    for (const key of Object.keys(mockRealtimeRefreshers)) delete mockRealtimeRefreshers[key]
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
    shiftForRead = (read) => (read === 1 ? SHIFT_BEFORE_REFUSAL : null)
    let shiftReads = 0
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      const method = (init?.method || 'GET').toUpperCase()
      const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
      if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
      if (url.startsWith('/api/pos-opening-entries?current=true')) {
        shiftReads += 1
        return ok({ shift: shiftForRead(shiftReads) })
      }
      if (url === '/api/sales' && method === 'POST') {
        return {
          ok: false,
          status: 400,
          json: async () => ({
            code: 'OPEN_SHIFT_REQUIRED',
            error: 'no open shift of the cashier matches this checkout',
          }),
        }
      }
      if (url.startsWith('/api/items')) return ok({ data: [], pagination: { total: 0 } })
      if (url.startsWith('/api/categories')) return ok([])
      if (url.startsWith('/api/customers')) return ok([])
      if (url.startsWith('/api/held-sales')) return ok([])
      if (url.startsWith('/api/tenant')) {
        return ok({ name: 'Test Shop', currency: 'KWD', taxRate: '0', taxInclusive: false })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/cost-centers')) return ok([])
      if (url.startsWith('/api/accounting/tax-templates')) return ok([])
      if (url.startsWith('/api/accounting/settings')) return ok({})
      if (url.startsWith('/api/print-settings')) return ok({})
      return ok([])
    })
  })

  it('keeps a split of two tenders when the shift is read again and a new shift opens', async () => {
    const errorSpy = jest.spyOn(toast, 'error').mockImplementation(() => '')
    const successSpy = jest.spyOn(toast, 'success').mockImplementation(() => '')

    try {
      const user = userEvent.setup({ delay: null })
      renderWithIntl(
        <CompanyContextProvider value={KWD_COMPANY}>
          <POSPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )

      await user.click(await screen.findByRole('button', { name: 'add-item' }))
      await user.click(screen.getByRole('button', { name: 'Pay Now' }))

      // A split the cashier built: 4.000 on the cash of the profile, the rest
      // on a second tender. A tender that is paid with a terminal is protected
      // on the server before the sale is posted
      // (NON-SPLIT-TERMINAL-PROTECTION), so the split of this suite carries no
      // terminal leg.
      const payment = await screen.findByRole('dialog')
      const amount = within(payment).getByRole('spinbutton')
      await user.clear(amount)
      await user.type(amount, '4')
      await user.click(within(payment).getByRole('button', { name: 'Add another payment method' }))

      const rows = await within(payment).findAllByRole('listitem')
      expect(rows).toHaveLength(2)
      expect(rows[0]).toHaveTextContent('Cash')
      expect(rows[0]).toHaveTextContent('4.000')
      expect(rows[1]).toHaveTextContent('Cash')
      expect(rows[1]).toHaveTextContent('6.000')

      await user.click(within(payment).getByRole('button', { name: 'Complete Sale' }))

      await waitFor(() => {
        expect(errorSpy).toHaveBeenCalledWith('Open a shift on this register to accept cash.')
      })
      expect(await screen.findByRole('dialog', { name: 'Open shift' })).toBeInTheDocument()

      // The shift was read again: the split the cashier saved is still
      // 4.000 + 6.000, the default of the profile never rewrites it.
      const keptRows = within(payment).getAllByRole('listitem')
      expect(keptRows).toHaveLength(2)
      expect(keptRows[0]).toHaveTextContent('Cash')
      expect(keptRows[0]).toHaveTextContent('4.000')
      expect(keptRows[1]).toHaveTextContent('Cash')
      expect(keptRows[1]).toHaveTextContent('6.000')

      // The cashier opens the shift and confirms the payment again.
      await user.click(screen.getByRole('button', { name: 'confirm-shift-opened' }))
      await waitFor(() => {
        expect(successSpy).toHaveBeenCalledWith('Shift opened. Confirm the payment again.')
      })

      const afterRows = within(payment).getAllByRole('listitem')
      expect(afterRows).toHaveLength(2)
      expect(afterRows[0]).toHaveTextContent('Cash')
      expect(afterRows[0]).toHaveTextContent('4.000')
      expect(afterRows[1]).toHaveTextContent('Cash')
      expect(afterRows[1]).toHaveTextContent('6.000')

      await user.click(within(payment).getByRole('button', { name: 'Complete Sale' }))

      const salePosts = () =>
        fetchMock.mock.calls.filter(
          ([url, init]) => url === '/api/sales' && (init as RequestInit | undefined)?.method === 'POST',
        )
      await waitFor(() => {
        expect(salePosts()).toHaveLength(2)
      })

      // The request the cashier confirmed again carries both methods unchanged.
      const confirmed = JSON.parse(String((salePosts()[1][1] as RequestInit).body))
      expect(confirmed.payments).toEqual([
        { method: 'cash', amount: '4.000' },
        { method: 'cash', amount: '6.000' },
      ])
    } finally {
      errorSpy.mockRestore()
      successSpy.mockRestore()
    }
  }, 20000)

  it('does not apply the default again when the methods of the profile are the same content', async () => {
    const errorSpy = jest.spyOn(toast, 'error').mockImplementation(() => '')

    try {
      // Every read answers with a new shift that carries the same methods in a
      // new array: the content of the profile did not change.
      shiftForRead = () => ({
        ...SHIFT_BEFORE_REFUSAL,
        posProfile: {
          ...SHIFT_BEFORE_REFUSAL.posProfile,
          paymentMethods: SHIFT_BEFORE_REFUSAL.posProfile.paymentMethods.map((pm) => ({ ...pm })),
        },
      })

      const user = userEvent.setup({ delay: null })
      renderWithIntl(
        <CompanyContextProvider value={KWD_COMPANY}>
          <POSPage />
        </CompanyContextProvider>,
        { locale: 'en' },
      )

      await user.click(await screen.findByRole('button', { name: 'add-item' }))
      await user.click(screen.getByRole('button', { name: 'Pay Now' }))

      // A single tender without any money on it: the cashier chose the card and
      // emptied the amount.
      const payment = await screen.findByRole('dialog')
      await user.clear(within(payment).getByRole('spinbutton'))
      await user.click(within(payment).getByRole('button', { name: 'Card' }))
      const rows = await within(payment).findAllByRole('listitem')
      expect(rows[0]).toHaveTextContent('Card')

      // The register reads the shift again: the methods of the profile are the
      // same content, so the default is not applied a second time.
      await act(async () => {
        mockRealtimeRefreshers['pos-shift']?.()
      })

      await waitFor(() => {
        expect(within(payment).getAllByRole('listitem')[0]).toHaveTextContent('Card')
      })
    } finally {
      errorSpy.mockRestore()
    }
  }, 20000)
})

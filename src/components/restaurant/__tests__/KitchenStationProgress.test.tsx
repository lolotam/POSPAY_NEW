import type { ComponentProps } from 'react'
import { createAgent } from '@ui-sdk/react/agent'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CartPanel } from '@/components/pos/CartPanel'
import { OpenOrdersDialog } from '@/components/pos/OpenOrdersDialog'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { canCollectPaymentFor } from '@/lib/pos/collect-payment-policy'
import { deriveOrderStationProgress, type OrderProgressInput } from '@/lib/pos/kitchen-station-progress'
import type { OpenRegisterOrder } from '@/lib/pos/restaurant-open-orders'
import { printSavedReceipt } from '@/lib/print/saved-receipt'
import { renderWithIntl } from '@/test-utils/intl'
import { SCOPE_RECONNECTED_EVENT } from '@/lib/websocket/client'
import { KitchenStationProgress } from '../KitchenStationProgress'
import { OrderDetailDrawer } from '../OrderDetailDrawer'
import { OrderReceipt } from '../OrderReceipt'

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }), signOut: jest.fn(),
}))
jest.mock('@/hooks/usePermission', () => ({
  usePermission: (permission: string) => permission === 'takeRestaurantOrders',
  useResolvedPermission: () => false,
  usePermissionsPending: () => false,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway'],
}))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } }))
jest.mock('@/lib/print/saved-receipt', () => ({ printSavedReceipt: jest.fn(async () => true) }))

type RealtimeCallback = () => void | Promise<void>
let mockOrderRefresh: RealtimeCallback | undefined
jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (callback: RealtimeCallback, options?: { entityType?: string | string[]; enabled?: boolean }) => {
    if (options?.enabled && Array.isArray(options.entityType) && options.entityType.includes('kitchen-order')) {
      mockOrderRefresh = callback
    }
    return { refresh: jest.fn(), isRealtime: false, isConnected: false }
  },
}))

const agent = createAgent()
const originalFetch = global.fetch
const printMock = jest.mocked(printSavedReceipt)

beforeAll(() => {
  HTMLElement.prototype.showPopover = function () {}
  HTMLElement.prototype.hidePopover = function () {}
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function () {
    if (this.closest('[hidden]')) return false
    const { display, visibility } = getComputedStyle(this)
    return display !== 'none' && visibility !== 'hidden'
  }
  Element.prototype.getClientRects = () => [] as unknown as DOMRectList
  document.elementFromPoint = () => null
  document.elementsFromPoint = () => []
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  global.CSS = { ...global.CSS, supports: () => false } as typeof CSS
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: () => [] })
  }
})

afterEach(cleanup)
afterEach(() => {
  global.fetch = originalFetch
  mockOrderRefresh = undefined
  printMock.mockClear()
  jest.restoreAllMocks()
})

const company: CompanyContext = {
  tenantId: 'tenant-1', tenantSlug: 'station-test', tenantName: 'Station Cafe',
  businessType: 'restaurant', role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h',
}
const branchId = '10000000-0000-4000-8000-000000000001'
const drinks = { id: 'bar-1', stationId: 'bar', stationName: 'Drinks', stationNameAr: 'مشروبات' }
const grill = { id: 'grill-1', stationId: 'grill', stationName: 'Grill', stationNameAr: 'مشويات' }

function batch(drinksStatus: 'ready' | 'served', grillStatus: 'ready' | 'pending'): NonNullable<OrderProgressInput['kitchenOrders']>[number] {
  return {
    routingVersion: 1, portions: [drinks, grill],
    items: [
      { stationPortionId: drinks.id, status: drinksStatus, remainingQuantity: 1 },
      { stationPortionId: grill.id, status: grillStatus, remainingQuantity: 1 },
    ],
  }
}

const mixed = deriveOrderStationProgress({ kitchenOrders: [batch('ready', 'pending')] })
const servedDrinks = deriveOrderStationProgress({ kitchenOrders: [batch('served', 'pending')] })
const ready = deriveOrderStationProgress({ kitchenOrders: [batch('ready', 'ready')] })
const laterGrill = { ...grill, id: 'grill-2' }
const laterGrillProgress = deriveOrderStationProgress({ kitchenOrders: [batch('ready', 'ready'), {
  routingVersion: 1, portions: [laterGrill], items: [{ stationPortionId: laterGrill.id, status: 'pending', remainingQuantity: 1 }],
}] })
const i18nCases = [
  { locale: 'en', dir: 'ltr', partial: 'Partially ready', ready: 'Ready', served: 'Served', pending: 'Pending',
    preparing: 'Preparing', departed: 'Left kitchen screen', cancelled: 'Cancelled', zeroItems: /^0 items$/,
    twoItems: /^2 items$/, readyAndPending: /^1 Ready · 1 Pending$/,
    drinks: 'Drinks', grill: 'Grill', whole: 'Whole order ready', unsent: /^1 unsent — whole order is not ready$/,
    loading: 'Loading station progress...', unavailable: 'Station progress is temporarily unavailable',
    openOrders: 'Open orders', resume: 'Resume order ORD-1001', progressLabel: 'Kitchen progress for order ORD-1001' },
  { locale: 'ar', dir: 'rtl', partial: 'جاهز جزئياً', ready: 'جاهز', served: 'تم التقديم', pending: 'قيد الانتظار',
    preparing: 'قيد التحضير', departed: 'غادر شاشة المطبخ', cancelled: 'ملغي', zeroItems: /^[0٠] أصناف$/,
    twoItems: /^[2٢] أصناف$/, readyAndPending: /^[1١] جاهز · [1١] قيد الانتظار$/,
    drinks: 'مشروبات', grill: 'مشويات', whole: 'الطلب جاهز بالكامل', unsent: /^[1١] لم يُرسل للمطبخ — الطلب غير جاهز بالكامل$/,
    loading: 'جاري تحميل تقدم المحطات...', unavailable: 'تقدم المحطات غير متاح مؤقتاً',
    openOrders: 'الطلبات المفتوحة', resume: 'استئناف الطلب ORD-1001', progressLabel: 'تقدم المطبخ للطلب ORD-1001' },
] as const

function stationRow(name: string) {
  return within(screen.getByText(name, { selector: 'bdi' }).closest('li')!)
}

function expectMeter(label: string, now: string, max: string) {
  const meter = screen.getByRole('progressbar', { name: label })
  expect(meter).toHaveAttribute('aria-valuenow', now)
  expect(meter).toHaveAttribute('aria-valuemax', max)
}

it('exposes the named ui-sdk progress component to the agent and counts completed portions', () => {
  const label = 'Kitchen progress for order ORD-1001'
  renderWithIntl(<KitchenStationProgress progress={mixed} orderNo="ORD-1001" />)
  expect(agent.snapshot()).toEqual(expect.arrayContaining([expect.objectContaining({ component: 'progress', label })]))
  expectMeter(label, '1', '2')
})

describe.each(i18nCases)('staff copy and semantics in $locale', labels => {
  const { locale, dir } = labels

  it.each([
    { acceptance: 'AC-040', progress: mixed, label: labels.ready },
    { acceptance: 'AC-041', progress: servedDrinks, label: labels.served },
  ])('$acceptance: labels Drinks as $label but Grill as pending without claiming whole readiness', ({ progress, label }) => {
    renderWithIntl(<div dir={dir}><KitchenStationProgress progress={progress} /></div>, { locale })
    expect(screen.getByText(labels.partial)).toBeVisible()
    expect(stationRow(labels.drinks).getByText(label)).toBeVisible()
    expect(stationRow(labels.grill).getByText(labels.pending)).toBeVisible()
    expect(screen.queryByText(labels.whole)).not.toBeInTheDocument()
  })

  it('AC-042: names unsent work even when both stations are ready', () => {
    const progress = deriveOrderStationProgress({ items: [{ unsentQuantity: 1 }], kitchenOrders: [batch('ready', 'ready')] })
    renderWithIntl(<div dir={dir}><KitchenStationProgress progress={progress} orderNo="ORD-1001" /></div>, { locale })
    expect(screen.getByText(labels.unsent)).toBeVisible()
    expect(screen.queryByText(labels.whole)).not.toBeInTheDocument()
    expectMeter(labels.progressLabel, '2', '3')
  })

  it('AC-043: removes whole readiness after another Grill submission without resetting Drinks', () => {
    const view = (value: typeof ready) => <div dir={dir}><KitchenStationProgress progress={value} orderNo="ORD-1001" /></div>
    const { rerender } = renderWithIntl(view(ready), { locale })
    expect(screen.getByText(labels.whole)).toBeVisible()
    rerender(view(laterGrillProgress))
    expect(screen.getByText(labels.partial)).toBeVisible()
    expect(stationRow(labels.drinks).getByText(labels.ready)).toBeVisible()
    const grillRow = stationRow(labels.grill)
    expect(grillRow.getByText(labels.preparing)).toBeVisible()
    expect(grillRow.getByText(labels.twoItems)).toBeVisible()
    expect(grillRow.getByText(labels.readyAndPending)).toBeVisible()
    expect(screen.queryByText(labels.whole)).not.toBeInTheDocument()
    expectMeter(labels.progressLabel, '2', '3')
  })

  it('FR-045/AC-074: describes a paid order with only departed kitchen work without showing zero counts', () => {
    const original = batch('ready', 'pending')
    const leftScreenAt = '2026-12-25T09:00:00Z'
    const paidOrder = { status: 'completed', paid: true, kitchenOrders: [{
      ...original,
      portions: [
        { ...drinks, leftScreenAt, departureReason: 'settled' },
        { ...grill, leftScreenAt, departureReason: 'dismissed' },
      ],
    }] }
    const progress = deriveOrderStationProgress(paidOrder)
    renderWithIntl(<div dir={dir}><KitchenStationProgress progress={progress} /></div>, { locale })
    expect(screen.getAllByText(labels.departed)).toHaveLength(3)
    expect(stationRow(labels.drinks).getByText(labels.departed)).toBeVisible()
    expect(stationRow(labels.grill).getByText(labels.departed)).toBeVisible()
    for (const absent of [labels.cancelled, labels.whole, labels.served, labels.zeroItems]) {
      expect(screen.queryByText(absent)).not.toBeInTheDocument()
    }
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  })

  it('AC-119: announces loading and unavailable, but renders nothing for null progress without a state', () => {
    const { container, rerender } = renderWithIntl(<KitchenStationProgress progress={null} statusState="loading" />, { locale })
    expect(screen.getByRole('status')).toHaveTextContent(labels.loading)
    rerender(<KitchenStationProgress progress={null} statusState="unavailable" />)
    expect(screen.getByRole('alert')).toHaveTextContent(labels.unavailable)
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    rerender(<KitchenStationProgress progress={null} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows per-order progress in the open-orders dialog without breaking the 44px Resume control', async () => {
    const order: OpenRegisterOrder = {
      id: 'order-1', orderNo: 'ORD-1001', orderType: 'takeaway', stale: false, blocked: false,
      updatedAt: '2026-12-25T09:00:00Z', stationProgress: mixed,
    }
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [order], hasNext: false }) })
    const onResume = jest.fn()
    const user = userEvent.setup()
    renderWithIntl(<OpenOrdersDialog branchId={branchId} resumeDisabled={false} onResume={onResume} />, { locale })
    await user.click(screen.getByRole('button', { name: labels.openOrders }))
    const dialog = await screen.findByRole('dialog', { name: labels.openOrders })
    expect(dialog).toHaveAttribute('dir', dir)
    const list = within(dialog)
    const meter = await list.findByRole('progressbar', { name: labels.progressLabel })
    expect(meter).toBeVisible()
    expect(meter.closest('.p-2')).toContainElement(list.getByText(labels.partial))
    const resume = list.getByRole('button', { name: labels.resume })
    expect(resume).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    await user.click(resume)
    expect(onResume).toHaveBeenCalledTimes(1)
    expect(onResume).toHaveBeenCalledWith(order)
  })
})

const openOrder: OpenRegisterOrder = {
  id: 'order-1', orderNo: 'ORD-1001', orderType: 'takeaway', stale: false, blocked: false,
  updatedAt: '2026-12-25T09:00:00Z', stationProgress: ready,
}

function openOrdersSuccess(row: OpenRegisterOrder) {
  return { ok: true, json: async () => ({ data: [row], hasNext: false }) }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(complete => { resolve = complete })
  return { promise, resolve }
}

it('AC-119: reconnect refreshes open orders and a later failure replaces stale progress with Retry', async () => {
  const readOrders = jest.fn().mockResolvedValueOnce(openOrdersSuccess(openOrder))
  global.fetch = readOrders
  jest.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const user = userEvent.setup()
  renderWithIntl(<OpenOrdersDialog branchId={branchId} resumeDisabled={false} onResume={jest.fn()} />)
  await user.click(screen.getByRole('button', { name: 'Open orders' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Open orders' }))
  expect(await dialog.findByText('Whole order ready')).toBeVisible()

  readOrders.mockResolvedValueOnce(openOrdersSuccess({ ...openOrder, updatedAt: '2026-12-25T09:01:00Z', stationProgress: laterGrillProgress }))
  act(() => { window.dispatchEvent(new Event(SCOPE_RECONNECTED_EVENT)) })
  expect(await dialog.findByText('Partially ready')).toBeVisible()
  expect(dialog.queryByText('Whole order ready')).not.toBeInTheDocument()
  expect(readOrders).toHaveBeenLastCalledWith(expect.stringContaining('openRegisterBranchId='), expect.objectContaining({ cache: 'no-store' }))

  readOrders.mockResolvedValueOnce({ ok: false, status: 503 })
  act(() => { window.dispatchEvent(new Event(SCOPE_RECONNECTED_EVENT)) })
  expect(await dialog.findByRole('alert')).toHaveTextContent('Could not load open orders.')
  expect(dialog.getByRole('button', { name: 'Retry' })).toBeVisible()
  expect(dialog.queryByText('Partially ready')).not.toBeInTheDocument()
  expect(dialog.queryByText('Whole order ready')).not.toBeInTheDocument()
})

it('AC-119: periodic refresh keeps Resume focused and does not replace a slow request', async () => {
  try {
    jest.useFakeTimers()
    const readOrders = jest.fn().mockResolvedValueOnce(openOrdersSuccess(openOrder))
    global.fetch = readOrders
    jest.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    renderWithIntl(<OpenOrdersDialog branchId={branchId} resumeDisabled={false} onResume={jest.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Open orders' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Open orders' }))
    expect(await dialog.findByText('Whole order ready')).toBeVisible()
    const resume = dialog.getByRole('button', { name: 'Resume order ORD-1001' })
    act(() => { resume.focus() })
    expect(resume).toHaveFocus()

    const pending = deferred<ReturnType<typeof openOrdersSuccess>>()
    const refreshRequest: { signal: RequestInit['signal'] } = { signal: undefined }
    readOrders.mockImplementationOnce((...args: Parameters<typeof fetch>) => {
      refreshRequest.signal = args[1]?.signal
      return pending.promise
    })
    await act(async () => { jest.advanceTimersByTime(15000) })
    expect(readOrders).toHaveBeenCalledTimes(2)
    expect(resume).toBeInTheDocument()
    expect(resume).toHaveFocus()
    expect(dialog.queryByText('Whole order ready')).not.toBeInTheDocument()
    expect(dialog.getByRole('status')).toHaveTextContent(i18nCases[0].loading)

    await act(async () => { jest.advanceTimersByTime(15000) })
    expect(readOrders).toHaveBeenCalledTimes(2)
    expect(refreshRequest.signal?.aborted).toBe(false)

    await act(async () => {
      pending.resolve(openOrdersSuccess({ ...openOrder, stationProgress: laterGrillProgress }))
    })
    expect(dialog.getByText('Partially ready')).toBeVisible()
    expect(dialog.queryByRole('status')).not.toBeInTheDocument()
    expect(resume).toHaveFocus()
  } finally {
    cleanup()
    jest.useRealTimers()
  }
})

function cartPanel(overrides: Partial<ComponentProps<typeof CartPanel>>) {
  const noop = () => undefined
  const props: ComponentProps<typeof CartPanel> = {
    cart: [
      { cartLineId: 'meal', itemId: 'meal', name: 'Kofta', quantity: 1, unitPrice: 5, total: 5 },
      { cartLineId: 'drink', itemId: 'drink', name: 'Lemonade', quantity: 1, unitPrice: 1.25, total: 1.25 },
    ],
    config: {
      showVehicleSelector: false, showTableSelector: false, showOrderTypeSelector: false, enableBarcodeAutoAdd: false,
      enableWeighableItems: false, enableModifiers: false, enableTips: false, enableKitchenSend: true,
      enableCoreChargeDisplay: false, redirectToDealPipeline: false,
    },
    isReturnMode: false, returnAgainstSale: null, selectedCustomer: null, selectedVehicle: null,
    customers: [], filteredVehicles: [], onCustomerChange: noop, onVehicleSelect: noop, onCreateCustomer: noop,
    onCreateVehicle: noop, onUpdateQuantity: noop, onRemoveFromCart: noop, onUpdatePrice: noop, onSetQuantityDirectly: noop,
    onClearCart: noop, onCancelReturnMode: noop, subtotal: 6.25, itemCount: 2, discountAmount: 0,
    saleDiscount: { type: 'fixed', value: 0, reason: '' },
    tax: 0, isTaxExempt: false, total: 6.25, loyaltyRedeemValue: 0, loyaltyRedeemPoints: 0,
    heldSales: [], onShowHeldSales: noop, holdingInProgress: false, onHoldSale: noop, onOpenPayment: noop,
    allowDiscount: false, onShowDiscount: noop, loyaltyProgram: null, canTakeOrders: true,
    restaurantOrderId: 'order-1', orderType: 'takeaway', ...overrides,
  }
  return <CompanyContextProvider value={company}><CartPanel {...props} /></CompanyContextProvider>
}

function expectPayable(amount = 'KWD 6.250') {
  const total = screen.getByText('Total', { exact: true }).parentElement!
  expect(within(total).getByText(amount, { exact: true })).toBeVisible()
}

it('AC-044: an authorized cashier can pay KWD 6.250 while Grill is pending', async () => {
  const onOpenPayment = jest.fn()
  renderWithIntl(cartPanel({ stationProgress: mixed, onOpenPayment, canCollectPayment: canCollectPaymentFor('restaurant', true, true) }))
  expect(screen.getByText('Partially ready')).toBeVisible()
  expectPayable()
  const pay = screen.getByTestId('pos-payment')
  expect(pay).toBeEnabled()
  fireEvent.click(pay)
  await waitFor(() => expect(onOpenPayment).toHaveBeenCalledTimes(1))
  expect(stationRow('Grill').getByText('Pending')).toBeVisible()
})

it('AC-046: a waiter with revoked createSales sees whole readiness but no pay control', () => {
  renderWithIntl(cartPanel({ stationProgress: ready, canCollectPayment: canCollectPaymentFor('restaurant', false, true) }))
  expect(screen.getByText('Whole order ready')).toBeVisible()
  expect(screen.queryByTestId('pos-payment')).not.toBeInTheDocument()
})

it('AC-119: an unavailable CartPanel refresh hides stale readiness without altering payable or payment', async () => {
  const onOpenPayment = jest.fn()
  const props = { stationProgress: ready, onOpenPayment, canCollectPayment: canCollectPaymentFor('restaurant', true, true) }
  const { rerender } = renderWithIntl(cartPanel(props))
  expect(screen.getByText('Whole order ready')).toBeVisible()
  expectPayable()
  expect(screen.getByTestId('pos-payment')).toBeEnabled()

  rerender(cartPanel({ ...props, stationProgressStatus: 'unavailable' }))
  expect(screen.queryByText('Whole order ready')).not.toBeInTheDocument()
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent(i18nCases[0].unavailable)
  expectPayable()
  const pay = screen.getByTestId('pos-payment')
  expect(pay).toBeEnabled()
  fireEvent.click(pay)
  await waitFor(() => expect(onOpenPayment).toHaveBeenCalledTimes(1))
})

const order = {
  id: 'order-1', orderNo: 'RO-001001', branchId, status: 'closed', orderType: 'dine_in',
  tableId: null, customerId: null, customerCount: 2, canOpenPos: false, paid: false,
  subtotal: '6.250', total: '6.250', taxAmount: '0.000', tipAmount: '0.000',
  createdAt: '2026-12-25T09:00:00Z', updatedAt: '2026-12-25T09:00:00Z',
  items: [
    { id: 'meal', itemId: 'meal', itemName: 'Kofta', quantity: 1, unitPrice: '5.000', sentQuantity: 1, modifiers: [] },
    { id: 'drink', itemId: 'drink', itemName: 'Lemonade', quantity: 1, unitPrice: '1.250', sentQuantity: 1, modifiers: [] },
  ],
}

type DrawerRead = Pick<Response, 'ok' | 'status'> & Partial<Pick<Response, 'json'>>

function mockDrawerReads(readOrder: (id: string) => Promise<DrawerRead>) {
  const orderPath = '/api/restaurant-orders/'
  global.fetch = jest.fn().mockImplementation((url: string) => {
    if (url.startsWith(orderPath)) return readOrder(url.slice(orderPath.length))
    if (url.startsWith('/api/items?')) return Promise.resolve({ ok: true, json: async () => ({ data: [] }) })
    throw new Error(`Unexpected request: ${url}`)
  })
}

function drawerView(orderId: string, props: Partial<Pick<ComponentProps<typeof OrderDetailDrawer>, 'isOpen' | 'posPath'>> = {}) {
  return <CompanyContextProvider value={company}>
    <OrderDetailDrawer orderId={orderId} isOpen onClose={jest.fn()} {...props} />
  </CompanyContextProvider>
}

function drawerSuccess(progress: typeof ready, overrides: Partial<typeof order> = {}): DrawerRead {
  return { ok: true, status: 200, json: async () => ({ ...order, ...overrides, stationProgress: progress }) }
}

function renderDrawer(progress: typeof ready) {
  const readOrder = jest.fn().mockResolvedValue(drawerSuccess(progress))
  mockDrawerReads(readOrder)
  renderWithIntl(drawerView(order.id))
  return readOrder
}

it('AC-041/AC-046: a waiter sees served Drinks, pending Grill and KWD 6.250 without collection actions', async () => {
  renderDrawer(servedDrinks)
  await screen.findByRole('progressbar', { name: 'Kitchen progress for order RO-001001' })
  expect(stationRow('Drinks').getByText('Served')).toBeVisible()
  expect(stationRow('Grill').getByText('Pending')).toBeVisible()
  expectPayable('6.250')
  expect(screen.queryByRole('button', { name: /complete order|collect/i })).not.toBeInTheDocument()
})

it('AC-119: a failed Drawer realtime refresh replaces the last ready result with an alert', async () => {
  const readOrder = renderDrawer(ready)
  expect(await screen.findByText('Whole order ready')).toBeVisible()
  expectPayable('6.250')
  readOrder.mockResolvedValueOnce({ ok: false, status: 503 })
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
  const refresh = mockOrderRefresh
  if (!refresh) throw new Error('The drawer did not subscribe to kitchen updates')
  await act(async () => { await refresh() })
  expect(await screen.findByRole('alert')).toHaveTextContent(i18nCases[0].unavailable)
  expect(screen.queryByText('Whole order ready')).not.toBeInTheDocument()
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  expectPayable('6.250')
})

it('AC-119: switching the mounted drawer clears old readiness during loading and reports a 503 for the new order', async () => {
  let completeSecondRead!: (response: DrawerRead) => void
  const secondRead = new Promise<DrawerRead>(resolve => { completeSecondRead = resolve })
  mockDrawerReads(id => {
    if (id === order.id) return Promise.resolve(drawerSuccess(ready))
    if (id === 'order-2') return secondRead
    throw new Error(`Unexpected order: ${id}`)
  })
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
  const { rerender } = renderWithIntl(drawerView(order.id))
  expect(await screen.findByText('Whole order ready')).toBeVisible()

  rerender(drawerView('order-2'))
  expect(screen.queryByText('Whole order ready')).not.toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent(i18nCases[0].loading)

  await act(async () => { completeSecondRead({ ok: false, status: 503 }) })
  expect(await screen.findByRole('alert')).toHaveTextContent(i18nCases[0].unavailable)
  expect(screen.queryByText('Whole order ready')).not.toBeInTheDocument()
})

it('AC-119: an initial drawer 503 shows unavailable without a previously loaded order', async () => {
  mockDrawerReads(async id => {
    if (id === 'order-2') return { ok: false, status: 503 }
    throw new Error(`Unexpected order: ${id}`)
  })
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
  renderWithIntl(drawerView('order-2'))

  expect(await screen.findByRole('alert')).toHaveTextContent(i18nCases[0].unavailable)
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
})

it('AC-119: reopening the same order keeps its 503 alert until a successful refresh', async () => {
  const readOrder = jest.fn().mockResolvedValueOnce(drawerSuccess(ready))
  mockDrawerReads(readOrder)
  const { rerender } = renderWithIntl(drawerView(order.id))
  expect(await screen.findByText('Whole order ready')).toBeVisible()

  readOrder.mockResolvedValueOnce({ ok: false, status: 503 })
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
  const refresh = mockOrderRefresh
  if (!refresh) throw new Error('The drawer did not subscribe to kitchen updates')
  await act(async () => { await refresh() })
  expect(await screen.findByRole('alert')).toHaveTextContent(i18nCases[0].unavailable)

  rerender(drawerView(order.id, { isOpen: false }))
  const reopened = deferred<DrawerRead>()
  readOrder.mockReturnValueOnce(reopened.promise)
  rerender(drawerView(order.id, { isOpen: true }))
  expect(screen.queryByText('Whole order ready')).not.toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent(i18nCases[0].unavailable)

  await act(async () => { reopened.resolve(drawerSuccess(mixed)) })
  expect(await screen.findByText('Partially ready')).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('AC-119: switching orders hides the previous drawer title and POS action during loading and after 503', async () => {
  const nextRead = deferred<DrawerRead>()
  mockDrawerReads(id => {
    if (id === order.id) return Promise.resolve(drawerSuccess(ready, { canOpenPos: true, orderType: 'takeaway' }))
    if (id === 'order-2') return nextRead.promise
    throw new Error(`Unexpected order: ${id}`)
  })
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
  const props = { posPath: '/c/station-test/pos' }
  const { rerender } = renderWithIntl(drawerView(order.id, props))
  expect(await screen.findByText(order.orderNo)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Open in POS' })).toBeVisible()

  rerender(drawerView('order-2', props))
  const expectPreviousOrderHidden = () => {
    expect(screen.queryByText(order.orderNo)).not.toBeInTheDocument()
    expect(screen.queryByText('Open in POS')).not.toBeInTheDocument()
  }
  expectPreviousOrderHidden()
  expect(screen.getByRole('status')).toHaveTextContent(i18nCases[0].loading)

  await act(async () => { nextRead.resolve({ ok: false, status: 503 }) })
  expect(await screen.findByRole('alert')).toHaveTextContent(i18nCases[0].unavailable)
  expectPreviousOrderHidden()
})

it('FR-047: historical legacy progress remains visible in the cart and drawer after leaving the kitchen screen', async () => {
  const progress = deriveOrderStationProgress({ kitchenOrders: [{
    routingVersion: 0, historical: true, leftScreenAt: null, items: [{ status: 'ready', quantity: 2 }],
  }] })
  expect(progress).toMatchObject({ status: 'departed', hasRoutedStations: false, submittedQuantity: 0 })
  const expectNoActiveOrTerminalLabel = () => {
    for (const text of ['Whole order ready', 'Cancelled', 'Served']) {
      expect(screen.queryByText(text)).not.toBeInTheDocument()
    }
  }

  const cart = renderWithIntl(cartPanel({ stationProgress: progress }))
  expect(screen.getByText('Left kitchen screen')).toBeVisible()
  expectNoActiveOrTerminalLabel()
  cart.unmount()

  renderDrawer(progress)
  expect(await screen.findByText('Left kitchen screen')).toBeVisible()
  expectNoActiveOrTerminalLabel()
})

it('AC-045: a fresh guest receipt hands only the approved arguments to the print boundary', async () => {
  jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
  renderWithIntl(<CompanyContextProvider value={company}>
    <OrderReceipt saleId="sale-1" fresh />
  </CompanyContextProvider>)
  fireEvent.click(screen.getByTestId('saved-receipt'))
  await screen.findByRole('button', { name: /print receipt copy/i })
  expect(printMock.mock.calls).toEqual([[{
    saleId: 'sale-1', copy: false, locale: 'en', fallbackCurrency: 'KWD', business: { name: 'Station Cafe' },
    formatting: expect.objectContaining({ context: expect.objectContaining({ currency: 'KWD' }) }),
    t: expect.any(Function), current: expect.any(Function),
  }]])
})

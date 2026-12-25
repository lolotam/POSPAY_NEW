/**
 * Station 021 (T037/T042) — Register-level behavioral tests for AC-068
 * (and aligned AC-061, AC-063, AC-069, AC-070) against the real `POSPage`
 * (`src/app/c/[slug]/pos/page.tsx`, blob e94a8b0b).
 *
 * Only external boundaries are mocked: Next.js navigation/server shims,
 * NextAuth session (`useSession`), WebSocket/realtime subscription
 * (`useRealtimeData`), browser print execution (`executePrint`), unrelated
 * customer/vehicle modals (`@/components/modals`), HTTP (`global.fetch`),
 * browser confirm dialog (`window.confirm`), and missing jsdom DOM/layout APIs.
 * `POSPage`, `RegisterLayout`, `ProductGrid`, `ModifierPickerModal`,
 * `CartPanel`, `OrderTypeSelector`, `OpenOrdersDialog`, `RunningBillsModal`,
 * `CashierBatches`, `KitchenPrintBaseline`, `CashierAutoPrint`, `ToastContainer`,
 * `createRestaurantQueue`, `useEffectivePermissions`, `usePermission`,
 * `useResolvedPermission`, `useAllowedOrderTypes`, and `useMyScope` all run for real.
 *
 * No specific wording, element tag, class name, or test id is assumed for the
 * accepted order-number display: assertions inspect visible, persistent, LTR
 * text in the rendered register DOM outside transient toasts and closed popovers.
 *
 * Expected baseline gap on 9f380453 / e94a8b0b (tests-first; production untouched):
 * `handleSendToKitchen()` and `CartPanel` do not yet surface the complete
 * accepted `RO-` order number visibly and persistently before payment.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ActiveShift, Item } from '@/components/pos/types'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { ToastContainer, useToastStore } from '@/components/ui/toast'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'
import type { AppLocale } from '@/i18n/config'
import { ROLE_PERMISSIONS } from '@/lib/auth/roles'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import type { KitchenOutput } from '@/lib/print/output-mode'
import { renderWithIntl } from '@/test-utils/intl'
import arPos from '../../../../../../messages/ar/pos.json'
import arPosCheckout from '../../../../../../messages/ar/posCheckout.json'
import enPos from '../../../../../../messages/en/pos.json'
import enPosCheckout from '../../../../../../messages/en/posCheckout.json'
import POSPage from '../page'

const mockExecutePrint = jest.fn()
const mockRouter = {
  replace: jest.fn(),
  push: jest.fn(),
  back: jest.fn(),
  prefetch: jest.fn(),
}

let mockSessionRole = 'cashier'

const TENANT_ID = '11111111-1111-4111-8111-11111111111a'
const CASHIER_ID = '22222222-2222-4222-8222-22222222222b'
const BRANCH_A = 'a31a6dd9-1348-40ec-9ff4-71aba0bd8001'
const WAREHOUSE_ID = '33333333-3333-4333-8333-33333333333c'
const SHIFT_ID = '44444444-4444-4444-8444-44444444444d'
const PROFILE_ID = '55555555-5555-4555-8555-55555555555e'
const ITEM_A_ID = '66666666-6666-4666-8666-66666666666f'
const ITEM_B_ID = '77777777-7777-4777-8777-777777777770'
const ORDER_A_ID = 'd4f1a2b3-5678-49ab-8cde-0123456789ef'
const ORDER_B_ID = 'e5a2b3c4-6789-4abc-9def-1234567890f1'
const BATCH_A_ID = 'f6b3c4d5-789a-4bcd-8ef0-2345678901f2'
const BATCH_B_ID = '07c4d5e6-89ab-4cde-9f01-3456789012f3'
const LINE_A_ID = '18d5e6f7-9abc-4def-a012-4567890123f4'
const LINE_B_ID = '29e6f708-abcd-4ef0-b123-5678901234f5'
const PORTION_A_ID = '3af70819-bcde-4f01-8234-6789012345f6'
const PORTION_B_ID = '4b08192a-cdef-4012-9345-7890123456f7'
const TABLE_ID = '5c192a3b-def0-4123-a456-8901234567f8'
const INTERNAL_UUID = 'c2b8e3a1-7d45-4f6c-9e12-34567890abcd'
const OFFLINE_ACTION_ID = '6d2a3b4c-ef01-4234-b567-9012345678f9'
const CLIENT_ORDER_ID = '7e3b4c5d-f012-4345-8678-0123456789fa'
const OFFLINE_REF = 'offref-prov-9911'
const OFFLINE_SHORT_REF = CLIENT_ORDER_ID.slice(0, 8)
const INVOICE_NO = 'INV-000008'
const PROVISIONAL_HOLD_NO = 'HOLD-0042'
const PROVISIONAL_LEGACY_NO = 'ORD-32'
const PROVISIONAL_CUSTOM_NO = 'PROV-9001'
const PROVISIONAL_RO_NO = 'RO-000011'

const DRAFT_UPDATED_AT = '2026-12-22T09:00:00.000Z'
const SENT_UPDATED_AT = '2026-12-22T09:00:05.000Z'
const ORDER_B_UPDATED_AT = '2026-12-22T09:01:00.000Z'
const ORDER_B_SENT_UPDATED_AT = '2026-12-22T09:01:05.000Z'

const FORBIDDEN_PRIVATE_AND_PROVISIONAL_IDS = [
  ORDER_A_ID,
  ORDER_B_ID,
  BATCH_A_ID,
  BATCH_B_ID,
  LINE_A_ID,
  LINE_B_ID,
  PORTION_A_ID,
  PORTION_B_ID,
  TABLE_ID,
  INTERNAL_UUID,
  INTERNAL_UUID.toUpperCase(),
  OFFLINE_ACTION_ID,
  CLIENT_ORDER_ID,
  OFFLINE_REF,
  OFFLINE_SHORT_REF,
  INVOICE_NO,
  PROVISIONAL_HOLD_NO,
  PROVISIONAL_LEGACY_NO,
  PROVISIONAL_CUSTOM_NO,
  'T-7',
] as const

const ACCEPTED_NUMBERS = [
  ['6-digit with leading zeros', 'RO-000042'],
  ['7-digit with extra leading zero', 'RO-0000042'],
  ['17-digit above Number.MAX_SAFE_INTEGER', 'RO-9007199254740993'],
  ['47-digit suffix with 46 leading zeros', `RO-${'0'.repeat(46)}1`],
] as const

const UNSAFE_OR_INVALID_AR: ReadonlyArray<readonly [string, string | null | undefined]> = [
  ['missing undefined', undefined],
  ['null', null],
  ['empty string', ''],
  ['lowercase UUID', INTERNAL_UUID],
  ['uppercase UUID', INTERNAL_UUID.toUpperCase()],
  ['RO-prefixed UUID', `RO-${INTERNAL_UUID}`],
  ['RO number with embedded UUID', `RO-000042-${INTERNAL_UUID}`],
  ['script tag', '<script>alert(1)</script>'],
  ['HTML bold wrapper', '<b>RO-000042</b>'],
  ['leading bidi override', '\u202eRO-000042'],
  ['trailing RTL mark', 'RO-000042\u200f'],
  ['Arabic-Indic digits', 'RO-٠٠٠٠٤٢'],
  ['trailing newline', 'RO-000042\n'],
  ['5-digit suffix below minimum', 'RO-00042'],
  ['48-digit suffix exceeding varchar(50)', `RO-${'9'.repeat(48)}`],
  ['provisional hold prefix', PROVISIONAL_HOLD_NO],
  ['legacy ORD prefix', PROVISIONAL_LEGACY_NO],
  ['invoice number', INVOICE_NO],
  ['offline reference', OFFLINE_REF],
]

const UNSAFE_OR_INVALID_EN: ReadonlyArray<readonly [string, string | null | undefined]> = [
  ['missing undefined', undefined],
  ['lowercase UUID', INTERNAL_UUID],
  ['HTML bold wrapper', '<b>RO-000042</b>'],
  ['provisional hold prefix', PROVISIONAL_HOLD_NO],
]

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'resto-shop' }),
  useRouter: () => mockRouter,
  usePathname: () => '/c/resto-shop/pos',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: '22222222-2222-4222-8222-22222222222b',
        role: mockSessionRole,
        businessType: 'restaurant',
        tenantId: '11111111-1111-4111-8111-11111111111a',
        tenantSlug: 'resto-shop',
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

jest.mock('@/components/modals', () => ({
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

jest.mock('@/lib/print/print-executor', () => {
  const actual = jest.requireActual<typeof import('@/lib/print/print-executor')>(
    '@/lib/print/print-executor',
  )
  return {
    ...actual,
    executePrint: (
      title: string,
      styles: string,
      content: string,
      locale?: AppLocale,
      invocation?: 'manual' | 'automatic',
    ) => mockExecutePrint(title, styles, content, locale, invocation),
  }
})

const MENU_ITEM: Item = {
  id: ITEM_A_ID,
  name: 'Mint Tea',
  sku: null,
  barcode: null,
  sellingPrice: '3.750',
  currentStock: '100.000',
  reservedStock: '0',
  availableStock: '100.000',
  trackStock: true,
  oemPartNumber: null,
  supplierPartNumber: null,
  alternatePartNumbers: null,
  categoryId: null,
  kind: 'product',
}

const ACTIVE_SHIFT: ActiveShift = {
  id: SHIFT_ID,
  entryNumber: 'OPEN-1',
  branchId: BRANCH_A,
  openingTime: '2026-12-22T08:00:00.000Z',
  status: 'open',
  warehouse: { id: WAREHOUSE_ID, name: 'Main WH' },
  posProfile: {
    id: PROFILE_ID,
    name: 'Main Register',
    costCenterId: null,
    applyDiscountOn: 'subtotal',
    allowDiscountChange: true,
    maxDiscountPercent: '100',
    allowRateChange: true,
    printReceiptOnComplete: false,
    skipPrintPreview: true,
    receiptPrintFormat: '80mm',
    receiptHeader: null,
    receiptFooter: null,
    showLogoOnReceipt: false,
    paymentMethods: [{ paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 }],
  },
}

const BASE_COMPANY: CompanyContext = {
  userId: CASHIER_ID,
  tenantId: TENANT_ID,
  tenantSlug: 'resto-shop',
  tenantName: 'Resto Shop',
  businessType: 'restaurant',
  role: 'cashier',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const LOCALES = {
  en: {
    locale: 'en' as const,
    dir: 'ltr' as const,
    takeaway: enPos.orderType.takeaway,
    addToCart: enPos.common.addToCart,
    sendToKitchen: enPos.cart.sendToKitchen,
    sendFailed: enPos.cart.sendFailed,
    clear: enPos.cart.clear,
    cartEmpty: enPos.cart.empty,
    clearOrderTitle: enPos.cart.clearOrderTitle,
    clearOrderPark: enPos.cart.clearOrderPark,
    clearOrderCancel: enPos.cart.clearOrderCancel,
    runningBills: enPos.running.title,
    openOrders: enPosCheckout.openOrders.title,
    resumeOrder: (number: string) => enPosCheckout.openOrders.resumeOrder.replace('{number}', number),
    cancelReason: 'Customer request',
    quantities: (sent: number, unsent: number, voided: number) =>
      enPos.cart.quantities
        .replace('{sent}', String(sent))
        .replace('{unsent}', String(unsent))
        .replace('{voided}', String(voided)),
  },
  ar: {
    locale: 'ar' as const,
    dir: 'rtl' as const,
    takeaway: arPos.orderType.takeaway,
    addToCart: arPos.common.addToCart,
    sendToKitchen: arPos.cart.sendToKitchen,
    sendFailed: arPos.cart.sendFailed,
    clear: arPos.cart.clear,
    cartEmpty: arPos.cart.empty,
    clearOrderTitle: arPos.cart.clearOrderTitle,
    clearOrderPark: arPos.cart.clearOrderPark,
    clearOrderCancel: arPos.cart.clearOrderCancel,
    runningBills: arPos.running.title,
    openOrders: arPosCheckout.openOrders.title,
    resumeOrder: (number: string) => arPosCheckout.openOrders.resumeOrder.replace('{number}', number),
    cancelReason: 'طلب العميل',
    quantities: (sent: number, unsent: number, voided: number) =>
      arPos.cart.quantities
        .replace('{sent}', String(sent))
        .replace('{unsent}', String(unsent))
        .replace('{voided}', String(voided)),
  },
} as const

type LocaleCtx = (typeof LOCALES)[keyof typeof LOCALES]
type RestoreFn = () => void

function patchProperty(
  target: object,
  key: PropertyKey,
  value: unknown,
  restores: RestoreFn[],
): void {
  const hadOwn = Object.prototype.hasOwnProperty.call(target, key)
  const descriptor = Object.getOwnPropertyDescriptor(target, key)
  if (descriptor && !descriptor.configurable) {
    if (!descriptor.writable || !('value' in descriptor)) return
    const previousValue = descriptor.value
    ;(target as Record<PropertyKey, unknown>)[key] = value
    restores.push(() => {
      ;(target as Record<PropertyKey, unknown>)[key] = previousValue
    })
    return
  }
  Object.defineProperty(target, key, {
    configurable: true,
    writable: true,
    enumerable: descriptor ? descriptor.enumerable : true,
    value,
  })
  restores.push(() => {
    if (hadOwn && descriptor) {
      Object.defineProperty(target, key, descriptor)
    } else {
      delete (target as Record<PropertyKey, unknown>)[key]
    }
  })
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json', ...extraHeaders }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response
}

function requestUrl(input: RequestInfo | URL): URL {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url
  return new URL(raw, 'http://localhost')
}

function findFetchCalls(mock: jest.Mock, method: string, pathname: string) {
  return (mock.mock.calls as [RequestInfo | URL, RequestInit?][]).filter(([input, init]) => {
    const verb = (init?.method ?? 'GET').toUpperCase()
    return verb === method.toUpperCase() && requestUrl(input).pathname === pathname
  })
}

function effectivePermissionsFor(role: string): Record<string, boolean> {
  const permissions: Record<string, boolean> = {}
  for (const [permission, roles] of Object.entries(ROLE_PERMISSIONS)) {
    permissions[permission] = role === 'owner' || (roles as readonly string[]).includes(role)
  }
  return permissions
}

type OrderPayloadOptions = {
  id: string
  lineId: string
  itemId: string
  itemName: string
  batchId: string
  portionId: string
  orderNo: string | null | undefined
  hasSent: boolean
  updatedAt: string
  kitchenOutput: KitchenOutput
  extra?: Record<string, unknown>
}

function makeOrderPayload(opts: OrderPayloadOptions) {
  const sentQuantity = opts.hasSent ? 1 : 0
  const unsentQuantity = opts.hasSent ? 0 : 1
  return {
    id: opts.id,
    ...(opts.orderNo !== undefined ? { orderNo: opts.orderNo } : {}),
    branchId: BRANCH_A,
    outputMode: { kitchen: opts.kitchenOutput, receipt: 'browser' as const },
    tableId: null,
    customerId: null,
    orderType: 'takeaway' as const,
    status: 'open',
    paid: false,
    saleId: null,
    canOpenPos: true,
    hasSent: opts.hasSent,
    subtotal: '3.750',
    taxAmount: '0.000',
    discountType: null,
    discountValue: '0',
    discountReason: null,
    tipAmount: '0.000',
    total: '3.750',
    createdAt: DRAFT_UPDATED_AT,
    updatedAt: opts.updatedAt,
    customer: null,
    table: null,
    items: [
      {
        id: opts.lineId,
        itemId: opts.itemId,
        itemName: opts.itemName,
        quantity: 1,
        unitPrice: '3.750',
        sentQuantity,
        unsentQuantity,
        voidedQuantity: 0,
        modifiers: [],
        notes: null,
        status: opts.hasSent ? 'pending' : 'held',
      },
    ],
    kitchenOrders: opts.hasSent
      ? [
          {
            id: opts.batchId,
            batchNo: 1,
            ...(opts.orderNo !== undefined ? { orderNo: opts.orderNo } : {}),
            items: [{ id: opts.portionId }],
            withdrawals: [],
          },
        ]
      : [],
    ...opts.extra,
  }
}

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false
  if (el.closest('[hidden], [inert], [aria-hidden="true"], .sr-only')) return false
  let current: HTMLElement | null = el
  while (current && current !== document.documentElement) {
    const style = window.getComputedStyle(current)
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.opacity === '0' ||
      style.clip === 'rect(0px, 0px, 0px, 0px)'
    ) {
      return false
    }
    current = current.parentElement
  }
  return true
}

function matchesExactOrderToken(text: string, orderNo: string): boolean {
  let index = text.indexOf(orderNo)
  while (index !== -1) {
    const before = index === 0 ? '' : text[index - 1]
    const after = text[index + orderNo.length] ?? ''
    const beforeOk = before === '' || !/[A-Za-z0-9_-]/.test(before)
    const afterOk = after === '' || !/[A-Za-z0-9_-]/.test(after)
    if (beforeOk && afterOk) return true
    index = text.indexOf(orderNo, index + 1)
  }
  return false
}

function findDeepestVisibleElements(
  root: HTMLElement,
  predicate: (text: string) => boolean,
): HTMLElement[] {
  const candidates = Array.from(root.querySelectorAll<HTMLElement>('*')).filter(
    (el) => isElementVisible(el) && predicate(el.textContent ?? ''),
  )
  return candidates.filter(
    (el) => !candidates.some((other) => other !== el && el.contains(other)),
  )
}

function hasExplicitLtrDirection(el: HTMLElement, stopAt: HTMLElement): boolean {
  let current: HTMLElement | null = el
  while (
    current &&
    current !== stopAt &&
    current !== document.body &&
    current !== document.documentElement
  ) {
    const dirAttr = current.getAttribute('dir')?.toLowerCase()
    if (dirAttr === 'ltr') return true
    if (dirAttr === 'rtl') return false
    const inlineDir = current.style.direction.toLowerCase()
    if (inlineDir === 'ltr') return true
    if (inlineDir === 'rtl') return false
    const computedDir = window.getComputedStyle(current).direction.toLowerCase()
    if (computedDir === 'ltr') return true
    if (computedDir === 'rtl') return false
    current = current.parentElement
  }
  return false
}

function findVisibleOrderNumberElements(orderNo: string): HTMLElement[] {
  return findDeepestVisibleElements(document.body, (text) => matchesExactOrderToken(text, orderNo))
}

function getVisibleTextSnapshot(): string {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const parts: string[] = []
  let node = walker.nextNode()
  while (node) {
    const parent = node.parentElement
    if (parent && isElementVisible(parent)) {
      const value = node.nodeValue ?? ''
      if (value.trim()) parts.push(value)
    }
    node = walker.nextNode()
  }
  return parts.join('\n')
}

function clearTransientToasts() {
  act(() => {
    useToastStore.setState({ toasts: [] })
  })
}

function expectVisibleAcceptedLtrOrderNumber(registerHost: HTMLElement, orderNo: string) {
  const matches = findVisibleOrderNumberElements(orderNo)
  expect(matches.length).toBeGreaterThan(0)
  for (const el of matches) {
    expect(el).toBeVisible()
  }
  expect(matches.some((el) => hasExplicitLtrDirection(el, registerHost))).toBe(true)
}

function expectOrderNumberAbsent(orderNo: string) {
  expect(findVisibleOrderNumberElements(orderNo)).toEqual([])
}

function expectNoAcceptedRoOrPrivateIds(extraForbidden: readonly string[] = []) {
  const visibleText = getVisibleTextSnapshot()
  expect(visibleText).not.toMatch(/\bRO-/i)
  for (const forbidden of [...FORBIDDEN_PRIVATE_AND_PROVISIONAL_IDS, ...extraForbidden]) {
    if (forbidden) expect(visibleText).not.toContain(forbidden)
  }
  expect(document.body.querySelector('script, b, img[src="x"]')).toBeNull()
}

type ServerScenario = {
  kitchenOutput?: KitchenOutput
  draftOrderNo?: string | null | undefined
  sendOrderNo?: string | null | undefined
  sendExtra?: Record<string, unknown>
  sendHandler?: (orderId: string, body: unknown) => Response
  orderB?: {
    id: string
    orderNo: string | null | undefined
    itemName: string
    hasSent: boolean
    sendOrderNo?: string | null | undefined
  }
}

describe('POSPage accepted order number on kitchen send (021 T037/T042 AC-068)', () => {
  const originalFetch = global.fetch
  const originalDir = document.documentElement.getAttribute('dir')
  const originalLang = document.documentElement.getAttribute('lang')
  const restoreGlobals: RestoreFn[] = []
  let fetchMock: jest.Mock
  let confirmMock: jest.Mock
  let originalConfirm: typeof window.confirm

  beforeAll(() => {
    patchProperty(HTMLElement.prototype, 'showPopover', function () {}, restoreGlobals)
    patchProperty(HTMLElement.prototype, 'hidePopover', function () {}, restoreGlobals)
    patchProperty(Element.prototype, 'getAnimations', () => [], restoreGlobals)
    patchProperty(Element.prototype, 'scrollIntoView', function () {}, restoreGlobals)
    patchProperty(
      HTMLElement.prototype,
      'checkVisibility',
      function checkVisibility(this: HTMLElement) {
        if (this.closest('[hidden]')) return false
        const style = getComputedStyle(this)
        return style.display !== 'none' && style.visibility !== 'hidden'
      },
      restoreGlobals,
    )
    patchProperty(Element.prototype, 'getClientRects', () => [] as unknown as DOMRectList, restoreGlobals)
    patchProperty(document, 'elementFromPoint', () => null, restoreGlobals)
    patchProperty(document, 'elementsFromPoint', () => [], restoreGlobals)
    const baseCss = typeof globalThis.CSS === 'object' && globalThis.CSS !== null ? globalThis.CSS : {}
    patchProperty(globalThis, 'CSS', { ...baseCss, supports: () => false }, restoreGlobals)
    if (typeof performance !== 'undefined' && typeof performance.getEntriesByType !== 'function') {
      patchProperty(performance, 'getEntriesByType', () => [], restoreGlobals)
    }
    if (typeof globalThis.ResizeObserver === 'undefined') {
      patchProperty(
        globalThis,
        'ResizeObserver',
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
        restoreGlobals,
      )
    }
    patchProperty(
      window,
      'matchMedia',
      jest.fn().mockImplementation((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        dispatchEvent: jest.fn(),
      })),
      restoreGlobals,
    )
  })

  afterAll(() => {
    while (restoreGlobals.length > 0) {
      restoreGlobals.pop()?.()
    }
  })

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    __resetMyScopeCacheForTests()
    __resetSharedReadsForTests()
    mockSessionRole = 'cashier'
    mockExecutePrint.mockReset()
    mockExecutePrint.mockResolvedValue(true)
    Object.values(mockRouter).forEach((fn) => fn.mockReset())
    originalConfirm = window.confirm
    confirmMock = jest.fn(() => true)
    window.confirm = confirmMock as unknown as typeof window.confirm
    window.history.replaceState({}, '', '/c/resto-shop/pos')
    fetchMock = jest.fn()
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    clearTransientToasts()
    cleanup()
    global.fetch = originalFetch
    window.confirm = originalConfirm
    window.history.replaceState({}, '', '/')
    if (originalDir === null) document.documentElement.removeAttribute('dir')
    else document.documentElement.setAttribute('dir', originalDir)
    if (originalLang === null) document.documentElement.removeAttribute('lang')
    else document.documentElement.setAttribute('lang', originalLang)
  })

  function installServerMock(scenario: ServerScenario = {}) {
    const kitchenOutput = scenario.kitchenOutput ?? 'cashier_kds'
    let orderASent = false
    let orderBSent = scenario.orderB?.hasSent ?? false

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      const pathname = url.pathname
      const method = (init?.method ?? 'GET').toUpperCase()

      if (pathname === '/api/my/scope') return jsonResponse({ mode: 'company' })
      if (pathname === '/api/role-permissions/effective') {
        return jsonResponse({
          permissions: effectivePermissionsFor(mockSessionRole),
          allowedOrderTypes: ['dine_in', 'takeaway', 'delivery', 'drive_through'],
          canDispatchDelivery: false,
          canRecordRestaurantPickup: false,
        })
      }
      if (pathname === '/api/pos-opening-entries' && url.searchParams.get('current') === 'true') {
        return jsonResponse({ shift: ACTIVE_SHIFT })
      }
      if (pathname === '/api/tenant') {
        return jsonResponse({ name: 'Resto Shop', currency: 'KWD', taxRate: '0', taxInclusive: false })
      }
      if (pathname === '/api/categories') return jsonResponse([])
      if (pathname === '/api/items') return jsonResponse({ data: [MENU_ITEM], pagination: { total: 1 } })
      if (pathname === `/api/items/${ITEM_A_ID}/modifier-groups`) return jsonResponse([])
      if (pathname === '/api/customers') return jsonResponse([])
      if (pathname === '/api/held-sales') return jsonResponse([])
      if (pathname === '/api/loyalty-programs') return jsonResponse(null)
      if (pathname === '/api/restaurant-tables') return jsonResponse([])
      if (pathname === '/api/branches/options') {
        return jsonResponse([{ id: BRANCH_A, name: 'Main Branch', timezone: 'Asia/Kuwait', isDefault: true }])
      }
      if (pathname === '/api/pos/performers') return jsonResponse([])
      if (pathname === '/api/sales/tax-context') {
        return jsonResponse({ templates: [], defaultTemplateId: null, hasCostCenters: false })
      }
      if (pathname === '/api/accounting/tax-templates') return jsonResponse([])
      if (pathname === '/api/accounting/settings') return jsonResponse({ defaultTaxTemplateId: null })
      if (pathname === '/api/accounting/cost-centers') return jsonResponse([])
      if (pathname === '/api/cancellation-reasons') return jsonResponse([{ reason: 'Customer request' }])
      if (pathname === '/api/health') {
        return jsonResponse({ status: 'ok', timestamp: DRAFT_UPDATED_AT, version: 'test' })
      }
      if (pathname === '/api/kitchen-orders') {
        if (url.searchParams.get('view') === 'outputs') {
          return jsonResponse({
            branches: [
              {
                id: BRANCH_A,
                name: 'Main Branch',
                nameAr: 'الفرع الرئيسي',
                outputMode: { kitchen: kitchenOutput, receipt: 'browser' },
              },
            ],
          })
        }
        return jsonResponse([], 200, {
          'X-Server-Time': DRAFT_UPDATED_AT,
          'X-Kitchen-Scope': `${TENANT_ID}:${BRANCH_A}`,
        })
      }

      if (pathname === '/api/restaurant-orders' && method === 'POST') {
        return jsonResponse(
          makeOrderPayload({
            id: ORDER_A_ID,
            lineId: LINE_A_ID,
            itemId: ITEM_A_ID,
            itemName: 'Mint Tea',
            batchId: BATCH_A_ID,
            portionId: PORTION_A_ID,
            orderNo: scenario.draftOrderNo,
            hasSent: false,
            updatedAt: DRAFT_UPDATED_AT,
            kitchenOutput,
          }),
        )
      }

      if (pathname === '/api/restaurant-orders' && method === 'GET') {
        if (url.searchParams.get('openRegisterBranchId') && scenario.orderB) {
          return jsonResponse({
            data: [
              {
                id: scenario.orderB.id,
                orderNo: scenario.orderB.orderNo ?? PROVISIONAL_RO_NO,
                orderType: 'takeaway',
                updatedAt: ORDER_B_UPDATED_AT,
                stale: false,
                blocked: false,
              },
            ],
            hasNext: false,
          })
        }
        if (url.searchParams.get('running') === 'true') {
          const rows = [
            {
              id: ORDER_A_ID,
              orderNo: scenario.sendOrderNo ?? 'RO-000042',
              orderType: 'takeaway',
              total: '3.750',
              paid: false,
              items: [{ sentQuantity: orderASent ? 1 : 0 }],
              unsentQuantity: orderASent ? 0 : 1,
            },
          ]
          if (scenario.orderB) {
            rows.push({
              id: scenario.orderB.id,
              orderNo: scenario.orderB.orderNo ?? '',
              orderType: 'takeaway',
              total: '3.750',
              paid: false,
              items: [{ sentQuantity: orderBSent ? 1 : 0 }],
              unsentQuantity: orderBSent ? 0 : 1,
            })
          }
          return jsonResponse({ data: rows, pagination: { total: rows.length } })
        }
      }

      if (pathname === `/api/restaurant-orders/${ORDER_A_ID}/send` && method === 'POST') {
        if (scenario.sendHandler) {
          const body = init?.body ? JSON.parse(String(init.body)) : null
          return scenario.sendHandler(ORDER_A_ID, body)
        }
        orderASent = true
        return jsonResponse({
          order: makeOrderPayload({
            id: ORDER_A_ID,
            lineId: LINE_A_ID,
            itemId: ITEM_A_ID,
            itemName: 'Mint Tea',
            batchId: BATCH_A_ID,
            portionId: PORTION_A_ID,
            orderNo: scenario.sendOrderNo,
            hasSent: true,
            updatedAt: SENT_UPDATED_AT,
            kitchenOutput,
            extra: scenario.sendExtra,
          }),
          batch: { id: BATCH_A_ID, batchNo: 1 },
          sentQuantity: 1,
        })
      }

      if (pathname === `/api/restaurant-orders/${ORDER_A_ID}` && method === 'GET') {
        return jsonResponse(
          makeOrderPayload({
            id: ORDER_A_ID,
            lineId: LINE_A_ID,
            itemId: ITEM_A_ID,
            itemName: 'Mint Tea',
            batchId: BATCH_A_ID,
            portionId: PORTION_A_ID,
            orderNo: orderASent ? scenario.sendOrderNo : scenario.draftOrderNo,
            hasSent: orderASent,
            updatedAt: orderASent ? SENT_UPDATED_AT : DRAFT_UPDATED_AT,
            kitchenOutput,
            extra: orderASent ? scenario.sendExtra : undefined,
          }),
        )
      }

      if (pathname === `/api/restaurant-orders/${ORDER_A_ID}` && method === 'PUT') {
        return jsonResponse({ id: ORDER_A_ID, status: 'cancelled' })
      }

      if (scenario.orderB && pathname === `/api/restaurant-orders/${scenario.orderB.id}/resume` && method === 'POST') {
        return jsonResponse({ id: scenario.orderB.id, updatedAt: ORDER_B_UPDATED_AT })
      }

      if (scenario.orderB && pathname === `/api/restaurant-orders/${scenario.orderB.id}` && method === 'GET') {
        return jsonResponse(
          makeOrderPayload({
            id: scenario.orderB.id,
            lineId: LINE_B_ID,
            itemId: ITEM_B_ID,
            itemName: scenario.orderB.itemName,
            batchId: BATCH_B_ID,
            portionId: PORTION_B_ID,
            orderNo: orderBSent ? (scenario.orderB.sendOrderNo ?? scenario.orderB.orderNo) : scenario.orderB.orderNo,
            hasSent: orderBSent,
            updatedAt: orderBSent ? ORDER_B_SENT_UPDATED_AT : ORDER_B_UPDATED_AT,
            kitchenOutput,
          }),
        )
      }

      if (scenario.orderB && pathname === `/api/restaurant-orders/${scenario.orderB.id}/send` && method === 'POST') {
        orderBSent = true
        return jsonResponse({
          order: makeOrderPayload({
            id: scenario.orderB.id,
            lineId: LINE_B_ID,
            itemId: ITEM_B_ID,
            itemName: scenario.orderB.itemName,
            batchId: BATCH_B_ID,
            portionId: PORTION_B_ID,
            orderNo: scenario.orderB.sendOrderNo ?? scenario.orderB.orderNo,
            hasSent: true,
            updatedAt: ORDER_B_SENT_UPDATED_AT,
            kitchenOutput,
          }),
          batch: { id: BATCH_B_ID, batchNo: 1 },
          sentQuantity: 1,
        })
      }

      if (pathname === '/api/sales' && method === 'POST') {
        return jsonResponse({ error: 'payment must not run in AC-068 tests' }, 500)
      }

      return jsonResponse({ error: `unexpected ${method} ${pathname}` }, 404)
    })
  }

  function renderPOS(ctx: LocaleCtx, role: string = 'cashier') {
    mockSessionRole = role
    document.documentElement.setAttribute('dir', ctx.dir)
    document.documentElement.setAttribute('lang', ctx.locale)
    const company: CompanyContext = {
      ...BASE_COMPANY,
      role,
      locale: ctx.locale,
    }
    const result = renderWithIntl(
      <CompanyContextProvider value={company}>
        <div data-pos-register-host="" dir={ctx.dir} lang={ctx.locale}>
          <POSPage />
        </div>
        <ToastContainer />
      </CompanyContextProvider>,
      { locale: ctx.locale },
    )
    const registerHost = result.container.querySelector<HTMLElement>('[data-pos-register-host]')!
    return { ...result, registerHost }
  }

  async function createUnsentTakeawayDraft(user: ReturnType<typeof userEvent.setup>, ctx: LocaleCtx) {
    const orderTypeSelector = await screen.findByTestId('order-type-selector')
    const takeawayButton = within(orderTypeSelector).getByRole('button', { name: ctx.takeaway })
    await waitFor(() => expect(takeawayButton).toBeEnabled())
    await user.click(takeawayButton)
    await waitFor(() => expect(takeawayButton).toHaveAttribute('aria-pressed', 'true'))

    const productButton = await screen.findByRole('button', { name: /Mint Tea/ })
    await user.click(productButton)

    const modifierDialog = await screen.findByRole('dialog')
    const addButton = within(modifierDialog).getByRole('button', { name: ctx.addToCart })
    await waitFor(() => expect(addButton).toBeEnabled())
    await user.click(addButton)

    await waitFor(() => expect(findFetchCalls(fetchMock, 'POST', '/api/restaurant-orders')).toHaveLength(1))
    const createCall = findFetchCalls(fetchMock, 'POST', '/api/restaurant-orders')[0]
    expect(JSON.parse(String(createCall[1]?.body))).toMatchObject({ orderType: 'takeaway' })

    await screen.findByText(ctx.quantities(0, 1, 0))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }

  async function clickSendAndWaitForRequest(
    user: ReturnType<typeof userEvent.setup>,
    ctx: LocaleCtx,
    orderId = ORDER_A_ID,
  ) {
    const sendButton = screen.getByRole('button', { name: ctx.sendToKitchen })
    await waitFor(() => expect(sendButton).toBeEnabled())
    await user.click(sendButton)
    await waitFor(() =>
      expect(findFetchCalls(fetchMock, 'POST', `/api/restaurant-orders/${orderId}/send`).length).toBeGreaterThan(0),
    )
    const sendCall = findFetchCalls(fetchMock, 'POST', `/api/restaurant-orders/${orderId}/send`)[0]
    expect((sendCall[1]?.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy()
  }

  describe('immediate visible persistent accepted RO- number before payment', () => {
    for (const ctx of [LOCALES.en, LOCALES.ar]) {
      test.each(ACCEPTED_NUMBERS)(
        `displays complete %s persistently in LTR on unpaid non-empty send in ${ctx.locale}`,
        async (_label, orderNo) => {
          const user = userEvent.setup({ delay: null })
          installServerMock({ kitchenOutput: 'cashier_kds', sendOrderNo: orderNo })
          const { registerHost } = renderPOS(ctx)

          await createUnsentTakeawayDraft(user, ctx)
          expectOrderNumberAbsent(orderNo)

          await clickSendAndWaitForRequest(user, ctx)
          await screen.findByText(ctx.quantities(1, 0, 0))
          // Let CashierBatches finish loading so a closed keepMounted print popover is present.
          await waitFor(() =>
            expect(findFetchCalls(fetchMock, 'GET', `/api/restaurant-orders/${ORDER_A_ID}`).length).toBeGreaterThan(0),
          )

          // Clear any transient toast so a toast-only display cannot pass persistence.
          clearTransientToasts()

          await waitFor(() => expectVisibleAcceptedLtrOrderNumber(registerHost, orderNo))
          expect(findFetchCalls(fetchMock, 'POST', '/api/sales')).toHaveLength(0)
          expect(screen.getByTestId('pos-payment')).toBeEnabled()
        },
        30000,
      )
    }

    it('still displays the accepted number visibly when kitchen output is kds (no cashier printing)', async () => {
      const user = userEvent.setup({ delay: null })
      const orderNo = 'RO-000042'
      installServerMock({ kitchenOutput: 'kds', sendOrderNo: orderNo })
      const { registerHost } = renderPOS(LOCALES.ar)

      await createUnsentTakeawayDraft(user, LOCALES.ar)
      await clickSendAndWaitForRequest(user, LOCALES.ar)
      await screen.findByText(LOCALES.ar.quantities(1, 0, 0))
      clearTransientToasts()

      await waitFor(() => expectVisibleAcceptedLtrOrderNumber(registerHost, orderNo))
      expect(findFetchCalls(fetchMock, 'POST', '/api/sales')).toHaveLength(0)
    }, 30000)

    for (const ctx of [LOCALES.en, LOCALES.ar]) {
      it(`replaces an earlier provisional RO- number with the final server number on send in ${ctx.locale}`, async () => {
        const user = userEvent.setup({ delay: null })
        const acceptedOrderNo = 'RO-000042'
        installServerMock({
          kitchenOutput: 'kds',
          draftOrderNo: PROVISIONAL_RO_NO,
          sendOrderNo: acceptedOrderNo,
        })
        const { registerHost } = renderPOS(ctx)

        await createUnsentTakeawayDraft(user, ctx)
        expectOrderNumberAbsent(PROVISIONAL_RO_NO)

        await clickSendAndWaitForRequest(user, ctx)
        await screen.findByText(ctx.quantities(1, 0, 0))
        clearTransientToasts()

        await waitFor(() => expectVisibleAcceptedLtrOrderNumber(registerHost, acceptedOrderNo))
        expectOrderNumberAbsent(PROVISIONAL_RO_NO)
        expect(findFetchCalls(fetchMock, 'POST', '/api/sales')).toHaveLength(0)
      }, 30000)
    }

    it('ignores a non-RO provisional draft number and shows the accepted final number after send', async () => {
      const user = userEvent.setup({ delay: null })
      const acceptedOrderNo = 'RO-000042'
      installServerMock({
        kitchenOutput: 'kds',
        draftOrderNo: PROVISIONAL_CUSTOM_NO,
        sendOrderNo: acceptedOrderNo,
      })
      const { registerHost } = renderPOS(LOCALES.ar)

      await createUnsentTakeawayDraft(user, LOCALES.ar)
      expectOrderNumberAbsent(PROVISIONAL_CUSTOM_NO)

      await clickSendAndWaitForRequest(user, LOCALES.ar)
      await screen.findByText(LOCALES.ar.quantities(1, 0, 0))
      clearTransientToasts()

      await waitFor(() => expectVisibleAcceptedLtrOrderNumber(registerHost, acceptedOrderNo))
      expectOrderNumberAbsent(PROVISIONAL_CUSTOM_NO)
    }, 30000)
  })

  describe('non-qualifying sends never surface an accepted order number', () => {
    it('does not surface orderNo when send succeeds with sentQuantity 0 and null batch', async () => {
      const user = userEvent.setup({ delay: null })
      installServerMock({
        kitchenOutput: 'kds',
        draftOrderNo: PROVISIONAL_RO_NO,
        sendHandler: () =>
          jsonResponse({
            order: makeOrderPayload({
              id: ORDER_A_ID,
              lineId: LINE_A_ID,
              itemId: ITEM_A_ID,
              itemName: 'Mint Tea',
              batchId: BATCH_A_ID,
              portionId: PORTION_A_ID,
              orderNo: 'RO-000042',
              hasSent: false,
              updatedAt: DRAFT_UPDATED_AT,
              kitchenOutput: 'kds',
            }),
            batch: null,
            sentQuantity: 0,
          }),
      })
      renderPOS(LOCALES.en)

      await createUnsentTakeawayDraft(user, LOCALES.en)
      await clickSendAndWaitForRequest(user, LOCALES.en)
      await waitFor(() => expect(screen.getByRole('button', { name: LOCALES.en.sendToKitchen })).toBeEnabled())

      expectNoAcceptedRoOrPrivateIds([PROVISIONAL_RO_NO])
      expect(findFetchCalls(fetchMock, 'POST', '/api/sales')).toHaveLength(0)
    }, 30000)

    test.each([
      ['HTTP 500 failure', () => jsonResponse({ error: 'failed' }, 500)],
      ['HTTP 409 conflict', () => jsonResponse({ error: 'conflict' }, 409)],
      [
        'malformed sentQuantity > 0 with null batch',
        () =>
          jsonResponse({
            order: makeOrderPayload({
              id: ORDER_A_ID,
              lineId: LINE_A_ID,
              itemId: ITEM_A_ID,
              itemName: 'Mint Tea',
              batchId: BATCH_A_ID,
              portionId: PORTION_A_ID,
              orderNo: 'RO-000042',
              hasSent: true,
              updatedAt: SENT_UPDATED_AT,
              kitchenOutput: 'kds',
            }),
            batch: null,
            sentQuantity: 1,
          }),
      ],
    ])('does not surface an accepted number on %s', async (_label, makeFailure) => {
      const user = userEvent.setup({ delay: null })
      installServerMock({
        kitchenOutput: 'kds',
        draftOrderNo: PROVISIONAL_HOLD_NO,
        sendHandler: makeFailure,
      })
      renderPOS(LOCALES.ar)

      await createUnsentTakeawayDraft(user, LOCALES.ar)
      await clickSendAndWaitForRequest(user, LOCALES.ar)
      await screen.findByText(LOCALES.ar.sendFailed)

      expectNoAcceptedRoOrPrivateIds()
      expect(findFetchCalls(fetchMock, 'POST', '/api/sales')).toHaveLength(0)
    }, 30000)
  })

  describe('stale accepted order number clears on bill clear and bill switch', () => {
    for (const ctx of [LOCALES.en, LOCALES.ar]) {
      it(`clears the displayed number when parking the sent order in ${ctx.locale}`, async () => {
        const user = userEvent.setup({ delay: null })
        const orderNo = 'RO-000042'
        installServerMock({ kitchenOutput: 'kds', sendOrderNo: orderNo })
        const { registerHost } = renderPOS(ctx)

        await createUnsentTakeawayDraft(user, ctx)
        await clickSendAndWaitForRequest(user, ctx)
        await screen.findByText(ctx.quantities(1, 0, 0))
        clearTransientToasts()
        await waitFor(() => expectVisibleAcceptedLtrOrderNumber(registerHost, orderNo))

        await user.click(screen.getByRole('button', { name: ctx.clear }))
        const dialog = await screen.findByRole('dialog', { name: ctx.clearOrderTitle })
        await user.click(within(dialog).getByRole('button', { name: ctx.clearOrderPark }))

        await screen.findByText(ctx.cartEmpty)
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expectOrderNumberAbsent(orderNo)
        expectNoAcceptedRoOrPrivateIds()
      }, 30000)
    }

    it('clears the displayed number when a manager cancels the sent order', async () => {
      const user = userEvent.setup({ delay: null })
      const orderNo = 'RO-000042'
      installServerMock({ kitchenOutput: 'kds', sendOrderNo: orderNo })
      const { registerHost } = renderPOS(LOCALES.ar, 'manager')

      await createUnsentTakeawayDraft(user, LOCALES.ar)
      await clickSendAndWaitForRequest(user, LOCALES.ar)
      await screen.findByText(LOCALES.ar.quantities(1, 0, 0))
      clearTransientToasts()
      await waitFor(() => expectVisibleAcceptedLtrOrderNumber(registerHost, orderNo))

      await user.click(screen.getByRole('button', { name: LOCALES.ar.clear }))
      const dialog = await screen.findByRole('dialog', { name: LOCALES.ar.clearOrderTitle })
      await user.click(await within(dialog).findByRole('button', { name: LOCALES.ar.cancelReason }))
      await user.click(within(dialog).getByRole('button', { name: LOCALES.ar.clearOrderCancel }))

      await screen.findByText(LOCALES.ar.cartEmpty)
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(findFetchCalls(fetchMock, 'PUT', `/api/restaurant-orders/${ORDER_A_ID}`)).toHaveLength(1)
      expectOrderNumberAbsent(orderNo)
    }, 30000)

    it('clears stale order A when switching via Running bills to unsent order B, then shows order B after send', async () => {
      const user = userEvent.setup({ delay: null })
      const orderANo = 'RO-000042'
      const orderBNo = 'RO-000077'
      installServerMock({
        kitchenOutput: 'kds',
        sendOrderNo: orderANo,
        orderB: {
          id: ORDER_B_ID,
          orderNo: orderBNo,
          itemName: 'Lentil Soup',
          hasSent: false,
          sendOrderNo: orderBNo,
        },
      })
      const { registerHost } = renderPOS(LOCALES.en)

      await createUnsentTakeawayDraft(user, LOCALES.en)
      await clickSendAndWaitForRequest(user, LOCALES.en, ORDER_A_ID)
      await screen.findByText(LOCALES.en.quantities(1, 0, 0))
      clearTransientToasts()
      await waitFor(() => expectVisibleAcceptedLtrOrderNumber(registerHost, orderANo))

      await user.click(screen.getByRole('button', { name: LOCALES.en.runningBills }))
      const runningDialog = await screen.findByRole('dialog')
      await user.click(await within(runningDialog).findByRole('button', { name: new RegExp(orderBNo) }))

      expect(confirmMock).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      await screen.findByText('Lentil Soup')
      await screen.findByText(LOCALES.en.quantities(0, 1, 0))
      clearTransientToasts()

      expectOrderNumberAbsent(orderANo)
      expectOrderNumberAbsent(orderBNo)

      await clickSendAndWaitForRequest(user, LOCALES.en, ORDER_B_ID)
      await screen.findByText(LOCALES.en.quantities(1, 0, 0))
      clearTransientToasts()

      await waitFor(() => expectVisibleAcceptedLtrOrderNumber(registerHost, orderBNo))
      expectOrderNumberAbsent(orderANo)
    }, 30000)

    it('does not resurrect a parked order number when resuming another unpaid order from Open orders', async () => {
      const user = userEvent.setup({ delay: null })
      const orderANo = 'RO-000042'
      const orderBNo = 'RO-000088'
      installServerMock({
        kitchenOutput: 'kds',
        sendOrderNo: orderANo,
        orderB: {
          id: ORDER_B_ID,
          orderNo: orderBNo,
          itemName: 'Lentil Soup',
          hasSent: false,
          sendOrderNo: orderBNo,
        },
      })
      const { registerHost } = renderPOS(LOCALES.ar)

      await createUnsentTakeawayDraft(user, LOCALES.ar)
      await clickSendAndWaitForRequest(user, LOCALES.ar, ORDER_A_ID)
      await screen.findByText(LOCALES.ar.quantities(1, 0, 0))
      clearTransientToasts()
      await waitFor(() => expectVisibleAcceptedLtrOrderNumber(registerHost, orderANo))

      await user.click(screen.getByRole('button', { name: LOCALES.ar.clear }))
      const clearDialog = await screen.findByRole('dialog', { name: LOCALES.ar.clearOrderTitle })
      await user.click(within(clearDialog).getByRole('button', { name: LOCALES.ar.clearOrderPark }))
      await screen.findByText(LOCALES.ar.cartEmpty)
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expectOrderNumberAbsent(orderANo)

      await user.click(screen.getByRole('button', { name: LOCALES.ar.openOrders }))
      const openDialog = await screen.findByRole('dialog')
      await user.click(
        await within(openDialog).findByRole('button', { name: LOCALES.ar.resumeOrder(orderBNo) }),
      )

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      await screen.findByText('Lentil Soup')
      clearTransientToasts()
      expectOrderNumberAbsent(orderANo)
    }, 30000)
  })

  describe('unsafe, missing, UUID, and provisional values never become the accepted public number', () => {
    const sendExtra = {
      clientOrderId: CLIENT_ORDER_ID,
      offlineReference: OFFLINE_REF,
      pendingOfflineActionId: OFFLINE_ACTION_ID,
      invoiceNo: INVOICE_NO,
      table: { id: TABLE_ID, name: 'T-7', area: 'Patio' },
    }

    test.each(UNSAFE_OR_INVALID_AR)(
      'withholds %s in ar without substituting internal or offline IDs',
      async (_label, unsafeOrderNo) => {
        const user = userEvent.setup({ delay: null })
        installServerMock({
          kitchenOutput: 'kds',
          sendOrderNo: unsafeOrderNo,
          sendExtra,
        })
        renderPOS(LOCALES.ar)

        await createUnsentTakeawayDraft(user, LOCALES.ar)
        await clickSendAndWaitForRequest(user, LOCALES.ar)
        await screen.findByText(LOCALES.ar.quantities(1, 0, 0))

        expectNoAcceptedRoOrPrivateIds(
          typeof unsafeOrderNo === 'string' && unsafeOrderNo.length > 0 ? [unsafeOrderNo] : [],
        )
        expect(findFetchCalls(fetchMock, 'POST', '/api/sales')).toHaveLength(0)
      },
      30000,
    )

    test.each(UNSAFE_OR_INVALID_EN)(
      'withholds %s in en without substituting internal or offline IDs',
      async (_label, unsafeOrderNo) => {
        const user = userEvent.setup({ delay: null })
        installServerMock({
          kitchenOutput: 'kds',
          sendOrderNo: unsafeOrderNo,
          sendExtra,
        })
        renderPOS(LOCALES.en)

        await createUnsentTakeawayDraft(user, LOCALES.en)
        await clickSendAndWaitForRequest(user, LOCALES.en)
        await screen.findByText(LOCALES.en.quantities(1, 0, 0))

        expectNoAcceptedRoOrPrivateIds(
          typeof unsafeOrderNo === 'string' && unsafeOrderNo.length > 0 ? [unsafeOrderNo] : [],
        )
        expect(findFetchCalls(fetchMock, 'POST', '/api/sales')).toHaveLength(0)
      },
      30000,
    )

    it('does not retain an earlier provisional RO- number when send returns missing orderNo', async () => {
      const user = userEvent.setup({ delay: null })
      installServerMock({
        kitchenOutput: 'kds',
        draftOrderNo: PROVISIONAL_RO_NO,
        sendOrderNo: undefined,
        sendExtra,
      })
      renderPOS(LOCALES.ar)

      await createUnsentTakeawayDraft(user, LOCALES.ar)
      await clickSendAndWaitForRequest(user, LOCALES.ar)
      await screen.findByText(LOCALES.ar.quantities(1, 0, 0))

      expectNoAcceptedRoOrPrivateIds([PROVISIONAL_RO_NO])
      expect(findFetchCalls(fetchMock, 'POST', '/api/sales')).toHaveLength(0)
    }, 30000)
  })
})

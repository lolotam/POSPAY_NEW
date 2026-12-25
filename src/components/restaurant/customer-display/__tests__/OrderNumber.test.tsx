/**
 * Station 021 (T037) — Independent behavioral tests for confirmed restaurant
 * order numbers across `createRestaurantQueue.send()`, `OrderDetailDrawer`,
 * and `OrderReceipt` (AC-005, AC-061, AC-068, AC-069, AC-070; plan §9.4).
 *
 * Only external boundaries are stubbed: HTTP (`global.fetch`), browser print
 * execution (`executePrint` in `@/lib/print/print-executor`), realtime events
 * (`useRealtimeData`), staff permissions (`usePermission`), unrelated modal
 * (`CancellationReasonModal`), and ESM server/auth shims (`next/server`,
 * `next-auth/react`). `createRestaurantQueue`, `OrderDetailDrawer`, `Drawer`,
 * `OrderPrintActions`, `OrderReceipt`, `printSavedReceipt`, `receiptDocument`,
 * `quickPrint`, `printPrepared`, and `publicNumber` all run for real.
 *
 * Documented baseline gaps (not fixed in this tests-only task):
 * - `src/lib/print/saved-receipt.ts:131` wraps `service.order` in `<bdi>`
 *   without `dir="ltr"` (unlike `OrderDetailDrawer.tsx:579` and
 *   `kitchenDocument` at `src/lib/print/documents.ts:15,52`).
 * - `saved-receipt.ts:120` and `KitchenPrintActions.tsx:58` still use
 *   `publicNumber()` (UUID-blocklist only) rather than strict
 *   `publicOrderNumber` (`/^RO-[0-9]{6,47}$/`), so non-UUID unsafe values pass
 *   through escaped instead of being withheld. `OrderDetailDrawer` now uses
 *   strict `acceptedPublicOrderNumber`.
 * - `ConfirmedBill` (`src/lib/pos/restaurant-queue.ts:13-33`) omits
 *   `orderNo?: string` in TypeScript, though runtime `confirm()` preserves it.
 * - Immediate POS visibility after `handleSendToKitchen()` in
 *   `src/app/c/[slug]/pos/page.tsx` and `src/components/pos/CartPanel.tsx`
 *   does not surface `order.orderNo` before payment; see handoff gap list.
 */
import type { ReactElement } from 'react'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import type { AppLocale } from '@/i18n/config'
import { createRestaurantQueue, type ConfirmedBill } from '@/lib/pos/restaurant-queue'
import { renderWithIntl } from '@/test-utils/intl'
import arPosCheckout from '../../../../../messages/ar/posCheckout.json'
import arRestaurant from '../../../../../messages/ar/restaurant.json'
import enPosCheckout from '../../../../../messages/en/posCheckout.json'
import enRestaurant from '../../../../../messages/en/restaurant.json'
import { OrderDetailDrawer } from '@/components/restaurant/OrderDetailDrawer'
import { OrderReceipt } from '@/components/restaurant/OrderReceipt'

const mockExecutePrint = jest.fn()

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
  signOut: jest.fn(),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useResolvedPermission: () => false,
  usePermissionsPending: () => false,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway', 'delivery', 'drive_through'],
}))

jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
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

const BRANCH_A = 'a31a6dd9-1348-40ec-9ff4-71aba0bd8001'
const ORDER_ID = 'd4f1a2b3-5678-49ab-8cde-0123456789ef'
const SALE_ID = 'e5a2b3c4-6789-4abc-9def-1234567890f1'
const BATCH_ID = 'f6b3c4d5-789a-4bcd-8ef0-2345678901f2'
const LINE_ID = '07c4d5e6-89ab-4cde-9f01-3456789012f3'
const PORTION_ID = '18d5e6f7-9abc-4def-a012-4567890123f4'
const PAYMENT_ID = '29e6f708-abcd-4ef0-b123-5678901234f5'
const MENU_ITEM_ID = '3af70819-bcde-4f01-8234-6789012345f6'
const TABLE_ID = '4b08192a-cdef-4012-9345-7890123456f7'
const INTERNAL_UUID = 'c2b8e3a1-7d45-4f6c-9e12-34567890abcd'
const OFFLINE_ACTION_ID = '5c192a3b-def0-4123-a456-8901234567f8'
const CLIENT_ORDER_ID = '6d2a3b4c-ef01-4234-b567-9012345678f9'
const OFFLINE_REF = 'offref-prov-9911'
const OFFLINE_SHORT_REF = CLIENT_ORDER_ID.slice(0, 8)
const INVOICE_NO = 'INV-000008'

const DRAFT_UPDATED_AT = '2026-12-22T09:00:00.000Z'
const SENT_UPDATED_AT = '2026-12-22T09:00:05.000Z'
const COMPLETED_UPDATED_AT = '2026-12-22T09:05:00.000Z'

const PRIVATE_AND_OFFLINE_IDS = [
  ORDER_ID,
  SALE_ID,
  BATCH_ID,
  LINE_ID,
  PORTION_ID,
  PAYMENT_ID,
  TABLE_ID,
  INTERNAL_UUID,
  OFFLINE_ACTION_ID,
  CLIENT_ORDER_ID,
  OFFLINE_REF,
  OFFLINE_SHORT_REF,
] as const

const ACCEPTED_ORDER_NUMBERS = [
  ['6-digit with leading zeros', 'RO-000042'],
  ['7-digit with extra leading zero', 'RO-0000042'],
  ['17-digit suffix above Number.MAX_SAFE_INTEGER', 'RO-9007199254740993'],
  ['19-digit max signed bigint suffix', 'RO-9223372036854775807'],
  ['47-digit suffix with 46 leading zeros (length 50)', `RO-${'0'.repeat(46)}1`],
  ['47-digit max suffix (length 50)', `RO-${'9'.repeat(47)}`],
] as const

const MISSING_OR_UUID_NUMBERS: ReadonlyArray<readonly [string, string | null | undefined]> = [
  ['undefined', undefined],
  ['null', null],
  ['empty string', ''],
  ['lowercase UUID', INTERNAL_UUID],
  ['uppercase UUID', INTERNAL_UUID.toUpperCase()],
  ['RO-prefixed UUID', `RO-${INTERNAL_UUID}`],
  ['RO number with embedded UUID', `RO-000042-${INTERNAL_UUID}`],
]

const NON_UUID_UNSAFE_NUMBERS: ReadonlyArray<readonly [string, string]> = [
  ['script tag', '<script>alert(1)</script>'],
  ['HTML bold wrapper', '<b>RO-000042</b>'],
  ['leading bidi override', '\u202eRO-000042'],
  ['trailing RTL mark', 'RO-000042\u200f'],
  ['Arabic-Indic digits', 'RO-٠٠٠٠٤٢'],
  ['trailing newline', 'RO-000042\n'],
  ['provisional hold prefix', 'HOLD-0042'],
  ['48-digit suffix exceeding varchar(50)', `RO-${'9'.repeat(48)}`],
]

const BASE_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'restaurant',
  role: 'cashier',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
  locale: 'en',
}

const LOCALES = [
  {
    locale: 'ar' as const,
    drawerTitle: arRestaurant.drawer.title,
    openStatus: arRestaurant.orderStatus.open,
    completedStatus: arRestaurant.orderStatus.completed,
    printLabel: arRestaurant.printing.print,
    serviceOrder: arPosCheckout.service.order,
    printReceipt: arPosCheckout.success.printReceipt,
    receiptLabel: arPosCheckout.receipt.receiptLabel,
    printCopyAction: arPosCheckout.printCopy.action,
    printCopyMark: arPosCheckout.printCopy.mark,
  },
  {
    locale: 'en' as const,
    drawerTitle: enRestaurant.drawer.title,
    openStatus: enRestaurant.orderStatus.open,
    completedStatus: enRestaurant.orderStatus.completed,
    printLabel: enRestaurant.printing.print,
    serviceOrder: enPosCheckout.service.order,
    printReceipt: enPosCheckout.success.printReceipt,
    receiptLabel: enPosCheckout.receipt.receiptLabel,
    printCopyAction: enPosCheckout.printCopy.action,
    printCopyMark: enPosCheckout.printCopy.mark,
  },
] as const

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

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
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

function countSendCalls(mock: jest.Mock): number {
  return (mock.mock.calls as [RequestInfo | URL, RequestInit?][]).filter(([input, init]) => {
    const verb = (init?.method ?? 'GET').toUpperCase()
    return verb === 'POST' && /^\/api\/restaurant-orders\/[^/]+\/send$/.test(requestUrl(input).pathname)
  }).length
}

function makeDraftBill(id = ORDER_ID): ConfirmedBill {
  return {
    id,
    updatedAt: DRAFT_UPDATED_AT,
    paid: false,
    saleId: null,
    status: 'open',
    orderType: 'takeaway',
    tableId: null,
    subtotal: '3.750',
    taxAmount: '0.000',
    tipAmount: '0.000',
    total: '3.750',
    hasSent: false,
    items: [
      {
        id: LINE_ID,
        quantity: 1,
        unitPrice: '3.750',
        sentQuantity: 0,
        unsentQuantity: 1,
        voidedQuantity: 0,
      },
    ],
  }
}

function makeSentBill(orderNo: string | null | undefined, id = ORDER_ID) {
  return {
    ...makeDraftBill(id),
    ...(orderNo !== undefined ? { orderNo } : {}),
    updatedAt: SENT_UPDATED_AT,
    hasSent: true,
    items: [
      {
        id: LINE_ID,
        quantity: 1,
        unitPrice: '3.750',
        sentQuantity: 1,
        unsentQuantity: 0,
        voidedQuantity: 0,
      },
    ],
  }
}

function makeDrawerOrder(
  orderNo: string | null | undefined,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: ORDER_ID,
    ...(orderNo !== undefined ? { orderNo } : {}),
    branchId: BRANCH_A,
    outputMode: { kitchen: 'cashier_kds' as const, receipt: 'browser' as const },
    tableId: null,
    customerId: null,
    orderType: 'takeaway' as const,
    status: 'open',
    paid: false,
    saleId: null,
    canOpenPos: false,
    customerCount: 1,
    subtotal: '3.750',
    taxAmount: '0.000',
    tipAmount: '0.000',
    total: '3.750',
    cancellationReason: null,
    createdAt: DRAFT_UPDATED_AT,
    updatedAt: SENT_UPDATED_AT,
    table: null,
    customer: null,
    items: [
      {
        id: LINE_ID,
        itemId: MENU_ITEM_ID,
        itemName: 'Mint Tea',
        quantity: 1,
        unitPrice: '3.750',
        modifiers: [],
        sentQuantity: 1,
        unsentQuantity: 0,
        voidedQuantity: 0,
        notes: null,
        status: 'pending',
      },
    ],
    kitchenOrders: [
      {
        id: BATCH_ID,
        batchNo: 1,
        ...(orderNo !== undefined ? { orderNo } : {}),
        items: [{ id: PORTION_ID }],
        withdrawals: [],
      },
    ],
    ...overrides,
  }
}

function makeSalePayload(
  orderNo: string | null | undefined,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: SALE_ID,
    status: 'completed',
    branchId: BRANCH_A,
    invoiceNo: INVOICE_NO,
    createdAt: COMPLETED_UPDATED_AT,
    restaurantOrderId: ORDER_ID,
    ...(orderNo !== undefined ? { restaurantOrderNo: orderNo } : {}),
    restaurantOrderType: 'takeaway',
    subtotal: '3.750',
    taxAmount: '0.000',
    discountAmount: '0.000',
    total: '3.750',
    items: [
      {
        id: LINE_ID,
        itemName: 'Mint Tea',
        quantity: '1',
        unitPrice: '3.750',
        discount: '0.000',
        total: '3.750',
      },
    ],
    payments: [
      {
        id: PAYMENT_ID,
        method: 'cash',
        amount: '3.750',
      },
    ],
    ...overrides,
  }
}

async function confirmViaQueue(orderNo: string | null | undefined, id = ORDER_ID) {
  const draft = makeDraftBill(id)
  const sentBill = makeSentBill(orderNo, id)
  const queueFetch = jest.fn(async (input: RequestInfo | URL) => {
    const path = requestUrl(input).pathname
    if (path === '/api/restaurant-orders') return jsonResponse(draft)
    if (path === `/api/restaurant-orders/${id}/send`) {
      return jsonResponse({ order: sentBill, batch: { id: BATCH_ID, batchNo: 1 }, sentQuantity: 1 })
    }
    return jsonResponse({ error: `unexpected ${path}` }, 404)
  })
  const queue = createRestaurantQueue(queueFetch as unknown as typeof fetch)
  await queue.add({ orderType: 'takeaway' }, { itemId: MENU_ITEM_ID, quantity: 1, unitPrice: '3.750' })
  const sent = await queue.send()
  return { queue, queueFetch, sent }
}

function parsePrintedDocument(callIndex: number) {
  const args = mockExecutePrint.mock.calls[callIndex] as
    | [string, string, string, AppLocale | undefined, ('manual' | 'automatic')?]
    | undefined
  if (!args) throw new Error(`Expected executePrint call at index ${callIndex}`)
  const [title, , content, locale] = args
  const doc = new DOMParser().parseFromString(content, 'text/html')
  return { title, content, locale, doc }
}

function findServiceOrderRow(doc: Document, serviceOrderLabel: string) {
  return Array.from(doc.querySelectorAll('div')).find(
    (div) =>
      div.childElementCount === 1 &&
      div.firstElementChild?.tagName === 'BDI' &&
      (div.textContent ?? '').startsWith(`${serviceOrderLabel} `),
  )
}

function hasCopyMark(doc: Document, mark: string) {
  return Array.from(doc.querySelectorAll('strong')).some((el) => el.textContent === mark)
}

function findInvoiceNumberRow(doc: Document, receiptLabel: string): Element | undefined {
  return Array.from(doc.querySelectorAll('div')).find((div) => {
    if (div.childElementCount !== 2) return false
    const children = Array.from(div.children)
    return children.every((child) => child.tagName === 'SPAN') &&
      (children[0]?.textContent ?? '') === receiptLabel
  })
}

function expectNoPrivateIds(text: string) {
  for (const forbidden of PRIVATE_AND_OFFLINE_IDS) {
    expect(text).not.toContain(forbidden)
  }
}

function findKitchenBatchButton(dialog: HTMLElement, printLabel: string) {
  return within(dialog).getByRole('button', { name: new RegExp(`^${printLabel}\\s*·`) })
}

function renderWithCompany(ui: ReactElement, locale: AppLocale) {
  return renderWithIntl(
    <CompanyContextProvider value={{ ...BASE_COMPANY, locale }}>
      {ui}
    </CompanyContextProvider>,
    { locale },
  )
}

describe('OrderNumber across queue send, OrderDetailDrawer, and OrderReceipt (021 T037)', () => {
  const originalFetch = global.fetch
  const restoreGlobals: RestoreFn[] = []
  let popoverStyle: HTMLStyleElement | null = null
  let fetchMock: jest.Mock

  beforeAll(() => {
    // jsdom lacks popover, animation, geometry, performance, and ResizeObserver APIs used by @ui-sdk/react.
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
    popoverStyle = Object.assign(document.createElement('style'), {
      textContent: '[popover] { display: block !important }',
    })
    document.head.append(popoverStyle)
  })

  afterAll(() => {
    popoverStyle?.remove()
    popoverStyle = null
    while (restoreGlobals.length > 0) {
      restoreGlobals.pop()?.()
    }
  })

  beforeEach(() => {
    mockExecutePrint.mockReset()
    mockExecutePrint.mockResolvedValue(true)
    fetchMock = jest.fn(async (input: RequestInfo | URL) =>
      jsonResponse({ error: `unexpected URL: ${requestUrl(input).pathname}` }, 404),
    )
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
  })

  describe('createRestaurantQueue.send() confirmed order.orderNo', () => {
    test.each(ACCEPTED_ORDER_NUMBERS)(
      'preserves %s verbatim while unpaid and across a no-op second send',
      async (_label, orderNo) => {
        const draft = makeDraftBill()
        const sentBill = makeSentBill(orderNo)
        const queueFetch = jest
          .fn()
          .mockResolvedValueOnce(jsonResponse(draft))
          .mockResolvedValueOnce(
            jsonResponse({ order: sentBill, batch: { id: BATCH_ID, batchNo: 1 }, sentQuantity: 1 }),
          )
          .mockResolvedValueOnce(
            jsonResponse({ order: sentBill, batch: null, sentQuantity: 0 }),
          )

        const queue = createRestaurantQueue(queueFetch as unknown as typeof fetch)
        const savedDraft = await queue.add(
          { orderType: 'takeaway' },
          { itemId: MENU_ITEM_ID, quantity: 1, unitPrice: '3.750' },
        )
        expect((savedDraft as ConfirmedBill & { orderNo?: string }).orderNo).toBeUndefined()

        const firstSend = await queue.send()
        expect(firstSend.sentQuantity).toBe(1)
        expect(firstSend.batch).toEqual({ id: BATCH_ID, batchNo: 1 })
        expect(firstSend.order).toMatchObject({
          id: ORDER_ID,
          orderNo,
          paid: false,
          saleId: null,
          status: 'open',
          total: '3.750',
        })
        expect(queue.current()).toMatchObject({ orderNo, paid: false, saleId: null })

        const sendCall = findFetchCalls(queueFetch, 'POST', `/api/restaurant-orders/${ORDER_ID}/send`)[0]
        expect(JSON.parse(String(sendCall[1]?.body))).toEqual({ expectedUpdatedAt: DRAFT_UPDATED_AT })
        expect((sendCall[1]?.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy()

        const secondSend = await queue.send()
        expect(secondSend.sentQuantity).toBe(0)
        expect(secondSend.batch).toBeNull()
        expect(secondSend.order).toMatchObject({ orderNo, paid: false, saleId: null })
      },
    )

    it('keeps distinct leading-zero widths and unsafe-integer suffixes separate without numeric coercion', async () => {
      const variants = [
        'RO-000042',
        'RO-0000042',
        'RO-9007199254740992',
        'RO-9007199254740993',
      ]
      expect(Number('9007199254740992')).toBe(Number('9007199254740993'))

      const confirmed: unknown[] = []
      for (const [index, orderNo] of variants.entries()) {
        const { sent } = await confirmViaQueue(orderNo, `order-${index}`)
        confirmed.push((sent.order as ConfirmedBill & { orderNo?: string }).orderNo)
      }
      expect(confirmed).toEqual(variants)
    })

    test.each([
      ['HTTP 500 failure', () => jsonResponse({ error: 'failed' }, 500)],
      ['HTTP 409 conflict', () => jsonResponse({ error: 'conflict' }, 409)],
      [
        'malformed send claiming sentQuantity > 0 with null batch',
        () => jsonResponse({ order: makeSentBill('RO-999999'), batch: null, sentQuantity: 1 }),
      ],
    ])('retains the prior confirmed bill without inventing an orderNo on %s', async (_label, makeFailure) => {
      const draft = makeDraftBill()
      const queueFetch = jest
        .fn()
        .mockResolvedValueOnce(jsonResponse(draft))
        .mockResolvedValueOnce(makeFailure())

      const queue = createRestaurantQueue(queueFetch as unknown as typeof fetch)
      await queue.add({ orderType: 'takeaway' }, { itemId: MENU_ITEM_ID, quantity: 1, unitPrice: '3.750' })
      await expect(queue.send()).rejects.toThrow()
      expect(queue.current()).toEqual(draft)
      expect((queue.current() as ConfirmedBill & { orderNo?: string } | null)?.orderNo).toBeUndefined()
    })

    it('preserves missing orderNo as absent instead of substituting order id or offline references', async () => {
      const draft = makeDraftBill()
      const sentWithoutNumber = {
        ...makeSentBill(undefined),
        clientOrderId: CLIENT_ORDER_ID,
        offlineReference: OFFLINE_REF,
        pendingOfflineActionId: OFFLINE_ACTION_ID,
      }
      const queueFetch = jest
        .fn()
        .mockResolvedValueOnce(jsonResponse(draft))
        .mockResolvedValueOnce(
          jsonResponse({ order: sentWithoutNumber, batch: { id: BATCH_ID, batchNo: 1 }, sentQuantity: 1 }),
        )

      const queue = createRestaurantQueue(queueFetch as unknown as typeof fetch)
      await queue.add({ orderType: 'takeaway' }, { itemId: MENU_ITEM_ID, quantity: 1, unitPrice: '3.750' })
      const sent = await queue.send()
      expect((sent.order as ConfirmedBill & { orderNo?: string }).orderNo).toBeUndefined()
    })
  })

  describe('OrderDetailDrawer renders confirmed accepted numbers as LTR before payment', () => {
    const drawerNumbers = [
      'RO-000042',
      'RO-0000042',
      'RO-9007199254740993',
      `RO-${'0'.repeat(46)}1`,
      `RO-${'9'.repeat(47)}`,
    ]

    for (const ctx of LOCALES) {
      test.each(drawerNumbers)(
        `shows %s with dir="ltr" after confirmed unpaid send in ${ctx.locale}`,
        async (orderNo) => {
          const { sent } = await confirmViaQueue(orderNo)
          const confirmedOrderNo = (sent.order as ConfirmedBill & { orderNo?: string }).orderNo
          expect(confirmedOrderNo).toBe(orderNo)

          fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
            const path = requestUrl(input).pathname
            if (path === `/api/restaurant-orders/${ORDER_ID}`) {
              return jsonResponse(makeDrawerOrder(confirmedOrderNo))
            }
            if (path === '/api/items') return jsonResponse([])
            return jsonResponse({ error: `unexpected ${path}` }, 404)
          })

          renderWithCompany(<OrderDetailDrawer orderId={ORDER_ID} isOpen onClose={jest.fn()} />, ctx.locale)

          const dialog = await screen.findByRole('dialog')
          await within(dialog).findByText('Mint Tea')

          const heading = within(dialog).getByRole('heading', { level: 2 })
          const titleBdi = heading.querySelector('bdi')
          expect(titleBdi).not.toBeNull()
          expect(titleBdi).toHaveAttribute('dir', 'ltr')
          expect(titleBdi?.textContent).toBe(orderNo)
          expect(heading).toHaveTextContent(ctx.openStatus)

          const printBatchButton = findKitchenBatchButton(dialog, ctx.printLabel)
          const batchBdi = printBatchButton.querySelector('bdi[dir="ltr"]')
          expect(batchBdi?.textContent).toBe(orderNo)

          // Unpaid order has no receipt surface before payment.
          expect(within(dialog).queryByTestId('saved-receipt')).toBeNull()
          expect(countSendCalls(fetchMock)).toBe(0)
        },
      )
    }
  })

  describe('OrderReceipt preserves the exact accepted number across initial print and reprints', () => {
    const receiptNumbers = [
      'RO-000042',
      'RO-0000042',
      'RO-9007199254740993',
      `RO-${'0'.repeat(46)}1`,
      `RO-${'9'.repeat(47)}`,
    ]

    for (const ctx of LOCALES) {
      test.each(receiptNumbers)(
        `reprints %s identically without resubmitting in ${ctx.locale}`,
        async (orderNo) => {
          const { sent } = await confirmViaQueue(orderNo)
          const confirmedOrderNo = (sent.order as ConfirmedBill & { orderNo?: string }).orderNo

          fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
            const path = requestUrl(input).pathname
            if (path === `/api/sales/${SALE_ID}`) {
              return jsonResponse(makeSalePayload(confirmedOrderNo))
            }
            if (path === '/api/print-settings') return jsonResponse({})
            return jsonResponse({ error: `unexpected ${path}` }, 404)
          })

          renderWithCompany(<OrderReceipt saleId={SALE_ID} fresh />, ctx.locale)

          const button = screen.getByTestId('saved-receipt')
          expect(button).toHaveTextContent(ctx.printReceipt)

          fireEvent.click(button)
          await waitFor(() => expect(mockExecutePrint).toHaveBeenCalledTimes(1))
          await waitFor(() => {
            expect(button).toHaveTextContent(ctx.printCopyAction)
            expect(button).toBeEnabled()
          })

          fireEvent.click(button)
          await waitFor(() => expect(mockExecutePrint).toHaveBeenCalledTimes(2))

          const first = parsePrintedDocument(0)
          const second = parsePrintedDocument(1)

          expect(first.locale).toBe(ctx.locale)
          expect(second.locale).toBe(ctx.locale)
          expect(hasCopyMark(first.doc, ctx.printCopyMark)).toBe(false)
          expect(hasCopyMark(second.doc, ctx.printCopyMark)).toBe(true)

          for (const printed of [first, second]) {
            const root = printed.doc.body.firstElementChild
            expect(root).not.toBeNull()
            expect(root?.getAttribute('lang')).toBe(ctx.locale)
            expect(root?.getAttribute('dir')).toBe(ctx.locale === 'ar' ? 'rtl' : 'ltr')

            const orderRow = findServiceOrderRow(printed.doc, ctx.serviceOrder)
            expect(orderRow).toBeDefined()
            // Current saved-receipt.ts:131 omits dir="ltr" on the service.order <bdi>;
            // flagged in the header and handoff report for AC-063 alignment.
            expect(orderRow?.firstElementChild?.textContent).toBe(orderNo)
            expect(orderRow?.firstElementChild?.textContent).not.toBe(INVOICE_NO)
            expectNoPrivateIds(`${printed.title}\n${printed.doc.body.textContent ?? ''}`)
          }

          expect(
            (fetchMock.mock.calls as [RequestInfo | URL][]).some(([input]) =>
              requestUrl(input).pathname.includes('/api/restaurant-orders/'),
            ),
          ).toBe(false)
        },
      )

      it(`matches OrderDetailDrawer, kitchen print action, and OrderReceipt reprints on a completed order in ${ctx.locale}`, async () => {
        const orderNo = 'RO-9007199254740993'
        const { sent } = await confirmViaQueue(orderNo)
        const confirmedOrderNo = (sent.order as ConfirmedBill & { orderNo?: string }).orderNo

        fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
          const path = requestUrl(input).pathname
          if (path === `/api/restaurant-orders/${ORDER_ID}`) {
            return jsonResponse(
              makeDrawerOrder(confirmedOrderNo, {
                status: 'completed',
                paid: true,
                saleId: SALE_ID,
                updatedAt: COMPLETED_UPDATED_AT,
              }),
            )
          }
          if (path === '/api/items') return jsonResponse([])
          if (path === `/api/sales/${SALE_ID}`) {
            return jsonResponse(makeSalePayload(confirmedOrderNo))
          }
          if (path === '/api/print-settings') return jsonResponse({})
          return jsonResponse({ error: `unexpected ${path}` }, 404)
        })

        renderWithCompany(<OrderDetailDrawer orderId={ORDER_ID} isOpen onClose={jest.fn()} />, ctx.locale)

        const dialog = await screen.findByRole('dialog')
        await within(dialog).findByText('Mint Tea')

        const heading = within(dialog).getByRole('heading', { level: 2 })
        expect(heading.querySelector('bdi[dir="ltr"]')?.textContent).toBe(orderNo)
        expect(heading).toHaveTextContent(ctx.completedStatus)

        const kitchenButton = findKitchenBatchButton(dialog, ctx.printLabel)
        expect(kitchenButton.querySelector('bdi[dir="ltr"]')?.textContent).toBe(orderNo)

        const receiptButton = within(dialog).getByTestId('saved-receipt')
        expect(receiptButton).toHaveTextContent(ctx.printCopyAction)

        fireEvent.click(receiptButton)
        await waitFor(() => expect(mockExecutePrint).toHaveBeenCalledTimes(1))
        await waitFor(() => expect(receiptButton).toBeEnabled())

        fireEvent.click(receiptButton)
        await waitFor(() => expect(mockExecutePrint).toHaveBeenCalledTimes(2))

        for (const index of [0, 1]) {
          const printed = parsePrintedDocument(index)
          expect(hasCopyMark(printed.doc, ctx.printCopyMark)).toBe(true)
          const orderRow = findServiceOrderRow(printed.doc, ctx.serviceOrder)
          expect(orderRow?.firstElementChild?.textContent).toBe(orderNo)
          expectNoPrivateIds(`${printed.title}\n${printed.doc.body.textContent ?? ''}`)
        }

        expect(countSendCalls(fetchMock)).toBe(0)
      })
    }
  })

  describe('missing and UUID order numbers never substitute private IDs or offline references', () => {
    for (const ctx of LOCALES) {
      test.each(MISSING_OR_UUID_NUMBERS)(
        `withholds %s across OrderDetailDrawer, OrderPrintActions, and OrderReceipt in ${ctx.locale}`,
        async (_label, orderNo) => {
          fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
            const path = requestUrl(input).pathname
            if (path === `/api/restaurant-orders/${ORDER_ID}`) {
              return jsonResponse(
                makeDrawerOrder(orderNo, {
                  status: 'completed',
                  paid: true,
                  saleId: SALE_ID,
                  pendingOfflineActionId: OFFLINE_ACTION_ID,
                  clientOrderId: CLIENT_ORDER_ID,
                  offlineReference: OFFLINE_REF,
                  table: { id: TABLE_ID, name: 'T-7', area: 'Patio' },
                }),
              )
            }
            if (path === '/api/items') return jsonResponse([])
            if (path === `/api/sales/${SALE_ID}`) {
              return jsonResponse(
                makeSalePayload(orderNo, {
                  clientOrderId: CLIENT_ORDER_ID,
                  offlineReference: OFFLINE_REF,
                }),
              )
            }
            if (path === '/api/print-settings') return jsonResponse({})
            return jsonResponse({ error: `unexpected ${path}` }, 404)
          })

          renderWithCompany(<OrderDetailDrawer orderId={ORDER_ID} isOpen onClose={jest.fn()} />, ctx.locale)

          const dialog = await screen.findByRole('dialog')
          await within(dialog).findByText('Mint Tea')

          const heading = within(dialog).getByRole('heading', { level: 2 })
          expect(heading).toHaveTextContent(ctx.drawerTitle)
          expect(heading.querySelector('bdi')).toBeNull()
          const headingText = heading.textContent ?? ''
          expectNoPrivateIds(headingText)
          expect(headingText).not.toContain('T-7')
          expect(headingText).not.toMatch(/RO-\d+/i)

          const kitchenButton = findKitchenBatchButton(dialog, ctx.printLabel)
          const kitchenText = kitchenButton.textContent ?? ''
          expectNoPrivateIds(kitchenText)
          expect(kitchenText).not.toMatch(/RO-\d+/i)

          fireEvent.click(within(dialog).getByTestId('saved-receipt'))
          await waitFor(() => expect(mockExecutePrint).toHaveBeenCalledTimes(1))

          const printed = parsePrintedDocument(0)
          expect(findServiceOrderRow(printed.doc, ctx.serviceOrder)).toBeUndefined()
          const printedBodyText = printed.doc.body.textContent ?? ''
          const printedText = `${printed.title}\n${printedBodyText}`
          expectNoPrivateIds(printedText)
          expect(printedText).not.toMatch(/RO-\d+/i)
          // invoiceNo remains on the receipt label line, never substituted into service.order.
          expect(printedBodyText).toContain(INVOICE_NO)
          const invoiceRow = findInvoiceNumberRow(printed.doc, ctx.receiptLabel)
          expect(invoiceRow).toBeDefined()
          expect(invoiceRow?.lastElementChild?.textContent).toBe(INVOICE_NO)
          expect(countSendCalls(fetchMock)).toBe(0)
        },
      )
    }
  })

  describe('non-UUID unsafe values escape markup without substituting private or offline IDs', () => {
    test.each(NON_UUID_UNSAFE_NUMBERS)(
      'renders no active markup or substituted IDs for %s on OrderDetailDrawer and OrderReceipt',
      async (_label, unsafeOrderNo) => {
        fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
          const path = requestUrl(input).pathname
          if (path === `/api/restaurant-orders/${ORDER_ID}`) {
            return jsonResponse(
              makeDrawerOrder(unsafeOrderNo, {
                status: 'completed',
                paid: true,
                saleId: SALE_ID,
                clientOrderId: CLIENT_ORDER_ID,
                offlineReference: OFFLINE_REF,
                pendingOfflineActionId: OFFLINE_ACTION_ID,
              }),
            )
          }
          if (path === '/api/items') return jsonResponse([])
          if (path === `/api/sales/${SALE_ID}`) {
            return jsonResponse(
              makeSalePayload(unsafeOrderNo, {
                clientOrderId: CLIENT_ORDER_ID,
                offlineReference: OFFLINE_REF,
              }),
            )
          }
          if (path === '/api/print-settings') return jsonResponse({})
          return jsonResponse({ error: `unexpected ${path}` }, 404)
        })

        renderWithCompany(<OrderDetailDrawer orderId={ORDER_ID} isOpen onClose={jest.fn()} />, 'ar')

        const dialog = await screen.findByRole('dialog')
        await within(dialog).findByText('Mint Tea')

        const heading = within(dialog).getByRole('heading', { level: 2 })
        expect(heading.querySelector('script, b')).toBeNull()
        expect(heading).toHaveTextContent(arRestaurant.drawer.title)
        expect(heading.querySelector('bdi')).toBeNull()
        expectNoPrivateIds(heading.textContent ?? '')

        fireEvent.click(within(dialog).getByTestId('saved-receipt'))
        await waitFor(() => expect(mockExecutePrint).toHaveBeenCalledTimes(1))

        const printed = parsePrintedDocument(0)
        expect(printed.doc.querySelector('script, b')).toBeNull()
        const orderRow = findServiceOrderRow(printed.doc, arPosCheckout.service.order)
        if (orderRow) {
          expect(orderRow.firstElementChild?.textContent).not.toBe(INVOICE_NO)
        }
        const printedBodyText = printed.doc.body.textContent ?? ''
        const printedText = `${printed.title}\n${printedBodyText}`
        expectNoPrivateIds(printedText)
        expect(printedBodyText).toContain(INVOICE_NO)
        const invoiceRow = findInvoiceNumberRow(printed.doc, arPosCheckout.receipt.receiptLabel)
        expect(invoiceRow).toBeDefined()
        expect(invoiceRow?.lastElementChild?.textContent).toBe(INVOICE_NO)
        expect(countSendCalls(fetchMock)).toBe(0)
      },
    )
  })
})

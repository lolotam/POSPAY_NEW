/**
 * SAL-P12-BOOKS (06.07 void, books), the UI of the work-order cancellation:
 * when `PUT /api/work-orders/[id]` refuses the cancellation with
 * 409 SALE_HAS_ACCOUNTING_ALLOCATIONS, the detail page must say so instead of
 * failing silently.
 *
 * The contract this file pins, per the owner decision and the error-contract
 * client toolkit (`@/lib/errors/contract`, `@/lib/errors/resolve`,
 * `@/lib/errors/adapter`):
 *
 * 1. The cancellation PUT is a first-party client call: it sends
 *    `errorContractHeaders()` (`X-PosPay-Error-Contract: 1`), so the server
 *    adds the `issue` descriptor beside the legacy body.
 * 2. The refusal is displayed: the page reads the descriptor
 *    (`issue.code` / legacy `code` = SALE_HAS_ACCOUNTING_ALLOCATIONS) and
 *    shows the localized sentence of `messages/en/errors.json` and
 *    `messages/ar/errors.json` (`errors.codes.SALE_HAS_ACCOUNTING_ALLOCATIONS`)
 *    in the toast notification — in the language of the screen, never the raw
 *    English prose of the server body.
 *
 * The expected sentences are read from the real messages files of this
 * repository, so a translation change updates the expectation with it. The
 * Arabic case is the strict one: the server body carries English prose, so a
 * page that falls back to `data.error` instead of localizing the code fails
 * here even though the English case cannot tell the two apart (the English
 * sentence and the server prose are the same words).
 */

import * as React from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { act, fireEvent, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

type Locale = 'en' | 'ar'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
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
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  prefetch: jest.fn(),
  back: jest.fn(),
}

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/acme/work-orders/wo-1',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        name: 'Owner',
        role: 'owner',
        businessType: 'auto_service',
        accountId: 'acct-1',
        tenantName: 'Acme Auto',
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Auto',
    businessType: 'auto_service',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
  useCompanyOptional: () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Auto',
    businessType: 'auto_service',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeDataMultiple: () => ({ refreshAll: jest.fn(), isRealtime: false, isConnected: false }),
  useRealtimeData: jest.fn(() => ({ refresh: jest.fn(), isRealtime: false, isConnected: false })),
  useRealtimeDocument: jest.fn(() => ({
    refresh: jest.fn(),
    otherUsers: [],
    isRealtime: false,
    isConnected: false,
  })),
}))

jest.mock('@/components/print', () => ({ PrintPreview: () => null }))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/inspection', () => ({
  InspectionSummaryCard: () => null,
  InspectionModal: () => null,
}))

// The cancellation modal of the page is a controlled dialog: the test double
// exposes its confirm step as a plain button, so the test can drive the same
// `onConfirm` the real modal calls.
jest.mock('@/components/modals', () => ({
  ServiceTypeModal: () => null,
  ItemModal: () => null,
  CustomerFormModal: () => null,
  VehicleModal: () => null,
  CancellationReasonModal: (props: { isOpen: boolean; onConfirm: (reason: string) => void }) =>
    props.isOpen ? (
      <button type='button' onClick={() => props.onConfirm('The customer cancelled')}>
        __test_confirm_cancellation__
      </button>
    ) : null,
}))

import WorkOrderDetailPage from '@/app/c/[slug]/work-orders/[id]/page'
import { ToastContainer, useToastStore } from '@/components/ui/toast'

const CODE = 'SALE_HAS_ACCOUNTING_ALLOCATIONS'
// The prose the server itself sends beside the descriptor (the message of
// SaleHasAccountingAllocationsError): the raw fallback a localized page must
// never show.
const RAW_SERVER_PROSE =
  'This sale has active accounting allocations and cannot be voided. The accountant must release the allocation first.'

/** One namespace of the real messages of this repository. */
function messages(locale: Locale, namespace: string): Record<string, unknown> {
  return JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'messages', locale, `${namespace}.json`), 'utf8'),
  ) as Record<string, unknown>
}

/** The localized sentence of the refusal, from messages/<locale>/errors.json. */
function expectedSentence(locale: Locale): string {
  const errors = messages(locale, 'errors') as { codes: Record<string, string> }
  const sentence = errors.codes[CODE]
  if (typeof sentence !== 'string' || sentence.length === 0) {
    throw new Error(`messages/${locale}/errors.json must translate codes.${CODE}`)
  }
  return sentence
}

/** The label of the cancellation action, from messages/<locale>/autoService.json. */
function cancelLabel(locale: Locale): string {
  const autoService = messages(locale, 'autoService') as { shared: Record<string, string> }
  return autoService.shared.cancel
}

// An invoiced work order: the cancellation of its invoice is exactly the
// request the allocation guard refuses.
const workOrder = {
  id: 'wo-1',
  orderNo: 'WO-0042',
  status: 'invoiced',
  priority: 'normal',
  odometerIn: 45000,
  subtotal: '4.000',
  taxAmount: '0.000',
  total: '4.000',
  saleId: 'sale-1',
  customerId: 'customer-1',
  createdAt: '2026-02-12T09:00:00.000Z',
  updatedAt: '2026-02-12T10:00:00.000Z',
  customer: { id: 'customer-1', name: 'Ali', phone: '555-0100' },
  services: [{ id: 'service-1', description: 'Alignment', hours: '2', rate: '1.000', amount: '2.000' }],
  parts: [{
    id: 'part-1',
    itemId: 'item-1',
    quantity: '1',
    unitPrice: '2.000',
    total: '2.000',
    item: { id: 'item-1', name: 'Oil filter', currentStock: '7', availableStock: '7' },
  }],
}

type PutCall = { url: string; init: RequestInit }

const originalFetch = global.fetch
afterEach(() => {
  global.fetch = originalFetch
  // The toast store is module-level state: the refusal of one test must
  // never be on the screen of the next one (its 4s expiry would otherwise
  // leak the English toast of the EN run into the AR run).
  useToastStore.setState({ toasts: [] })
})

/**
 * Renders the invoiced order in `locale` with the PUT wired to refuse the
 * cancellation with the contracted 409 body, and clicks the cancellation
 * action through to its confirm step.
 */
async function cancelInvoicedOrder(locale: Locale) {
  const putCalls: PutCall[] = []
  global.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const href = String(url)
    const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as Response
    if (href === '/api/work-orders/wo-1' && (init?.method ?? 'GET') === 'PUT') {
      putCalls.push({ url: href, init: init ?? {} })
      return {
        ok: false,
        status: 409,
        json: async () => ({ error: RAW_SERVER_PROSE, code: CODE, issue: { code: CODE } }),
      } as Response
    }
    if (href === '/api/work-orders/wo-1') return ok(workOrder)
    if (href === '/api/sales/sale-1/payments') {
      return ok({
        balanceDue: '0.000',
        payments: [{ id: 'payment-1', amount: '4.000', method: 'cash', createdAt: workOrder.createdAt }],
        paymentEntries: [],
      })
    }
    return ok([])
  })

  const params = Promise.resolve({ slug: 'acme', id: 'wo-1' })
  // The toast container is mounted by the app layout; the test mounts it the
  // same way, so the refusal the page raises is rendered like in production.
  await act(async () => renderWithIntl(
    <React.Suspense fallback={null}>
      <WorkOrderDetailPage params={params} />
      <ToastContainer />
    </React.Suspense>,
    { locale },
  ))
  expect(await screen.findByRole('heading', { name: 'WO-0042' })).toBeVisible()

  // The cancellation action of the invoiced order opens the reason modal.
  fireEvent.click(screen.getAllByRole('button', { name: cancelLabel(locale) })[0])
  fireEvent.click(screen.getByText('__test_confirm_cancellation__'))

  return putCalls
}

it('shows the English refusal sentence from messages/en/errors.json and sends the error-contract headers', async () => {
  const putCalls = await cancelInvoicedOrder('en')

  // The PUT of the cancellation went out as a first-party client call: the
  // error-contract header beside the JSON content type, with the reason.
  expect(putCalls).toHaveLength(1)
  expect(putCalls[0].url).toBe('/api/work-orders/wo-1')
  expect(putCalls[0].init.method).toBe('PUT')
  expect(putCalls[0].init.headers).toMatchObject({
    'X-PosPay-Error-Contract': '1',
    'Content-Type': 'application/json',
  })
  expect(JSON.parse(String(putCalls[0].init.body))).toMatchObject({
    status: 'cancelled',
    cancellationReason: 'The customer cancelled',
  })

  // The refusal is displayed, localized from messages/en/errors.json.
  expect(await screen.findByText(expectedSentence('en'))).toBeVisible()
}, 30000)

it('shows the Arabic refusal sentence from messages/ar/errors.json, not the English prose of the server body', async () => {
  const putCalls = await cancelInvoicedOrder('ar')

  expect(putCalls).toHaveLength(1)
  expect(putCalls[0].init.headers).toMatchObject({ 'X-PosPay-Error-Contract': '1' })

  // The Arabic sentence of messages/ar/errors.json is on the screen.
  expect(await screen.findByText(expectedSentence('ar'))).toBeVisible()
  // The raw English prose of the server body is not.
  expect(screen.queryByText(RAW_SERVER_PROSE)).not.toBeInTheDocument()
}, 30000)

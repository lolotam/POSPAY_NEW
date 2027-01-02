// Fixture adapted from t12-stale-rejection.test.tsx. These cases assert the correction.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import POSPage from '@/app/c/[slug]/pos/page'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { checkoutStorageKey, type CheckoutAttempt } from '@/lib/pos/checkout-intent'
import { checkPosProfileRules, type PosProfileRules, type SaleRuleLine } from '@/lib/pos/profile-rules'
import { renderWithIntl } from '@/test-utils/intl'
import checkoutAr from '../../../../../../messages/ar/posCheckout.json'
import checkoutEn from '../../../../../../messages/en/posCheckout.json'
import posAr from '../../../../../../messages/ar/pos.json'
import posEn from '../../../../../../messages/en/pos.json'

const mockNavigate = jest.fn()
const mockSearchParams = new URLSearchParams()

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'salon-shop' }),
  useRouter: () => ({ replace: mockNavigate, push: mockNavigate, back: mockNavigate, prefetch: jest.fn() }),
  usePathname: () => '/c/salon-shop/pos',
  useSearchParams: () => mockSearchParams,
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'staff-1' } }, status: 'authenticated' }),
}))

jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway', 'delivery', 'drive_through'],
}))

jest.mock('@/hooks/usePrint', () => ({ quickPrint: jest.fn(async () => true) }))
jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))
jest.mock('@/components/modals', () => ({ CustomerFormModal: () => null, VehicleModal: () => null }))

jest.mock('@/components/pos', () => ({
  CartPanel: jest.requireActual('@/components/pos/CartPanel').CartPanel,
  POSPaymentModal: jest.requireActual('@/components/pos/POSPaymentModal').POSPaymentModal,
  PendingAttemptDialog: jest.requireActual('@/components/pos/PendingAttemptDialog').PendingAttemptDialog,
  ProductGrid: jest.requireActual('@/components/pos/ProductGrid').ProductGrid,
  ShiftOpenModal: () => null,
  ShiftCloseModal: () => null,
  DiscountModal: () => null,
  HeldSalesModal: () => null,
  ReturnLookupModal: () => null,
  VehicleMismatchDialog: () => null,
  SaleSuccessModal: () => null,
}))

const company: CompanyContext = {
  tenantId: 'tenant-salon',
  tenantSlug: 'salon-shop',
  tenantName: 'Salon Shop',
  businessType: 'salon',
  role: 'cashier',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const rules: PosProfileRules = {
  profileId: 'prof-1',
  name: 'Main',
  allowRateChange: false,
  allowDiscountChange: true,
  maxDiscountPercent: '100',
}
const shift = {
  id: 'shift-1',
  entryNumber: 'OPEN-1',
  branchId: 'branch-1',
  openingTime: '2026-12-09T08:00:00.000Z',
  status: 'open',
  warehouse: { id: 'wh-1', name: 'Main WH' },
  posProfile: {
    ...rules,
    id: rules.profileId,
    costCenterId: null,
    applyDiscountOn: 'subtotal',
    paymentMethods: [{ paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 }],
    printReceiptOnComplete: false,
    skipPrintPreview: true,
    receiptPrintFormat: '80mm',
    receiptHeader: null,
    receiptFooter: null,
    showLogoOnReceipt: false,
  },
}

const copy = {
  ar: {
    checkout: checkoutAr,
    cart: posAr.cart,
    priceWords: [/سعر|أسعار/u, /تغي[ّ]?ر|تبد[ّ]?ل|محد[ّ]?ث/u],
    actionWords: [/حد[ّ]?ث|تحديث|أعد|إعادة|استبدل|استبدال|احذف|أزل|إزال/u, /سل[ّ]?ة|صنف|منتج|سطر/u],
  },
  en: {
    checkout: checkoutEn,
    cart: posEn.cart,
    priceWords: [/\b(?:prices?|rates?)\b/iu, /\b(?:changed?|updated?)\b/iu],
    actionWords: [/\b(?:update|refresh|reload|replace|remove|re-add|add again)\b/iu, /\b(?:cart|basket|line|item)\b/iu],
  },
}

const storageKey = checkoutStorageKey({ tenantId: company.tenantId, userId: 'staff-1', kind: 'sale' })
const item = { id: 'qa-shampoo', name: 'QA Shampoo', sku: 'QA', barcode: null, kind: 'product', trackStock: true }
const oldPrice = '3.750'
const newPrice = '3.625'

const reply = (status: number, body: unknown) => ({ ok: status === 200, status, json: async () => body })
type Reply = ReturnType<typeof reply>
type SaleRequest = { key: string | null; body: string; price: string }
type SaleFailure = () => Reply | Promise<Reply>
const lostConnection = () => Promise.reject(new TypeError('Synthetic connection loss'))
const originalFetch = global.fetch

function readAttempt(): CheckoutAttempt | null {
  const value = sessionStorage.getItem(storageKey)
  return value === null ? null : JSON.parse(value) as CheckoutAttempt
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
    Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: () => [] })
  }
})

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  mockNavigate.mockClear()
})

afterEach(() => {
  global.fetch = originalFetch
  jest.restoreAllMocks()
})

function mountRegister(locale: keyof typeof copy, saleFailures: readonly SaleFailure[] = []) {
  const { checkout, cart } = copy[locale]
  const user = userEvent.setup({ delay: null })
  const errors = jest.spyOn(toast, 'error').mockImplementation(() => undefined)
  const sent: SaleRequest[] = []
  const searches: string[] = []
  const saleReplies: { status: number; code?: string }[] = []
  let cataloguePrice = oldPrice
  let rawTariffRefusal = ''

  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), window.location.origin)
    if (url.origin !== window.location.origin) throw new Error('Unexpected external request')
    const method = (init?.method ?? 'GET').toUpperCase()

    if (url.pathname === '/api/sales' && method === 'POST') {
      const body = String(init?.body)
      const payload = JSON.parse(body) as { cartItems: SaleRuleLine[] }
      const lines = payload.cartItems.map(line => ({
        ...line,
        unitPrice: String(line.unitPrice),
        discount: String(line.discount ?? '0'),
      }))
      const price = Number(lines[0].unitPrice).toFixed(3)
      const key = new Headers(init?.headers).get('Idempotency-Key')
      sent.push({ price, key, body })

      const failure = saleFailures[sent.length - 1]
      if (failure) return failure()

      // Use the server's pure tariff guard without running the API route or a database.
      const tariff = checkPosProfileRules({
        rules,
        lines,
        cataloguePrices: new Map([[item.id, cataloguePrice]]),
        headerDiscount: '0',
        subtotal: price,
        currency: company.currency,
      })
      if (!tariff.ok) {
        rawTariffRefusal = tariff.error
        saleReplies.push({ status: tariff.status, code: tariff.code })
        return reply(tariff.status, { code: tariff.code, error: tariff.error })
      }
      saleReplies.push({ status: 200 })
      return reply(200, { id: 'qa-sale', invoiceNo: 'QA-TEST', total: price })
    }

    if (method !== 'GET') throw new Error('Unexpected mutation in mocked checkout')
    if (url.pathname === '/api/items') {
      searches.push(url.searchParams.get('search') ?? '')
      return reply(200, {
        data: [{ ...item, sellingPrice: cataloguePrice, currentStock: '9', reservedStock: '0', availableStock: '9' }],
        pagination: { total: 1 },
      })
    }
    if (url.pathname === '/api/my/scope') return reply(200, { mode: 'company' })
    if (url.pathname === '/api/pos-opening-entries') return reply(200, { shift })
    if (url.pathname === '/api/sales/tax-context') return reply(200, { templates: [], defaultTemplateId: null })
    if (url.pathname === '/api/tenant') return reply(200, { name: company.tenantName, currency: 'KWD', taxRate: '0', taxInclusive: false })
    if (url.pathname === '/api/loyalty-programs') return reply(200, null)
    if (url.pathname === '/api/accounting/settings') return reply(200, {})
    return reply(200, [])
  }) as unknown as typeof fetch

  const { container } = renderWithIntl(
    <CompanyContextProvider value={company}><POSPage /></CompanyContextProvider>,
    { locale },
  )
  const product = () => container.querySelector<HTMLElement>('[data-item-id="qa-shampoo"]')
  const search = () => within(screen.getByTestId('pos-toolbar-search')).getByRole('textbox')
  const pending = () => screen.queryByText(checkout.pendingAttempt.title, { exact: true }) !== null

  function cartPrice() {
    const line = screen.queryByLabelText<HTMLInputElement>(cart.unitPriceLabel.replace('{name}', item.name + ' | QA'))
    return line === null ? null : Number(line.value).toFixed(3)
  }

  async function addItem() {
    await waitFor(() => expect(product()).toBeInTheDocument())
    await user.click(product()!)
  }

  async function clickAction(testId: string) {
    const button = await screen.findByTestId(testId)
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)
  }

  async function submit() {
    await clickAction('pos-payment')
    await clickAction('pos-submit')
  }

  async function refreshStaleLine() {
    const payment = screen.queryByRole('dialog', { name: checkout.payment.title })
    if (payment) {
      await user.click(within(payment).getByRole('button', { name: checkout.payment.cancel }))
      await waitFor(() => expect(payment).not.toBeInTheDocument())
    }
    if (cartPrice() === newPrice) return

    const readCount = searches.length
    await user.type(search(), item.name)
    await waitFor(() => expect(searches.slice(readCount)).toContain(item.name))
    if (cartPrice() !== null) {
      await user.click(screen.getByRole('button', { name: cart.removeItem }))
    }
    await addItem()
  }

  return {
    addItem, cartPrice, pending, refreshStaleLine, search, submit,
    sent, saleReplies,
    resend: () => clickAction('pending-resend'),
    errorMessages: () => errors.mock.calls.map(([message]) => message),
    tariffError: () => rawTariffRefusal,
    updateCataloguePrice: () => { cataloguePrice = newPrice },
  }
}

type StaleCase = { name: string; locale: keyof typeof copy; afterLostReply: boolean }
const staleCases: StaleCase[] = [
  { name: 'EN initial checkout', locale: 'en', afterLostReply: false },
  { name: 'AR initial checkout', locale: 'ar', afterLostReply: false },
  { name: 'EN recovery resend', locale: 'en', afterLostReply: true },
]

describe('T12 checkout correction', () => {
  it.each(staleCases)('$name settles a stale-price refusal and enables fresh same-tab checkout', async ({ locale, afterLostReply }) => {
    const { checkout, priceWords, actionWords } = copy[locale]
    const register = mountRegister(locale, afterLostReply ? [lostConnection] : [])
    await register.addItem()
    expect(register.cartPrice()).toBe(oldPrice)
    const mountedSearch = register.search()
    register.updateCataloguePrice()

    await register.submit()
    if (afterLostReply) {
      expect(await screen.findByText(checkout.pendingAttempt.title, { exact: true })).toBeInTheDocument()
      expect(readAttempt()?.state).toBe('unknown')
      expect(register.saleReplies).toEqual([])
      await register.resend()
    }

    await waitFor(() => expect(register.errorMessages()).toHaveLength(afterLostReply ? 2 : 1))
    const messages = register.errorMessages()
    const refusalMessage = messages[messages.length - 1]
    const pending = register.pending()
    const stored = readAttempt()
    const stalePostCount = afterLostReply ? 2 : 1

    expect(register.saleReplies).toEqual([{ status: 403, code: 'RATE_CHANGE_NOT_ALLOWED' }])
    expect(register.sent.map(({ price }) => price)).toEqual(Array<string>(stalePostCount).fill(oldPrice))
    expect(register.sent[0].key).toBeTruthy()
    if (afterLostReply) expect(register.sent[1]).toEqual(register.sent[0])

    const observed = {
      localizedPriceChange: priceWords.every(pattern => pattern.test(refusalMessage)),
      localizedBasketAction: actionWords.every(pattern => pattern.test(refusalMessage)),
      reportedSessionExpiry: messages.includes(checkout.posPage.sessionExpiredSale),
      exposedRawTariffError: refusalMessage === register.tariffError(),
      pendingRecovery: pending,
      storedAttemptState: stored?.state ?? null,
    }
    expect(observed).toEqual({
      localizedPriceChange: true,
      localizedBasketAction: true,
      reportedSessionExpiry: false,
      exposedRawTariffError: false,
      pendingRecovery: false,
      storedAttemptState: null,
    })

    await register.refreshStaleLine()
    expect(register.search()).toBe(mountedSearch)
    expect(register.cartPrice()).toBe(newPrice)
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(register.sent).toHaveLength(stalePostCount)

    await register.submit()
    await waitFor(() => {
      expect(register.saleReplies).toEqual([{ status: 403, code: 'RATE_CHANGE_NOT_ALLOWED' }, { status: 200 }])
      expect(register.cartPrice()).toBeNull()
      expect(readAttempt()).toBeNull()
    })
    expect(register.sent).toHaveLength(stalePostCount + 1)
    expect(register.sent[stalePostCount].price).toBe(newPrice)
    expect(register.sent[stalePostCount].key).toBeTruthy()
    expect(register.sent[stalePostCount].key).not.toBe(register.sent[0].key)
    expect(register.search()).toBe(mountedSearch)
    expect(mockNavigate).not.toHaveBeenCalled()
  }, 20000)

  const recoveryCases = [
    { name: '401 missing session', fail: () => reply(401, { error: 'Unauthorized' }), sessionFailure: true },
    { name: '403 forbidden without a tariff code', fail: () => reply(403, { error: 'Forbidden' }), sessionFailure: true },
    { name: 'network rejection', fail: lostConnection, sessionFailure: false },
    { name: '503 server response', fail: () => reply(503, { error: 'Synthetic server failure' }), sessionFailure: false },
  ]

  it.each(recoveryCases)('$name preserves the stored body and key until a confirmed resend', async ({ fail, sessionFailure }) => {
    const { checkout } = copy.en
    const register = mountRegister('en', [fail, fail])
    await register.addItem()
    await register.submit()

    expect(await screen.findByText(checkout.pendingAttempt.title, { exact: true })).toBeInTheDocument()
    const original = register.sent[0]
    expect(original.key).toBeTruthy()
    expect(readAttempt()).toMatchObject({ state: 'unknown', key: original.key, endpoint: '/api/sales', body: JSON.parse(original.body) })
    const persistedAttempt = sessionStorage.getItem(storageKey)
    expect(register.sent).toHaveLength(1)
    expect(register.errorMessages()).toEqual([
      sessionFailure ? checkout.posPage.sessionExpiredSale : checkout.posPage.serverBusySale,
    ])

    await register.resend()
    await waitFor(() => expect(register.errorMessages()).toHaveLength(2))
    expect(register.errorMessages()[1]).toBe(
      sessionFailure ? checkout.posPage.sessionExpiredSale : checkout.posPage.serverDidNotConfirm,
    )
    expect(register.pending()).toBe(true)
    expect(sessionStorage.getItem(storageKey)).toBe(persistedAttempt)
    expect(register.sent).toEqual([original, original])
    expect(register.saleReplies).toEqual([])

    await register.resend()
    await waitFor(() => {
      expect(register.pending()).toBe(false)
      expect(readAttempt()).toBeNull()
    })
    expect(register.sent).toEqual([original, original, original])
    expect(register.saleReplies).toEqual([{ status: 200 }])
  }, 20000)
})

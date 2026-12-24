import { useState, type ComponentProps, type ReactElement } from 'react'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import DeliveriesPage from '@/app/c/[slug]/restaurant/deliveries/page'
import { DeliveryExceptionDialog } from '@/components/pos/DeliveryExceptionDialog'
import {
  DeliveryQuote,
  type DeliveryConfirmBody,
  type DeliveryQuoteData,
  type DeliveryQuoteValue,
} from '@/components/pos/DeliveryQuote'
import type { DeliveryRefusalPayload } from '@/components/pos/DeliveryRefusal'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import {
  DeliveryAreaEditor,
  type DeliveryAreaDraft,
} from '@/components/restaurant/DeliveryAreaEditor'
import {
  DeliveryHoursEditor,
  type DeliveryExceptionDraft,
  type WeeklyHoursDraft,
} from '@/components/restaurant/DeliveryHoursEditor'
import { DeliveryPolicyActivation } from '@/components/restaurant/DeliveryPolicyActivation'
import { OrderSettleDialog } from '@/components/restaurant/OrderSettleDialog'
import { dirOf, type AppLocale } from '@/i18n/config'
import {
  createFormatting,
  resolveDateFormat,
  resolveTimeFormat,
  resolveTimeZone,
} from '@/i18n/formatting'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import type { DeliveryTermsProjection } from '@/lib/pos/delivery/acceptance'
import { renderWithIntl } from '@/test-utils/intl'

// src/lib/auth/roles.ts imports next/server, which expects Request absent in jsdom.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

// jest.setup.js omits useParams, which DeliveriesPage calls directly.
jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/test-shop/restaurant/deliveries',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        role: 'manager',
        tenantId: 'tenant-1',
        tenantSlug: 'test-shop',
        customRoleId: null,
        businessType: 'restaurant',
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

const NON_LATIN_DIGITS = /[\u0660-\u0669\u06f0-\u06f9]/
const VIEWPORT_WIDTHS = [390, 820, 1024, 1440] as const

const AREA_SALMIYA = {
  id: '11111111-1111-4111-8111-111111111111',
  nameAr: 'السالمية',
  nameEn: 'Salmiya',
  fee: '0.750',
  minimumOrder: '3.000',
  freeDeliveryFrom: '8.000',
}

const AREA_HAWALLY = {
  id: '22222222-2222-4222-8222-222222222222',
  nameAr: 'حولي',
  nameEn: 'Hawally',
  fee: '1.250',
  minimumOrder: '4.000',
  freeDeliveryFrom: null,
}

const ACCEPTED_AT = '2026-12-20T19:29:00.000Z'
const ESTIMATED_TIME = '2026-12-20T20:30:00.000Z'

const ACCEPTED_TERMS: DeliveryTermsProjection = {
  state: 'accepted',
  policyMode: 'governed',
  acceptedAt: ACCEPTED_AT,
  timeZone: 'Asia/Kuwait',
  areaId: AREA_SALMIYA.id,
  areaNameAr: 'السالمية',
  areaNameEn: 'Salmiya',
  uncoveredDestination: null,
  address: 'Block 2, Street 4',
  phone: '00123456',
  notes: 'Side door',
  policyRevision: 3,
  interval: {
    localDate: '2026-12-20',
    openLocal: '10:00',
    closeLocal: '23:00',
    cutoffLocal: '22:30',
  },
  eligibleAmount: '6.000',
  minimumOrder: '3.000',
  shortfall: null,
  baseFee: '0.750',
  freeDeliveryFrom: '8.000',
  ordinaryFee: '0.750',
  deliveryFee: '0.750',
  amountDue: '6.750',
  currency: 'KWD',
  decisionRevision: 1,
  quoteFingerprint: 'a'.repeat(64),
  exceptions: [],
}

const DISPATCH_ORDER = {
  id: 'order-d1',
  orderNo: 'RO-204',
  deliveryAddress: 'Block 2, Street 4',
  deliveryPhone: '00123456',
  deliveryNotes: 'Side door',
  driverName: null,
  driverPhone: null,
  estimatedDeliveryTime: ESTIMATED_TIME,
  actualDeliveryTime: null,
  updatedAt: '2026-12-20T19:30:00.000Z',
  deliveryStatus: 'pending',
  deliveryFee: '0.750',
  deliveryTerms: ACCEPTED_TERMS,
  total: '6.750',
  status: 'open',
  customer: { name: 'Nora Ali', phone: '00123456' },
  createdAt: ACCEPTED_AT,
}

const EFFECTIVE_PERMISSIONS = {
  permissions: {
    manageRestaurantOrders: true,
    takeRestaurantOrders: true,
    overrideDeliveryRules: true,
  },
  allowedOrderTypes: ['dine_in', 'takeaway', 'delivery', 'drive_through'],
  canDispatchDelivery: true,
  canConfigureDelivery: true,
  canOverrideDelivery: true,
}

function makeQuote(overrides: Partial<DeliveryQuoteData> = {}): DeliveryQuoteData {
  return {
    outcome: 'ELIGIBLE',
    code: null,
    policyMode: 'governed',
    policyRevision: 3,
    currency: 'KWD',
    eligibleAmount: '6.000',
    minimum: '3.000',
    shortfall: null,
    baseFee: '0.750',
    freeDeliveryFrom: '8.000',
    ordinaryFee: '0.750',
    deliveryFee: '0.750',
    amountDue: '6.750',
    areaId: AREA_SALMIYA.id,
    areaNameAr: 'السالمية',
    areaNameEn: 'Salmiya',
    quoteFingerprint: 'a'.repeat(64),
    timeZone: 'Asia/Kuwait',
    cutoffLocal: '22:30',
    closingLocal: '23:00',
    exceptions: [],
    ...overrides,
  }
}

function companyFor(locale: AppLocale): CompanyContext {
  return {
    userId: 'user-1',
    tenantId: 'tenant-1',
    tenantSlug: 'test-shop',
    tenantName: 'Test Shop',
    businessType: 'restaurant',
    role: 'manager',
    isOwner: false,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
    timezone: 'Asia/Kuwait',
    locale,
  }
}

function expectedWallTime(value: string, locale: AppLocale): string {
  return createFormatting({
    locale,
    channel: 'screen',
    dateFormat: resolveDateFormat('DD/MM/YYYY', locale),
    timeFormat: resolveTimeFormat('12h'),
    timeZone: resolveTimeZone({ tenantTimeZone: 'Asia/Kuwait' }),
    currency: 'KWD',
    referenceTime: new Date('2026-12-20T20:00:00.000Z'),
  }).formatWallTime(value)
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

function evaluateMediaQuery(query: string, width: number): boolean {
  const minMatch = /\(min-width:\s*(\d+)px\)/.exec(query)
  const maxMatch = /\(max-width:\s*(\d+)px\)/.exec(query)
  const minOk = minMatch ? width >= Number(minMatch[1]) : true
  const maxOk = maxMatch ? width <= Number(maxMatch[1]) : true
  return Boolean(minMatch || maxMatch) && minOk && maxOk
}

function installViewport(initialWidth: number) {
  let width = initialWidth
  const entries = new Set<{
    query: string
    matches: boolean
    listener: (event: MediaQueryListEvent) => void
  }>()

  const applyWidth = (next: number) => {
    width = next
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: next,
    })
  }
  applyWidth(initialWidth)

  window.matchMedia = jest.fn((query: string) => ({
    get matches() {
      return evaluateMediaQuery(query, width)
    },
    media: query,
    onchange: null,
    addListener: jest.fn(),
    removeListener: jest.fn(),
    addEventListener: jest.fn((type: string, cb: EventListenerOrEventListenerObject) => {
      if (type !== 'change') return
      const listener =
        typeof cb === 'function'
          ? (cb as (event: MediaQueryListEvent) => void)
          : (event: MediaQueryListEvent) => cb.handleEvent(event)
      entries.add({ query, matches: evaluateMediaQuery(query, width), listener })
    }),
    removeEventListener: jest.fn((type: string, cb: EventListenerOrEventListenerObject) => {
      if (type !== 'change') return
      for (const entry of [...entries]) {
        if (entry.query === query && (entry.listener === cb || typeof cb !== 'function')) {
          entries.delete(entry)
        }
      }
    }),
    dispatchEvent: jest.fn(() => true),
  })) as unknown as typeof window.matchMedia

  return {
    setWidth(nextWidth: number) {
      applyWidth(nextWidth)
      for (const entry of [...entries]) {
        const nextMatches = evaluateMediaQuery(entry.query, width)
        if (nextMatches === entry.matches) continue
        entry.matches = nextMatches
        entry.listener({ matches: nextMatches, media: entry.query } as MediaQueryListEvent)
      }
    },
  }
}

function renderDirected(node: ReactElement, locale: AppLocale) {
  const dir = dirOf(locale)
  document.documentElement.dir = dir
  document.documentElement.lang = locale
  const view = renderWithIntl(
    <div dir={dir} lang={locale}>
      {node}
    </div>,
    { locale },
  )
  return {
    ...view,
    rerender: (next: ReactElement) =>
      view.rerender(
        <div dir={dir} lang={locale}>
          {next}
        </div>,
      ),
  }
}

function initialAreas(): DeliveryAreaDraft[] {
  return [
    {
      key: 'area-1',
      id: AREA_SALMIYA.id,
      nameAr: 'السالمية',
      nameEn: 'Salmiya',
      fee: '0.750',
      minimumOrder: '3.000',
      freeDeliveryFrom: '8.000',
      isActive: true,
    },
  ]
}

function initialWeeklyHours(): WeeklyHoursDraft {
  const open = { mode: 'periods' as const, periods: [{ open: '10:00', close: '23:00' }] }
  return {
    sunday: open,
    monday: open,
    tuesday: open,
    wednesday: open,
    thursday: open,
    friday: open,
    saturday: { mode: 'unset', periods: [] },
  }
}

function SettingsHarness({
  initialActive = false,
  activatedAt = null,
}: {
  initialActive?: boolean
  activatedAt?: string | null
}) {
  const [areas, setAreas] = useState<DeliveryAreaDraft[]>(initialAreas)
  const [days, setDays] = useState<WeeklyHoursDraft>(initialWeeklyHours)
  const [exceptions, setExceptions] = useState<DeliveryExceptionDraft[]>([])
  const [intendedActive, setIntendedActive] = useState(initialActive)

  return (
    <div>
      <DeliveryPolicyActivation
        branch={{ id: 'branch-a', name: 'Salmiya Branch', nameAr: 'فرع السالمية', code: 'A1' }}
        timeZone="Asia/Kuwait"
        revision={3}
        isActive={initialActive}
        activatedAt={activatedAt}
        intendedActive={intendedActive}
        onIntendedActiveChange={setIntendedActive}
        saving={false}
        conflict={false}
        notice={null}
        noticeTone="status"
        serverMessage={null}
        onSave={jest.fn()}
        onReload={jest.fn()}
      />
      <DeliveryAreaEditor areas={areas} currency="KWD" onChange={setAreas} />
      <DeliveryHoursEditor
        days={days}
        exceptions={exceptions}
        onDaysChange={setDays}
        onExceptionsChange={setExceptions}
      />
    </div>
  )
}

function QuoteHarness({
  orderId,
  order,
  branchId,
  quoteItems,
  initial,
  onConfirmDelivery,
}: {
  orderId?: string
  order?: ComponentProps<typeof DeliveryQuote>['order']
  branchId?: string
  quoteItems?: ComponentProps<typeof DeliveryQuote>['quoteItems']
  initial: DeliveryQuoteValue
  onConfirmDelivery?: (body: DeliveryConfirmBody) => Promise<unknown>
}) {
  const [value, setValue] = useState<DeliveryQuoteValue>(initial)
  return (
    <DeliveryQuote
      currency="KWD"
      value={value}
      onChange={setValue}
      orderId={orderId}
      order={order}
      branchId={branchId}
      quoteItems={quoteItems}
      onConfirmDelivery={onConfirmDelivery}
    />
  )
}

const LOCALE_COPY = {
  ar: {
    areasTitle: 'مناطق التوصيل',
    nameAr: 'الاسم بالعربية',
    nameEn: 'الاسم بالإنجليزية',
    fee: 'رسم التوصيل',
    min: 'الحد الأدنى للطلب',
    free: 'التوصيل المجاني من',
    activationTitle: 'التفعيل',
    activateSwitch: 'تفعيل سياسة التوصيل',
    activeAreaSwitch: 'مفعّلة 1',
    save: 'حفظ الإعدادات',
    saveAndActivate: 'الحفظ والتفعيل',
    addArea: 'إضافة منطقة',
    removeArea: 'حذف المنطقة',
    areaGroup2: 'منطقة التوصيل 2',
    modeSaturday: 'نوع الدوام السبت',
    modeUnset: 'غير محدّد',
    modePeriods: 'فترات عمل',
    friday: 'الجمعة',
    fridayTo1: 'الجمعة إلى 1',
    saturdayFrom1: 'السبت من 1',
    cutoff2230: 'آخر موعد للتحضير: 22:30',
    cutoff2345: 'آخر موعد للتحضير: 23:45',
    addException: 'إضافة تاريخ',
    exceptionGroup1: 'استثناء مؤرخ 1',
    exceptionDate1: 'التاريخ 1',
    removeException1: 'حذف التاريخ 1',
    noExceptions: 'لا توجد استثناءات مؤرخة.',
    filter: 'تصفية',
    closeFilters: 'إغلاق عوامل التصفية',
    allStatuses: 'كل الحالات',
    dispatched: 'تم الإرسال',
    inTransit: 'قيد التوصيل',
    dispatch: 'إرسال للتوصيل',
    areaSalmiya: 'السالمية',
    areaHawally: 'حولي',
    feeText: 'د.ك 0.750',
    hawallyFeeText: 'د.ك 1.250',
    hawallyTotalText: 'د.ك 7.250',
    totalText: 'د.ك 6.750',
    etaPrefix: 'الوقت المتوقع: ',
    deliveryArea: 'منطقة التوصيل',
    confirmDelivery: 'تأكيد التوصيل',
    manualFeeLabel: 'رسوم التوصيل',
    invalidFee: 'أدخل رسوم توصيل صحيحة',
    reviewException: 'مراجعة الاستثناء',
    exceptionTitle: 'استثناء لهذا الطلب فقط',
    waiveMin: 'الإعفاء من الحد الأدنى للطلب',
    exceptionReason: 'سبب الاستثناء',
    confirmException: 'تأكيد الاستثناء',
    settleTitle: 'تسوية الفاتورة',
    confirmPayment: 'تأكيد الدفع',
    cancel: 'إلغاء',
    retry: 'إعادة المحاولة',
    edit: 'تعديل بيانات التوصيل',
    cutoffMessage: 'انتهى وقت قبول طلبات التوصيل لهذه الفترة.',
    minMessage: 'الحد الأدنى لقيمة الطلب غير مكتمل.',
    eligibleLabel: 'قيمة الطلب المؤهلة',
    minimumLabel: 'الحد الأدنى للطلب',
    shortfallLabel: 'المبلغ الناقص',
    minFeeText: 'د.ك 2.500',
    minTargetText: 'د.ك 3.000',
    minShortfallText: 'د.ك 0.500',
  },
  en: {
    areasTitle: 'Delivery areas',
    nameAr: 'Arabic name',
    nameEn: 'English name',
    fee: 'Delivery fee',
    min: 'Minimum order',
    free: 'Free delivery from',
    activationTitle: 'Activation',
    activateSwitch: 'Activate delivery policy',
    activeAreaSwitch: 'Active 1',
    save: 'Save configuration',
    saveAndActivate: 'Save and activate',
    addArea: 'Add area',
    removeArea: 'Remove area',
    areaGroup2: 'Delivery area 2',
    modeSaturday: 'Opening mode Saturday',
    modeUnset: 'Not configured',
    modePeriods: 'Opening periods',
    friday: 'Friday',
    fridayTo1: 'Friday To 1',
    saturdayFrom1: 'Saturday From 1',
    cutoff2230: 'Preparation cutoff: 22:30',
    cutoff2345: 'Preparation cutoff: 23:45',
    addException: 'Add date',
    exceptionGroup1: 'Dated exception 1',
    exceptionDate1: 'Date 1',
    removeException1: 'Remove date 1',
    noExceptions: 'No dated exceptions configured.',
    filter: 'Filter',
    closeFilters: 'Close filters',
    allStatuses: 'All Statuses',
    dispatched: 'Dispatched',
    inTransit: 'In Transit',
    dispatch: 'Dispatch',
    areaSalmiya: 'Salmiya',
    areaHawally: 'Hawally',
    feeText: 'KWD 0.750',
    hawallyFeeText: 'KWD 1.250',
    hawallyTotalText: 'KWD 7.250',
    totalText: 'KWD 6.750',
    etaPrefix: 'ETA: ',
    deliveryArea: 'Delivery area',
    confirmDelivery: 'Confirm delivery',
    manualFeeLabel: 'Delivery fee',
    invalidFee: 'Enter a valid delivery fee',
    reviewException: 'Review exception',
    exceptionTitle: 'Exception for this order only',
    waiveMin: 'Waive minimum order',
    exceptionReason: 'Reason for exception',
    confirmException: 'Confirm exception',
    settleTitle: 'Settle the bill',
    confirmPayment: 'Confirm payment',
    cancel: 'Cancel',
    retry: 'Try again',
    edit: 'Edit delivery details',
    cutoffMessage: 'Delivery orders are no longer accepted for this opening period.',
    minMessage: 'The order does not meet the minimum order amount.',
    eligibleLabel: 'Eligible amount',
    minimumLabel: 'Minimum order',
    shortfallLabel: 'Shortfall',
    minFeeText: 'KWD 2.500',
    minTargetText: 'KWD 3.000',
    minShortfallText: 'KWD 0.500',
  },
} as const

describe('delivery interactive and responsive checks (T089 / AC-097)', () => {
  const originalFetch = global.fetch
  const originalMatchMedia = window.matchMedia
  const originalInnerWidth = window.innerWidth
  const originalDir = document.documentElement.dir
  const originalLang = document.documentElement.lang
  const originalGetAnimations = Element.prototype.getAnimations
  const originalScrollIntoView = Element.prototype.scrollIntoView
  const originalCheckVisibility = HTMLElement.prototype.checkVisibility
  const originalCSS = global.CSS
  const originalResizeObserver = global.ResizeObserver
  const originalGetEntriesByType = performance.getEntriesByType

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
    if (typeof performance.getEntriesByType !== 'function') {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: () => [],
      })
    }
  })

  afterAll(() => {
    Element.prototype.getAnimations = originalGetAnimations
    Element.prototype.scrollIntoView = originalScrollIntoView
    HTMLElement.prototype.checkVisibility = originalCheckVisibility
    global.CSS = originalCSS
    global.ResizeObserver = originalResizeObserver
    if (typeof originalGetEntriesByType === 'function') {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: originalGetEntriesByType,
      })
    }
  })

  beforeEach(() => {
    localStorage.clear()
    __resetSharedReadsForTests()
  })

  afterEach(() => {
    global.fetch = originalFetch
    window.matchMedia = originalMatchMedia
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    })
    document.documentElement.dir = originalDir
    document.documentElement.lang = originalLang
  })

  describe('delivery settings editors (ar/en)', () => {
    it.each(['ar', 'en'] as const)(
      'supports localized labels, Space toggles, area editing and Gregorian dates in %s',
      async (locale) => {
        const user = userEvent.setup()
        const copy = LOCALE_COPY[locale]
        const { container, rerender } = renderDirected(<SettingsHarness />, locale)

        expect(container.firstChild).toHaveAttribute('dir', dirOf(locale))
        expect(screen.getByRole('heading', { name: copy.areasTitle })).toBeInTheDocument()
        expect(screen.getByRole('heading', { name: copy.activationTitle })).toBeInTheDocument()
        expect(screen.getByLabelText(copy.nameAr)).toHaveValue('السالمية')
        expect(screen.getByLabelText(copy.nameEn)).toHaveValue('Salmiya')
        expect(screen.getByLabelText(copy.fee)).toHaveValue('0.750')
        expect(screen.getByLabelText(copy.min)).toHaveValue('3.000')
        expect(screen.getByLabelText(copy.free)).toHaveValue('8.000')
        expect(screen.getByText('KWD')).toBeInTheDocument()

        const areaSwitch = screen.getByRole('switch', { name: copy.activeAreaSwitch })
        expect(areaSwitch).toHaveAttribute('aria-checked', 'true')
        areaSwitch.focus()
        await user.keyboard('[Space]')
        expect(areaSwitch).toHaveAttribute('aria-checked', 'false')

        const activationSwitch = screen.getByRole('switch', { name: copy.activateSwitch })
        expect(activationSwitch).toHaveAttribute('aria-checked', 'false')
        expect(screen.getByRole('button', { name: copy.save })).toBeInTheDocument()
        activationSwitch.focus()
        await user.keyboard('[Space]')
        expect(activationSwitch).toHaveAttribute('aria-checked', 'true')
        expect(screen.getByRole('button', { name: copy.saveAndActivate })).toBeInTheDocument()

        await user.click(screen.getByRole('button', { name: copy.addArea }))
        const group2 = screen.getByRole('group', { name: copy.areaGroup2 })
        await user.click(within(group2).getByRole('button', { name: copy.removeArea }))
        expect(screen.queryByRole('group', { name: copy.areaGroup2 })).toBeNull()

        rerender(<SettingsHarness initialActive activatedAt="2026-12-20T08:00:00.000Z" />)
        expect(screen.getByText(/2026/)).toBeInTheDocument()
        expect(container.textContent).not.toMatch(NON_LATIN_DIGITS)
      },
    )

    it.each(['ar', 'en'] as const)(
      'navigates opening mode select by keyboard, previews 30-minute cutoffs and manages dated exceptions in %s',
      async (locale) => {
        const user = userEvent.setup()
        const copy = LOCALE_COPY[locale]
        const { container } = renderDirected(<SettingsHarness />, locale)

        const fridayRow = screen.getByRole('group', { name: copy.friday })
        expect(within(fridayRow).getByText(copy.cutoff2230)).toBeInTheDocument()
        fireEvent.input(within(fridayRow).getByLabelText(copy.fridayTo1), {
          target: { value: '00:15' },
        })
        expect(within(fridayRow).getByText(copy.cutoff2345)).toBeInTheDocument()
        expect(within(fridayRow).queryByText(copy.cutoff2230)).toBeNull()

        const modeTrigger = screen.getByRole('combobox', { name: copy.modeSaturday })
        modeTrigger.focus()
        await user.keyboard('{ArrowDown}')
        const firstListbox = await screen.findByRole('listbox')
        expect(modeTrigger).toHaveAttribute('aria-expanded', 'true')
        if (firstListbox.id) expect(modeTrigger).toHaveAttribute('aria-controls', firstListbox.id)

        await user.keyboard('{Escape}')
        await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
        expect(modeTrigger).toHaveFocus()
        expect(modeTrigger).toHaveTextContent(copy.modeUnset)

        await user.keyboard('{ArrowDown}')
        const secondListbox = await screen.findByRole('listbox')
        await waitFor(() => expect(secondListbox).toContainElement(document.activeElement as HTMLElement))
        await user.keyboard('{End}{Enter}')
        await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
        expect(modeTrigger).toHaveFocus()
        expect(modeTrigger).toHaveTextContent(copy.modePeriods)
        expect(screen.getByLabelText(copy.saturdayFrom1)).toBeInTheDocument()

        await user.click(screen.getByRole('button', { name: copy.addException }))
        expect(screen.getByRole('group', { name: copy.exceptionGroup1 })).toBeInTheDocument()
        const dateInput = screen.getByLabelText(copy.exceptionDate1)
        fireEvent.input(dateInput, { target: { value: '2026-12-31' } })
        expect(dateInput).toHaveValue('2026-12-31')
        await user.click(screen.getByRole('button', { name: copy.removeException1 }))
        expect(screen.getByText(copy.noExceptions)).toBeInTheDocument()
        expect(container.textContent).not.toMatch(NON_LATIN_DIGITS)
      },
    )
  })

  describe('DeliveriesPage viewport media behavior (390 / 820 / 1024 / 1440)', () => {
    function mockDeliveriesFetch() {
      const ordersUrls: string[] = []
      const fn = jest.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/api/role-permissions/effective') {
          return jsonResponse(EFFECTIVE_PERMISSIONS)
        }
        if (url.startsWith('/api/restaurant-orders')) {
          ordersUrls.push(url)
          return jsonResponse({
            data: [DISPATCH_ORDER],
            pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
          })
        }
        throw new Error('Unexpected fetch: ' + url)
      })
      global.fetch = fn as unknown as typeof fetch
      return ordersUrls
    }

    const MATRIX = (['ar', 'en'] as const).flatMap((locale) =>
      VIEWPORT_WIDTHS.map((width) => ({ locale, width })),
    )

    it.each(MATRIX)(
      'renders localized delivery amounts and appropriate filter UI at $width px in $locale',
      async ({ locale, width }) => {
        installViewport(width)
        const copy = LOCALE_COPY[locale]
        const ordersUrls = mockDeliveriesFetch()
        const user = userEvent.setup()

        const { container } = renderDirected(
          <CompanyContextProvider value={companyFor(locale)}>
            <DeliveriesPage />
          </CompanyContextProvider>,
          locale,
        )

        expect(await screen.findByText(copy.areaSalmiya)).toBeInTheDocument()
        expect(screen.getByText(copy.feeText)).toBeInTheDocument()
        expect(screen.getByText(copy.totalText)).toBeInTheDocument()
        expect(screen.getByText(copy.etaPrefix + expectedWallTime(ESTIMATED_TIME, locale))).toBeInTheDocument()
        expect(await screen.findByRole('button', { name: copy.dispatch })).toBeEnabled()
        expect(container.textContent).not.toMatch(NON_LATIN_DIGITS)

        if (width < 768) {
          const filterButton = await screen.findByRole('button', { name: copy.filter })
          await user.click(filterButton)
          await user.click(screen.getByRole('combobox', { name: copy.allStatuses }))
          await user.click(await screen.findByRole('option', { name: copy.dispatched }))
          await waitFor(() =>
            expect(ordersUrls.some((url) => url.includes('deliveryStatus=dispatched'))).toBe(true),
          )
          await user.click(screen.getByRole('button', { name: copy.closeFilters }))
        } else {
          expect(screen.queryByRole('button', { name: copy.filter })).toBeNull()
          await user.click(screen.getByRole('combobox', { name: copy.allStatuses }))
          await user.click(await screen.findByRole('option', { name: copy.inTransit }))
          await waitFor(() =>
            expect(ordersUrls.some((url) => url.includes('deliveryStatus=in_transit'))).toBe(true),
          )
        }
      },
    )

    it('switches between mobile filter drawer and desktop inline filters on resize', async () => {
      const viewport = installViewport(390)
      mockDeliveriesFetch()
      const copy = LOCALE_COPY.ar

      renderDirected(
        <CompanyContextProvider value={companyFor('ar')}>
          <DeliveriesPage />
        </CompanyContextProvider>,
        'ar',
      )

      expect(await screen.findByText(copy.areaSalmiya)).toBeInTheDocument()
      expect(await screen.findByRole('button', { name: copy.filter })).toBeInTheDocument()

      act(() => viewport.setWidth(820))
      await waitFor(() => expect(screen.queryByRole('button', { name: copy.filter })).toBeNull())
      expect(screen.getByRole('combobox', { name: copy.allStatuses })).toBeInTheDocument()
      expect(screen.getByText(copy.feeText)).toBeInTheDocument()

      act(() => viewport.setWidth(390))
      expect(await screen.findByRole('button', { name: copy.filter })).toBeInTheDocument()
      expect(screen.getByText(copy.totalText)).toBeInTheDocument()
    })
  })

  describe('DeliveryQuote, DeliveryExceptionDialog and OrderSettleDialog refusal flows (ar/en)', () => {
    it.each(['ar', 'en'] as const)(
      'selects a governed area by keyboard, shows Latin-digit amounts and confirms in %s',
      async (locale) => {
        const user = userEvent.setup()
        const copy = LOCALE_COPY[locale]
        const hawallyQuote = makeQuote({
          areaId: AREA_HAWALLY.id,
          areaNameAr: 'حولي',
          areaNameEn: 'Hawally',
          baseFee: '1.250',
          ordinaryFee: '1.250',
          deliveryFee: '1.250',
          amountDue: '7.250',
          quoteFingerprint: 'b'.repeat(64),
        })
        global.fetch = jest.fn(async (input: RequestInfo | URL) => {
          const url = String(input)
          if (url === '/api/role-permissions/effective') {
            return jsonResponse(EFFECTIVE_PERMISSIONS)
          }
          if (url.includes('/delivery-areas')) {
            return jsonResponse({
              branchId: 'branch-1',
              currency: 'KWD',
              timeZone: 'Asia/Kuwait',
              policyMode: 'governed',
              policyRevision: 3,
              areas: [AREA_SALMIYA, AREA_HAWALLY],
            })
          }
          if (url.includes('/delivery-quote')) {
            return jsonResponse(hawallyQuote)
          }
          throw new Error('Unexpected fetch: ' + url)
        }) as unknown as typeof fetch

        const onConfirmDelivery = jest.fn(async () => ({ id: 'order-1' }))
        const { container } = renderDirected(
          <QuoteHarness
            orderId="order-1"
            order={{
              id: 'order-1',
              updatedAt: '2026-12-20T12:00:00.000Z',
              deliveryPolicyState: 'draft',
              deliveryTerms: null,
            }}
            initial={{
              deliveryAddress: 'Block 2, Street 4',
              deliveryPhone: '00123456',
              deliveryFee: '',
              deliveryAreaId: null,
              deliveryAreaName: '',
            }}
            onConfirmDelivery={onConfirmDelivery}
          />,
          locale,
        )

        const areaTrigger = await screen.findByRole('combobox', { name: copy.deliveryArea })
        await waitFor(() =>
          expect(
            (global.fetch as jest.Mock).mock.calls.some(([url]) =>
              String(url).includes('/delivery-areas'),
            ),
          ).toBe(true),
        )
        act(() => areaTrigger.focus())
        await user.keyboard('{ArrowDown}')
        const listbox = await screen.findByRole('listbox')
        await within(listbox).findByRole('option', { name: copy.areaHawally })
        await waitFor(() => expect(listbox).toContainElement(document.activeElement as HTMLElement))
        await user.keyboard('{End}{Enter}')
        await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
        expect(areaTrigger).toHaveAttribute('aria-expanded', 'false')

        expect(await screen.findByTestId('delivery-quote-estimated-fee')).toHaveTextContent(
          copy.hawallyFeeText,
        )
        expect(screen.getByTestId('delivery-quote-estimated-total')).toHaveTextContent(
          copy.hawallyTotalText,
        )
        expect(container.textContent).not.toMatch(NON_LATIN_DIGITS)

        const confirm = screen.getByRole('button', { name: copy.confirmDelivery })
        await waitFor(() => expect(confirm).toBeEnabled())
        await user.click(confirm)
        await waitFor(() =>
          expect(onConfirmDelivery).toHaveBeenCalledWith(
            expect.objectContaining({
              destination: expect.objectContaining({ areaId: AREA_HAWALLY.id }),
              quotationFingerprint: hawallyQuote.quoteFingerprint,
              reviewedDeliveryFee: '1.250',
            }),
          ),
        )
        expect(screen.queryByRole('listbox')).toBeNull()
        expect(areaTrigger).toHaveAttribute('aria-expanded', 'false')
        expect(areaTrigger).toHaveTextContent(copy.areaHawally)
        expect(areaTrigger).not.toHaveTextContent(copy.areaSalmiya)
      },
    )

    it.each(['ar', 'en'] as const)(
      'keeps manual-fee validation localized without sending invalid quote requests in %s',
      async (locale) => {
        const copy = LOCALE_COPY[locale]
        const quoteCalls: string[] = []
        global.fetch = jest.fn(async (input: RequestInfo | URL) => {
          const url = String(input)
          if (url === '/api/role-permissions/effective') {
            return jsonResponse(EFFECTIVE_PERMISSIONS)
          }
          if (url.includes('/delivery-areas')) {
            return jsonResponse({
              branchId: 'branch-1',
              currency: 'KWD',
              timeZone: 'Asia/Kuwait',
              policyMode: 'manual',
              policyRevision: null,
              areas: [],
            })
          }
          if (url.includes('/delivery-quote')) {
            quoteCalls.push(url)
            return jsonResponse(makeQuote({ policyMode: 'manual' }))
          }
          throw new Error('Unexpected fetch: ' + url)
        }) as unknown as typeof fetch

        renderDirected(
          <QuoteHarness
            branchId="branch-1"
            quoteItems={[{ itemId: 'item-1', quantity: 1 }]}
            initial={{
              deliveryAddress: 'Block 2',
              deliveryPhone: '00123456',
              deliveryFee: 'abc',
              deliveryAreaId: null,
              deliveryAreaName: '',
            }}
          />,
          locale,
        )

        expect(await screen.findByText(copy.invalidFee)).toBeInTheDocument()
        expect(screen.queryByRole('combobox', { name: copy.deliveryArea })).toBeNull()
        expect(screen.getByLabelText(copy.manualFeeLabel)).toHaveAttribute('aria-invalid', 'true')
        expect(quoteCalls).toHaveLength(0)
      },
    )

    it.each(['ar', 'en'] as const)(
      'handles minimum-waiver dialog keyboard toggling, Escape focus return and Latin-digit amounts in %s',
      async (locale) => {
        const user = userEvent.setup()
        const copy = LOCALE_COPY[locale]
        global.fetch = jest.fn(async (input: RequestInfo | URL) => {
          if (String(input) === '/api/role-permissions/effective') {
            return jsonResponse(EFFECTIVE_PERMISSIONS)
          }
          throw new Error('Unexpected fetch: ' + String(input))
        }) as unknown as typeof fetch

        const onConfirm = jest.fn()
        const quote = makeQuote({
          outcome: 'REJECTED',
          code: 'DELIVERY_MINIMUM_NOT_MET',
          eligibleAmount: '2.500',
          minimum: '3.000',
          shortfall: '0.500',
          deliveryFee: null,
          amountDue: null,
          exceptionReview: { required: ['MINIMUM_NOT_MET'], totalBeforeDelivery: '2.500' },
        })

        renderDirected(<DeliveryExceptionDialog quote={quote} onConfirm={onConfirm} />, locale)

        const trigger = await screen.findByRole('button', { name: copy.reviewException })
        await user.click(trigger)
        const dialog = await screen.findByRole('dialog', { name: copy.exceptionTitle })
        for (const amount of [
          copy.minFeeText,
          copy.minTargetText,
          copy.minShortfallText,
          copy.feeText,
        ]) {
          expect(dialog).toHaveTextContent(amount)
        }
        expect(dialog.textContent).not.toMatch(NON_LATIN_DIGITS)

        await user.keyboard('{Escape}')
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        expect(trigger).toHaveFocus()

        await user.click(trigger)
        const reopened = await screen.findByRole('dialog', { name: copy.exceptionTitle })
        const waiver = within(reopened).getByRole('checkbox', { name: copy.waiveMin })
        waiver.focus()
        await user.keyboard('[Space]')
        expect(waiver).toBeChecked()
        expect(reopened).toHaveTextContent(locale === 'ar' ? 'د.ك 3.250' : 'KWD 3.250')

        const reason = within(reopened).getByLabelText(copy.exceptionReason)
        await user.type(reason, '   ')
        const confirm = within(reopened).getByRole('button', { name: copy.confirmException })
        expect(confirm).toBeDisabled()

        await user.type(reason, 'Approved waiver')
        expect(confirm).toBeEnabled()
        await user.click(confirm)
        expect(onConfirm).toHaveBeenCalledWith(
          { types: ['MINIMUM_NOT_MET'], reason: 'Approved waiver' },
          '0.750',
        )
      },
    )

    it.each(['ar', 'en'] as const)(
      'shows translated cutoff and minimum refusals inside OrderSettleDialog and supports keyboard recovery in %s',
      async (locale) => {
        const user = userEvent.setup()
        const copy = LOCALE_COPY[locale]
        const onOpenChange = jest.fn()
        const onRetry = jest.fn()
        const onEdit = jest.fn()
        const cutoffRefusal: DeliveryRefusalPayload = {
          code: 'DELIVERY_PREP_CUTOFF',
          cutoffLocal: '22:30',
          closingLocal: '23:00',
          nextOpening: {
            localDate: '2026-12-21',
            openLocal: '10:00',
            closeLocal: '23:00',
          },
          currency: 'KWD',
        }

        const { rerender } = renderDirected(
          <OrderSettleDialog
            open
            onOpenChange={onOpenChange}
            total="6.750"
            currency="KWD"
            processing={false}
            onConfirm={jest.fn()}
            refusal={cutoffRefusal}
            onRetry={onRetry}
            onEdit={onEdit}
          />,
          locale,
        )

        const dialog = await screen.findByRole('dialog', { name: copy.settleTitle })
        expect(dialog).toHaveTextContent(copy.cutoffMessage)
        expect(dialog).toHaveTextContent('22:30')
        expect(dialog).toHaveTextContent('23:00')
        expect(dialog).toHaveTextContent('2026-12-21 10:00 - 23:00')
        expect(dialog).toHaveTextContent('6.750')
        expect(dialog.textContent).not.toMatch(NON_LATIN_DIGITS)
        expect(within(dialog).getByRole('button', { name: copy.confirmPayment })).toBeDisabled()

        const retry = within(dialog).getByRole('button', { name: copy.retry })
        retry.focus()
        await user.keyboard('{Enter}')
        expect(onRetry).toHaveBeenCalledTimes(1)

        const edit = within(dialog).getByRole('button', { name: copy.edit })
        edit.focus()
        await user.keyboard('{Enter}')
        expect(onEdit).toHaveBeenCalledTimes(1)

        rerender(
          <OrderSettleDialog
            open
            onOpenChange={onOpenChange}
            total="6.750"
            currency="KWD"
            processing={false}
            onConfirm={jest.fn()}
            refusal={{
              code: 'DELIVERY_MINIMUM_NOT_MET',
              eligibleAmount: '2.500',
              minimum: '3.000',
              shortfall: '0.500',
              currency: 'KWD',
            }}
            onRetry={onRetry}
            onEdit={onEdit}
          />,
        )

        const alert = within(dialog).getByTestId('delivery-refusal')
        expect(alert).toHaveTextContent(copy.minMessage)
        expect(alert).toHaveTextContent(copy.eligibleLabel)
        expect(alert).toHaveTextContent(copy.minimumLabel)
        expect(alert).toHaveTextContent(copy.shortfallLabel)
        expect(alert).toHaveTextContent(copy.minFeeText)
        expect(alert).toHaveTextContent(copy.minTargetText)
        expect(alert).toHaveTextContent(copy.minShortfallText)
        expect(alert.textContent).not.toMatch(NON_LATIN_DIGITS)

        await user.click(within(dialog).getByRole('button', { name: copy.cancel }))
        expect(onOpenChange).toHaveBeenCalledWith(false)
      },
    )
  })
})

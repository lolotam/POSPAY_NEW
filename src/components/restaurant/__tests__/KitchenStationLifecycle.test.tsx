import { createAgent } from '@ui-sdk/react/agent'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import KitchenDisplayPage from '@/app/c/[slug]/restaurant/kitchen/page'
import { stationStorageKey } from '@/components/restaurant/KitchenStationSelector'
import { KitchenStationSettings } from '@/components/restaurant/KitchenStationSettings'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import { renderWithIntl } from '@/test-utils/intl'

const agent = createAgent()

let mockConfigure = true
jest.mock('@/hooks/useKitchenStationPermissions', () => ({
  useKitchenStationPermissions: () => ({ configure: mockConfigure, pending: false }),
}))

let mockSession: {
  user: {
    id: string
    role: string
    tenantId: string
  }
} = {
  user: { id: 'user-1', role: 'chef', tenantId: 'tenant-1' },
}

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: mockSession,
    status: 'authenticated',
  }),
  signOut: jest.fn(),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

const BRANCH_A_ID = '10000000-0000-4000-8000-000000000001'
const GENERAL_ID = '20000000-0000-4000-8000-000000000000'
const GRILL_ID = '20000000-0000-4000-8000-000000000001'
const DRINKS_ID = '20000000-0000-4000-8000-000000000002'
const ORDER_1_ID = '30000000-0000-4000-8000-000000000001'
const PORTION_GRILL_ID = '40000000-0000-4000-8000-000000000001'
const ITEM_GRILL_ID = '50000000-0000-4000-8000-000000000001'
const FIXED_NOW_ISO = '2026-12-25T10:05:00.000Z'

const BRANCH_A = {
  id: BRANCH_A_ID,
  name: 'Main Branch',
  nameAr: 'الفرع الرئيسي',
  outputMode: { kitchen: 'kds' as const, receipt: 'browser' as const },
}

const ACTIVE_STATIONS = [
  { id: GRILL_ID, name: 'Grill', nameAr: 'مشويات' },
  { id: DRINKS_ID, name: 'Drinks', nameAr: 'مشروبات' },
]

function makeConfig(overrides: Record<string, unknown> = {}) {
  return {
    branchId: BRANCH_A_ID,
    enabled: true,
    revision: 3,
    generalId: GENERAL_ID,
    legacyActive: 0,
    page: 0,
    more: false,
    stations: [
      {
        id: GENERAL_ID,
        name: 'General',
        nameAr: 'عام',
        isGeneral: true,
        isActive: true,
        impact: 0,
        active: 0,
        notices: 0,
        deliveries: 0,
      },
      {
        id: GRILL_ID,
        name: 'Grill',
        nameAr: 'مشويات',
        isGeneral: false,
        isActive: true,
        impact: 4,
        active: 0,
        notices: 0,
        deliveries: 0,
      },
    ],
    assignments: [],
    catalogue: [],
    ...overrides,
  }
}

function makeOrder(overrides: Record<string, unknown> = {}) {
  return {
    branchId: BRANCH_A_ID,
    id: ORDER_1_ID,
    active: true,
    status: 'pending',
    createdAt: '2026-12-25T10:00:00.000Z',
    updatedAt: '2026-12-25T10:00:00.000Z',
    restaurantOrderId: 'rest-order-1',
    orderNo: 'RO-001001',
    batchNo: 1,
    paid: false,
    orderType: 'dine_in',
    tableName: 'Table 4',
    tableArea: 'Hall',
    routingVersion: 1,
    portions: [
      {
        id: PORTION_GRILL_ID,
        stationId: GRILL_ID,
        stationName: 'Grill',
        stationNameAr: 'مشويات',
        leftScreenAt: null,
      },
    ],
    items: [
      {
        id: ITEM_GRILL_ID,
        status: 'pending',
        restaurantOrderItemId: 'roi-1',
        itemName: 'Grilled Kofta',
        quantity: 1,
        modifiers: [],
        notes: null,
        stationPortionId: PORTION_GRILL_ID,
      },
    ],
    totalItems: 1,
    pendingItems: 1,
    preparingItems: 0,
    readyItems: 0,
    servedItems: 0,
    ...overrides,
  }
}

function jsonResponse(
  body: unknown,
  init: { ok?: boolean; status?: number; headers?: Record<string, string> } = {},
) {
  const status = init.status ?? (init.ok === false ? 500 : 200)
  return {
    ok: init.ok ?? (status >= 200 && status < 300),
    status,
    headers: new Headers(init.headers),
    json: async () => body,
  }
}

function kitchenHeaders(scope = 'scope-a') {
  return {
    'X-Server-Time': FIXED_NOW_ISO,
    'X-Kitchen-Scope': scope,
  }
}

const originalFetch = global.fetch

beforeAll(() => {
  HTMLElement.prototype.showPopover = function () {}
  HTMLElement.prototype.hidePopover = function () {}
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  Element.prototype.getClientRects = () => [] as unknown as DOMRectList
  document.elementFromPoint = () => null
  document.elementsFromPoint = () => []
  globalThis.ResizeObserver ??= class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

beforeEach(() => {
  mockConfigure = true
  mockSession = { user: { id: 'user-1', role: 'chef', tenantId: 'tenant-1' } }
  window.localStorage.clear()
  __resetSharedReadsForTests()
})

afterEach(() => {
  cleanup()
  global.fetch = originalFetch
  window.localStorage.clear()
  __resetSharedReadsForTests()
  jest.restoreAllMocks()
})

function setupBoardFetch(
  handler?: (url: string, init?: RequestInit) => ReturnType<typeof jsonResponse> | undefined,
) {
  const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const custom = handler ? handler(url, init) : undefined
    if (custom) return custom
    if (url === '/api/role-permissions/effective') {
      return jsonResponse({ permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true } })
    }
    if (url === '/api/kitchen-orders?view=outputs') {
      return jsonResponse({ branches: [BRANCH_A] })
    }
    if (url.startsWith('/api/kitchen-orders/stations?')) {
      return jsonResponse({ enabled: true, revision: 1, stations: ACTIVE_STATIONS })
    }
    if (url.startsWith('/api/kitchen-orders/retractions')) {
      return jsonResponse([], { headers: { 'X-Kitchen-Scope': 'scope-grill' } })
    }
    if (url.includes('departedSince=') || url.includes('updatedSince=')) {
      return jsonResponse({ data: [], hasMore: false }, { headers: kitchenHeaders('scope-grill') })
    }
    if (url.includes('activeOnly=true')) {
      return jsonResponse([makeOrder()], { headers: kitchenHeaders('scope-grill') })
    }
    return jsonResponse({})
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

describe('KitchenStationSettings lifecycle confirmations & blockers (T071)', () => {
  it.each([
    {
      locale: 'en' as const,
      dir: 'ltr',
      deactivate: 'Deactivate',
      title: 'Confirm station deactivation',
      description:
        'Deactivate Grill (revision 3)? 4 assignments will fall back to an active category destination or General for future orders. Existing submitted work keeps its original station.',
      cancel: 'Cancel',
      apply: 'Deactivate station',
    },
    {
      locale: 'ar' as const,
      dir: 'rtl',
      deactivate: 'تعطيل',
      title: 'تأكيد تعطيل المحطة',
      description:
        'هل تريد تعطيل المحطة مشويات (المراجعة 3)؟ ستتحوّل التعيينات المتأثرة (4) للطلبات القادمة إلى وجهة الفئة النشطة أو المحطة العامة، بينما يحتفظ العمل المرسل سابقاً بمحطته الأصلية.',
      cancel: 'إلغاء',
      apply: 'تعطيل المحطة',
    },
  ])('requires revision-aware AlertDialog confirmation before deactivating a station in $locale', async (copy) => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') return jsonResponse(makeConfig({ revision: 4 }))
      return jsonResponse(makeConfig())
    })
    global.fetch = fetchMock as unknown as typeof fetch

    const user = userEvent.setup()
    renderWithIntl(
      <div dir={copy.dir}>
        <KitchenStationSettings branchId={BRANCH_A_ID} />
      </div>,
      { locale: copy.locale },
    )

    const deactivateBtn = await screen.findByRole('button', { name: copy.deactivate })
    expect(deactivateBtn).toHaveClass('min-h-[44px]', 'min-w-[44px]')

    await user.click(deactivateBtn)
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveAttribute('dir', copy.dir)
    expect(within(dialog).getByText(copy.title)).toBeVisible()
    expect(within(dialog).getByText(copy.description)).toBeVisible()

    const cancelBtn = within(dialog).getByRole('button', { name: copy.cancel })
    const confirmBtn = within(dialog).getByRole('button', { name: copy.apply })
    expect(cancelBtn).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    expect(confirmBtn).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    expect(confirmBtn).toHaveAttribute('data-agent-confirm', copy.apply)

    const liveLabels = agent
      .snapshot()
      .filter((entry) => !entry.offPage && String(entry.component) !== 'more')
      .map((entry) => entry.label)
    expect(liveLabels).toEqual(expect.arrayContaining([copy.deactivate, copy.title]))

    // Cancel sends zero PUT requests.
    await user.click(cancelBtn)
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0)

    // Confirm sends exact revision-aware deactivate payload.
    await user.click(deactivateBtn)
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: copy.apply }))
    await waitFor(() => {
      const puts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
      expect(puts).toHaveLength(1)
      expect(JSON.parse(String(puts[0][1]!.body))).toEqual({
        expectedRevision: 3,
        stations: [{ op: 'deactivate', id: GRILL_ID }],
      })
    })
  })

  it.each([
    {
      locale: 'en' as const,
      dir: 'ltr',
      disable: 'Disable station routing',
      title: 'Confirm disabling station routing',
      description:
        'Disable station routing for this branch (revision 3)? Future orders will use the single kitchen, while historical station records remain accessible.',
      cancel: 'Cancel',
      apply: 'Disable routing',
    },
    {
      locale: 'ar' as const,
      dir: 'rtl',
      disable: 'إيقاف التوجيه إلى المحطات',
      title: 'تأكيد إيقاف التوجيه إلى المحطات',
      description:
        'هل تريد إيقاف التوجيه إلى المحطات لهذا الفرع (المراجعة 3)؟ ستستخدم الطلبات القادمة المطبخ الموحّد مع بقاء السجلات التاريخية للمحطات متاحة.',
      cancel: 'إلغاء',
      apply: 'إيقاف التوجيه',
    },
  ])('requires revision-aware AlertDialog confirmation before disabling routing in $locale', async (copy) => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') return jsonResponse(makeConfig({ enabled: false, revision: 4 }))
      return jsonResponse(makeConfig())
    })
    global.fetch = fetchMock as unknown as typeof fetch

    const user = userEvent.setup()
    renderWithIntl(
      <div dir={copy.dir}>
        <KitchenStationSettings branchId={BRANCH_A_ID} />
      </div>,
      { locale: copy.locale },
    )

    const disableBtn = await screen.findByRole('button', { name: copy.disable })
    expect(disableBtn).toHaveClass('min-h-[44px]', 'min-w-[44px]')

    await user.click(disableBtn)
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveAttribute('dir', copy.dir)
    expect(within(dialog).getByText(copy.title)).toBeVisible()
    expect(within(dialog).getByText(copy.description)).toBeVisible()

    const confirmBtn = within(dialog).getByRole('button', { name: copy.apply })
    expect(confirmBtn).toHaveAttribute('data-agent-confirm', copy.apply)

    await user.click(within(dialog).getByRole('button', { name: copy.cancel }))
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0)

    await user.click(disableBtn)
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: copy.apply }))
    await waitFor(() => {
      const puts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
      expect(puts).toHaveLength(1)
      expect(JSON.parse(String(puts[0][1]!.body))).toEqual({
        expectedRevision: 3,
        enabled: false,
      })
    })
  })

  it.each([
    {
      locale: 'en' as const,
      dir: 'ltr',
      deactivate: 'Deactivate',
      applyDeactivate: 'Deactivate station',
      busyAlert: 'Finish preparation, notices and deliveries before disabling.',
      blockingHeading: 'Resolve blocking work before continuing',
      stationName: 'Grill',
      countsText: 'Active portions 1 · Open notices 2 · Unresolved deliveries 3',
      legacyText:
        'Legacy single-kitchen batches still active · 2. They remain visible under General without creating new tickets.',
      enable: 'Enable station routing',
      activationDisabled:
        'Station routing cannot be enabled yet. You can prepare stations and assignments now; orders continue using the single kitchen.',
    },
    {
      locale: 'ar' as const,
      dir: 'rtl',
      deactivate: 'تعطيل',
      applyDeactivate: 'تعطيل المحطة',
      busyAlert: 'أكمل التحضير والإشعارات وعمليات التسليم قبل التعطيل.',
      blockingHeading: 'أنهِ العمل المعلّق قبل المتابعة',
      stationName: 'مشويات',
      countsText: 'طلبات قيد التحضير 1 · إشعارات مفتوحة 2 · عمليات تسليم معلّقة 3',
      legacyText:
        'توجد دفعات قديمة نشطة من المطبخ الموحّد · 2. تبقى ظاهرة ضمن المحطة العامة دون إنشاء تذاكر جديدة.',
      enable: 'تفعيل التوجيه إلى المحطات',
      activationDisabled:
        'لا يمكن تفعيل التوجيه إلى المحطات حاليًا. يمكنك تجهيز المحطات والتعيينات الآن، وستستمر الطلبات عبر المطبخ الموحّد.',
    },
  ])('renders structured 409 KITCHEN_STATION_BUSY blocking region, legacyActive notice, and GUARD_034 disabled Enable in $locale', async (copy) => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        return jsonResponse(
          {
            code: 'KITCHEN_STATION_BUSY',
            revision: 3,
            blocking: [
              {
                stationId: GRILL_ID,
                name: 'Grill',
                nameAr: 'مشويات',
                active: 1,
                notices: 2,
                deliveries: 3,
              },
            ],
          },
          { ok: false, status: 409 },
        )
      }
      return jsonResponse(makeConfig({ legacyActive: 2 }))
    })
    global.fetch = fetchMock as unknown as typeof fetch

    const user = userEvent.setup()
    const view = renderWithIntl(
      <div dir={copy.dir}>
        <KitchenStationSettings branchId={BRANCH_A_ID} />
      </div>,
      { locale: copy.locale },
    )

    expect(await screen.findByText(copy.legacyText)).toHaveAttribute('role', 'status')

    await user.click(screen.getByRole('button', { name: copy.deactivate }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: copy.applyDeactivate }))

    expect(await screen.findByRole('alert')).toHaveTextContent(copy.busyAlert)
    const region = await screen.findByRole('region', { name: copy.blockingHeading })
    expect(within(region).getByText(copy.stationName, { selector: 'bdi' })).toBeVisible()
    expect(within(region).getByText(copy.countsText)).toBeVisible()

    // GUARD_034: when enabled is false, Enable stays disabled with status explanation.
    view.unmount()
    const disabledFetch = jest.fn(async () =>
      jsonResponse(makeConfig({ enabled: false, revision: 0, generalId: null, stations: [], legacyActive: 0 })),
    )
    global.fetch = disabledFetch as unknown as typeof fetch
    renderWithIntl(
      <div dir={copy.dir}>
        <KitchenStationSettings branchId={BRANCH_A_ID} />
      </div>,
      { locale: copy.locale },
    )
    const enableBtn = await screen.findByRole('button', { name: copy.enable })
    expect(enableBtn).toBeDisabled()
    expect(enableBtn).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    expect(screen.getByRole('status')).toHaveTextContent(copy.activationDisabled)
  })
})

describe('KitchenDisplayPage station rename & deactivation continuity (T071)', () => {
  it.each([
    {
      locale: 'en' as const,
      dir: 'ltr',
      selectorLabel: 'Kitchen station selector',
      oldName: 'Grill',
      newName: 'Hot Kitchen',
    },
    {
      locale: 'ar' as const,
      dir: 'rtl',
      selectorLabel: 'اختيار محطة المطبخ',
      oldName: 'مشويات',
      newName: 'المطبخ الساخن',
    },
  ])('preserves submitted ticket station badge while updating selector name on rename refresh in $locale (AC-063)', async (copy) => {
    let stationList = ACTIVE_STATIONS
    let stationRev = 1
    const fetchMock = setupBoardFetch((url) => {
      if (url.startsWith('/api/kitchen-orders/stations?')) {
        return jsonResponse({ enabled: true, revision: stationRev, stations: stationList })
      }
      return undefined
    })

    const user = userEvent.setup()
    renderWithIntl(
      <div dir={copy.dir}>
        <KitchenDisplayPage />
      </div>,
      { locale: copy.locale },
    )

    const selectorGroup = await screen.findByRole('group', { name: copy.selectorLabel })
    await user.click(within(selectorGroup).getByRole('button', { name: copy.oldName }))

    const card = (await screen.findByText('RO-001001')).closest('[data-batch-id]') as HTMLElement
    expect(within(card).getByText(copy.oldName, { selector: 'bdi' })).toBeVisible()
    const activeReadsBefore = fetchMock.mock.calls.filter(([url]) => String(url).includes('activeOnly=true')).length

    stationRev = 2
    stationList = [
      { id: GRILL_ID, name: 'Hot Kitchen', nameAr: 'المطبخ الساخن' },
      { id: DRINKS_ID, name: 'Drinks', nameAr: 'مشروبات' },
    ]
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })

    const updatedGroup = await screen.findByRole('group', { name: copy.selectorLabel })
    const renamedBtn = await within(updatedGroup).findByRole('button', { name: copy.newName })
    expect(renamedBtn).toHaveAttribute('aria-pressed', 'true')
    expect(renamedBtn).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    expect(within(renamedBtn).getByText(copy.newName, { selector: 'bdi' })).toBeVisible()

    // Submitted ticket stays visible with original submitted label and no board reset.
    const sameCard = screen.getByText('RO-001001').closest('[data-batch-id]') as HTMLElement
    expect(within(sameCard).getByText(copy.oldName, { selector: 'bdi' })).toBeVisible()
    const activeReadsAfter = fetchMock.mock.calls.filter(([url]) => String(url).includes('activeOnly=true')).length
    expect(activeReadsAfter).toBe(activeReadsBefore)
  })

  it.each([
    {
      locale: 'en' as const,
      dir: 'ltr',
      grill: 'Grill',
      drinks: 'Drinks',
      allStations: 'All stations',
      general: 'General',
      unavailableAlert: 'The selected station is no longer available. Choose an active station or All stations.',
    },
    {
      locale: 'ar' as const,
      dir: 'rtl',
      grill: 'مشويات',
      drinks: 'مشروبات',
      allStations: 'جميع المحطات',
      general: 'عام',
      unavailableAlert: 'المحطة المختارة لم تعد متاحة. اختر محطة نشطة أو جميع المحطات.',
    },
  ])('clears localStorage and board without silently switching when selected station is deactivated elsewhere in $locale (AC-064)', async (copy) => {
    const key = stationStorageKey('tenant-1', 'user-1', BRANCH_A_ID)
    let stationList = ACTIVE_STATIONS
    let stationRev = 1
    setupBoardFetch((url) => {
      if (url.startsWith('/api/kitchen-orders/stations?')) {
        return jsonResponse({ enabled: true, revision: stationRev, stations: stationList })
      }
      return undefined
    })

    const user = userEvent.setup()
    renderWithIntl(
      <div dir={copy.dir}>
        <KitchenDisplayPage />
      </div>,
      { locale: copy.locale },
    )

    await user.click(await screen.findByRole('button', { name: copy.grill }))
    expect(await screen.findByText('RO-001001')).toBeVisible()
    expect(window.localStorage.getItem(key)).toBe(JSON.stringify({ mode: 'station', stationId: GRILL_ID }))

    stationRev = 2
    stationList = [{ id: DRINKS_ID, name: 'Drinks', nameAr: 'مشروبات' }]
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })

    expect(await screen.findByRole('alert')).toHaveTextContent(copy.unavailableAlert)
    expect(window.localStorage.getItem(key)).toBeNull()
    expect(screen.queryByText('RO-001001')).toBeNull()
    expect(screen.getByRole('button', { name: copy.drinks })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: copy.allStations })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('button', { name: copy.general })).toBeNull()
  })
})

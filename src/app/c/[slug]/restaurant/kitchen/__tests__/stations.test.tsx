import { createAgent } from '@ui-sdk/react/agent'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import KitchenDisplayPage from '@/app/c/[slug]/restaurant/kitchen/page'
import { stationStorageKey } from '@/components/restaurant/KitchenStationSelector'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import { renderWithIntl } from '@/test-utils/intl'

const agent = createAgent()

let mockSession: {
  user: {
    id: string
    role: string
    tenantId: string
    customRoleId?: string
    accountId?: string
    sessionVersion?: number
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

let mockCreated: ((event: { id: string }) => void | Promise<void>) | undefined
let mockRefresh: (() => Promise<void>) | undefined

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (
    refresh: () => Promise<void>,
    options?: { onKitchenCreation?: (event: { id: string }) => void | Promise<void> },
  ) => {
    if (options?.onKitchenCreation) {
      mockCreated = options.onKitchenCreation
      mockRefresh = refresh
    }
    return { refresh: jest.fn(), isRealtime: false, isConnected: false }
  },
}))

const BRANCH_A_ID = '10000000-0000-4000-8000-000000000001'
const BRANCH_B_ID = '10000000-0000-4000-8000-000000000002'
const GRILL_ID = '20000000-0000-4000-8000-000000000001'
const DRINKS_ID = '20000000-0000-4000-8000-000000000002'
const ORDER_1_ID = '30000000-0000-4000-8000-000000000001'
const ORDER_2_ID = '30000000-0000-4000-8000-000000000002'
const ORDER_LEGACY_ID = '30000000-0000-4000-8000-000000000004'
const PORTION_GRILL_ID = '40000000-0000-4000-8000-000000000001'
const PORTION_DRINKS_ID = '40000000-0000-4000-8000-000000000002'
const ITEM_GRILL_ID = '50000000-0000-4000-8000-000000000001'
const ITEM_DRINKS_ID = '50000000-0000-4000-8000-000000000002'
const ITEM_LEGACY_ID = '50000000-0000-4000-8000-000000000003'

const FIXED_NOW_ISO = '2026-12-25T10:05:00.000Z'

const ACTIVE_STATIONS = [
  { id: GRILL_ID, name: 'Grill', nameAr: 'مشويات' },
  { id: DRINKS_ID, name: 'Drinks', nameAr: 'مشروبات' },
]

const BRANCH_A = {
  id: BRANCH_A_ID,
  name: 'Main Branch',
  nameAr: 'الفرع الرئيسي',
  outputMode: { kitchen: 'kds' as const, receipt: 'browser' as const },
}

const BRANCH_B = {
  id: BRANCH_B_ID,
  name: 'Airport Branch',
  nameAr: 'فرع المطار',
  outputMode: { kitchen: 'kds' as const, receipt: 'browser' as const },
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
      { id: PORTION_GRILL_ID, stationId: GRILL_ID, stationName: 'Grill', stationNameAr: 'مشويات', leftScreenAt: null },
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

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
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
  window.localStorage.clear()
  __resetSharedReadsForTests()
  mockSession = { user: { id: 'user-1', role: 'chef', tenantId: 'tenant-1' } }
  mockCreated = undefined
  mockRefresh = undefined
})

afterEach(() => {
  cleanup()
  global.fetch = originalFetch
  window.localStorage.clear()
  __resetSharedReadsForTests()
  jest.restoreAllMocks()
})

function setupDefaultFetch(
  handler?: (url: string, init?: RequestInit) => Promise<ReturnType<typeof jsonResponse>> | ReturnType<typeof jsonResponse> | undefined,
  options?: {
    permissions?: Record<string, boolean>
    branches?: (typeof BRANCH_A)[]
    stations?: typeof ACTIVE_STATIONS
    orders?: ReturnType<typeof makeOrder>[]
    scope?: string
  },
) {
  const permissions = options?.permissions ?? {
    takeRestaurantOrders: true,
    manageRestaurantOrders: true,
  }
  const branches = options?.branches ?? [BRANCH_A]
  const stations = options?.stations ?? ACTIVE_STATIONS
  const orders = options?.orders ?? [makeOrder()]
  const scope = options?.scope ?? 'scope-a'

  const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const custom = handler ? await handler(url, init) : undefined
    if (custom) return custom
    if (url === '/api/role-permissions/effective') {
      return jsonResponse({ permissions })
    }
    if (url === '/api/kitchen-orders?view=outputs') {
      return jsonResponse({ branches })
    }
    if (url.startsWith('/api/kitchen-orders/stations?')) {
      return jsonResponse({ enabled: true, revision: 1, stations })
    }
    if (url.startsWith('/api/kitchen-orders/retractions')) {
      return jsonResponse([], { headers: { 'X-Kitchen-Scope': scope } })
    }
    if (url.includes('departedSince=') || url.includes('updatedSince=')) {
      return jsonResponse({ data: [], hasMore: false }, { headers: kitchenHeaders(scope) })
    }
    if (url.includes('activeOnly=true')) {
      return jsonResponse(orders, { headers: kitchenHeaders(scope) })
    }
    return jsonResponse({})
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

describe('KDS stations selector & scoped board (T045)', () => {
  it.each([
    {
      locale: 'en' as const,
      dir: 'ltr',
      selectorLabel: 'Kitchen station selector',
      grill: 'Grill',
      drinks: 'Drinks',
      all: 'All stations',
      choosePrompt: 'Select a kitchen station or All stations to view active work.',
    },
    {
      locale: 'ar' as const,
      dir: 'rtl',
      selectorLabel: 'اختيار محطة المطبخ',
      grill: 'مشويات',
      drinks: 'مشروبات',
      all: 'جميع المحطات',
      choosePrompt: 'اختر محطة مطبخ أو جميع المحطات لعرض الطلبات النشطة.',
    },
  ])('AC-025..027/AC-118/AC-119: renders bilingual station selector in $locale with 44px touch targets and agent snapshot', async (labels) => {
    setupDefaultFetch()
    renderWithIntl(
      <div dir={labels.dir}>
        <KitchenDisplayPage />
      </div>,
      { locale: labels.locale },
    )

    const group = await screen.findByRole('group', { name: labels.selectorLabel })
    const groupScope = within(group)
    const grillBtn = groupScope.getByRole('button', { name: labels.grill })
    const drinksBtn = groupScope.getByRole('button', { name: labels.drinks })
    const allBtn = groupScope.getByRole('button', { name: labels.all })

    expect(groupScope.getByText(labels.grill, { selector: 'bdi' })).toBeVisible()
    expect(groupScope.getByText(labels.drinks, { selector: 'bdi' })).toBeVisible()
    for (const btn of [grillBtn, drinksBtn, allBtn]) {
      expect(btn).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    }

    expect(screen.getByRole('status')).toHaveTextContent(labels.choosePrompt)

    const liveLabels = agent
      .snapshot()
      .filter((entry) => !entry.offPage && String(entry.component) !== 'more')
      .map((entry) => entry.label)
    expect(liveLabels).toEqual(expect.arrayContaining([labels.grill, labels.drinks, labels.all]))
  })

  it('AC-025/AC-026/AC-029..031/AC-038: scopes reads, realtime, item PUT, bulk actions, and paid bump to the dedicated station', async () => {
    let currentOrders = [makeOrder({ paid: true, orderType: 'dine_in' })]
    const createdOrder = makeOrder({
      id: ORDER_2_ID,
      orderNo: 'RO-001002',
      items: [
        {
          id: '50000000-0000-4000-8000-000000000099',
          status: 'pending',
          restaurantOrderItemId: 'roi-99',
          itemName: 'Lamb Chops',
          quantity: 1,
          modifiers: [],
          notes: null,
          stationPortionId: PORTION_GRILL_ID,
        },
      ],
    })
    const fetchMock = setupDefaultFetch((url, init) => {
      if (url.includes('activeOnly=true')) {
        return jsonResponse(currentOrders, { headers: kitchenHeaders('scope-grill') })
      }
      if (url.includes(`/api/kitchen-orders/${ORDER_1_ID}/items/${ITEM_GRILL_ID}`) && init?.method === 'PUT') {
        return jsonResponse({ item: { id: ITEM_GRILL_ID, status: 'preparing' } })
      }
      if (url === `/api/kitchen-orders/${ORDER_1_ID}` && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { action: string }
        if (body.action === 'all_ready') {
          currentOrders = [
            makeOrder({
              paid: true,
              orderType: 'dine_in',
              pendingItems: 0,
              readyItems: 1,
              items: [{ ...currentOrders[0].items[0], status: 'ready' }],
            }),
          ]
          return jsonResponse({
            id: ORDER_1_ID,
            outcome: 'complete',
            items: [{ id: ITEM_GRILL_ID, status: 'ready', quantity: 1 }],
            results: [{ itemId: ITEM_GRILL_ID, status: 'ready', quantity: 1, outcome: 'updated' }],
          })
        }
        if (body.action === 'mark_served') {
          currentOrders = [
            makeOrder({
              paid: true,
              orderType: 'dine_in',
              pendingItems: 0,
              readyItems: 0,
              servedItems: 1,
              items: [{ ...currentOrders[0].items[0], status: 'served' }],
            }),
          ]
          return jsonResponse({
            id: ORDER_1_ID,
            outcome: 'complete',
            items: [{ id: ITEM_GRILL_ID, status: 'served', quantity: 1 }],
            results: [{ itemId: ITEM_GRILL_ID, status: 'served', quantity: 1, outcome: 'updated' }],
          })
        }
        if (body.action === 'bump') {
          currentOrders = []
          return jsonResponse({ id: ORDER_1_ID, active: false, leftScreenAt: FIXED_NOW_ISO })
        }
      }
      if (url.startsWith(`/api/kitchen-orders/${ORDER_2_ID}?`)) {
        return jsonResponse(createdOrder, { headers: { 'X-Kitchen-Scope': 'scope-grill' } })
      }
      return undefined
    }, { scope: 'scope-grill' })

    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'Grill' }))
    await screen.findByText('RO-001001')

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([url]) => String(url))
      expect(urls.some((u) => u.includes('activeOnly=true') && u.includes(`branchId=${BRANCH_A_ID}`) && u.includes(`stationId=${GRILL_ID}`))).toBe(true)
      expect(urls.some((u) => u.includes('departedSince=') && u.includes(`branchId=${BRANCH_A_ID}`) && u.includes(`stationId=${GRILL_ID}`))).toBe(true)
    })

    await act(async () => {
      await mockRefresh?.()
    })
    expect(
      fetchMock.mock.calls.some(([url]) => {
        const u = String(url)
        return u.includes('updatedSince=') && u.includes(`branchId=${BRANCH_A_ID}`) && u.includes(`stationId=${GRILL_ID}`)
      }),
    ).toBe(true)

    await act(async () => {
      await mockCreated?.({ id: ORDER_2_ID })
    })
    expect(
      fetchMock.mock.calls.some(([url]) => {
        const u = String(url)
        return u.includes(`/api/kitchen-orders/${ORDER_2_ID}?`) && u.includes(`branchId=${BRANCH_A_ID}`) && u.includes(`stationId=${GRILL_ID}`)
      }),
    ).toBe(true)

    await user.click(screen.getByRole('button', { name: /Grilled Kofta/ }))
    await waitFor(() => {
      const itemCall = fetchMock.mock.calls.find(
        ([url, init]) => String(url).includes(`/items/${ITEM_GRILL_ID}`) && init?.method === 'PUT',
      )
      expect(itemCall).toBeDefined()
      expect(JSON.parse(String(itemCall![1]!.body))).toMatchObject({
        status: 'preparing',
        expectedStatus: 'pending',
        expectedRemainingQuantity: 1,
        stationId: GRILL_ID,
      })
    })

    await user.click(screen.getByRole('button', { name: 'All Ready' }))
    await waitFor(() => {
      const bulkReadyCall = fetchMock.mock.calls.find(
        ([url, init]) => String(url) === `/api/kitchen-orders/${ORDER_1_ID}` && init?.method === 'PUT' && JSON.parse(String(init.body)).action === 'all_ready',
      )
      expect(bulkReadyCall).toBeDefined()
      expect(JSON.parse(String(bulkReadyCall![1]!.body))).toEqual({ action: 'all_ready', stationId: GRILL_ID })
    })

    const markServedBtn = await screen.findByRole('button', { name: 'Mark Served' })
    await waitFor(() => expect(markServedBtn).toBeEnabled())
    await user.click(markServedBtn)
    await waitFor(() => {
      const bulkServedCall = fetchMock.mock.calls.find(
        ([url, init]) => String(url) === `/api/kitchen-orders/${ORDER_1_ID}` && init?.method === 'PUT' && JSON.parse(String(init.body)).action === 'mark_served',
      )
      expect(bulkServedCall).toBeDefined()
      expect(JSON.parse(String(bulkServedCall![1]!.body))).toEqual({ action: 'mark_served', stationId: GRILL_ID })
    })

    const bumpBtn = screen.getByRole('button', { name: 'Paid · Remove from screen' })
    await waitFor(() => expect(bumpBtn).toBeEnabled())
    await user.click(bumpBtn)
    await waitFor(() => {
      const bumpCall = fetchMock.mock.calls.find(
        ([url, init]) => String(url) === `/api/kitchen-orders/${ORDER_1_ID}` && init?.method === 'PUT' && JSON.parse(String(init.body)).action === 'bump',
      )
      expect(bumpCall).toBeDefined()
      expect(JSON.parse(String(bumpCall![1]!.body))).toEqual({ action: 'bump', stationId: GRILL_ID })
    })
  })

  it.each([
    { locale: 'en' as const, drinks: 'Drinks', empty: 'No active orders for Drinks' },
    { locale: 'ar' as const, drinks: 'مشروبات', empty: 'لا توجد طلبات نشطة لمحطة مشروبات' },
  ])('AC-026/AC-118: renders named empty state for Drinks in $locale', async ({ locale, drinks, empty }) => {
    setupDefaultFetch(undefined, { orders: [] })
    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale })
    await user.click(await screen.findByRole('button', { name: drinks }))
    expect(await screen.findByText(empty)).toBeVisible()
  })

  it('AC-037/AC-108: recovers saved station from localStorage and clears work on identity or branch switch', async () => {
    const key = stationStorageKey('tenant-1', 'user-1', BRANCH_A_ID)
    window.localStorage.setItem(key, JSON.stringify({ mode: 'station', stationId: GRILL_ID }))
    setupDefaultFetch(
      (url) => {
        if (url.includes(`branchId=${BRANCH_B_ID}`) && url.startsWith('/api/kitchen-orders/stations?')) {
          return jsonResponse({ enabled: true, revision: 1, stations: ACTIVE_STATIONS })
        }
        return undefined
      },
      { branches: [BRANCH_A, BRANCH_B] },
    )

    const user = userEvent.setup()
    const first = renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'Main Branch' }))
    expect(await screen.findByRole('button', { name: 'Grill' })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByText('RO-001001')).toBeVisible()

    // Switch branch -> drops previous cards and selection without inheriting Branch A's Grill
    await user.click(screen.getByRole('button', { name: 'Airport Branch' }))
    expect(screen.queryByText('RO-001001')).toBeNull()
    expect(await screen.findByRole('button', { name: 'Grill' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('status')).toHaveTextContent('Select a kitchen station or All stations to view active work.')
    first.unmount()

    // Remount with single branch and same identity -> recovers Grill
    setupDefaultFetch(undefined, { branches: [BRANCH_A] })
    const second = renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    expect(await screen.findByRole('button', { name: 'Grill' })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByText('RO-001001')).toBeVisible()

    // Switch userId -> remounts board and drops Grill selection & cards
    mockSession = { user: { id: 'user-2', role: 'chef', tenantId: 'tenant-1' } }
    second.rerender(<KitchenDisplayPage />)
    expect(screen.queryByText('RO-001001')).toBeNull()
    expect(await screen.findByRole('button', { name: 'Grill' })).toHaveAttribute('aria-pressed', 'false')

    // Switch tenantId -> stays isolated
    mockSession = { user: { id: 'user-1', role: 'chef', tenantId: 'tenant-2' } }
    second.rerender(<KitchenDisplayPage />)
    expect(screen.queryByText('RO-001001')).toBeNull()
    expect(await screen.findByRole('button', { name: 'Grill' })).toHaveAttribute('aria-pressed', 'false')

    // Switch role -> stays isolated (Waiter does not inherit Grill selection without own key)
    mockSession = { user: { id: 'user-1', role: 'waiter', tenantId: 'tenant-2' } }
    second.rerender(<KitchenDisplayPage />)
    expect(screen.queryByText('RO-001001')).toBeNull()
    expect(await screen.findByRole('button', { name: 'Grill' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('AC-064: clears selection and orders when stations refresh drops the selected station', async () => {
    let stationList = ACTIVE_STATIONS
    setupDefaultFetch((url) => {
      if (url.startsWith('/api/kitchen-orders/stations?')) {
        return jsonResponse({ enabled: true, revision: 2, stations: stationList })
      }
      return undefined
    })

    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'Grill' }))
    expect(await screen.findByText('RO-001001')).toBeVisible()

    stationList = [{ id: DRINKS_ID, name: 'Drinks', nameAr: 'مشروبات' }]
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })

    expect(
      await screen.findByRole('alert'),
    ).toHaveTextContent('The selected station is no longer available. Choose an active station or All stations.')
    expect(screen.queryByText('RO-001001')).toBeNull()
    expect(screen.getByRole('button', { name: 'Drinks' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'All stations' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('button', { name: 'General' })).toBeNull()
  })

  it('AC-064: clears selection and orders when a command returns 409 KITCHEN_STATION_INACTIVE', async () => {
    setupDefaultFetch((url, init) => {
      if (url === `/api/kitchen-orders/${ORDER_1_ID}` && init?.method === 'PUT') {
        return jsonResponse({ code: 'KITCHEN_STATION_INACTIVE' }, { ok: false, status: 409 })
      }
      return undefined
    })

    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'Grill' }))
    expect(await screen.findByText('RO-001001')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'All Ready' }))
    expect(
      await screen.findByRole('alert'),
    ).toHaveTextContent('The selected station is no longer available. Choose an active station or All stations.')
    expect(screen.queryByText('RO-001001')).toBeNull()
    expect(screen.getByRole('button', { name: 'All stations' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('AC-027/AC-065/AC-105: groups All-stations card, marks legacy General, and confirms bulk/bump via AlertDialog', async () => {
    const combinedOrder = makeOrder({
      id: ORDER_1_ID,
      orderNo: 'RO-002001',
      paid: true,
      orderType: 'dine_in',
      routingVersion: 1,
      portions: [
        { id: PORTION_GRILL_ID, stationId: GRILL_ID, stationName: 'Grill', stationNameAr: 'مشويات', leftScreenAt: null },
        { id: PORTION_DRINKS_ID, stationId: DRINKS_ID, stationName: 'Drinks', stationNameAr: 'مشروبات', leftScreenAt: null },
      ],
      items: [
        {
          id: ITEM_GRILL_ID,
          status: 'pending',
          restaurantOrderItemId: 'roi-1',
          itemName: 'Steak',
          quantity: 1,
          modifiers: [],
          notes: null,
          stationPortionId: PORTION_GRILL_ID,
        },
        {
          id: ITEM_DRINKS_ID,
          status: 'ready',
          restaurantOrderItemId: 'roi-2',
          itemName: 'Lemonade',
          quantity: 1,
          modifiers: [],
          notes: null,
          stationPortionId: PORTION_DRINKS_ID,
        },
      ],
      totalItems: 2,
      pendingItems: 1,
      preparingItems: 0,
      readyItems: 1,
      servedItems: 0,
    })
    const departedPortionOrder = makeOrder({
      id: ORDER_2_ID,
      orderNo: 'RO-002002',
      routingVersion: 1,
      portions: [
        { id: PORTION_GRILL_ID, stationId: GRILL_ID, stationName: 'Grill', stationNameAr: 'مشويات', leftScreenAt: null },
        { id: PORTION_DRINKS_ID, stationId: DRINKS_ID, stationName: 'Drinks', stationNameAr: 'مشروبات', leftScreenAt: FIXED_NOW_ISO },
      ],
      items: [
        {
          id: '50000000-0000-4000-8000-000000000011',
          status: 'pending',
          restaurantOrderItemId: 'roi-11',
          itemName: 'Active Burger',
          quantity: 1,
          modifiers: [],
          notes: null,
          stationPortionId: PORTION_GRILL_ID,
        },
        {
          id: '50000000-0000-4000-8000-000000000012',
          status: 'ready',
          restaurantOrderItemId: 'roi-12',
          itemName: 'Departed Tea',
          quantity: 1,
          modifiers: [],
          notes: null,
          stationPortionId: PORTION_DRINKS_ID,
        },
      ],
      totalItems: 2,
      pendingItems: 1,
      preparingItems: 0,
      readyItems: 1,
      servedItems: 0,
    })
    const legacyOrder = makeOrder({
      id: ORDER_LEGACY_ID,
      orderNo: 'RO-002003',
      routingVersion: 0,
      portions: [],
      items: [
        {
          id: ITEM_LEGACY_ID,
          status: 'pending',
          restaurantOrderItemId: 'roi-leg',
          itemName: 'Legacy Soup',
          quantity: 1,
          modifiers: [],
          notes: null,
        },
      ],
    })

    const fetchMock = setupDefaultFetch(
      (url, init) => {
        if (url === `/api/kitchen-orders/${ORDER_1_ID}` && init?.method === 'PUT') {
          const body = JSON.parse(String(init.body)) as { action: string }
          if (body.action === 'bump') {
            return jsonResponse({ id: ORDER_1_ID, active: false, leftScreenAt: FIXED_NOW_ISO })
          }
          return jsonResponse({
            id: ORDER_1_ID,
            outcome: 'complete',
            items: [
              { id: ITEM_GRILL_ID, status: body.action === 'all_ready' ? 'ready' : 'served', quantity: 1 },
              { id: ITEM_DRINKS_ID, status: body.action === 'all_ready' ? 'ready' : 'served', quantity: 1 },
            ],
            results: [
              { itemId: ITEM_GRILL_ID, status: body.action === 'all_ready' ? 'ready' : 'served', quantity: 1, outcome: 'updated' },
              { itemId: ITEM_DRINKS_ID, status: body.action === 'all_ready' ? 'ready' : 'served', quantity: 1, outcome: 'updated' },
            ],
          })
        }
        return undefined
      },
      { orders: [combinedOrder, departedPortionOrder, legacyOrder] },
    )

    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'All stations' }))

    const combinedCard = (await screen.findByText('RO-002001')).closest('[data-batch-id]') as HTMLElement
    expect(within(combinedCard).getByRole('heading', { name: 'Drinks' })).toBeVisible()
    expect(within(combinedCard).getByRole('heading', { name: 'Grill' })).toBeVisible()

    // Departed portion is non-clickable with label, active sibling stays clickable
    const departedCard = screen.getByText('RO-002002').closest('[data-batch-id]') as HTMLElement
    expect(within(departedCard).getByText('Left kitchen screen')).toBeVisible()
    expect(within(departedCard).getByText(/Departed Tea/).closest('button')).toBeNull()
    expect(within(departedCard).getByRole('button', { name: /Active Burger/ })).toBeEnabled()

    // Legacy routingVersion 0 card shows General badge
    const legacyCard = screen.getByText('RO-002003').closest('[data-batch-id]') as HTMLElement
    expect(within(legacyCard).getByText('General', { selector: 'bdi' })).toBeVisible()

    // All Ready only names Grill (Drinks is already ready)
    await user.click(within(combinedCard).getByRole('button', { name: 'All Ready' }))
    const readyDialog = await screen.findByRole('alertdialog')
    expect(readyDialog).toHaveTextContent('Apply All Ready to order RO-002001 (Grill)?')
    const liveAfterOpen = agent.snapshot().filter((entry) => !entry.offPage && String(entry.component) !== 'more')
    expect(
      liveAfterOpen.some(
        (entry) =>
          entry.label === 'Confirm whole-batch action' ||
          String(entry.component) === 'alert-dialog' ||
          String(entry.component) === 'alertdialog',
      ),
    ).toBe(true)

    // Cancel sends zero PUTs
    await user.click(within(readyDialog).getByRole('button', { name: 'Cancel' }))
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0)

    // Confirm All Ready sends allStations: true
    await user.click(within(combinedCard).getByRole('button', { name: 'All Ready' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => {
      const calls = fetchMock.mock.calls.filter(([url, init]) => String(url) === `/api/kitchen-orders/${ORDER_1_ID}` && init?.method === 'PUT')
      expect(calls).toHaveLength(1)
      expect(JSON.parse(String(calls[0][1]!.body))).toEqual({ action: 'all_ready', allStations: true })
    })

    // Mark Served only names Drinks (Grill is pending in fixture)
    const servedBtn = within(combinedCard).getByRole('button', { name: 'Mark Served' })
    await waitFor(() => expect(servedBtn).toBeEnabled())
    await user.click(servedBtn)
    const servedDialog = await screen.findByRole('alertdialog')
    expect(servedDialog).toHaveTextContent('Apply Mark Served to order RO-002001 (Drinks)?')
    await user.click(within(servedDialog).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => {
      const calls = fetchMock.mock.calls.filter(([url, init]) => String(url) === `/api/kitchen-orders/${ORDER_1_ID}` && init?.method === 'PUT')
      expect(calls).toHaveLength(2)
      expect(JSON.parse(String(calls[1][1]!.body))).toEqual({ action: 'mark_served', allStations: true })
    })

    // Paid bump lists all active affected stations in order.portions order (Grill, Drinks)
    const combinedBumpBtn = within(combinedCard).getByRole('button', { name: 'Paid · Remove from screen' })
    await waitFor(() => expect(combinedBumpBtn).toBeEnabled())
    await user.click(combinedBumpBtn)
    const bumpDialog = await screen.findByRole('alertdialog')
    expect(bumpDialog).toHaveTextContent('Apply Paid · Remove from screen to order RO-002001 (Grill, Drinks)?')
    await user.click(within(bumpDialog).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => {
      const calls = fetchMock.mock.calls.filter(([url, init]) => String(url) === `/api/kitchen-orders/${ORDER_1_ID}` && init?.method === 'PUT')
      expect(calls).toHaveLength(3)
      expect(JSON.parse(String(calls[2][1]!.body))).toEqual({ action: 'bump', allStations: true })
    })
  })

  it('AC-036/AC-039/AC-108: allows cashier read-only access with zero mutation controls', async () => {
    mockSession = { user: { id: 'cashier-1', role: 'cashier', tenantId: 'tenant-1' } }
    setupDefaultFetch(undefined, {
      permissions: { takeRestaurantOrders: true, manageRestaurantOrders: false },
      orders: [makeOrder({ paid: true, orderType: 'dine_in', pendingItems: 1, readyItems: 1 })],
    })
    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'Grill' }))
    expect(await screen.findByText('RO-001001')).toBeVisible()
    expect(screen.getByText(/Grilled Kofta/).closest('button')).toBeNull()
    expect(screen.queryByRole('button', { name: 'All Ready' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mark Served' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Paid · Remove from screen' })).toBeNull()
  })

  it('AC-036/AC-039/AC-108: denies unauthorized user with zero kitchen fetches', async () => {
    mockSession = { user: { id: 'denied-1', role: 'report_user', tenantId: 'tenant-1' } }
    const fetchMock = setupDefaultFetch(undefined, {
      permissions: { takeRestaurantOrders: false, manageRestaurantOrders: false },
    })
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to view the kitchen display.')
    const forbiddenCalls = fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/kitchen-orders'))
    expect(forbiddenCalls).toHaveLength(0)
  })

  it('AC-039/AC-119: shows permissionsUnavailable alert on 503 and pauses mutations', async () => {
    const fetchMock = setupDefaultFetch((url) => {
      if (url === '/api/role-permissions/effective') {
        return jsonResponse({}, { ok: false, status: 503 })
      }
      return undefined
    })
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    expect(await screen.findByRole('alert')).toHaveTextContent('Permissions are temporarily unavailable. Kitchen actions are paused.')
    expect(screen.queryByRole('button', { name: 'All Ready' })).toBeNull()
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/kitchen-orders'))).toBe(false)
  })

  it('AC-039/AC-119: shows offline alert and pauses mutations when browser goes offline', async () => {
    const onlineGetter = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
    setupDefaultFetch(undefined, { orders: [makeOrder({ paid: true, orderType: 'dine_in' })] })
    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'Grill' }))
    expect(await screen.findByRole('button', { name: 'All Ready' })).toBeEnabled()

    act(() => {
      onlineGetter.mockReturnValue(false)
      window.dispatchEvent(new Event('offline'))
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('Offline — kitchen actions are paused until connectivity returns.')
    expect(screen.queryByRole('button', { name: 'All Ready' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Paid · Remove from screen' })).toBeNull()
    expect(screen.getByText(/Grilled Kofta/).closest('button')).toBeNull()
  })

  it('AC-119: shows unavailable alert and Retry button when stations fetch returns 503', async () => {
    let failStations = true
    setupDefaultFetch((url) => {
      if (url.startsWith('/api/kitchen-orders/stations?')) {
        return failStations
          ? jsonResponse({}, { ok: false, status: 503 })
          : jsonResponse({ enabled: true, revision: 1, stations: ACTIVE_STATIONS })
      }
      return undefined
    })
    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Kitchen stations are temporarily unavailable.')
    failStations = false
    await user.click(within(alert).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('button', { name: 'Grill' })).toBeVisible()
  })

  it('AC-119: shows fetchFailed alert and Retry button on 503 board read without claiming empty', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    let failBoard = true
    setupDefaultFetch((url) => {
      if (url.includes('activeOnly=true') && failBoard) {
        return jsonResponse({}, { ok: false, status: 503 })
      }
      return undefined
    })
    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'Grill' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Failed to fetch orders')
    expect(screen.queryByText(/No active orders/)).toBeNull()

    failBoard = false
    await user.click(within(alert).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('RO-001001')).toBeVisible()
  })

  it('AC-039/AC-119: clears cards and shows accessDenied alert on 403 board read', async () => {
    let denyBoard = false
    const fetchMock = setupDefaultFetch((url) => {
      if (denyBoard && url.startsWith('/api/kitchen-orders?') && !url.includes('view=outputs')) {
        return jsonResponse({}, { ok: false, status: 403 })
      }
      return undefined
    })
    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'Grill' }))
    expect(await screen.findByText('RO-001001')).toBeVisible()
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('departedSince='))).toBe(true)
    })

    denyBoard = true
    await act(async () => {
      await mockRefresh?.()
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to view the kitchen display.')
    expect(screen.queryByText('RO-001001')).toBeNull()
  })

  it('T053/AC-107/AC-119: shows inline loading when switching stations and discards stale responses', async () => {
    const grillPending = deferred<ReturnType<typeof jsonResponse>>()
    const drinksPending = deferred<ReturnType<typeof jsonResponse>>()
    const drinksOrder = makeOrder({
      id: ORDER_2_ID,
      orderNo: 'RO-DRINK-1',
      portions: [{ id: PORTION_DRINKS_ID, stationId: DRINKS_ID, stationName: 'Drinks', stationNameAr: 'مشروبات', leftScreenAt: null }],
      items: [
        {
          id: ITEM_DRINKS_ID,
          status: 'pending',
          restaurantOrderItemId: 'roi-d',
          itemName: 'Mint Tea',
          quantity: 1,
          modifiers: [],
          notes: null,
          stationPortionId: PORTION_DRINKS_ID,
        },
      ],
    })
    let grillDepartureFinished = false
    const fetchMock = setupDefaultFetch((url) => {
      const stationScope = url.includes(`stationId=${DRINKS_ID}`)
        ? 'scope-drinks'
        : url.includes(`stationId=${GRILL_ID}`)
          ? 'scope-grill'
          : 'scope-a'
      if (url.startsWith('/api/kitchen-orders/retractions')) {
        return jsonResponse([], { headers: { 'X-Kitchen-Scope': stationScope } })
      }
      if (url.includes('departedSince=')) {
        const res = jsonResponse({ data: [], hasMore: false }, { headers: kitchenHeaders(stationScope) })
        if (url.includes(`stationId=${GRILL_ID}`)) {
          const readJson = res.json
          res.json = async () => {
            const body = await readJson()
            grillDepartureFinished = true
            return body
          }
        }
        return res
      }
      if (url.includes('activeOnly=true') && url.includes(`stationId=${GRILL_ID}`)) {
        return jsonResponse([makeOrder()], { headers: kitchenHeaders('scope-grill') })
      }
      if (url.includes('updatedSince=') && url.includes(`stationId=${GRILL_ID}`)) {
        return grillPending.promise
      }
      if (url.includes('activeOnly=true') && url.includes(`stationId=${DRINKS_ID}`)) {
        return drinksPending.promise
      }
      return undefined
    })

    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'Grill' }))
    expect(await screen.findByText('RO-001001')).toBeVisible()
    await waitFor(() => {
      expect(grillDepartureFinished).toBe(true)
    })

    // Trigger a slow Grill incremental reload, then switch to Drinks
    let staleReload!: Promise<void>
    await act(async () => {
      staleReload = mockRefresh?.() ?? Promise.resolve()
    })
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([url]) => {
          const callUrl = String(url)
          return callUrl.includes('updatedSince=') && callUrl.includes(`stationId=${GRILL_ID}`)
        }),
      ).toBe(true)
    })
    await user.click(screen.getByRole('button', { name: 'Drinks' }))
    expect(screen.getByRole('status')).toHaveTextContent('Loading kitchen display...')
    expect(screen.queryByText('No active orders for Drinks')).toBeNull()

    // Late Grill response must be ignored
    await act(async () => {
      grillPending.resolve(
        jsonResponse(
          {
            data: [makeOrder({ orderNo: 'RO-STALE-GRILL', active: true })],
            hasMore: false,
            cursor: { id: ORDER_1_ID, updatedAt: FIXED_NOW_ISO },
          },
          { headers: kitchenHeaders('scope-grill') },
        ),
      )
      await staleReload
    })
    expect(screen.queryByText('RO-STALE-GRILL')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Loading kitchen display...')

    // Drinks response renders
    await act(async () => {
      drinksPending.resolve(jsonResponse([drinksOrder], { headers: kitchenHeaders('scope-drinks') }))
    })
    expect(await screen.findByText('RO-DRINK-1')).toBeVisible()
    expect(screen.queryByText('RO-STALE-GRILL')).toBeNull()
  })

  it('AC-107: removes departed tickets via departedSince reconciliation without dropping active siblings', async () => {
    const activeSibling = makeOrder({ id: ORDER_1_ID, orderNo: 'RO-KEEP-1' })
    const departedTicket = makeOrder({ id: ORDER_2_ID, orderNo: 'RO-DROP-2' })
    const departedRow = makeOrder({
      id: ORDER_2_ID,
      orderNo: 'RO-DROP-2',
      active: false,
      leftScreenAt: FIXED_NOW_ISO,
    })
    let readCount = 0
    setupDefaultFetch((url) => {
      if (url.includes('activeOnly=true')) {
        readCount += 1
        return jsonResponse([activeSibling, departedTicket], { headers: kitchenHeaders('scope-grill') })
      }
      if (url.includes('departedSince=')) {
        return jsonResponse(
          { data: readCount >= 1 ? [departedRow] : [], hasMore: false },
          { headers: kitchenHeaders('scope-grill') },
        )
      }
      return undefined
    })

    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'Grill' }))

    expect(await screen.findByText('RO-KEEP-1')).toBeVisible()
    await waitFor(() => {
      expect(screen.queryByText('RO-DROP-2')).toBeNull()
    })
    expect(screen.getByText('RO-KEEP-1')).toBeVisible()
  })

  it('Round 2 #1: suppresses unscoped OfflineDelivery on routed KDS even when X-Kitchen-Offline-Delivery is 1', async () => {
    const fetchMock = setupDefaultFetch(
      (url) => {
        if (url.includes('activeOnly=true')) {
          return jsonResponse([makeOrder()], {
            headers: {
              ...kitchenHeaders('scope-grill'),
              'X-Kitchen-Offline-Delivery': '1',
            },
          })
        }
        return undefined
      },
      { scope: 'scope-grill' },
    )

    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'Grill' }))
    expect(await screen.findByText('RO-001001')).toBeVisible()

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).includes('departedSince=')),
      ).toBe(true)
    })
    expect(screen.queryByTestId('offline-delivery')).toBeNull()
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('offlineDeliveryRequired=true')),
    ).toBe(false)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Round 2 #2: handles routingVersion 1 tickets safely in multi-branch All branches view', async () => {
    const multiBranchRoutedOrder = makeOrder({
      id: ORDER_1_ID,
      branchId: BRANCH_A_ID,
      orderNo: 'RO-003001',
      routingVersion: 1,
      portions: [
        { id: PORTION_GRILL_ID, stationId: GRILL_ID, stationName: 'Grill', stationNameAr: 'مشويات', leftScreenAt: null },
        { id: PORTION_DRINKS_ID, stationId: DRINKS_ID, stationName: 'Drinks', stationNameAr: 'مشروبات', leftScreenAt: FIXED_NOW_ISO },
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
        {
          id: ITEM_DRINKS_ID,
          status: 'ready',
          restaurantOrderItemId: 'roi-2',
          itemName: 'Departed Tea',
          quantity: 1,
          modifiers: [],
          notes: null,
          stationPortionId: PORTION_DRINKS_ID,
        },
      ],
      totalItems: 2,
      pendingItems: 1,
      preparingItems: 0,
      readyItems: 1,
      servedItems: 0,
    })

    const fetchMock = setupDefaultFetch(
      (url, init) => {
        if (url === `/api/kitchen-orders/${ORDER_1_ID}` && init?.method === 'PUT') {
          return jsonResponse({
            id: ORDER_1_ID,
            outcome: 'complete',
            items: [
              { id: ITEM_GRILL_ID, status: 'ready', quantity: 1 },
              { id: ITEM_DRINKS_ID, status: 'ready', quantity: 1 },
            ],
            results: [
              { itemId: ITEM_GRILL_ID, status: 'ready', quantity: 1, outcome: 'updated' },
              { itemId: ITEM_DRINKS_ID, status: 'ready', quantity: 1, outcome: 'skipped' },
            ],
          })
        }
        if (url === `/api/kitchen-orders/${ORDER_1_ID}/items/${ITEM_GRILL_ID}` && init?.method === 'PUT') {
          return jsonResponse({ item: { id: ITEM_GRILL_ID, status: 'preparing' } })
        }
        return undefined
      },
      { branches: [BRANCH_A, BRANCH_B], orders: [multiBranchRoutedOrder] },
    )

    const user = userEvent.setup()
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })

    const card = (await screen.findByText('RO-003001')).closest('[data-batch-id]') as HTMLElement
    expect(within(card).getByText('Left kitchen screen')).toBeVisible()
    expect(within(card).getByText(/Departed Tea/).closest('button')).toBeNull()

    await user.click(within(card).getByRole('button', { name: 'All Ready' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Confirm whole-batch action')
    expect(dialog).toHaveTextContent('Apply All Ready to order RO-003001 (Grill)?')
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }))

    await waitFor(() => {
      const bulkCall = fetchMock.mock.calls.find(
        ([url, init]) => String(url) === `/api/kitchen-orders/${ORDER_1_ID}` && init?.method === 'PUT',
      )
      expect(bulkCall).toBeDefined()
      expect(JSON.parse(String(bulkCall![1]!.body))).toEqual({ action: 'all_ready', allStations: true })
      expect(new Headers(bulkCall![1]!.headers).get('Idempotency-Key')).toBeTruthy()
    })

    const grillBtn = within(card).getByRole('button', { name: /Grilled Kofta/ })
    await waitFor(() => expect(grillBtn).toBeEnabled())
    await user.click(grillBtn)

    await waitFor(() => {
      const itemCall = fetchMock.mock.calls.find(
        ([url, init]) =>
          String(url) === `/api/kitchen-orders/${ORDER_1_ID}/items/${ITEM_GRILL_ID}` && init?.method === 'PUT',
      )
      expect(itemCall).toBeDefined()
      expect(JSON.parse(String(itemCall![1]!.body))).toMatchObject({
        status: 'preparing',
        allStations: true,
      })
      expect(new Headers(itemCall![1]!.headers).get('Idempotency-Key')).toBeTruthy()
    })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Round 2 #3: fails closed for custom role when /api/role-permissions/effective returns 500', async () => {
    mockSession = {
      user: {
        id: 'user-1',
        role: 'chef',
        tenantId: 'tenant-1',
        customRoleId: 'custom-role-1',
      },
    }
    const fetchMock = setupDefaultFetch((url) => {
      if (url === '/api/role-permissions/effective') {
        return jsonResponse({ error: 'boom' }, { ok: false, status: 500 })
      }
      return undefined
    })

    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Permissions are temporarily unavailable. Kitchen actions are paused.',
    )
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/kitchen-orders/stations')),
    ).toBe(false)
    expect(
      fetchMock.mock.calls.some(([url]) => String(url) === '/api/kitchen-orders?view=outputs'),
    ).toBe(false)
  })
})

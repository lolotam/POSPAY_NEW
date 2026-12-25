/**
 * Station 021 (T023) — jsdom RTL behavioral tests for the future
 * `DisplaySettings` component (`../DisplaySettings`, named export, no props,
 * rendered under `CompanyContextProvider` + `next-intl`).
 *
 * Minimal UI & translation contract (`useTranslations('restaurant.customerDisplay')`):
 * - Access & load states: `loading`, `forbidden`, `loadFailed`, `refresh`.
 * - Branch & eligibility: `branch` (combobox), `ineligibleOutput` (for `cashier` kitchen output).
 * - Policy controls: `enabled` (switch), `orderTypes.dine_in`, `orderTypes.takeaway`,
 *   `orderTypes.delivery`, `orderTypes.drive_through` (checkboxes), `invalidTypes`
 *   (validation alert), `savePolicy` (button).
 * - Devices & one-time pairing: `deviceLabel` (textbox), `registerDisplay` (button),
 *   `pairingCode` (one-time token region/text), `dismissPairing` (button),
 *   `states.pending`, `states.active`, `states.expired`, `states.revoked`,
 *   `pairDisplay` (button), `targetBranch` (combobox), `reassignDisplay` (button),
 *   `revokeDisplay` (button).
 * - Error feedback (`role="alert"`): `errors.<code>` for coded `staffRefusal`
 *   responses (`CUSTOMER_DISPLAY_CONFIGURATION_CHANGED`,
 *   `CUSTOMER_DISPLAY_INVALID_TYPES`, `CUSTOMER_DISPLAY_KDS_REQUIRED`,
 *   `CUSTOMER_DISPLAY_DISABLED`, `BRANCH_OUT_OF_SCOPE`, etc.) and `errors.generic`
 *   for uncoded failures (never exposing raw server detail text).
 *
 * API shapes mirror `src/app/api/restaurant-customer-displays/**`,
 * `src/lib/restaurant/customer-display/contracts.ts`,
 * `src/lib/validation/schemas/customer-display.ts`, and
 * `src/app/api/__tests__/customer-display-*.pglite.test.ts`.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { REALTIME_REFRESH_WINDOW_MS, __resetRealtimeRefreshForTests } from '@/lib/client/realtime-refresh'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import {
  RESTAURANT_ORDER_TYPES,
  type RestaurantOrderType,
} from '@/lib/pos/restaurant-order-type-policy'
import type { OutputBranch } from '@/lib/print/output-mode'
import type {
  StaffDisplay,
  StaffDisplayPolicy,
} from '@/lib/restaurant/customer-display/contracts'
import { DisplaySettings } from '../DisplaySettings'

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

const mockSession = jest.fn()
jest.mock('next-auth/react', () => ({
  useSession: () => mockSession(),
}))

const mockDataChangeHandlers = new Set<(event: unknown) => void>()
jest.mock('@/hooks/useWebSocket', () => ({
  useWebSocket: () => ({ status: 'connected', isConnected: true }),
  useDataChange: jest.fn(),
  wsClient: {
    onDataChange: (_type: string, handler: (event: unknown) => void) => {
      mockDataChangeHandlers.add(handler)
      return () => {
        mockDataChangeHandlers.delete(handler)
      }
    },
  },
}))

jest.mock('next-intl', () => {
  const translators = new Map<string, (key: string, values?: Record<string, unknown>) => string>()
  return {
    useTranslations: (namespace = '') => {
      let fn = translators.get(namespace)
      if (!fn) {
        fn = (key: string, values?: Record<string, unknown>) =>
          values ? `${key} ${Object.values(values).join(' ')}` : key
        translators.set(namespace, fn)
      }
      return fn
    },
    useLocale: () => 'en',
  }
})

const EFFECTIVE_PERMISSIONS_URL = '/api/role-permissions/effective'
const BRANCHES_URL = '/api/restaurant-customer-displays/branches'
const DISPLAYS_URL = '/api/restaurant-customer-displays'
const POLICY_URL = '/api/restaurant-customer-displays/policy'

const BRANCH_A: OutputBranch = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Main Kitchen',
  nameAr: null,
  outputMode: { kitchen: 'kds', receipt: 'browser' },
}
const BRANCH_B: OutputBranch = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Drive Counter',
  nameAr: null,
  outputMode: { kitchen: 'kitchen_pc', receipt: 'browser' },
}
const BRANCH_CASHIER: OutputBranch = {
  id: '33333333-3333-4333-8333-333333333333',
  name: 'Cashier Only',
  nameAr: null,
  outputMode: { kitchen: 'cashier', receipt: 'browser' },
}
const DISPLAY_ID_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const DISPLAY_ID_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const PAIRING_WINDOW_MS = 5 * 60 * 1000
const futurePairingExpiry = () => new Date(Date.now() + PAIRING_WINDOW_MS).toISOString()

const fakePairing = (tag: string) => `${tag}_${'a'.repeat(100)}`

const BASE_COMPANY: CompanyContext = {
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
  locale: 'en',
}

type EffectivePayload = {
  permissions: Record<string, boolean>
  allowedOrderTypes: readonly RestaurantOrderType[]
  canDispatchDelivery: boolean
  canRecordRestaurantPickup: boolean
}

type PairingIssuedResponse = {
  display: StaffDisplay
  pairing: string
  pairingExpiresAt: string
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

async function flushMicrotasks(turns = 8): Promise<void> {
  await act(async () => {
    for (let i = 0; i < turns; i += 1) {
      await Promise.resolve()
    }
  })
}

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
    headers: new Headers({
      'content-type': 'application/json',
      'cache-control': 'private, no-store',
    }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response
}

function refusalResponse(status: 400 | 403 | 404 | 409, code: string): Response {
  return jsonResponse({ status, code, error: code }, status)
}

function setSession(options: {
  id?: string
  tenantId?: string
  role?: string
  customRoleId?: string | null
  status?: 'authenticated' | 'loading' | 'unauthenticated'
} = {}) {
  const {
    id = 'user-1',
    tenantId = 'tenant-1',
    role = 'manager',
    customRoleId = null,
    status = 'authenticated',
  } = options
  if (status !== 'authenticated') {
    mockSession.mockReturnValue({ data: null, status })
    return
  }
  mockSession.mockReturnValue({
    data: { user: { id, tenantId, role, customRoleId } },
    status: 'authenticated',
  })
}

function effectivePayload(overrides: Partial<EffectivePayload> = {}): EffectivePayload {
  return {
    permissions: {
      manageRestaurantOrders: true,
      takeRestaurantOrders: true,
      ...(overrides.permissions ?? {}),
    },
    allowedOrderTypes: overrides.allowedOrderTypes ?? [...RESTAURANT_ORDER_TYPES],
    canDispatchDelivery: overrides.canDispatchDelivery ?? true,
    canRecordRestaurantPickup: overrides.canRecordRestaurantPickup ?? false,
  }
}

function requestUrl(input: RequestInfo | URL): URL {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  return new URL(raw, 'http://localhost')
}

function emitSettingsChanged(tenantId = 'tenant-1') {
  act(() => {
    for (const handler of mockDataChangeHandlers) {
      handler({
        type: 'settings',
        action: 'updated',
        id: 'company-1',
        tenantId,
        data: {},
      })
    }
  })
}

function renderSettings(company: Partial<CompanyContext> = {}) {
  return render(
    <CompanyContextProvider value={{ ...BASE_COMPANY, ...company }}>
      <DisplaySettings />
    </CompanyContextProvider>,
  )
}

function expectNoManagementControls() {
  expect(screen.queryByRole('combobox', { name: 'branch' })).toBeNull()
  expect(screen.queryByRole('switch', { name: 'enabled' })).toBeNull()
  expect(screen.queryByRole('checkbox', { name: 'orderTypes.takeaway' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'savePolicy' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'registerDisplay' })).toBeNull()
}

function expectActionUnavailable(container: HTMLElement, name: string) {
  const button = within(container).queryByRole('button', { name })
  if (button) expect(button).toBeDisabled()
}

function findDeviceRegion(label: string): HTMLElement {
  const text = screen.getByText(label)
  const semantic = text.closest('article, li, tr, [role="listitem"], [role="row"]')
  if (semantic instanceof HTMLElement) return semantic
  let node: HTMLElement | null = text
  while (node && node !== document.body) {
    if (
      within(node).queryByRole('button', { name: 'revokeDisplay' }) ||
      within(node).queryByRole('button', { name: 'pairDisplay' }) ||
      within(node).queryByText('states.revoked')
    ) {
      return node
    }
    node = node.parentElement
  }
  throw new Error(`Could not locate device region for "${label}"`)
}

async function selectBranch(user: ReturnType<typeof userEvent.setup>, branchName: string) {
  const trigger = await screen.findByRole('combobox', { name: 'branch' })
  await user.click(trigger)
  await user.click(await screen.findByRole('option', { name: new RegExp(branchName) }))
}

function findFetchCalls(fetchMock: jest.Mock, method: string, pathname: string) {
  return fetchMock.mock.calls.filter(([input, init]) => {
    const url = requestUrl(input)
    const verb = (init?.method ?? 'GET').toUpperCase()
    return verb === method.toUpperCase() && url.pathname === pathname
  })
}

function managementFetchCount(fetchMock: jest.Mock) {
  return fetchMock.mock.calls.filter(([input]) =>
    requestUrl(input).pathname.startsWith(DISPLAYS_URL),
  ).length
}

function parseBody(call: [RequestInfo | URL, RequestInit?]): unknown {
  return JSON.parse(String(call[1]?.body ?? 'null'))
}

describe('DisplaySettings (021 T023)', () => {
  const originalFetch = global.fetch
  const restoreGlobals: RestoreFn[] = []
  let popoverStyle: HTMLStyleElement | null = null
  let fetchMock: jest.Mock

  beforeAll(() => {
    // jsdom lacks popover, animation, geometry, performance, and ResizeObserver APIs used by @ui-sdk/react.
    // Leave matchMedia untouched so a nonconfigurable definition is never redefined.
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
    __resetRealtimeRefreshForTests()
    __resetSharedReadsForTests()
    mockDataChangeHandlers.clear()
    setSession()
    fetchMock = jest.fn(async (input: RequestInfo | URL) =>
      jsonResponse({ error: `unexpected URL: ${requestUrl(input).pathname}` }, 404),
    )
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    cleanup()
    __resetRealtimeRefreshForTests()
    __resetSharedReadsForTests()
    mockDataChangeHandlers.clear()
    global.fetch = originalFetch
  })

  it('stays closed with no management requests while permissions are loading or 503 unavailable', async () => {
    const pendingPermissions = deferred<Response>()
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (requestUrl(input).pathname === EFFECTIVE_PERMISSIONS_URL) {
        return pendingPermissions.promise
      }
      return jsonResponse({ error: 'unexpected' }, 500)
    })

    renderSettings()

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(managementFetchCount(fetchMock)).toBe(0)
    expectNoManagementControls()
    expect(screen.queryByText('forbidden')).toBeNull()

    await act(async () => {
      pendingPermissions.resolve(jsonResponse({ error: 'Permissions are temporarily unavailable' }, 503))
    })

    expect(managementFetchCount(fetchMock)).toBe(0)
    expectNoManagementControls()
    expect(screen.queryByText('forbidden')).toBeNull()
  })

  it('denies a default cashier with pickup authority and issues zero management requests', async () => {
    setSession({ role: 'cashier' })
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (requestUrl(input).pathname === EFFECTIVE_PERMISSIONS_URL) {
        return jsonResponse(effectivePayload({
          permissions: { manageRestaurantOrders: false, takeRestaurantOrders: true },
          canRecordRestaurantPickup: true,
        }))
      }
      return jsonResponse({ error: 'unexpected' }, 500)
    })

    renderSettings({ role: 'cashier' })

    expect(await screen.findByText('forbidden')).toBeInTheDocument()
    expectNoManagementControls()
    expect(managementFetchCount(fetchMock)).toBe(0)
  })

  it.each([
    {
      label: 'default waiter without pickup authority',
      role: 'waiter',
      permissions: { manageRestaurantOrders: true, takeRestaurantOrders: true },
      allowedOrderTypes: ['dine_in', 'drive_through'] as const,
      canRecordRestaurantPickup: false,
    },
    {
      label: 'manager without takeRestaurantOrders or pickup',
      role: 'manager',
      permissions: { manageRestaurantOrders: true, takeRestaurantOrders: false },
      allowedOrderTypes: [] as const,
      canRecordRestaurantPickup: false,
    },
  ])('allows $label to configure takeaway and delivery independently of pickup rights', async ({
    role,
    permissions,
    allowedOrderTypes,
    canRecordRestaurantPickup,
  }) => {
    const user = userEvent.setup()
    let policy: StaffDisplayPolicy = {
      branchId: BRANCH_A.id,
      enabled: false,
      orderTypes: ['takeaway'],
      revision: 0,
    }
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.pathname === EFFECTIVE_PERMISSIONS_URL) {
        return jsonResponse(effectivePayload({
          permissions,
          allowedOrderTypes,
          canRecordRestaurantPickup,
        }))
      }
      if (url.pathname === BRANCHES_URL) return jsonResponse({ branches: [BRANCH_A] })
      if (url.pathname === DISPLAYS_URL) return jsonResponse({ policy, displays: [] })
      if (url.pathname === POLICY_URL && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as {
          branchId: string
          enabled: boolean
          orderTypes: RestaurantOrderType[]
          expectedRevision: number
        }
        policy = { branchId: body.branchId, enabled: body.enabled, orderTypes: body.orderTypes, revision: 1 }
        return jsonResponse(policy)
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })

    renderSettings({ role })

    await selectBranch(user, BRANCH_A.name)
    const toggle = await screen.findByRole('switch', { name: 'enabled' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('checkbox', { name: 'orderTypes.takeaway' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('checkbox', { name: 'orderTypes.delivery' })).toHaveAttribute('aria-checked', 'false')

    await user.click(toggle)
    await user.click(screen.getByRole('checkbox', { name: 'orderTypes.delivery' }))
    await user.click(screen.getByRole('button', { name: 'savePolicy' }))

    await waitFor(() => expect(findFetchCalls(fetchMock, 'PUT', POLICY_URL)).toHaveLength(1))
    expect(parseBody(findFetchCalls(fetchMock, 'PUT', POLICY_URL)[0])).toEqual({
      branchId: BRANCH_A.id,
      enabled: true,
      orderTypes: ['takeaway', 'delivery'],
      expectedRevision: 0,
    })
    expect(screen.getByRole('switch', { name: 'enabled' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('checkbox', { name: 'orderTypes.takeaway' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('checkbox', { name: 'orderTypes.delivery' })).toHaveAttribute('aria-checked', 'true')
  })

  it('loads branch-specific policies, tracks revisions, and ignores stale reads after switching branches', async () => {
    const user = userEvent.setup()
    const slowBranchA = deferred<Response>()
    let holdBranchA = false
    let policyA: StaffDisplayPolicy = {
      branchId: BRANCH_A.id,
      enabled: false,
      orderTypes: ['takeaway'],
      revision: 0,
    }
    const policyB: StaffDisplayPolicy = {
      branchId: BRANCH_B.id,
      enabled: true,
      orderTypes: ['drive_through'],
      revision: 4,
    }

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.pathname === EFFECTIVE_PERMISSIONS_URL) return jsonResponse(effectivePayload())
      if (url.pathname === BRANCHES_URL) return jsonResponse({ branches: [BRANCH_A, BRANCH_B] })
      if (url.pathname === DISPLAYS_URL) {
        const branchId = url.searchParams.get('branchId')
        if (branchId === BRANCH_A.id) {
          if (holdBranchA) return slowBranchA.promise
          return jsonResponse({ policy: policyA, displays: [] })
        }
        if (branchId === BRANCH_B.id) {
          return jsonResponse({ policy: policyB, displays: [] })
        }
      }
      if (url.pathname === POLICY_URL && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as {
          branchId: string
          enabled: boolean
          orderTypes: RestaurantOrderType[]
          expectedRevision: number
        }
        policyA = {
          branchId: body.branchId,
          enabled: body.enabled,
          orderTypes: body.orderTypes,
          revision: body.expectedRevision + 1,
        }
        return jsonResponse(policyA)
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })

    renderSettings()

    await selectBranch(user, BRANCH_A.name)
    await user.click(await screen.findByRole('switch', { name: 'enabled' }))
    await user.click(screen.getByRole('checkbox', { name: 'orderTypes.dine_in' }))
    await user.click(screen.getByRole('checkbox', { name: 'orderTypes.takeaway' }))
    await user.click(screen.getByRole('button', { name: 'savePolicy' }))

    await waitFor(() => expect(findFetchCalls(fetchMock, 'PUT', POLICY_URL)).toHaveLength(1))
    expect(parseBody(findFetchCalls(fetchMock, 'PUT', POLICY_URL)[0])).toEqual({
      branchId: BRANCH_A.id,
      enabled: true,
      orderTypes: ['dine_in'],
      expectedRevision: 0,
    })

    await user.click(screen.getByRole('checkbox', { name: 'orderTypes.delivery' }))
    await user.click(screen.getByRole('button', { name: 'savePolicy' }))
    await waitFor(() => expect(findFetchCalls(fetchMock, 'PUT', POLICY_URL)).toHaveLength(2))
    expect(parseBody(findFetchCalls(fetchMock, 'PUT', POLICY_URL)[1])).toEqual({
      branchId: BRANCH_A.id,
      enabled: true,
      orderTypes: ['dine_in', 'delivery'],
      expectedRevision: 1,
    })

    // Switch to Branch B, then trigger/resolve a stale Branch A response.
    await selectBranch(user, BRANCH_B.name)
    expect(await screen.findByRole('checkbox', { name: 'orderTypes.drive_through' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('checkbox', { name: 'orderTypes.dine_in' })).toHaveAttribute('aria-checked', 'false')

    holdBranchA = true
    await selectBranch(user, BRANCH_A.name)
    await waitFor(() => {
      const aCalls = findFetchCalls(fetchMock, 'GET', DISPLAYS_URL).filter(
        ([input]) => requestUrl(input).searchParams.get('branchId') === BRANCH_A.id,
      )
      expect(aCalls.length).toBeGreaterThanOrEqual(2)
    })

    await selectBranch(user, BRANCH_B.name)
    expect(await screen.findByRole('checkbox', { name: 'orderTypes.drive_through' })).toHaveAttribute('aria-checked', 'true')

    await act(async () => {
      slowBranchA.resolve(jsonResponse({
        policy: { branchId: BRANCH_A.id, enabled: false, orderTypes: ['takeaway'], revision: 9 },
        displays: [],
      }))
    })

    expect(screen.getByRole('switch', { name: 'enabled' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('checkbox', { name: 'orderTypes.drive_through' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('checkbox', { name: 'orderTypes.takeaway' })).toHaveAttribute('aria-checked', 'false')
  })

  it('validates empty enabled orderTypes and reports ineligible cashier output and coded refusals', async () => {
    const user = userEvent.setup()
    let failNextSaveWithTypesError = false

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.pathname === EFFECTIVE_PERMISSIONS_URL) return jsonResponse(effectivePayload())
      if (url.pathname === BRANCHES_URL) return jsonResponse({ branches: [BRANCH_A, BRANCH_CASHIER] })
      if (url.pathname === DISPLAYS_URL) {
        const branchId = url.searchParams.get('branchId')
        return jsonResponse({
          policy: { branchId, enabled: false, orderTypes: ['takeaway'], revision: 0 },
          displays: [],
        })
      }
      if (url.pathname === POLICY_URL && init?.method === 'PUT') {
        if (failNextSaveWithTypesError) {
          return refusalResponse(400, 'CUSTOMER_DISPLAY_INVALID_TYPES')
        }
        return refusalResponse(409, 'CUSTOMER_DISPLAY_KDS_REQUIRED')
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })

    renderSettings()

    await selectBranch(user, BRANCH_A.name)
    await user.click(await screen.findByRole('switch', { name: 'enabled' }))
    await user.click(screen.getByRole('checkbox', { name: 'orderTypes.takeaway' }))
    await user.click(screen.getByRole('button', { name: 'savePolicy' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('invalidTypes')
    expect(findFetchCalls(fetchMock, 'PUT', POLICY_URL)).toHaveLength(0)

    failNextSaveWithTypesError = true
    await user.click(screen.getByRole('checkbox', { name: 'orderTypes.takeaway' }))
    await user.click(screen.getByRole('button', { name: 'savePolicy' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('errors.CUSTOMER_DISPLAY_INVALID_TYPES')

    await selectBranch(user, BRANCH_CASHIER.name)
    expect(await screen.findByText('ineligibleOutput')).toBeInTheDocument()
    const cashierEnable = screen.queryByRole('switch', { name: 'enabled' })
    if (cashierEnable) expect(cashierEnable).toBeDisabled()
    expectActionUnavailable(document.body, 'registerDisplay')
  })

  it('shows policy and device revision conflict feedback and recovers with the refreshed revision', async () => {
    const user = userEvent.setup()
    let policy: StaffDisplayPolicy = {
      branchId: BRANCH_A.id,
      enabled: true,
      orderTypes: ['takeaway'],
      revision: 1,
    }
    let displays: StaffDisplay[] = [
      { id: DISPLAY_ID_1, branchId: BRANCH_A.id, label: 'Counter Screen', deviceRevision: 2, state: 'active' },
    ]
    let policyConflictOnce = true
    let revokeConflictOnce = true

    let getCount = 0
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.pathname === EFFECTIVE_PERMISSIONS_URL) return jsonResponse(effectivePayload())
      if (url.pathname === BRANCHES_URL) return jsonResponse({ branches: [BRANCH_A] })
      if (url.pathname === DISPLAYS_URL) {
        getCount += 1
        return jsonResponse({ policy, displays })
      }
      if (url.pathname === POLICY_URL && init?.method === 'PUT') {
        if (policyConflictOnce) {
          policyConflictOnce = false
          policy = { branchId: BRANCH_A.id, enabled: true, orderTypes: ['delivery'], revision: 3 }
          return refusalResponse(409, 'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED')
        }
        const body = JSON.parse(String(init.body)) as StaffDisplayPolicy & { expectedRevision: number }
        policy = {
          branchId: body.branchId,
          enabled: body.enabled,
          orderTypes: body.orderTypes,
          revision: body.expectedRevision + 1,
        }
        return jsonResponse(policy)
      }
      if (url.pathname === `${DISPLAYS_URL}/${DISPLAY_ID_1}/revoke` && init?.method === 'POST') {
        if (revokeConflictOnce) {
          revokeConflictOnce = false
          displays = [{ ...displays[0], deviceRevision: 4 }]
          return refusalResponse(409, 'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED')
        }
        const body = JSON.parse(String(init.body)) as { expectedDeviceRevision: number }
        displays = [{ ...displays[0], deviceRevision: body.expectedDeviceRevision + 1, state: 'revoked' }]
        return jsonResponse(displays[0])
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })

    renderSettings()

    await selectBranch(user, BRANCH_A.name)
    await user.click(await screen.findByRole('checkbox', { name: 'orderTypes.dine_in' }))
    await user.click(screen.getByRole('button', { name: 'savePolicy' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('errors.CUSTOMER_DISPLAY_CONFIGURATION_CHANGED')

    await user.click(screen.getByRole('button', { name: 'refresh' }))
    await waitFor(() => {
      expect(screen.getByRole('checkbox', { name: 'orderTypes.delivery' })).toHaveAttribute('aria-checked', 'true')
    })
    expect(screen.queryByRole('alert')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'savePolicy' }))
    await waitFor(() => expect(findFetchCalls(fetchMock, 'PUT', POLICY_URL)).toHaveLength(2))
    expect(parseBody(findFetchCalls(fetchMock, 'PUT', POLICY_URL)[1])).toEqual({
      branchId: BRANCH_A.id,
      enabled: true,
      orderTypes: ['delivery'],
      expectedRevision: 3,
    })

    await user.click(within(findDeviceRegion('Counter Screen')).getByRole('button', { name: 'revokeDisplay' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('errors.CUSTOMER_DISPLAY_CONFIGURATION_CHANGED')

    const getsBeforeDeviceRefresh = getCount
    await user.click(screen.getByRole('button', { name: 'refresh' }))
    await waitFor(() => expect(getCount).toBeGreaterThan(getsBeforeDeviceRefresh))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())

    await user.click(within(findDeviceRegion('Counter Screen')).getByRole('button', { name: 'revokeDisplay' }))
    await waitFor(() => {
      expect(findFetchCalls(fetchMock, 'POST', `${DISPLAYS_URL}/${DISPLAY_ID_1}/revoke`)).toHaveLength(2)
    })
    const revokeCalls = findFetchCalls(fetchMock, 'POST', `${DISPLAYS_URL}/${DISPLAY_ID_1}/revoke`)
    expect(parseBody(revokeCalls[1])).toEqual({
      branchId: BRANCH_A.id,
      expectedDeviceRevision: 4,
    })
  })

  it('runs one-time register, re-pair, dismiss, branch-switch clear, and permission-loss clear without restoring old tokens', async () => {
    const user = userEvent.setup()
    let manageAllowed = true
    const policyA: StaffDisplayPolicy = {
      branchId: BRANCH_A.id,
      enabled: true,
      orderTypes: ['takeaway'],
      revision: 2,
    }
    const policyB: StaffDisplayPolicy = {
      branchId: BRANCH_B.id,
      enabled: true,
      orderTypes: ['delivery'],
      revision: 1,
    }
    let displaysA: StaffDisplay[] = []
    const token1 = fakePairing('reg1')
    const token2 = fakePairing('pair2')
    const token3 = fakePairing('pair3')
    let pairCount = 0

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.pathname === EFFECTIVE_PERMISSIONS_URL) {
        return jsonResponse(effectivePayload({
          permissions: { manageRestaurantOrders: manageAllowed, takeRestaurantOrders: false },
          allowedOrderTypes: [],
          canRecordRestaurantPickup: false,
        }))
      }
      if (url.pathname === BRANCHES_URL) return jsonResponse({ branches: [BRANCH_A, BRANCH_B] })
      if (url.pathname === DISPLAYS_URL && (init?.method ?? 'GET') === 'GET') {
        const branchId = url.searchParams.get('branchId')
        return branchId === BRANCH_A.id
          ? jsonResponse({ policy: policyA, displays: displaysA })
          : jsonResponse({ policy: policyB, displays: [] })
      }
      if (url.pathname === DISPLAYS_URL && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as {
          branchId: string
          label: string
          expectedPolicyRevision: number
        }
        const created: StaffDisplay = {
          id: DISPLAY_ID_1,
          branchId: body.branchId,
          label: body.label,
          deviceRevision: 1,
          state: 'pending',
        }
        displaysA = [created]
        const response: PairingIssuedResponse = {
          display: created,
          pairing: token1,
          pairingExpiresAt: futurePairingExpiry(),
        }
        return jsonResponse(response, 201)
      }
      if (url.pathname === `${DISPLAYS_URL}/${DISPLAY_ID_1}/pair` && init?.method === 'POST') {
        pairCount += 1
        const nextToken = pairCount === 1 ? token2 : token3
        const updated: StaffDisplay = {
          ...displaysA[0],
          deviceRevision: displaysA[0].deviceRevision + 1,
          state: 'pending',
        }
        displaysA = [updated]
        const response: PairingIssuedResponse = {
          display: updated,
          pairing: nextToken,
          pairingExpiresAt: futurePairingExpiry(),
        }
        return jsonResponse(response)
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })

    renderSettings()

    await selectBranch(user, BRANCH_A.name)
    await user.type(await screen.findByRole('textbox', { name: 'deviceLabel' }), '  Front Counter  ')
    await user.click(screen.getByRole('button', { name: 'registerDisplay' }))

    expect(await screen.findByText(token1)).toBeInTheDocument()
    const registerCalls = findFetchCalls(fetchMock, 'POST', DISPLAYS_URL)
    expect(registerCalls).toHaveLength(1)
    expect(parseBody(registerCalls[0])).toEqual({
      branchId: BRANCH_A.id,
      label: 'Front Counter',
      expectedPolicyRevision: 2,
    })
    expect(within(findDeviceRegion('Front Counter')).getByText('states.pending')).toBeInTheDocument()

    // Refresh must not resurrect a previously issued pairing token.
    await user.click(screen.getByRole('button', { name: 'refresh' }))
    await waitFor(() => expect(screen.queryByText(token1)).toBeNull())

    // Re-issue pairing replaces the grant and advances deviceRevision.
    await user.click(within(findDeviceRegion('Front Counter')).getByRole('button', { name: 'pairDisplay' }))
    expect(await screen.findByText(token2)).toBeInTheDocument()
    expect(screen.queryByText(token1)).toBeNull()
    expect(parseBody(findFetchCalls(fetchMock, 'POST', `${DISPLAYS_URL}/${DISPLAY_ID_1}/pair`)[0])).toEqual({
      branchId: BRANCH_A.id,
      expectedDeviceRevision: 1,
    })

    // Switching branch clears the displayed one-time pairing token immediately.
    await selectBranch(user, BRANCH_B.name)
    await waitFor(() => expect(screen.queryByText(token2)).toBeNull())

    // Re-pair on Branch A, verify token stays cleared, then drop access.
    await selectBranch(user, BRANCH_A.name)
    expect(await screen.findByText('Front Counter')).toBeInTheDocument()
    expect(screen.queryByText(token2)).toBeNull()
    await user.click(within(findDeviceRegion('Front Counter')).getByRole('button', { name: 'pairDisplay' }))
    expect(await screen.findByText(token3)).toBeInTheDocument()

    const countBeforeRevoke = managementFetchCount(fetchMock)
    manageAllowed = false
    emitSettingsChanged('tenant-1')

    await waitFor(
      () => expect(screen.getByText('forbidden')).toBeInTheDocument(),
      { timeout: REALTIME_REFRESH_WINDOW_MS + 1500 },
    )
    expect(screen.queryByText(token3)).toBeNull()
    expectNoManagementControls()
    expect(managementFetchCount(fetchMock)).toBe(countBeforeRevoke)
  })

  it('clears a visible pairing token when dismissing or disabling branch publication', async () => {
    const user = userEvent.setup()
    let policy: StaffDisplayPolicy = {
      branchId: BRANCH_A.id,
      enabled: true,
      orderTypes: ['takeaway'],
      revision: 1,
    }
    const token = fakePairing('disable1')
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.pathname === EFFECTIVE_PERMISSIONS_URL) return jsonResponse(effectivePayload())
      if (url.pathname === BRANCHES_URL) return jsonResponse({ branches: [BRANCH_A] })
      if (url.pathname === DISPLAYS_URL && (init?.method ?? 'GET') === 'GET') {
        return jsonResponse({ policy, displays: [] })
      }
      if (url.pathname === DISPLAYS_URL && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { branchId: string; label: string }
        const created: StaffDisplay = {
          id: DISPLAY_ID_2,
          branchId: body.branchId,
          label: body.label,
          deviceRevision: 1,
          state: 'pending',
        }
        return jsonResponse({ display: created, pairing: token, pairingExpiresAt: futurePairingExpiry() }, 201)
      }
      if (url.pathname === POLICY_URL && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as {
          branchId: string
          enabled: boolean
          orderTypes: RestaurantOrderType[]
          expectedRevision: number
        }
        policy = {
          branchId: body.branchId,
          enabled: body.enabled,
          orderTypes: body.orderTypes,
          revision: body.expectedRevision + 1,
        }
        return jsonResponse(policy)
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })

    renderSettings()

    await selectBranch(user, BRANCH_A.name)
    await user.type(await screen.findByRole('textbox', { name: 'deviceLabel' }), 'Lobby')
    await user.click(screen.getByRole('button', { name: 'registerDisplay' }))
    expect(await screen.findByText(token)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'dismissPairing' }))
    expect(screen.queryByText(token)).toBeNull()

    const labelInput = screen.getByRole('textbox', { name: 'deviceLabel' })
    await user.clear(labelInput)
    await user.type(labelInput, 'Lobby 2')
    await user.click(screen.getByRole('button', { name: 'registerDisplay' }))
    expect(await screen.findByText(token)).toBeInTheDocument()

    await user.click(screen.getByRole('switch', { name: 'enabled' }))
    await user.click(screen.getByRole('button', { name: 'savePolicy' }))
    await waitFor(() => expect(findFetchCalls(fetchMock, 'PUT', POLICY_URL)).toHaveLength(1))
    expect(parseBody(findFetchCalls(fetchMock, 'PUT', POLICY_URL)[0])).toEqual({
      branchId: BRANCH_A.id,
      enabled: false,
      orderTypes: ['takeaway'],
      expectedRevision: 1,
    })
    expect(screen.queryByText(token)).toBeNull()
  })

  it('reassigns a display with distinct source/target branches and device revision, handling scope refusals', async () => {
    const user = userEvent.setup()
    let displaysA: StaffDisplay[] = [
      { id: DISPLAY_ID_1, branchId: BRANCH_A.id, label: 'Moveable Screen', deviceRevision: 2, state: 'active' },
    ]
    let displaysB: StaffDisplay[] = []
    let failReassign = true
    const movedToken = fakePairing('moved1')

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.pathname === EFFECTIVE_PERMISSIONS_URL) return jsonResponse(effectivePayload())
      if (url.pathname === BRANCHES_URL) return jsonResponse({ branches: [BRANCH_A, BRANCH_B] })
      if (url.pathname === DISPLAYS_URL) {
        const branchId = url.searchParams.get('branchId')
        return branchId === BRANCH_A.id
          ? jsonResponse({
              policy: { branchId: BRANCH_A.id, enabled: true, orderTypes: ['takeaway'], revision: 1 },
              displays: displaysA,
            })
          : jsonResponse({
              policy: { branchId: BRANCH_B.id, enabled: true, orderTypes: ['delivery'], revision: 1 },
              displays: displaysB,
            })
      }
      if (url.pathname === `${DISPLAYS_URL}/${DISPLAY_ID_1}/reassign` && init?.method === 'POST') {
        if (failReassign) {
          failReassign = false
          return refusalResponse(403, 'BRANCH_OUT_OF_SCOPE')
        }
        const moved: StaffDisplay = {
          id: DISPLAY_ID_1,
          branchId: BRANCH_B.id,
          label: 'Moveable Screen',
          deviceRevision: 3,
          state: 'pending',
        }
        displaysA = []
        displaysB = [moved]
        return jsonResponse({
          display: moved,
          pairing: movedToken,
          pairingExpiresAt: futurePairingExpiry(),
        })
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })

    renderSettings()

    await selectBranch(user, BRANCH_A.name)
    await screen.findByText('Moveable Screen')
    const row = findDeviceRegion('Moveable Screen')
    await user.click(within(row).getByRole('combobox', { name: 'targetBranch' }))
    expect(screen.queryByRole('option', { name: new RegExp(BRANCH_A.name) })).toBeNull()
    await user.click(await screen.findByRole('option', { name: new RegExp(BRANCH_B.name) }))
    await user.click(within(row).getByRole('button', { name: 'reassignDisplay' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('errors.BRANCH_OUT_OF_SCOPE')
    expect(screen.getByText('Moveable Screen')).toBeInTheDocument()

    await user.click(within(findDeviceRegion('Moveable Screen')).getByRole('button', { name: 'reassignDisplay' }))
    expect(await screen.findByText(movedToken)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'revokeDisplay' })).toBeNull()
    const reassignCalls = findFetchCalls(fetchMock, 'POST', `${DISPLAYS_URL}/${DISPLAY_ID_1}/reassign`)
    expect(reassignCalls).toHaveLength(2)
    expect(parseBody(reassignCalls[0])).toEqual({
      branchId: BRANCH_A.id,
      targetBranchId: BRANCH_B.id,
      expectedDeviceRevision: 2,
    })
    expect(parseBody(reassignCalls[1])).toEqual({
      branchId: BRANCH_A.id,
      targetBranchId: BRANCH_B.id,
      expectedDeviceRevision: 2,
    })

    await selectBranch(user, BRANCH_B.name)
    await screen.findByText('Moveable Screen')
    const movedRow = findDeviceRegion('Moveable Screen')
    expect(within(movedRow).getByText('states.pending')).toBeInTheDocument()
  })

  it('revokes devices permanently, allows cleanup on disabled policies, and hides raw server errors', async () => {
    const user = userEvent.setup()
    let displays: StaffDisplay[] = [
      { id: DISPLAY_ID_1, branchId: BRANCH_A.id, label: 'Disabled Branch Screen', deviceRevision: 5, state: 'expired' },
    ]
    let failRevokeRaw = true

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.pathname === EFFECTIVE_PERMISSIONS_URL) return jsonResponse(effectivePayload())
      if (url.pathname === BRANCHES_URL) return jsonResponse({ branches: [BRANCH_A] })
      if (url.pathname === DISPLAYS_URL) {
        return jsonResponse({
          policy: { branchId: BRANCH_A.id, enabled: false, orderTypes: ['takeaway'], revision: 3 },
          displays,
        })
      }
      if (url.pathname === `${DISPLAYS_URL}/${DISPLAY_ID_1}/revoke` && init?.method === 'POST') {
        if (failRevokeRaw) {
          failRevokeRaw = false
          return jsonResponse({ error: 'Internal SQL detail' }, 500)
        }
        const revoked: StaffDisplay = {
          id: DISPLAY_ID_1,
          branchId: BRANCH_A.id,
          label: 'Disabled Branch Screen',
          deviceRevision: 6,
          state: 'revoked',
        }
        displays = [revoked]
        return jsonResponse(revoked)
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })

    renderSettings()

    await selectBranch(user, BRANCH_A.name)
    await screen.findByText('Disabled Branch Screen')
    const row = findDeviceRegion('Disabled Branch Screen')
    expectActionUnavailable(document.body, 'registerDisplay')
    expectActionUnavailable(row, 'pairDisplay')

    await user.click(within(row).getByRole('button', { name: 'revokeDisplay' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('errors.generic')
    expect(alert).not.toHaveTextContent('Internal SQL detail')

    await user.click(within(findDeviceRegion('Disabled Branch Screen')).getByRole('button', { name: 'revokeDisplay' }))
    await waitFor(() => {
      expect(within(findDeviceRegion('Disabled Branch Screen')).getByText('states.revoked')).toBeInTheDocument()
    })
    const revokedRow = findDeviceRegion('Disabled Branch Screen')
    expectActionUnavailable(revokedRow, 'pairDisplay')
    expectActionUnavailable(revokedRow, 'reassignDisplay')
    expectActionUnavailable(revokedRow, 'revokeDisplay')
    expect(parseBody(findFetchCalls(fetchMock, 'POST', `${DISPLAYS_URL}/${DISPLAY_ID_1}/revoke`)[1])).toEqual({
      branchId: BRANCH_A.id,
      expectedDeviceRevision: 5,
    })
  })

  it.each([
    {
      label: 'already expired',
      pairingExpiresAt: () => new Date(Date.now() - 60_000).toISOString(),
    },
    {
      label: 'invalid',
      pairingExpiresAt: () => 'not-a-date',
    },
  ])('never displays a pairing token when issuance expiry is $label', async ({
    pairingExpiresAt,
  }) => {
    const user = userEvent.setup()
    const token = fakePairing('badexp')
    const registerResponse = deferred<Response>()

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.pathname === EFFECTIVE_PERMISSIONS_URL) return jsonResponse(effectivePayload())
      if (url.pathname === BRANCHES_URL) return jsonResponse({ branches: [BRANCH_A] })
      if (url.pathname === DISPLAYS_URL && (init?.method ?? 'GET') === 'GET') {
        return jsonResponse({
          policy: { branchId: BRANCH_A.id, enabled: true, orderTypes: ['takeaway'], revision: 1 },
          displays: [],
        })
      }
      if (url.pathname === DISPLAYS_URL && init?.method === 'POST') {
        return registerResponse.promise
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })

    renderSettings()

    await selectBranch(user, BRANCH_A.name)
    await user.type(await screen.findByRole('textbox', { name: 'deviceLabel' }), 'Expired Screen')
    await user.click(screen.getByRole('button', { name: 'registerDisplay' }))
    await waitFor(() => expect(findFetchCalls(fetchMock, 'POST', DISPLAYS_URL)).toHaveLength(1))

    const created: StaffDisplay = {
      id: DISPLAY_ID_1,
      branchId: BRANCH_A.id,
      label: 'Expired Screen',
      deviceRevision: 1,
      state: 'pending',
    }
    await act(async () => {
      registerResponse.resolve(
        jsonResponse(
          { display: created, pairing: token, pairingExpiresAt: pairingExpiresAt() },
          201,
        ),
      )
      await registerResponse.promise
    })
    await flushMicrotasks()

    expect(screen.queryByText(token)).toBeNull()
    expect(screen.queryByRole('button', { name: 'dismissPairing' })).toBeNull()
  })

  it('never displays a stale pairing token when a branch A registration resolves after switching to branch B', async () => {
    const user = userEvent.setup()
    const slowRegisterA = deferred<Response>()
    const branchBRead = deferred<Response>()
    const staleTokenA = fakePairing('staleA')

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.pathname === EFFECTIVE_PERMISSIONS_URL) return jsonResponse(effectivePayload())
      if (url.pathname === BRANCHES_URL) return jsonResponse({ branches: [BRANCH_A, BRANCH_B] })
      if (url.pathname === DISPLAYS_URL && (init?.method ?? 'GET') === 'GET') {
        const branchId = url.searchParams.get('branchId')
        if (branchId === BRANCH_A.id) {
          return jsonResponse({
            policy: { branchId: BRANCH_A.id, enabled: true, orderTypes: ['takeaway'], revision: 1 },
            displays: [],
          })
        }
        if (branchId === BRANCH_B.id) {
          return branchBRead.promise
        }
      }
      if (url.pathname === DISPLAYS_URL && init?.method === 'POST') {
        return slowRegisterA.promise
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })

    renderSettings()

    await selectBranch(user, BRANCH_A.name)
    await user.type(await screen.findByRole('textbox', { name: 'deviceLabel' }), 'Slow Counter')
    await user.click(screen.getByRole('button', { name: 'registerDisplay' }))
    await waitFor(() => expect(findFetchCalls(fetchMock, 'POST', DISPLAYS_URL)).toHaveLength(1))
    expect(parseBody(findFetchCalls(fetchMock, 'POST', DISPLAYS_URL)[0])).toEqual({
      branchId: BRANCH_A.id,
      label: 'Slow Counter',
      expectedPolicyRevision: 1,
    })

    await selectBranch(user, BRANCH_B.name)
    await waitFor(() => {
      const bCalls = findFetchCalls(fetchMock, 'GET', DISPLAYS_URL).filter(
        ([input]) => requestUrl(input).searchParams.get('branchId') === BRANCH_B.id,
      )
      expect(bCalls).toHaveLength(1)
    })

    await act(async () => {
      branchBRead.resolve(jsonResponse({
        policy: { branchId: BRANCH_B.id, enabled: true, orderTypes: ['delivery'], revision: 3 },
        displays: [],
      }))
      await branchBRead.promise
    })
    await flushMicrotasks()

    expect(await screen.findByRole('checkbox', { name: 'orderTypes.delivery' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('checkbox', { name: 'orderTypes.takeaway' })).toHaveAttribute('aria-checked', 'false')

    await act(async () => {
      slowRegisterA.resolve(jsonResponse({
        display: {
          id: DISPLAY_ID_1,
          branchId: BRANCH_A.id,
          label: 'Slow Counter',
          deviceRevision: 1,
          state: 'pending',
        },
        pairing: staleTokenA,
        pairingExpiresAt: futurePairingExpiry(),
      }, 201))
      await slowRegisterA.promise
    })
    await flushMicrotasks()

    expect(screen.queryByText(staleTokenA)).toBeNull()
    expect(screen.queryByRole('button', { name: 'dismissPairing' })).toBeNull()
    expect(screen.queryByText('Slow Counter')).toBeNull()
    expect(screen.getByRole('checkbox', { name: 'orderTypes.delivery' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('checkbox', { name: 'orderTypes.takeaway' })).toHaveAttribute('aria-checked', 'false')
  })

  it('clears tenant A branches, labels, controls, and pairing material when switching to tenant B while B branches load', async () => {
    const user = userEvent.setup()
    const tenantBEffective = deferred<Response>()
    const tenantBBranches = deferred<Response>()
    const branchTenantB: OutputBranch = {
      id: '44444444-4444-4444-8444-444444444444',
      name: 'Tenant B Patio',
      nameAr: null,
      outputMode: { kitchen: 'kds', receipt: 'browser' },
    }
    const tokenA = fakePairing('tenantA')
    let activeTenant = 'tenant-1'

    const countBranchReads = (branchId: string) =>
      findFetchCalls(fetchMock, 'GET', DISPLAYS_URL).filter(
        ([input]) => requestUrl(input).searchParams.get('branchId') === branchId,
      ).length

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.pathname === EFFECTIVE_PERMISSIONS_URL) {
        return activeTenant === 'tenant-1'
          ? jsonResponse(effectivePayload())
          : tenantBEffective.promise
      }
      if (url.pathname === BRANCHES_URL) {
        return activeTenant === 'tenant-1'
          ? jsonResponse({ branches: [BRANCH_A, BRANCH_B] })
          : tenantBBranches.promise
      }
      if (url.pathname === DISPLAYS_URL && (init?.method ?? 'GET') === 'GET') {
        const branchId = url.searchParams.get('branchId')
        if (branchId === BRANCH_A.id) {
          return jsonResponse({
            policy: { branchId: BRANCH_A.id, enabled: true, orderTypes: ['takeaway'], revision: 1 },
            displays: [],
          })
        }
        if (branchId === branchTenantB.id) {
          return jsonResponse({
            policy: { branchId: branchTenantB.id, enabled: true, orderTypes: ['drive_through'], revision: 2 },
            displays: [
              {
                id: DISPLAY_ID_2,
                branchId: branchTenantB.id,
                label: 'Tenant B Screen',
                deviceRevision: 1,
                state: 'active',
              },
            ],
          })
        }
      }
      if (url.pathname === DISPLAYS_URL && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { branchId: string; label: string }
        const created: StaffDisplay = {
          id: DISPLAY_ID_1,
          branchId: body.branchId,
          label: body.label,
          deviceRevision: 1,
          state: 'pending',
        }
        return jsonResponse({ display: created, pairing: tokenA, pairingExpiresAt: futurePairingExpiry() }, 201)
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })

    const { rerender } = renderSettings()

    await selectBranch(user, BRANCH_A.name)
    await user.type(await screen.findByRole('textbox', { name: 'deviceLabel' }), 'Tenant A Counter')
    await user.click(screen.getByRole('button', { name: 'registerDisplay' }))
    expect(await screen.findByText(tokenA)).toBeInTheDocument()
    expect(screen.getByText('Tenant A Counter')).toBeInTheDocument()

    const effectiveCallsBeforeSwitch = findFetchCalls(fetchMock, 'GET', EFFECTIVE_PERMISSIONS_URL).length
    const branchCallsBeforeSwitch = findFetchCalls(fetchMock, 'GET', BRANCHES_URL).length
    const aReadsBeforeSwitch = countBranchReads(BRANCH_A.id)

    // Switch both session and CompanyContextProvider on the same mounted instance.
    activeTenant = 'tenant-2'
    setSession({ id: 'user-b', tenantId: 'tenant-2', role: 'manager' })
    rerender(
      <CompanyContextProvider
        value={{
          ...BASE_COMPANY,
          userId: 'user-b',
          tenantId: 'tenant-2',
          tenantSlug: 'tenant-b',
          tenantName: 'Tenant B',
          role: 'manager',
        }}
      >
        <DisplaySettings />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(findFetchCalls(fetchMock, 'GET', EFFECTIVE_PERMISSIONS_URL)).toHaveLength(
        effectiveCallsBeforeSwitch + 1,
      )
    })
    await act(async () => {
      tenantBEffective.resolve(jsonResponse(effectivePayload()))
      await tenantBEffective.promise
    })
    await flushMicrotasks()

    await waitFor(() => {
      expect(findFetchCalls(fetchMock, 'GET', BRANCHES_URL)).toHaveLength(
        branchCallsBeforeSwitch + 1,
      )
    })
    await flushMicrotasks()

    // While tenant B branches are loading, no tenant A branches, labels, controls, pairing, or reads may remain.
    expectNoManagementControls()
    expect(screen.queryByRole('textbox', { name: 'deviceLabel' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'dismissPairing' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'pairDisplay' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'reassignDisplay' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'revokeDisplay' })).toBeNull()
    expect(screen.queryByRole('option', { name: new RegExp(BRANCH_A.name) })).toBeNull()
    expect(screen.queryByRole('option', { name: new RegExp(BRANCH_B.name) })).toBeNull()
    expect(screen.queryByText(BRANCH_A.name)).toBeNull()
    expect(screen.queryByText(BRANCH_B.name)).toBeNull()
    expect(screen.queryByText('Tenant A Counter')).toBeNull()
    expect(screen.queryByText(tokenA)).toBeNull()
    expect(countBranchReads(BRANCH_A.id)).toBe(aReadsBeforeSwitch)
    expect(countBranchReads(BRANCH_B.id)).toBe(0)
    expect(countBranchReads(branchTenantB.id)).toBe(0)

    await act(async () => {
      tenantBBranches.resolve(jsonResponse({ branches: [branchTenantB] }))
      await tenantBBranches.promise
    })
    await flushMicrotasks()

    const trigger = await screen.findByRole('combobox', { name: 'branch' })
    await user.click(trigger)
    expect(screen.queryByRole('option', { name: new RegExp(BRANCH_A.name) })).toBeNull()
    expect(screen.queryByRole('option', { name: new RegExp(BRANCH_B.name) })).toBeNull()
    await user.click(await screen.findByRole('option', { name: new RegExp(branchTenantB.name) }))

    expect(await screen.findByRole('checkbox', { name: 'orderTypes.drive_through' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('checkbox', { name: 'orderTypes.takeaway' })).toHaveAttribute('aria-checked', 'false')
    expect(await screen.findByText('Tenant B Screen')).toBeInTheDocument()
    expect(screen.queryByText(tokenA)).toBeNull()
    expect(screen.queryByText('Tenant A Counter')).toBeNull()
    expect(countBranchReads(BRANCH_A.id)).toBe(aReadsBeforeSwitch)
    expect(countBranchReads(BRANCH_B.id)).toBe(0)
    expect(countBranchReads(branchTenantB.id)).toBeGreaterThanOrEqual(1)
  })
})

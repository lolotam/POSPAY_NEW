import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

let mockAccess = {
  configure: false,
  takeOrders: false,
  settle: false,
  prepare: false,
  cancelSubmitted: false,
  refund: false,
  void: false,
  viewCommercialReports: false,
}

jest.mock('@/hooks/usePermission', () => ({
  useDeliveryPlatformAccess: () => mockAccess,
}))

const mockRealtime: {
  refresh: null | ((context?: { source: string; fresh?: boolean; since?: number }) => unknown)
} = { refresh: null }
const mockUnsavedChangesWarning = jest.fn()

jest.mock('@/hooks', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react')
  return {
    useRealtimeData: (
      refresh: (context?: { source: string; fresh?: boolean; since?: number }) => unknown,
      options?: { enabled?: boolean; refreshOnMount?: boolean },
    ) => {
      mockRealtime.refresh = refresh
      const loadOnMount = options?.enabled !== false && options?.refreshOnMount !== false
      useEffect(() => {
        if (loadOnMount) void refresh()
      }, [refresh, loadOnMount])
      return { refresh }
    },
    useUnsavedChangesWarning: (...args: unknown[]) => mockUnsavedChangesWarning(...args),
  }
})

jest.mock('@/hooks/useFormatting', () => ({
  useFormatting: () => ({
    formatCivilDate: (value: string) => value,
  }),
}))

jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: ReactNode }) => <>{children}</>,
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

import { DeliveryPlatformSettings } from '@/components/restaurant/DeliveryPlatformSettings'
import AccountingSettingsPage from '@/app/c/[slug]/accounting/settings/page'

const FULL_ACCESS = {
  configure: true,
  takeOrders: true,
  settle: true,
  prepare: true,
  cancelSubmitted: true,
  refund: true,
  void: true,
  viewCommercialReports: true,
}

const NO_ACCESS = {
  configure: false,
  takeOrders: false,
  settle: false,
  prepare: false,
  cancelSubmitted: false,
  refund: false,
  void: false,
  viewCommercialReports: false,
}

const BRANCH_A = { id: 'branch-a', name: 'Main Branch' }
const BRANCH_B = { id: 'branch-b', name: 'Salmiya Branch' }

const TALABAT = {
  id: 'platform-talabat',
  name: 'Talabat',
  active: true,
  revision: 1,
  branches: [
    { branchId: BRANCH_A.id, enabled: true, commissionPercent: '20.00', revision: 1 },
    { branchId: BRANCH_B.id, enabled: true, commissionPercent: '22.50', revision: 1 },
  ],
}

const DELIVEROO = {
  id: 'platform-deliveroo',
  name: 'Deliveroo',
  active: true,
  revision: 1,
  branches: [
    { branchId: BRANCH_A.id, enabled: true, commissionPercent: '15.00', revision: 1 },
    { branchId: BRANCH_B.id, enabled: false, commissionPercent: '0.00', revision: 1 },
  ],
}

const CATALOGUE = {
  branches: [BRANCH_A, BRANCH_B],
  platforms: [TALABAT, DELIVEROO],
}

const ACCOUNTING_IDS = {
  clearing: 'account-clearing',
  receivable: 'account-receivable',
  temporary: 'account-temporary',
  cash: 'account-cash',
  bank: 'account-bank',
  stock: 'account-stock',
  fixed: 'account-fixed',
  income: 'account-income',
  group: 'account-group',
  inactive: 'account-inactive',
}

const ACCOUNTS = [
  {
    id: ACCOUNTING_IDS.clearing,
    accountNumber: '1150',
    name: 'Platform Clearing',
    rootType: 'asset',
    accountType: 'current_asset',
    isGroup: false,
    isActive: true,
  },
  {
    id: ACCOUNTING_IDS.receivable,
    accountNumber: '1100',
    name: 'Platform Receivable',
    rootType: 'asset',
    accountType: 'receivable',
    isGroup: false,
    isActive: true,
  },
  {
    id: ACCOUNTING_IDS.temporary,
    accountNumber: '1190',
    name: 'Platform Temporary',
    rootType: 'asset',
    accountType: 'temporary',
    isGroup: false,
    isActive: true,
  },
  {
    id: ACCOUNTING_IDS.cash,
    accountNumber: '1200',
    name: 'Cash Drawer',
    rootType: 'asset',
    accountType: 'cash',
    isGroup: false,
    isActive: true,
  },
  {
    id: ACCOUNTING_IDS.bank,
    accountNumber: '1210',
    name: 'Bank Account',
    rootType: 'asset',
    accountType: 'bank',
    isGroup: false,
    isActive: true,
  },
  {
    id: ACCOUNTING_IDS.stock,
    accountNumber: '1400',
    name: 'Inventory Stock',
    rootType: 'asset',
    accountType: 'stock',
    isGroup: false,
    isActive: true,
  },
  {
    id: ACCOUNTING_IDS.fixed,
    accountNumber: '1500',
    name: 'Fixed Assets',
    rootType: 'asset',
    accountType: 'fixed_asset',
    isGroup: false,
    isActive: true,
  },
  {
    id: ACCOUNTING_IDS.income,
    accountNumber: '4100',
    name: 'Sales Revenue',
    rootType: 'income',
    accountType: 'income_account',
    isGroup: false,
    isActive: true,
  },
  {
    id: ACCOUNTING_IDS.group,
    accountNumber: '1999',
    name: 'Group Assets',
    rootType: 'asset',
    accountType: 'current_asset',
    isGroup: true,
    isActive: true,
  },
  {
    id: ACCOUNTING_IDS.inactive,
    accountNumber: '1180',
    name: 'Inactive Clearing',
    rootType: 'asset',
    accountType: 'current_asset',
    isGroup: false,
    isActive: false,
  },
]

function makeAccountingSettings(overrides: Record<string, unknown> = {}) {
  return {
    id: 'settings-1',
    defaultReceivableAccountId: null,
    defaultPayableAccountId: null,
    defaultIncomeAccountId: null,
    deliveryRevenueAccountId: null,
    platformClearingAccountId: ACCOUNTING_IDS.clearing,
    defaultExpenseAccountId: null,
    defaultCashAccountId: null,
    defaultBankAccountId: null,
    defaultTaxAccountId: null,
    defaultCOGSAccountId: null,
    defaultRoundOffAccountId: null,
    defaultStockAccountId: null,
    defaultWriteOffAccountId: null,
    defaultAdvanceReceivedAccountId: null,
    defaultAdvancePaidAccountId: null,
    defaultSalaryPayableAccountId: null,
    defaultStatutoryPayableAccountId: null,
    defaultSalaryExpenseAccountId: null,
    defaultEmployerContributionAccountId: null,
    defaultEmployeeAdvanceAccountId: null,
    defaultGiftCardLiabilityAccountId: null,
    defaultCashOverShortAccountId: null,
    defaultTaxTemplateId: null,
    defaultPurchaseTaxTemplateId: null,
    defaultCostCenterId: null,
    defaultStockAdjustmentAccountId: null,
    currentFiscalYearId: null,
    autoPostSales: true,
    autoPostPurchases: false,
    ...overrides,
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    json: async () => body,
  } as Response
}

function refreshedCatalogue() {
  return {
    ...CATALOGUE,
    platforms: [
      {
        ...TALABAT,
        revision: 2,
        branches: [
          { ...TALABAT.branches[0], revision: 2, commissionPercent: '27.00' },
          TALABAT.branches[1],
        ],
      },
      DELIVEROO,
    ],
  }
}

function responseWithDeferredJson(
  status: number,
  body: Promise<unknown>,
  onJson: () => void = () => {},
): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    json: () => {
      onJson()
      return body
    },
  } as Response
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const company = {
  tenantId: 'tenant-1',
  tenantSlug: 'shop',
  tenantName: 'Shop',
  businessType: 'restaurant',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD.MM.YYYY',
  timeFormat: '24h',
}

function renderAccountingPage() {
  return renderWithIntl(
    <CompanyContextProvider value={company}>
      <AccountingSettingsPage />
    </CompanyContextProvider>,
  )
}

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
  if (typeof global.CSS === 'undefined') {
    Object.defineProperty(global, 'CSS', {
      configurable: true,
      value: { supports: () => false },
    })
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

const originalFetch = global.fetch

beforeEach(() => {
  jest.clearAllMocks()
  mockAccess = FULL_ACCESS
  mockRealtime.refresh = null
})

afterEach(() => {
  global.fetch = originalFetch
  cleanup()
})

function mockCatalogueFetch(
  handler?: (
    url: string,
    init: RequestInit | undefined,
    call: number,
  ) => Response | Promise<Response>,
) {
  let calls = 0
  const fetchMock = jest.fn(async (input: unknown, init?: RequestInit) => {
    calls += 1
    const url = String(input)
    if (handler) return handler(url, init, calls)
    if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
      return jsonResponse(CATALOGUE)
    }
    if (url.startsWith('/api/restaurant/delivery-platforms/') && init?.method === 'PUT') {
      return jsonResponse(CATALOGUE.platforms[0])
    }
    throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

function putBodies(fetchMock: jest.Mock): Record<string, unknown>[] {
  return fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>)
}

function platformCardFor(name: string): HTMLElement {
  const nameInput = screen.getAllByRole('textbox', { name: 'Platform name' })
    .find((element) => (element as HTMLInputElement).value === name)
  if (!nameInput) throw new Error(`Platform name input not found: ${name}`)
  let node = nameInput.parentElement
  while (node && !(
    within(node).queryByRole('button', { name: `Save ${name}` }) &&
    within(node).queryByRole('combobox', { name: 'Choose a branch' })
  )) {
    node = node.parentElement
  }
  if (!node) throw new Error(`Platform card not found: ${name}`)
  return node
}

function expectLocked(control: HTMLElement): void {
  const locked = (control as HTMLButtonElement).disabled ||
    control.getAttribute('aria-disabled') === 'true' ||
    control.hasAttribute('data-disabled')
  expect(locked).toBe(true)
}

function expectUnlocked(control: HTMLElement): void {
  const locked = (control as HTMLButtonElement).disabled ||
    control.getAttribute('aria-disabled') === 'true' ||
    control.hasAttribute('data-disabled')
  expect(locked).toBe(false)
}

describe('DeliveryPlatformSettings owner UI (T017)', () => {
  it('withholds every read and clears displayed commercial values when configure authority is lost', async () => {
    mockAccess = NO_ACCESS
    const fetchMock = mockCatalogueFetch()

    const view = renderWithIntl(<DeliveryPlatformSettings />)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
    expect(screen.queryByText(/22\.50/)).toBeNull()

    mockAccess = FULL_ACCESS
    view.rerender(<DeliveryPlatformSettings />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/restaurant/delivery-platforms',
      expect.objectContaining({ cache: 'no-store' }),
    ))
    const rate = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(rate).toHaveValue('20.00')

    mockAccess = NO_ACCESS
    view.rerender(<DeliveryPlatformSettings />)
    expect(screen.queryByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })).toBeNull()
    expect(screen.queryByDisplayValue('20.00')).toBeNull()
    expect(screen.queryByText(/22\.50/)).toBeNull()
  })

  it('clears loaded commercial rows on configure revocation and requires a fresh read after restore', async () => {
    const refreshed = deferred<Response>()
    let calls = 0
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        calls += 1
        return calls === 1 ? jsonResponse(CATALOGUE) : refreshed.promise
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    mockAccess = FULL_ACCESS
    const view = renderWithIntl(<DeliveryPlatformSettings />)
    const initial = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(initial).toHaveValue('20.00')

    mockAccess = NO_ACCESS
    view.rerender(<DeliveryPlatformSettings />)
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
    expect(screen.queryByDisplayValue('20.00')).toBeNull()

    mockAccess = FULL_ACCESS
    view.rerender(<DeliveryPlatformSettings />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
    expect(screen.queryByDisplayValue('20.00')).toBeNull()

    await act(async () => {
      refreshed.resolve(jsonResponse({
        ...CATALOGUE,
        platforms: [
          {
            ...TALABAT,
            branches: [
              { ...TALABAT.branches[0], commissionPercent: '33.00' },
              TALABAT.branches[1],
            ],
          },
          DELIVEROO,
        ],
      }))
      await Promise.resolve()
    })
    const updated = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    await waitFor(() => expect(updated).toHaveValue('33.00'))
  })

  it('drops a late catalogue response that resolves after configure was revoked', async () => {
    const firstJson = deferred<Record<string, unknown>>()
    const second = deferred<Response>()
    let calls = 0
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        calls += 1
        if (calls === 1) {
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: () => firstJson.promise,
          } as Response
        }
        return second.promise
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    mockAccess = FULL_ACCESS
    const view = renderWithIntl(<DeliveryPlatformSettings />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    mockAccess = NO_ACCESS
    view.rerender(<DeliveryPlatformSettings />)
    await act(async () => {
      firstJson.resolve(CATALOGUE)
      await Promise.resolve()
    })
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
    expect(screen.queryByDisplayValue('20.00')).toBeNull()

    mockAccess = FULL_ACCESS
    view.rerender(<DeliveryPlatformSettings />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
    expect(screen.queryByDisplayValue('20.00')).toBeNull()

    await act(async () => {
      second.resolve(jsonResponse({
        ...CATALOGUE,
        platforms: [
          {
            ...TALABAT,
            branches: [
              { ...TALABAT.branches[0], commissionPercent: '31.50' },
              TALABAT.branches[1],
            ],
          },
          DELIVEROO,
        ],
      }))
      await Promise.resolve()
    })
    const current = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    await waitFor(() => expect(current).toHaveValue('31.50'))
  })

  it('drops an older generation after its JSON resolves behind a newer reload', async () => {
    mockAccess = FULL_ACCESS
    const olderJson = deferred<Record<string, unknown>>()
    let gets = 0
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        if (gets === 1) return jsonResponse(CATALOGUE)
        if (gets === 2) {
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: () => olderJson.promise,
          } as Response
        }
        return jsonResponse({
          ...CATALOGUE,
          platforms: [
            {
              ...TALABAT,
              revision: 2,
              branches: [
                { ...TALABAT.branches[0], revision: 2, commissionPercent: '44.00' },
                TALABAT.branches[1],
              ],
            },
            DELIVEROO,
          ],
        })
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const input = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(input).toHaveValue('20.00')

    await act(async () => {
      void mockRealtime.refresh?.({ source: 'event', fresh: true, since: Date.now() })
    })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(gets).toBe(2)

    await act(async () => {
      void mockRealtime.refresh?.({ source: 'event', fresh: true, since: Date.now() })
    })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    const updated = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    await waitFor(() => expect(updated).toHaveValue('44.00'))

    await act(async () => {
      olderJson.resolve(CATALOGUE)
      await Promise.resolve()
    })
    await waitFor(() => expect(updated).toHaveValue('44.00'))
  })

  it('refreshes the catalogue when a realtime settings event arrives', async () => {
    mockAccess = FULL_ACCESS
    let calls = 0
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        calls += 1
        return jsonResponse(calls === 1
          ? CATALOGUE
          : {
              ...CATALOGUE,
              platforms: [
                {
                  ...TALABAT,
                  revision: 2,
                  branches: [
                    { ...TALABAT.branches[0], revision: 2, commissionPercent: '27.00' },
                    TALABAT.branches[1],
                  ],
                },
                DELIVEROO,
              ],
            })
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const initial = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(initial).toHaveValue('20.00')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await act(async () => {
      await mockRealtime.refresh?.({ source: 'event', fresh: true, since: Date.now() })
    })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const updated = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    await waitFor(() => expect(updated).toHaveValue('27.00'))
  })

  it('drops a stale save response that resolves its JSON after revocation and a newer reload', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const staleBody = deferred<Record<string, unknown>>()
    let markJsonStarted!: () => void
    const jsonStarted = new Promise<void>((resolve) => {
      markJsonStarted = resolve
    })
    let gets = 0
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        return jsonResponse(gets === 1 ? CATALOGUE : refreshedCatalogue())
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        return responseWithDeferredJson(200, staleBody.promise, markJsonStarted)
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    const view = renderWithIntl(<DeliveryPlatformSettings />)
    const initial = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    fireEvent.input(initial, { target: { value: '99.00' } })
    await user.click(screen.getByRole('button', { name: 'Save Talabat' }))
    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(1))
    await act(async () => {
      await jsonStarted
    })

    mockAccess = NO_ACCESS
    view.rerender(<DeliveryPlatformSettings />)
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
    expect(screen.queryByDisplayValue('99.00')).toBeNull()

    mockAccess = FULL_ACCESS
    view.rerender(<DeliveryPlatformSettings />)
    const reloaded = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    await waitFor(() => expect(reloaded).toHaveValue('27.00'))

    await act(async () => {
      staleBody.resolve({
        ...TALABAT,
        revision: 2,
        branches: [
          { ...TALABAT.branches[0], revision: 2, commissionPercent: '88.00' },
          TALABAT.branches[1],
        ],
      })
      await Promise.resolve()
    })
    const current = screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(current).toHaveValue('27.00')
    expect(screen.queryByDisplayValue('88.00')).toBeNull()
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeEnabled()
  })

  it('drops a stale create response that resolves its JSON after revocation and a newer reload', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const createdBody = deferred<Record<string, unknown>>()
    let markJsonStarted!: () => void
    const jsonStarted = new Promise<void>((resolve) => {
      markJsonStarted = resolve
    })
    let gets = 0
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        return jsonResponse(gets === 1 ? CATALOGUE : refreshedCatalogue())
      }
      if (url === '/api/restaurant/delivery-platforms' && init?.method === 'POST') {
        return responseWithDeferredJson(201, createdBody.promise, markJsonStarted)
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    const view = renderWithIntl(<DeliveryPlatformSettings />)
    await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    const createInput = screen.getAllByRole('textbox', { name: 'Platform name' })
      .find((element) => (element as HTMLInputElement).value === '')
    expect(createInput).toBeTruthy()
    fireEvent.input(createInput!, { target: { value: 'Careem' } })
    await user.click(screen.getByRole('button', { name: 'Add platform' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
    )).toBe(true))
    await act(async () => {
      await jsonStarted
    })

    mockAccess = NO_ACCESS
    view.rerender(<DeliveryPlatformSettings />)
    expect(screen.queryByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })).toBeNull()

    mockAccess = FULL_ACCESS
    view.rerender(<DeliveryPlatformSettings />)
    const reloaded = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    await waitFor(() => expect(reloaded).toHaveValue('27.00'))

    await act(async () => {
      createdBody.resolve({
        id: 'platform-careem',
        name: 'Careem',
        active: true,
        revision: 1,
        branches: [],
      })
      await Promise.resolve()
    })
    expect(screen.queryByRole('button', { name: 'Save Careem' })).toBeNull()
    expect(screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })).toHaveValue('27.00')
  })

  it('keeps unsaved edits and conflict locks across a disconnected background poll', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    let gets = 0
    const refreshed = refreshedCatalogue()
    mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        return jsonResponse(gets === 1 ? CATALOGUE : refreshed)
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        return jsonResponse({ error: 'Stale revision', code: 'CONFLICT' }, 409)
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const initial = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    fireEvent.input(initial, { target: { value: '99.00' } })

    await act(async () => {
      await mockRealtime.refresh?.({ source: 'poll', fresh: false, since: Date.now() })
    })
    const afterPoll = screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(afterPoll).toHaveValue('99.00')
    expect(screen.queryByDisplayValue('27.00')).toBeNull()
    await waitFor(() => expect(mockUnsavedChangesWarning).toHaveBeenLastCalledWith(
      true,
      expect.any(String),
    ))

    await user.click(screen.getByRole('button', { name: 'Save Talabat' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/changed|conflict|another user/i)
    await waitFor(() => expect(screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })).toBeDisabled())

    await act(async () => {
      await mockRealtime.refresh?.({ source: 'poll', fresh: false, since: Date.now() })
    })
    const conflicted = screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(conflicted).toHaveValue('99.00')
    expect(conflicted).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Reload/i })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(/changed|conflict|another user/i)
    expect(mockUnsavedChangesWarning).toHaveBeenLastCalledWith(true, expect.any(String))
  })

  it('protects edits made after a background poll started', async () => {
    mockAccess = FULL_ACCESS
    const pollResponse = deferred<Response>()
    let gets = 0
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        if (gets === 1) return jsonResponse(CATALOGUE)
        if (gets === 2) return pollResponse.promise
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const initial = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(initial).toHaveValue('20.00')

    await act(async () => {
      void mockRealtime.refresh?.({ source: 'poll', fresh: false, since: Date.now() })
      await Promise.resolve()
    })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))

    const editing = screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    fireEvent.input(editing, { target: { value: '99.00' } })

    await act(async () => {
      pollResponse.resolve(jsonResponse(refreshedCatalogue()))
      await Promise.resolve()
    })
    const kept = screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(kept).toHaveValue('99.00')
    expect(screen.queryByDisplayValue('27.00')).toBeNull()
    await waitFor(() => expect(mockUnsavedChangesWarning).toHaveBeenLastCalledWith(
      true,
      expect.any(String),
    ))
  })

  it('purges unsaved commercial edits on manual and forced refresh and fails closed', async () => {
    mockAccess = FULL_ACCESS
    const manualResponse = deferred<Response>()
    const eventResponse = deferred<Response>()
    let gets = 0
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        if (gets === 1) return jsonResponse(CATALOGUE)
        if (gets === 2) return manualResponse.promise
        if (gets === 3) return eventResponse.promise
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const initial = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    fireEvent.input(initial, { target: { value: '99.00' } })

    await act(async () => {
      void mockRealtime.refresh?.({ source: 'manual', fresh: true, since: Date.now() })
      await Promise.resolve()
    })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(screen.queryByDisplayValue('99.00')).toBeNull()
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
    await waitFor(() => expect(mockUnsavedChangesWarning).toHaveBeenLastCalledWith(
      false,
      expect.any(String),
    ))

    await act(async () => {
      manualResponse.resolve(jsonResponse(refreshedCatalogue()))
      await Promise.resolve()
    })
    const refreshed = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(refreshed).toHaveValue('27.00')

    fireEvent.input(refreshed, { target: { value: '88.00' } })
    await act(async () => {
      void mockRealtime.refresh?.({ source: 'event', fresh: true, since: Date.now() })
      await Promise.resolve()
    })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    expect(screen.queryByDisplayValue('88.00')).toBeNull()
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()

    await act(async () => {
      eventResponse.resolve(jsonResponse({ error: 'unavailable' }, 500))
      await Promise.resolve()
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(/failed|unavailable/i)
    expect(screen.queryByDisplayValue('88.00')).toBeNull()
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
  })

  it('clears commercial rows and draft immediately when a current save is denied and offers retry', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    let gets = 0
    mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        return jsonResponse(gets === 1 ? CATALOGUE : refreshedCatalogue())
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        return jsonResponse({ error: 'Forbidden' }, 403)
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const input = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    fireEvent.input(input, { target: { value: '99.00' } })
    await user.click(screen.getByRole('button', { name: 'Save Talabat' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/failed|unavailable/i)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
    expect(screen.queryByDisplayValue('99.00')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save Talabat' })).toBeNull()
    await waitFor(() => expect(mockUnsavedChangesWarning).toHaveBeenLastCalledWith(
      false,
      expect.any(String),
    ))

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    const refreshed = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(refreshed).toHaveValue('27.00')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('clears commercial rows and create draft immediately when a current create is denied and offers retry', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    let gets = 0
    mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        return jsonResponse(gets === 1 ? CATALOGUE : refreshedCatalogue())
      }
      if (url === '/api/restaurant/delivery-platforms' && init?.method === 'POST') {
        return jsonResponse({ error: 'Unauthorized' }, 401)
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    const createInput = screen.getAllByRole('textbox', { name: 'Platform name' })
      .find((element) => (element as HTMLInputElement).value === '')
    expect(createInput).toBeTruthy()
    fireEvent.input(createInput!, { target: { value: 'Careem' } })
    await user.click(screen.getByRole('button', { name: 'Add platform' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/failed|unavailable/i)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save Talabat' })).toBeNull()
    const remainingNames = screen.getAllByRole('textbox', { name: 'Platform name' })
    expect(remainingNames).toHaveLength(1)
    expect(remainingNames[0]).toHaveValue('')
    expect(screen.queryByDisplayValue('Careem')).toBeNull()
    await waitFor(() => expect(mockUnsavedChangesWarning).toHaveBeenLastCalledWith(
      false,
      expect.any(String),
    ))

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    const refreshed = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(refreshed).toHaveValue('27.00')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('does not let a stale save denial purge data refreshed after its reload', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const stalePut = deferred<Response>()
    let gets = 0
    let puts = 0
    mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        return jsonResponse(gets === 1 ? CATALOGUE : refreshedCatalogue())
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        puts += 1
        return stalePut.promise
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const input = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    fireEvent.input(input, { target: { value: '99.00' } })
    await user.click(screen.getByRole('button', { name: 'Save Talabat' }))
    await waitFor(() => expect(puts).toBe(1))

    await act(async () => {
      await mockRealtime.refresh?.({ source: 'event', fresh: true, since: Date.now() })
    })
    const refreshed = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(refreshed).toHaveValue('27.00')

    await act(async () => {
      stalePut.resolve(jsonResponse({ error: 'Forbidden' }, 403))
      await Promise.resolve()
      await Promise.resolve()
    })
    const current = screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(current).toHaveValue('27.00')
    expect(current).not.toBeDisabled()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeEnabled()
  })

  it('does not let a stale create denial purge data refreshed after its reload', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const stalePost = deferred<Response>()
    let gets = 0
    let posts = 0
    mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        return jsonResponse(gets === 1 ? CATALOGUE : refreshedCatalogue())
      }
      if (url === '/api/restaurant/delivery-platforms' && init?.method === 'POST') {
        posts += 1
        return stalePost.promise
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    const createInput = screen.getAllByRole('textbox', { name: 'Platform name' })
      .find((element) => (element as HTMLInputElement).value === '')
    expect(createInput).toBeTruthy()
    fireEvent.input(createInput!, { target: { value: 'Careem' } })
    await user.click(screen.getByRole('button', { name: 'Add platform' }))
    await waitFor(() => expect(posts).toBe(1))

    await act(async () => {
      await mockRealtime.refresh?.({ source: 'event', fresh: true, since: Date.now() })
    })
    const refreshed = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(refreshed).toHaveValue('27.00')

    await act(async () => {
      stalePost.resolve(jsonResponse({ error: 'Forbidden' }, 403))
      await Promise.resolve()
      await Promise.resolve()
    })
    const current = screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(current).toHaveValue('27.00')
    expect(current).not.toBeDisabled()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save Careem' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeEnabled()
  })

  it('purges dirty edits and conflict locks when a background poll receives 401 or 403', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    let gets = 0
    mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        if (gets === 2) return jsonResponse({ error: 'Forbidden' }, 403)
        if (gets === 4) return jsonResponse({ error: 'Unauthorized' }, 401)
        return jsonResponse(CATALOGUE)
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        return jsonResponse({ error: 'Stale revision', code: 'CONFLICT' }, 409)
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const initial = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    fireEvent.input(initial, { target: { value: '99.00' } })

    await act(async () => {
      await mockRealtime.refresh?.({ source: 'poll', fresh: false, since: Date.now() })
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(/failed|unavailable/i)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
    expect(screen.queryByDisplayValue('99.00')).toBeNull()
    await waitFor(() => expect(mockUnsavedChangesWarning).toHaveBeenLastCalledWith(
      false,
      expect.any(String),
    ))

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    const reloaded = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(reloaded).toHaveValue('20.00')
    fireEvent.input(reloaded, { target: { value: '21.00' } })
    await user.click(screen.getByRole('button', { name: 'Save Talabat' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/changed|conflict|another user/i)
    await waitFor(() => expect(screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })).toBeDisabled())

    await act(async () => {
      await mockRealtime.refresh?.({ source: 'poll', fresh: false, since: Date.now() })
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(/failed|unavailable/i)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
    expect(screen.queryByDisplayValue('21.00')).toBeNull()
    expect(screen.queryByRole('button', { name: /Reload/i })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save Talabat' })).toBeNull()
    await waitFor(() => expect(mockUnsavedChangesWarning).toHaveBeenLastCalledWith(
      false,
      expect.any(String),
    ))
  })

  it('does not let a poll that started clean overwrite a later successful save', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const pollResponse = deferred<Response>()
    let gets = 0
    let puts = 0
    mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        if (gets === 1) return jsonResponse(CATALOGUE)
        if (gets === 2) return pollResponse.promise
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        puts += 1
        return jsonResponse({
          ...TALABAT,
          revision: 2,
          branches: [
            { ...TALABAT.branches[0], revision: 2, commissionPercent: '28.00' },
            TALABAT.branches[1],
          ],
        })
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const initial = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(initial).toHaveValue('20.00')

    await act(async () => {
      void mockRealtime.refresh?.({ source: 'poll', fresh: false, since: Date.now() })
      await Promise.resolve()
    })
    await waitFor(() => expect(gets).toBe(2))

    fireEvent.input(initial, { target: { value: '28.00' } })
    await user.click(screen.getByRole('button', { name: 'Save Talabat' }))
    await waitFor(() => expect(puts).toBe(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeEnabled())
    expect(screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })).toHaveValue('28.00')

    await act(async () => {
      pollResponse.resolve(jsonResponse(refreshedCatalogue()))
      await Promise.resolve()
      await Promise.resolve()
    })
    const current = screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(current).toHaveValue('28.00')
    expect(screen.queryByDisplayValue('27.00')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeEnabled()
  })

  it('disables a branch through the switch and saves the disabled state', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        return jsonResponse(CATALOGUE)
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        return jsonResponse({
          ...TALABAT,
          revision: 2,
          branches: [
            { ...TALABAT.branches[0], enabled: false, revision: 2 },
            TALABAT.branches[1],
          ],
        })
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const toggle = await screen.findByRole('switch', { name: 'Talabat Main Branch enabled' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    await user.click(screen.getByRole('button', { name: 'Save Talabat' }))

    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(1))
    expect(putBodies(fetchMock)[0]).toMatchObject({ expectedRevision: 1 })
    expect(putBodies(fetchMock)[0].branches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        branchId: BRANCH_A.id,
        expectedRevision: 1,
        enabled: false,
        commissionPercent: '20.00',
      }),
    ]))
  })

  it('creates a platform through the owner form', async () => {
    mockAccess = FULL_ACCESS
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        return jsonResponse(CATALOGUE)
      }
      if (url === '/api/restaurant/delivery-platforms' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { name: string }
        return jsonResponse({
          id: 'platform-careem',
          name: body.name,
          active: true,
          revision: 1,
          branches: [],
        })
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    const nameInputs = screen.getAllByRole('textbox', { name: 'Platform name' })
    const createInput = nameInputs.find((input) => (input as HTMLInputElement).value === '')
    expect(createInput).toBeTruthy()
    fireEvent.input(createInput!, { target: { value: '  Careem  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add platform' }))

    await waitFor(() => expect(
      fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'POST'),
    ).toBe(true))
    const postInit = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
    )?.[1] as RequestInit
    expect(JSON.parse(String(postInit.body))).toEqual({
      name: 'Careem',
      active: true,
      branches: [],
    })
    await waitFor(() => expect(
      screen.getAllByRole('textbox', { name: 'Platform name' })
        .some((input) => (input as HTMLInputElement).value === 'Careem'),
    ).toBe(true))
  })

  it('renames a platform and refreshes the accepted name and revision', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    let saves = 0
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        return jsonResponse(CATALOGUE)
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        saves += 1
        return jsonResponse({
          ...TALABAT,
          name: saves === 1 ? 'Talabat Express' : 'Talabat Express 2',
          revision: saves === 1 ? 2 : 3,
        })
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    const talabatNameInput = screen.getAllByRole('textbox', { name: 'Platform name' })
      .find((input) => (input as HTMLInputElement).value === 'Talabat')
    expect(talabatNameInput).toBeTruthy()
    fireEvent.input(talabatNameInput!, { target: { value: '  Talabat Express  ' } })
    await user.click(screen.getByRole('button', { name: 'Save Talabat Express' }))

    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(1))
    expect(putBodies(fetchMock)[0]).toEqual({
      expectedRevision: 1,
      name: '  Talabat Express  ',
    })
    await waitFor(() => expect(
      screen.getAllByRole('textbox', { name: 'Platform name' })
        .some((input) => (input as HTMLInputElement).value === 'Talabat Express'),
    ).toBe(true))
    expect(screen.getByRole('button', { name: 'Save Talabat Express' })).toBeInTheDocument()

    const acceptedNameInput = screen.getAllByRole('textbox', { name: 'Platform name' })
      .find((input) => (input as HTMLInputElement).value === 'Talabat Express')
    fireEvent.input(acceptedNameInput!, { target: { value: 'Talabat Express 2' } })
    await user.click(screen.getByRole('button', { name: 'Save Talabat Express 2' }))

    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(2))
    expect(putBodies(fetchMock)[1]).toEqual({
      expectedRevision: 2,
      name: 'Talabat Express 2',
    })
    await waitFor(() => expect(
      screen.getAllByRole('textbox', { name: 'Platform name' })
        .some((input) => (input as HTMLInputElement).value === 'Talabat Express 2'),
    ).toBe(true))
  })

  it('adds an unlinked branch alongside a current-revision branch edit and saves both intents', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const BRANCH_C = { id: 'branch-c', name: 'Hawally Branch' }
    const singleBranchCatalogue = {
      branches: [BRANCH_A, BRANCH_B, BRANCH_C],
      platforms: [{
        ...DELIVEROO,
        branches: [DELIVEROO.branches[0]],
      }],
    }
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        return jsonResponse(singleBranchCatalogue)
      }
      if (url === '/api/restaurant/delivery-platforms/platform-deliveroo' && init?.method === 'PUT') {
        return jsonResponse({
          ...DELIVEROO,
          revision: 2,
          branches: [
            { ...DELIVEROO.branches[0], commissionPercent: '16.00', revision: 2 },
            {
              branchId: BRANCH_B.id,
              enabled: true,
              commissionPercent: '12.50',
              revision: 1,
            },
          ],
        })
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    await screen.findByRole('textbox', {
      name: 'Deliveroo Main Branch commission percent',
    })
    fireEvent.input(screen.getByRole('textbox', {
      name: 'Deliveroo Main Branch commission percent',
    }), { target: { value: '16.00' } })
    const branchChooser = screen.getByRole('combobox', { name: 'Choose a branch' })
    await user.click(branchChooser)
    await user.click(await screen.findByRole('option', { name: BRANCH_B.name }))
    await waitFor(() => expect(branchChooser).toHaveTextContent(BRANCH_B.name))
    fireEvent.input(screen.getByRole('textbox', { name: 'commission percent' }), {
      target: { value: '12.50' },
    })
    await user.click(screen.getByRole('button', { name: 'Add branch' }))
    await waitFor(() => {
      const resetChooser = screen.getByRole('combobox', { name: 'Choose a branch' })
      expect(resetChooser).toHaveTextContent('Choose a branch')
      expect(resetChooser).not.toHaveTextContent(BRANCH_B.name)
    })
    await user.click(screen.getByRole('button', { name: 'Save Deliveroo' }))

    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(1))
    expect(putBodies(fetchMock)[0]).toEqual({
      expectedRevision: 1,
      branches: [
        {
          branchId: BRANCH_A.id,
          expectedRevision: 1,
          enabled: true,
          commissionPercent: '16.00',
        },
        {
          branchId: BRANCH_B.id,
          expectedRevision: 0,
          enabled: true,
          commissionPercent: '12.50',
        },
      ],
    })
    const updatedExisting = await screen.findByRole('textbox', {
      name: 'Deliveroo Main Branch commission percent',
    })
    await waitFor(() => expect(updatedExisting).toHaveValue('16.00'))
    const added = await screen.findByRole('textbox', {
      name: 'Deliveroo Salmiya Branch commission percent',
    })
    await waitFor(() => expect(added).toHaveValue('12.50'))
  })

  it('allows a branch shared with another platform and excludes only its own configured rows', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const BRANCH_C = { id: 'branch-c', name: 'Hawally Branch' }
    const sharedCatalogue = {
      branches: [BRANCH_A, BRANCH_B, BRANCH_C],
      platforms: [
        { ...TALABAT, branches: [TALABAT.branches[0]] },
        {
          ...DELIVEROO,
          branches: [{ ...DELIVEROO.branches[1], branchId: BRANCH_B.id, enabled: false }],
        },
      ],
    }
    mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        return jsonResponse(sharedCatalogue)
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })

    const deliverooCard = platformCardFor('Deliveroo')
    await user.click(within(deliverooCard).getByRole('combobox', { name: 'Choose a branch' }))
    const deliverooListbox = await screen.findByRole('listbox')
    const deliverooOptions = within(deliverooListbox).getAllByRole('option')
      .map((option) => option.textContent?.trim())
    expect(deliverooOptions).toEqual(expect.arrayContaining([BRANCH_A.name, BRANCH_C.name]))
    expect(deliverooOptions).not.toContain(BRANCH_B.name)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())

    const talabatCard = platformCardFor('Talabat')
    await user.click(within(talabatCard).getByRole('combobox', { name: 'Choose a branch' }))
    const talabatListbox = await screen.findByRole('listbox')
    const talabatOptions = within(talabatListbox).getAllByRole('option')
      .map((option) => option.textContent?.trim())
    expect(talabatOptions).toEqual(expect.arrayContaining([BRANCH_B.name, BRANCH_C.name]))
    expect(talabatOptions).not.toContain(BRANCH_A.name)
  })

  it('deactivates a platform through the active switch and saves active false', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        return jsonResponse(CATALOGUE)
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        return jsonResponse({ ...TALABAT, active: false, revision: 2 })
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const toggle = await screen.findByRole('switch', { name: 'Talabat Active' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    await user.click(screen.getByRole('button', { name: 'Save Talabat' }))

    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(1))
    expect(putBodies(fetchMock)[0]).toEqual({ expectedRevision: 1, active: false })
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'))
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeEnabled()
  })

  it('shows branch availability and exact configured rates, and edits a disabled branch', async () => {
    const user = userEvent.setup()
    mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        return jsonResponse(CATALOGUE)
      }
      if (url === '/api/restaurant/delivery-platforms/platform-deliveroo' && init?.method === 'PUT') {
        return jsonResponse({
          ...DELIVEROO,
          revision: 2,
          branches: [
            DELIVEROO.branches[0],
            { branchId: BRANCH_B.id, enabled: true, commissionPercent: '0.00', revision: 2 },
          ],
        })
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)

    const talabatA = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    const talabatB = screen.getByRole('textbox', {
      name: 'Talabat Salmiya Branch commission percent',
    })
    const deliverooA = screen.getByRole('textbox', {
      name: 'Deliveroo Main Branch commission percent',
    })
    const deliverooB = screen.getByRole('textbox', {
      name: 'Deliveroo Salmiya Branch commission percent',
    })

    expect(talabatA).toHaveValue('20.00')
    expect(talabatB).toHaveValue('22.50')
    expect(deliverooA).toHaveValue('15.00')
    expect(deliverooB).toHaveValue('0.00')
    expect(deliverooB).toBeDisabled()

    const talabatSwitch = screen.getByRole('switch', { name: 'Talabat Main Branch enabled' })
    const deliverooBSwitch = screen.getByRole('switch', { name: 'Deliveroo Salmiya Branch enabled' })
    expect(talabatSwitch).toHaveAttribute('aria-checked', 'true')
    expect(deliverooBSwitch).toHaveAttribute('aria-checked', 'false')

    await user.click(deliverooBSwitch)
    await waitFor(() => expect(deliverooB).not.toBeDisabled())
    await user.click(screen.getByRole('button', { name: 'Save Deliveroo' }))

    await waitFor(() => expect(
      (global.fetch as jest.Mock).mock.calls.some(
        ([input, init]) => String(input) === '/api/restaurant/delivery-platforms/platform-deliveroo'
          && (init as RequestInit | undefined)?.method === 'PUT',
      ),
    ).toBe(true))

    const body = putBodies(global.fetch as jest.Mock)[0]
    expect(body).toMatchObject({ expectedRevision: 1 })
    expect(body.branches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        branchId: BRANCH_B.id,
        expectedRevision: 1,
        enabled: true,
        commissionPercent: '0.00',
      }),
    ]))
  })

  it('keeps raw decimal text and sends no clamped value for invalid rates', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        return jsonResponse(CATALOGUE)
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        return jsonResponse({ error: 'PLATFORM_RATE_INVALID', code: 'PLATFORM_RATE_INVALID' }, 400)
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const input = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    const save = screen.getByRole('button', { name: 'Save Talabat' })

    for (const [index, raw] of ['100.01', '1.001', '-1'].entries()) {
      fireEvent.input(input, { target: { value: raw } })
      expect(input).toHaveValue(raw)
      await user.click(save)
      await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(index + 1))

      const body = putBodies(fetchMock)[index]
      const row = (body.branches as Array<Record<string, unknown>>).find(
        (branch) => branch.branchId === BRANCH_A.id,
      )
      expect(row?.commissionPercent).toBe(raw)
      expect(row?.commissionPercent).not.toBe('100.00')
      expect(row?.commissionPercent).not.toBe('1.00')
      expect(input).toHaveValue(raw)
      expect(await screen.findByRole('alert')).toHaveTextContent(/rate|invalid/i)
    }
  })

  it('preserves edits on 409 conflict and only refreshes after an explicit reload', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    let getCalls = 0
    const refreshed = {
      ...CATALOGUE,
      platforms: [
        {
          ...TALABAT,
          revision: 2,
          branches: [
            { ...TALABAT.branches[0], revision: 2, commissionPercent: '22.00' },
            TALABAT.branches[1],
          ],
        },
        DELIVEROO,
      ],
    }
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        getCalls += 1
        return jsonResponse(getCalls === 1 ? CATALOGUE : refreshed)
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        return jsonResponse({ error: 'Stale revision', code: 'CONFLICT' }, 409)
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const input = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    fireEvent.input(input, { target: { value: '21.00' } })
    await user.click(screen.getByRole('button', { name: 'Save Talabat' }))

    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(1))
    expect(putBodies(fetchMock)[0]).toMatchObject({ expectedRevision: 1 })
    expect(putBodies(fetchMock)[0].branches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        branchId: BRANCH_A.id,
        expectedRevision: 1,
        commissionPercent: '21.00',
      }),
    ]))
    expect(await screen.findByRole('alert')).toHaveTextContent(/changed|conflict|another user/i)
    const conflictedInput = screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(conflictedInput).toHaveValue('21.00')
    expect(conflictedInput).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeDisabled()
    expect(putBodies(fetchMock)).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: /Reload/i }))
    const refreshedInput = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    await waitFor(() => expect(refreshedInput).toHaveValue('22.00'))
    expect(refreshedInput).not.toBeDisabled()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: /Reload/i })).toBeNull()
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeEnabled()
    expect(getCalls).toBe(2)
    expect(putBodies(fetchMock)).toHaveLength(1)
  })

  it('hides stale data and pending edits after a failed reload and retries cleanly', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const initialCatalogue = {
      branches: [BRANCH_A, BRANCH_B],
      platforms: [{ ...DELIVEROO, branches: [DELIVEROO.branches[0]] }],
    }
    const refreshedCatalogue = {
      branches: [BRANCH_A, BRANCH_B],
      platforms: [{
        ...DELIVEROO,
        revision: 2,
        branches: [{ ...DELIVEROO.branches[0], commissionPercent: '33.00', revision: 2 }],
      }],
    }
    let gets = 0
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        if (gets === 1) return jsonResponse(initialCatalogue)
        if (gets === 2) return jsonResponse({ error: 'unavailable' }, 500)
        return jsonResponse(refreshedCatalogue)
      }
      if (url === '/api/restaurant/delivery-platforms/platform-deliveroo' && init?.method === 'PUT') {
        return jsonResponse({
          ...refreshedCatalogue.platforms[0],
          revision: 3,
          branches: [{
            ...refreshedCatalogue.platforms[0].branches[0],
            commissionPercent: '34.00',
            revision: 3,
          }],
        })
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const input = await screen.findByRole('textbox', {
      name: 'Deliveroo Main Branch commission percent',
    })
    fireEvent.input(input, { target: { value: '99.00' } })
    await user.click(screen.getByRole('combobox', { name: 'Choose a branch' }))
    await user.click(await screen.findByRole('option', { name: BRANCH_B.name }))
    fireEvent.input(screen.getByRole('textbox', { name: 'commission percent' }), {
      target: { value: '12.50' },
    })

    await act(async () => {
      await mockRealtime.refresh?.({ source: 'event', fresh: true, since: Date.now() })
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(/failed|unavailable/i)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
    expect(screen.queryByDisplayValue('99.00')).toBeNull()
    expect(screen.queryByDisplayValue('12.50')).toBeNull()
    expect(screen.queryByDisplayValue('Deliveroo')).toBeNull()
    await waitFor(() => expect(mockUnsavedChangesWarning).toHaveBeenLastCalledWith(
      false,
      expect.any(String),
    ))

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    const refreshedInput = await screen.findByRole('textbox', {
      name: 'Deliveroo Main Branch commission percent',
    })
    expect(refreshedInput).toHaveValue('33.00')
    expect(screen.getByRole('combobox', { name: 'Choose a branch' })).toHaveTextContent(
      'Choose a branch',
    )
    expect(screen.getByRole('textbox', { name: 'commission percent' })).toHaveValue('')

    fireEvent.input(refreshedInput, { target: { value: '34.00' } })
    await user.click(screen.getByRole('button', { name: 'Save Deliveroo' }))
    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(1))
    expect(putBodies(fetchMock)[0]).toEqual({
      expectedRevision: 2,
      branches: [{
        branchId: BRANCH_A.id,
        expectedRevision: 2,
        enabled: true,
        commissionPercent: '34.00',
      }],
    })
  })

  it('locks the branch chooser, pending rate and add branch callback on conflict', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const catalogue = {
      branches: [BRANCH_A, BRANCH_B],
      platforms: [{ ...DELIVEROO, branches: [DELIVEROO.branches[0]] }],
    }
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        return jsonResponse(catalogue)
      }
      if (url === '/api/restaurant/delivery-platforms/platform-deliveroo' && init?.method === 'PUT') {
        return jsonResponse({ error: 'Stale revision', code: 'CONFLICT' }, 409)
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const rate = await screen.findByRole('textbox', {
      name: 'Deliveroo Main Branch commission percent',
    })
    fireEvent.input(rate, { target: { value: '16.00' } })
    await user.click(screen.getByRole('combobox', { name: 'Choose a branch' }))
    await user.click(await screen.findByRole('option', { name: BRANCH_B.name }))
    const pendingRate = screen.getByRole('textbox', { name: 'commission percent' })
    fireEvent.input(pendingRate, { target: { value: '12.50' } })
    await user.click(screen.getByRole('button', { name: 'Save Deliveroo' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument())
    const chooser = screen.getByRole('combobox', { name: 'Choose a branch' })
    const lockedRate = screen.getByRole('textbox', { name: 'commission percent' })
    const addButton = screen.getByRole('button', { name: 'Add branch' })
    expectLocked(chooser)
    expectLocked(lockedRate)
    expectLocked(addButton)

    fireEvent.change(lockedRate, { target: { value: '99.99' } })
    expect(lockedRate).toHaveValue('12.50')
    fireEvent.click(addButton)
    expect(screen.queryByRole('textbox', {
      name: 'Deliveroo Salmiya Branch commission percent',
    })).toBeNull()
    await user.click(chooser)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(putBodies(fetchMock)).toHaveLength(1)
  })

  it.each([200, 500])('locks only the saving platform and retains unsent edits when PUT returns %i', async (status) => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const saved = deferred<Response>()
    let puts = 0
    const catalogue = {
      branches: [BRANCH_A, BRANCH_B],
      platforms: [
        { ...TALABAT, branches: [TALABAT.branches[0]] },
        { ...DELIVEROO, branches: [DELIVEROO.branches[0]] },
      ],
    }
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        return jsonResponse(catalogue)
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        puts += 1
        return saved.promise
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    await screen.findByRole('button', { name: 'Save Talabat' })
    const talabatCard = platformCardFor('Talabat')
    const deliverooCard = platformCardFor('Deliveroo')
    const nameInput = within(talabatCard).getByRole('textbox', { name: 'Platform name' })
    await user.click(within(talabatCard).getByRole('switch', { name: 'Talabat Active' }))
    fireEvent.input(nameInput, { target: { value: 'Talabat Updated' } })
    fireEvent.input(within(talabatCard).getByRole('textbox', {
      name: 'Talabat Updated Main Branch commission percent',
    }), { target: { value: '21.00' } })
    await user.click(within(talabatCard).getByRole('combobox', { name: 'Choose a branch' }))
    await user.click(await screen.findByRole('option', { name: BRANCH_B.name }))
    fireEvent.input(within(talabatCard).getByRole('textbox', { name: 'commission percent' }), {
      target: { value: '12.50' },
    })
    await user.click(within(talabatCard).getByRole('button', { name: 'Save Talabat Updated' }))

    await waitFor(() => expect(puts).toBe(1))
    expect(putBodies(fetchMock)[0]).toEqual({
      expectedRevision: 1,
      name: 'Talabat Updated',
      active: false,
      branches: [{
        branchId: BRANCH_A.id,
        expectedRevision: 1,
        enabled: true,
        commissionPercent: '21.00',
      }],
    })
    const savingControls = [
      within(talabatCard).getByRole('textbox', { name: 'Platform name' }),
      within(talabatCard).getByRole('switch', { name: 'Talabat Updated Active' }),
      within(talabatCard).getByRole('switch', { name: 'Talabat Updated Main Branch enabled' }),
      within(talabatCard).getByRole('textbox', { name: 'Talabat Updated Main Branch commission percent' }),
      within(talabatCard).getByRole('combobox', { name: 'Choose a branch' }),
      within(talabatCard).getByRole('textbox', { name: 'commission percent' }),
      within(talabatCard).getByRole('button', { name: 'Add branch' }),
      within(talabatCard).getByRole('button', { name: 'Save Talabat Updated' }),
    ]
    for (const control of savingControls) expectLocked(control)
    expect(savingControls[0]).toHaveValue('Talabat Updated')
    expect(savingControls[1]).toHaveAttribute('aria-checked', 'false')
    expect(savingControls[2]).toHaveAttribute('aria-checked', 'true')
    expect(savingControls[3]).toHaveValue('21.00')
    expect(savingControls[4]).toHaveTextContent(BRANCH_B.name)
    expect(savingControls[5]).toHaveValue('12.50')
    expect(screen.queryByRole('button', { name: /Reload/i })).toBeNull()
    expect(screen.queryByText(/locked until you reload/i)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()

    const deliverooName = within(deliverooCard).getByRole('textbox', { name: 'Platform name' })
    const deliverooRate = within(deliverooCard).getByRole('textbox', {
      name: 'Deliveroo Main Branch commission percent',
    })
    expectUnlocked(deliverooName)
    expectUnlocked(deliverooRate)
    fireEvent.input(deliverooRate, { target: { value: '16.00' } })
    expect(deliverooRate).toHaveValue('16.00')

    await act(async () => {
      saved.resolve(status === 200 ? jsonResponse({
        ...TALABAT,
        name: 'Talabat Updated',
        active: false,
        revision: 2,
        branches: [{
          ...TALABAT.branches[0],
          revision: 2,
          commissionPercent: '21.00',
        }],
      }) : jsonResponse({ error: 'Saving failed' }, status))
      await Promise.resolve()
      await Promise.resolve()
    })

    await waitFor(() => expectUnlocked(within(talabatCard).getByRole('button', {
      name: 'Save Talabat Updated',
    })))
    const settledName = within(talabatCard).getByRole('textbox', { name: 'Platform name' })
    const settledActive = within(talabatCard).getByRole('switch', { name: 'Talabat Updated Active' })
    const settledRowSwitch = within(talabatCard).getByRole('switch', {
      name: 'Talabat Updated Main Branch enabled',
    })
    const settledRate = within(talabatCard).getByRole('textbox', {
      name: 'Talabat Updated Main Branch commission percent',
    })
    const settledChooser = within(talabatCard).getByRole('combobox', { name: 'Choose a branch' })
    const settledPendingRate = within(talabatCard).getByRole('textbox', { name: 'commission percent' })
    const settledAdd = within(talabatCard).getByRole('button', { name: 'Add branch' })
    for (const control of [
      settledName,
      settledActive,
      settledRowSwitch,
      settledRate,
      settledChooser,
      settledPendingRate,
      settledAdd,
    ]) expectUnlocked(control)
    expect(settledName).toHaveValue('Talabat Updated')
    expect(settledActive).toHaveAttribute('aria-checked', 'false')
    expect(settledRowSwitch).toHaveAttribute('aria-checked', 'true')
    expect(settledRate).toHaveValue('21.00')
    expect(settledChooser).toHaveTextContent(BRANCH_B.name)
    expect(settledPendingRate).toHaveValue('12.50')
    expect(within(deliverooCard).getByRole('textbox', {
      name: 'Deliveroo Main Branch commission percent',
    })).toHaveValue('16.00')
    expect(screen.queryByRole('button', { name: /Reload/i })).toBeNull()
    expect(screen.queryByText(/locked until you reload/i)).toBeNull()
    if (status === 200) expect(screen.queryByRole('alert')).toBeNull()
    else expect(await screen.findByRole('alert')).toHaveTextContent('Saving the platform settings failed.')

    await user.click(settledAdd)
    expect(within(talabatCard).getByRole('textbox', {
      name: 'Talabat Updated Salmiya Branch commission percent',
    })).toHaveValue('12.50')
  })

  it('ignores a stale save response and protects a newer saving flag after a newer reload', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const stalePut = deferred<Response>()
    const newerPut = deferred<Response>()
    let puts = 0
    let gets = 0
    const refreshed = refreshedCatalogue()
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        return jsonResponse(gets === 1 ? CATALOGUE : refreshed)
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        puts += 1
        return puts === 1 ? stalePut.promise : newerPut.promise
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const initial = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    fireEvent.input(initial, { target: { value: '99.00' } })
    await user.click(screen.getByRole('button', { name: 'Save Talabat' }))
    await waitFor(() => expect(puts).toBe(1))
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeDisabled()

    await act(async () => {
      await mockRealtime.refresh?.({ source: 'event', fresh: true, since: Date.now() })
    })
    const reloaded = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(reloaded).toHaveValue('27.00')
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeEnabled()

    fireEvent.input(reloaded, { target: { value: '28.00' } })
    await user.click(screen.getByRole('button', { name: 'Save Talabat' }))
    await waitFor(() => expect(puts).toBe(2))
    expect(putBodies(fetchMock)).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeDisabled()

    await act(async () => {
      stalePut.resolve(jsonResponse({
        ...TALABAT,
        revision: 2,
        branches: [
          { ...TALABAT.branches[0], revision: 2, commissionPercent: '88.00' },
          TALABAT.branches[1],
        ],
      }))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })).toHaveValue('28.00')
    expect(screen.queryByDisplayValue('88.00')).toBeNull()
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeDisabled()

    await act(async () => {
      newerPut.resolve(jsonResponse({
        ...TALABAT,
        revision: 3,
        branches: [
          { ...TALABAT.branches[0], revision: 3, commissionPercent: '28.00' },
          TALABAT.branches[1],
        ],
      }))
      await Promise.resolve()
      await Promise.resolve()
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeEnabled())
    expect(screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })).toHaveValue('28.00')
  })

  it('does not apply a stale conflict body that resolves after a newer reload', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const conflictBody = deferred<Record<string, unknown>>()
    let markJsonStarted!: () => void
    const jsonStarted = new Promise<void>((resolve) => {
      markJsonStarted = resolve
    })
    let gets = 0
    const fetchMock = mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        return jsonResponse(gets === 1 ? CATALOGUE : refreshedCatalogue())
      }
      if (url === '/api/restaurant/delivery-platforms/platform-talabat' && init?.method === 'PUT') {
        return responseWithDeferredJson(409, conflictBody.promise, markJsonStarted)
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    const initial = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    fireEvent.input(initial, { target: { value: '99.00' } })
    await user.click(screen.getByRole('button', { name: 'Save Talabat' }))
    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(1))
    await act(async () => {
      await jsonStarted
    })

    await act(async () => {
      await mockRealtime.refresh?.({ source: 'event', fresh: true, since: Date.now() })
    })
    const reloaded = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(reloaded).toHaveValue('27.00')
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeEnabled()

    await act(async () => {
      conflictBody.resolve({ error: 'Stale revision', code: 'CONFLICT' })
      await Promise.resolve()
      await Promise.resolve()
    })
    const current = screen.getByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(current).toHaveValue('27.00')
    expect(current).not.toBeDisabled()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: /Reload/i })).toBeNull()
    expect(screen.getByRole('button', { name: 'Save Talabat' })).toBeEnabled()
  })

  it('ignores a stale create error and protects a newer creating flag after a newer reload', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const staleErrorBody = deferred<Record<string, unknown>>()
    const newerCreate = deferred<Response>()
    let markJsonStarted!: () => void
    const jsonStarted = new Promise<void>((resolve) => {
      markJsonStarted = resolve
    })
    let gets = 0
    let posts = 0
    mockCatalogueFetch((url, init) => {
      if (url === '/api/restaurant/delivery-platforms' && !init?.method) {
        gets += 1
        return jsonResponse(gets === 1 ? CATALOGUE : refreshedCatalogue())
      }
      if (url === '/api/restaurant/delivery-platforms' && init?.method === 'POST') {
        posts += 1
        if (posts === 1) {
          return responseWithDeferredJson(500, staleErrorBody.promise, markJsonStarted)
        }
        return newerCreate.promise
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })

    renderWithIntl(<DeliveryPlatformSettings />)
    await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    const createInput = screen.getAllByRole('textbox', { name: 'Platform name' })
      .find((element) => (element as HTMLInputElement).value === '')
    expect(createInput).toBeTruthy()
    fireEvent.input(createInput!, { target: { value: 'Careem' } })
    const addButton = screen.getByRole('button', { name: 'Add platform' })
    await user.click(addButton)
    await waitFor(() => expect(posts).toBe(1))
    await act(async () => {
      await jsonStarted
    })
    expect(addButton).toBeDisabled()

    await act(async () => {
      await mockRealtime.refresh?.({ source: 'event', fresh: true, since: Date.now() })
    })
    await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    const reloadedCreateInput = screen.getAllByRole('textbox', { name: 'Platform name' })
      .find((element) => {
        const value = (element as HTMLInputElement).value
        return value === '' || value === 'Careem'
      })
    expect(reloadedCreateInput).toBeTruthy()
    fireEvent.input(reloadedCreateInput!, { target: { value: 'Second' } })
    expect(screen.getByRole('button', { name: 'Add platform' })).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'Add platform' }))
    await waitFor(() => expect(posts).toBe(2))
    expect(screen.getByRole('button', { name: 'Add platform' })).toBeDisabled()

    await act(async () => {
      staleErrorBody.resolve({ error: 'Plate rejected' })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save Careem' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Add platform' })).toBeDisabled()

    await act(async () => {
      newerCreate.resolve(jsonResponse({
        id: 'platform-second',
        name: 'Second',
        active: true,
        revision: 1,
        branches: [],
      }))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(await screen.findByRole('button', { name: 'Save Second' })).toBeInTheDocument()
  })

  it('shows loading and failed reads without stale commercial values', async () => {
    const user = userEvent.setup()
    mockAccess = FULL_ACCESS
    const pending = deferred<Response>()
    const fetchMock = jest.fn()
      .mockImplementationOnce(() => pending.promise)
      .mockImplementation(async () => jsonResponse(CATALOGUE))
    global.fetch = fetchMock as unknown as typeof fetch

    renderWithIntl(<DeliveryPlatformSettings />)
    expect(screen.getByRole('status')).toHaveTextContent(/loading/i)
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await act(async () => {
      pending.resolve(jsonResponse({ error: 'unavailable' }, 500))
      await Promise.resolve()
    })

    expect(await screen.findByRole('alert')).toHaveTextContent(/unavailable|failed/i)
    expect(screen.queryByRole('textbox', { name: /commission percent/i })).toBeNull()
    expect(screen.queryByDisplayValue('20.00')).toBeNull()

    await user.click(screen.getByRole('button', { name: /retry|reload/i }))
    const rate = await screen.findByRole('textbox', {
      name: 'Talabat Main Branch commission percent',
    })
    expect(rate).toHaveValue('20.00')
  })
})

describe('accounting settings platform clearing UI (T017/T023)', () => {
  function setupAccountingFetch(initialSettings = makeAccountingSettings()) {
    let current: Record<string, unknown> = { ...initialSettings }
    const fetchMock = jest.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/accounting/settings' && !init?.method) {
        return jsonResponse(current)
      }
      if (url === '/api/accounting/settings' && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>
        current = {
          ...current,
          ...(Object.prototype.hasOwnProperty.call(body, 'platformClearingAccountId')
            ? { platformClearingAccountId: body.platformClearingAccountId }
            : {}),
          ...(Object.prototype.hasOwnProperty.call(body, 'autoPostSales')
            ? { autoPostSales: body.autoPostSales }
            : {}),
        }
        return jsonResponse(current)
      }
      if (url === '/api/accounting/accounts?all=true') return jsonResponse(ACCOUNTS)
      if (url === '/api/accounting/fiscal-years?all=true') return jsonResponse([])
      if (url === '/api/accounting/cost-centers?all=true') return jsonResponse([])
      if (url === '/api/accounting/tax-templates?all=true') return jsonResponse([])
      throw new Error(`Unexpected request: ${url} ${init?.method ?? 'GET'}`)
    })
    global.fetch = fetchMock as unknown as typeof fetch
    return fetchMock
  }

  it('offers only eligible clearing accounts and saves set, explicit clear and unchanged mapping', async () => {
    mockAccess = FULL_ACCESS
    const fetchMock = setupAccountingFetch()
    const user = userEvent.setup()
    renderAccountingPage()

    const trigger = await screen.findByRole('combobox', {
      name: /platform clearing account/i,
    })
    expect(trigger).toHaveTextContent('1150 - Platform Clearing')

    const optionDisabled = (option: HTMLElement) =>
      option.hasAttribute('disabled') ||
      option.hasAttribute('data-disabled') ||
      option.getAttribute('aria-disabled') === 'true'

    await user.click(trigger)
    const listbox = await screen.findByRole('listbox')
    for (const name of [
      '1150 - Platform Clearing',
      '1100 - Platform Receivable',
      '1190 - Platform Temporary',
    ]) {
      const option = within(listbox).queryByRole('option', { name })
      expect(option).not.toBeNull()
      expect(optionDisabled(option!)).toBe(false)
    }
    for (const name of [
      /Cash Drawer/i,
      /Bank Account/i,
      /Inventory Stock/i,
      /Fixed Assets/i,
      /Sales Revenue/i,
      /Inactive Clearing/i,
    ]) {
      const option = within(listbox).queryByRole('option', { name })
      expect(option).not.toBeNull()
      expect(optionDisabled(option!)).toBe(true)
    }
    // The settings page filters group accounts before building the list.
    expect(within(listbox).queryByRole('option', { name: /Group Assets/i })).toBeNull()
    expect(listbox).not.toHaveTextContent('Group Assets')

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())

    const save = screen.getByRole('button', { name: /Save Settings/i })

    await user.click(save)
    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(1))
    expect(putBodies(fetchMock)[0]).not.toHaveProperty('platformClearingAccountId')

    await user.click(trigger)
    const selectListbox = await screen.findByRole('listbox')
    await user.click(within(selectListbox).getByRole('option', { name: '1100 - Platform Receivable' }))
    await waitFor(() => expect(trigger).toHaveTextContent('1100 - Platform Receivable'))
    await user.click(save)
    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(2))
    expect(putBodies(fetchMock)[1]).toMatchObject({
      platformClearingAccountId: ACCOUNTING_IDS.receivable,
    })

    await user.click(trigger)
    const clearListbox = await screen.findByRole('listbox')
    const notSet = within(clearListbox).queryByRole('option', {
      name: /Not Set|No Default|None/i,
    })
    if (notSet) {
      expect(optionDisabled(notSet)).toBe(false)
      await user.click(notSet)
    } else {
      await user.keyboard('{Escape}')
      await user.click(await screen.findByRole('button', { name: /clear/i }))
    }
    await waitFor(() => expect(trigger).toHaveTextContent(/Not Set|No Default|None/i))
    await user.click(save)
    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(3))
    expect(putBodies(fetchMock)[2]).toHaveProperty('platformClearingAccountId', null)
  })

  it('hides the section and removes the field from saves without configure authority', async () => {
    mockAccess = NO_ACCESS
    const fetchMock = setupAccountingFetch(makeAccountingSettings({
      platformClearingAccountId: ACCOUNTING_IDS.clearing,
    }))
    renderAccountingPage()

    await screen.findByRole('button', { name: /Save Settings/i })
    expect(screen.queryByLabelText(/platform clearing account/i)).toBeNull()

    await userEvent.setup().click(screen.getByRole('button', { name: /Save Settings/i }))
    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(1))
    expect(putBodies(fetchMock)[0]).not.toHaveProperty('platformClearingAccountId')
  })
})

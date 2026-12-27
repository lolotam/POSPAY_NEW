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

jest.mock('@/hooks/useEffectivePermissions', () => ({
  useDeliveryPlatformAccess: () => mockAccess,
}))

jest.mock('@/hooks', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react')
  return {
    useRealtimeData: (refresh: () => Promise<void>) => {
      useEffect(() => { void refresh() }, [refresh])
      return { refresh }
    },
    useUnsavedChangesWarning: jest.fn(),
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
    global.CSS = { supports: () => false } as typeof CSS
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
})

afterEach(() => {
  global.fetch = originalFetch
  cleanup()
})

function mockCatalogueFetch(
  handler?: (url: string, init?: RequestInit, call: number) => Response | Promise<Response>,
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

describe('DeliveryPlatformSettings owner UI (T017)', () => {
  it('withholds every read and clears displayed commercial values when configure authority is lost', async () => {
    mockAccess = NO_ACCESS
    const fetchMock = jest.fn()
    global.fetch = fetchMock as unknown as typeof fetch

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
    expect(getCalls).toBe(2)
    expect(putBodies(fetchMock)).toHaveLength(1)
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
    expect(trigger).toHaveTextContent(/Platform Clearing/i)

    const optionDisabled = (option: HTMLElement) =>
      option.hasAttribute('disabled') ||
      option.hasAttribute('data-disabled') ||
      option.getAttribute('aria-disabled') === 'true'

    await user.click(trigger)
    const listbox = await screen.findByRole('listbox')
    for (const name of [
      /Platform Clearing/i,
      /Platform Receivable/i,
      /Platform Temporary/i,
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
      /Group Assets/i,
      /Inactive Clearing/i,
    ]) {
      const option = within(listbox).queryByRole('option', { name })
      expect(option === null || optionDisabled(option)).toBe(true)
    }

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())

    const save = screen.getByRole('button', { name: /Save Settings/i })

    await user.click(save)
    await waitFor(() => expect(putBodies(fetchMock)).toHaveLength(1))
    expect(putBodies(fetchMock)[0]).not.toHaveProperty('platformClearingAccountId')

    await user.click(trigger)
    const selectListbox = await screen.findByRole('listbox')
    await user.click(within(selectListbox).getByRole('option', { name: /Platform Receivable/i }))
    await waitFor(() => expect(trigger).toHaveTextContent(/Platform Receivable/i))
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

import { act, screen, within, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'

const mockPush = jest.fn()

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
  useParams: () => ({ slug: 'test-shop' }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { role: 'owner', businessType: 'retail' } }, status: 'authenticated' }),
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false, error: null }),
}))

const mockUseRealtimeData = jest.fn((_callback?: unknown, _options?: unknown) => ({ isRealtime: false, refresh: jest.fn() }))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (callback: unknown, options?: unknown) => mockUseRealtimeData(callback, options),
  useRealtimeDataMultiple: (callback: unknown, options?: unknown) => mockUseRealtimeData(callback, options),
  useRealtimeDocument: (callback: unknown, options?: unknown) => mockUseRealtimeData(callback, options),
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import ModesOfPaymentPage from '@/app/c/[slug]/accounting/modes-of-payment/page'
import NewBudgetPage from '@/app/c/[slug]/accounting/budgets/new/page'
import GeneralLedgerPage from '@/app/c/[slug]/accounting/general-ledger/page'

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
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

const BASE_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** Tenant data: never translated, only wrapped in bdi. */
const MODE = {
  id: 'mode-1',
  name: 'Cash Counter',
  type: 'cash',
  defaultAccountId: 'acc-1',
  isEnabled: true,
  sortOrder: 1,
  createdAt: '2026-01-05T09:00:00.000Z',
  account: { id: 'acc-1', name: 'Cash in Hand', accountNumber: '1100' },
}

const ACCOUNT = {
  id: 'acc-1',
  accountNumber: '1100',
  name: 'Cash in Hand',
  rootType: 'expense',
  accountType: 'expense_account',
  isGroup: false,
}

const FISCAL_YEAR = {
  id: 'fy-1',
  name: 'FY 2025-2026',
  startDate: '2025-04-01',
  endDate: '2026-03-31',
  isClosed: false,
}

const COST_CENTER = {
  id: 'cc-1',
  name: 'Marketing',
  isGroup: false,
  isActive: true,
}

const LEDGER_ENTRY = {
  id: 'entry-1',
  postingDate: '2026-01-05',
  accountNumber: '001100',
  accountName: 'Ledger Cash',
  debit: '-1234.567',
  credit: '0.000',
  voucherType: 'journal_entry',
  voucherNumber: 'JV-0001',
}

const mockFetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : String(input)

  if (url.includes('/api/accounting/gl-entries')) {
    return {
      ok: true,
      json: async () => ({
        data: [LEDGER_ENTRY],
        pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
      }),
    }
  }

  if (url.includes('/api/accounting/modes-of-payment')) {
    return {
      ok: true,
      json: async () => ({
        data: [MODE],
        pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
      }),
    }
  }

  if (url.includes('/api/accounting/accounts')) {
    return { ok: true, json: async () => [ACCOUNT] }
  }

  if (url.includes('/api/accounting/fiscal-years')) {
    return { ok: true, json: async () => [FISCAL_YEAR] }
  }

  if (url.includes('/api/accounting/cost-centers')) {
    return { ok: true, json: async () => [COST_CENTER] }
  }

  if (url.includes('/api/accounting/budgets') && init?.method === 'POST') {
    return { ok: true, json: async () => ({ data: { id: 'budget-1' } }) }
  }

  return { ok: true, json: async () => ({}) }
})

beforeEach(() => {
  mockFetch.mockClear()
  global.fetch = mockFetch as unknown as typeof fetch
})

it.each(['ar', 'en'] as const)('formats ledger civil dates and retains signed amounts in %s', async (locale) => {
  renderWithIntl(
    <CompanyContextProvider value={{ ...BASE_COMPANY, dateFormat: 'DD.MM.YYYY', timezone: 'America/Los_Angeles' }}>
      <GeneralLedgerPage />
    </CompanyContextProvider>,
    { locale },
  )
  const row = within((await screen.findByText(LEDGER_ENTRY.accountName)).closest('tr')!)
  expect(row.getByText('05.01.2026')).toBeInTheDocument()
  expect(row.getByText(/-1,234\.567/)).toBeInTheDocument()
  expect(row.getByText('001100')).toBeInTheDocument()
})

it('keeps the ledger voucher filter machine value and returns focus to its trigger', async () => {
  const user = userEvent.setup()
  renderWithIntl(
    <CompanyContextProvider value={BASE_COMPANY}>
      <GeneralLedgerPage />
    </CompanyContextProvider>,
  )

  const voucher = await screen.findByRole('combobox', { name: 'All Types' })
  act(() => voucher.focus())
  await user.keyboard('{Enter}')
  await user.click(await screen.findByRole('option', { name: 'Journal Entry' }))
  await waitFor(() => expect(mockFetch.mock.calls.some(
    ([input]) => String(input).includes('voucherType=journal_entry'),
  )).toBe(true))
  expect(voucher).toHaveFocus()
  await user.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(voucher).toHaveTextContent('All Types')
})

function renderList(locale: 'en' | 'ar') {
  return renderWithIntl(
    <CompanyContextProvider value={BASE_COMPANY}>
      <ModesOfPaymentPage />
    </CompanyContextProvider>,
    { locale },
  )
}

function renderForm(locale: 'en' | 'ar') {
  return renderWithIntl(
    <CompanyContextProvider value={BASE_COMPANY}>
      <NewBudgetPage />
    </CompanyContextProvider>,
    { locale },
  )
}

function submittedBudget() {
  const call = mockFetch.mock.calls.find(
    ([url, init]) =>
      String(url).includes('/api/accounting/budgets') &&
      (init as RequestInit | undefined)?.method === 'POST',
  )
  if (!call) return null
  return JSON.parse((call[1] as RequestInit).body as string)
}

describe('accounting setup list — English contract', () => {
  it('keeps the headings, the columns and the enum labels', async () => {
    renderList('en')

    expect(await screen.findByRole('heading', { name: 'Modes of Payment' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add Mode' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Type' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Default Account' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument()
    // The stored code "cash" is displayed as a readable label.
    expect(screen.getByText('Cash')).toBeInTheDocument()
    expect(screen.getAllByText('Active').length).toBeGreaterThan(0)
  })

  it('keeps the tenant name, the account number and the account name untouched', async () => {
    renderList('en')

    expect(await screen.findByText('Cash Counter')).toBeInTheDocument()
    expect(screen.getByText('1100 - Cash in Hand')).toBeInTheDocument()
  })
})

describe('accounting setup list — Arabic render', () => {
  it('translates the headings, the columns and the enum labels', async () => {
    renderList('ar')

    expect(await screen.findByRole('heading', { name: 'وسائل الدفع' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إضافة وسيلة' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'الاسم' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'النوع' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'الحساب الافتراضي' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'الحالة' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'الإجراءات' })).toBeInTheDocument()
    expect(screen.getByText('نقدي')).toBeInTheDocument()
    expect(screen.getAllByText('نشط').length).toBeGreaterThan(0)
  })

  it('keeps the tenant name and the account reference untouched', async () => {
    renderList('ar')

    expect(await screen.findByText('Cash Counter')).toBeInTheDocument()
    expect(screen.getByText('1100 - Cash in Hand')).toBeInTheDocument()
  })
})

describe('accounting budget form — English contract', () => {
  it('keeps the headings and the form labels', async () => {
    renderForm('en')

    expect(await screen.findByRole('heading', { name: 'New Budget' })).toBeInTheDocument()
    expect(screen.getByText('Budget Details')).toBeInTheDocument()
    expect(screen.getByText('Budget Name *')).toBeInTheDocument()
    expect(screen.getByText('Fiscal Year')).toBeInTheDocument()
    expect(screen.getByText('Cost Center')).toBeInTheDocument()
    expect(screen.getByText('Control Action')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save Budget' })).toBeInTheDocument()
  })

  it('submits the entered values and the stored codes unchanged', async () => {
    renderForm('en')

    await screen.findByRole('heading', { name: 'New Budget' })

    const itemsTable = screen.getByRole('table')
    const [accountSelect, controlSelect] = within(itemsTable).getAllByRole('combobox')
    const [monthlyInput] = within(itemsTable).getAllByRole('spinbutton')

    fireEvent.change(screen.getByPlaceholderText('e.g. FY 2025-2026 Operating Budget'), {
      target: { value: 'Operating Budget 2026' },
    })
    fireEvent.change(accountSelect, { target: { value: 'acc-1' } })
    fireEvent.change(monthlyInput, { target: { value: '100' } })
    fireEvent.change(controlSelect, { target: { value: 'stop' } })

    fireEvent.click(screen.getByRole('button', { name: 'Save Budget' }))

    await waitFor(() => expect(submittedBudget()).not.toBeNull())
    const body = submittedBudget()

    expect(body.name).toBe('Operating Budget 2026')
    expect(body.status).toBe('draft')
    expect(body.items).toHaveLength(1)
    expect(body.items[0].accountId).toBe('acc-1')
    expect(body.items[0].monthlyAmount).toBe(100)
    // The translated option label never replaces the stored enum code.
    expect(body.items[0].controlAction).toBe('stop')
  })
})

describe('accounting budget form — Arabic render', () => {
  it('translates the headings and the form labels', async () => {
    renderForm('ar')

    expect(await screen.findByRole('heading', { name: 'ميزانية جديدة' })).toBeInTheDocument()
    expect(screen.getByText('تفاصيل الميزانية')).toBeInTheDocument()
    expect(screen.getByText('اسم الميزانية *')).toBeInTheDocument()
    expect(screen.getByText('السنة المالية')).toBeInTheDocument()
    expect(screen.getByText('مركز التكلفة')).toBeInTheDocument()
    expect(screen.getByText('إجراء الرقابة')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'حفظ الميزانية' })).toBeInTheDocument()
  })

  it('submits the same values and codes as the English form', async () => {
    renderForm('ar')

    await screen.findByRole('heading', { name: 'ميزانية جديدة' })

    const itemsTable = screen.getByRole('table')
    const [accountSelect, controlSelect] = within(itemsTable).getAllByRole('combobox')
    const [monthlyInput] = within(itemsTable).getAllByRole('spinbutton')

    expect(within(controlSelect).getByRole('option', { name: 'إيقاف' })).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('مثال: ميزانية تشغيل السنة المالية 2025-2026'), {
      target: { value: 'Operating Budget 2026' },
    })
    fireEvent.change(accountSelect, { target: { value: 'acc-1' } })
    fireEvent.change(monthlyInput, { target: { value: '100' } })
    fireEvent.change(controlSelect, { target: { value: 'stop' } })

    fireEvent.click(screen.getByRole('button', { name: 'حفظ الميزانية' }))

    await waitFor(() => expect(submittedBudget()).not.toBeNull())
    const body = submittedBudget()

    expect(body.name).toBe('Operating Budget 2026')
    expect(body.status).toBe('draft')
    expect(body.items).toHaveLength(1)
    expect(body.items[0].accountId).toBe('acc-1')
    expect(body.items[0].monthlyAmount).toBe(100)
    expect(body.items[0].controlAction).toBe('stop')
  })
})

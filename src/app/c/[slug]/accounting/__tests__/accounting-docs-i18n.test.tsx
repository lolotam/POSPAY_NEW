import { screen, within, fireEvent, waitFor } from '@testing-library/react'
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
import JournalEntriesPage from '@/app/c/[slug]/accounting/journal-entries/page'
import NewJournalEntryPage from '@/app/c/[slug]/accounting/journal-entries/new/page'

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
const JOURNAL_ENTRY = {
  id: 'je-1',
  entryNumber: 'JE-0001',
  postingDate: '2026-03-01',
  entryType: 'journal',
  totalDebit: '120.000',
  totalCredit: '120.000',
  status: 'submitted',
  remarks: 'Monthly rent',
  createdAt: '2026-03-01T09:00:00.000Z',
}

const CASH_ACCOUNT = {
  id: 'acc-1',
  accountNumber: '1100',
  name: 'Cash in Hand',
  rootType: 'asset',
  accountType: 'asset_account',
  isGroup: false,
}

const BANK_ACCOUNT = {
  id: 'acc-2',
  accountNumber: '1200',
  name: 'Bank Account',
  rootType: 'asset',
  accountType: 'asset_account',
  isGroup: false,
}

const mockFetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : String(input)

  if (url.includes('/api/accounting/journal-entries') && init?.method === 'POST') {
    return { ok: true, json: async () => ({ id: 'je-2' }) }
  }

  if (url.includes('/api/accounting/journal-entries')) {
    return {
      ok: true,
      json: async () => ({
        data: [JOURNAL_ENTRY],
        pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
      }),
    }
  }

  if (url.includes('/api/accounting/accounts')) {
    return { ok: true, json: async () => [CASH_ACCOUNT, BANK_ACCOUNT] }
  }

  if (url.includes('/api/accounting/cost-centers')) {
    return { ok: true, json: async () => [] }
  }

  return { ok: true, json: async () => ({}) }
})

beforeEach(() => {
  mockFetch.mockClear()
  global.fetch = mockFetch as unknown as typeof fetch
})

function renderList(locale: 'en' | 'ar') {
  return renderWithIntl(
    <CompanyContextProvider value={BASE_COMPANY}>
      <JournalEntriesPage />
    </CompanyContextProvider>,
    { locale },
  )
}

function renderForm(locale: 'en' | 'ar') {
  return renderWithIntl(
    <CompanyContextProvider value={BASE_COMPANY}>
      <NewJournalEntryPage />
    </CompanyContextProvider>,
    { locale },
  )
}

function submittedEntry() {
  const call = mockFetch.mock.calls.find(
    ([url, init]) =>
      String(url).includes('/api/accounting/journal-entries') &&
      (init as RequestInit | undefined)?.method === 'POST',
  )
  if (!call) return null
  return JSON.parse((call[1] as RequestInit).body as string)
}

/** Fills a balanced journal entry: line one is a debit, line two is a credit. */
function fillBalancedEntry(accountName: string) {
  const table = screen.getByRole('table')
  const accountSelects = within(table).getAllByRole('combobox', { name: accountName })
  const amounts = within(table).getAllByRole('spinbutton')

  fireEvent.change(accountSelects[0], { target: { value: CASH_ACCOUNT.id } })
  fireEvent.change(amounts[0], { target: { value: '100' } })
  fireEvent.change(accountSelects[1], { target: { value: BANK_ACCOUNT.id } })
  fireEvent.change(amounts[3], { target: { value: '100' } })
}

describe('accounting documents — journal entry list, English contract', () => {
  it('keeps the column captions and the status label', async () => {
    renderList('en')

    expect(await screen.findByRole('columnheader', { name: 'Entry #' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Date' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Type' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Total Debit' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Total Credit' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument()
  })

  it('shows the status label and never the stored status code', async () => {
    renderList('en')

    await screen.findByText('JE-0001')
    const table = within(screen.getByRole('table'))

    expect(table.getByText('Submitted')).toBeInTheDocument()
    expect(table.queryByText('submitted')).not.toBeInTheDocument()
  })

  it('keeps the tenant entry number untouched', async () => {
    renderList('en')

    expect(await screen.findByText('JE-0001')).toBeInTheDocument()
  })
})

describe('accounting documents — journal entry list, Arabic render', () => {
  it('translates the column captions', async () => {
    renderList('ar')

    expect(await screen.findByRole('columnheader', { name: 'رقم القيد' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'التاريخ' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'النوع' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'إجمالي المدين' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'إجمالي الدائن' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'الحالة' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'الإجراءات' })).toBeInTheDocument()
  })

  it('shows the Arabic status label and never the stored status code', async () => {
    renderList('ar')

    await screen.findByText('JE-0001')
    const table = within(screen.getByRole('table'))

    expect(table.getByText('مُرحَّل')).toBeInTheDocument()
    expect(table.queryByText('submitted')).not.toBeInTheDocument()
  })

  it('keeps the tenant entry number untouched', async () => {
    renderList('ar')

    expect(await screen.findByText('JE-0001')).toBeInTheDocument()
  })
})

describe('accounting documents — journal entry form, English contract', () => {
  it('keeps the debit and credit captions', async () => {
    renderForm('en')

    expect(await screen.findByRole('columnheader', { name: 'Debit' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Credit' })).toBeInTheDocument()
  })

  it('shows the translated entry type and sends the stored code', async () => {
    renderForm('en')

    await screen.findByRole('columnheader', { name: 'Debit' })

    const entryTypeSelect = screen.getByRole('combobox', { name: 'Entry Type' })
    expect(within(entryTypeSelect).getByRole('option', { name: 'Journal' })).toBeInTheDocument()

    fillBalancedEntry('Account *')
    fireEvent.click(screen.getByRole('button', { name: 'Save as Draft' }))

    await waitFor(() => expect(submittedEntry()).not.toBeNull())
    const body = submittedEntry()

    expect(body.entryType).toBe('journal')
    expect(body.items).toHaveLength(2)
    expect(body.items[0]).toMatchObject({ accountId: CASH_ACCOUNT.id, debit: 100, credit: 0 })
    expect(body.items[1]).toMatchObject({ accountId: BANK_ACCOUNT.id, debit: 0, credit: 100 })
  })
})

describe('accounting documents — journal entry form, Arabic render', () => {
  it('translates the debit and credit captions', async () => {
    renderForm('ar')

    expect(await screen.findByRole('columnheader', { name: 'مدين' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'دائن' })).toBeInTheDocument()
  })

  it('shows the translated entry type and sends the same stored codes', async () => {
    renderForm('ar')

    await screen.findByRole('columnheader', { name: 'مدين' })

    const entryTypeSelect = screen.getByRole('combobox', { name: 'نوع القيد' })
    expect(within(entryTypeSelect).getByRole('option', { name: 'قيد يومية' })).toBeInTheDocument()

    fillBalancedEntry('الحساب *')
    fireEvent.click(screen.getByRole('button', { name: 'حفظ كمسودة' }))

    await waitFor(() => expect(submittedEntry()).not.toBeNull())
    const body = submittedEntry()

    expect(body.entryType).toBe('journal')
    expect(body.items).toHaveLength(2)
    expect(body.items[0]).toMatchObject({ accountId: CASH_ACCOUNT.id, debit: 100, credit: 0 })
    expect(body.items[1]).toMatchObject({ accountId: BANK_ACCOUNT.id, debit: 0, credit: 100 })
  })
})

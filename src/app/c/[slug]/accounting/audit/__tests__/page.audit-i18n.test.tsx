import { screen, within, fireEvent, waitFor } from '@testing-library/react'
import { renderWithIntl, IntlTestProvider } from '@/test-utils/intl'
import type { AppLocale } from '@/i18n/config'

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false, error: null }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
    info: jest.fn(),
  },
  ToastContainer: () => null,
  useToastStore: jest.fn(),
}))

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

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import AccountingAuditPage from '@/app/c/[slug]/accounting/audit/page'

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

/**
 * The response of the new representation: every check names itself, names
 * what happened and carries the values of that outcome.
 */
const NEW_RESPONSE = {
  checks: [
    {
      id: 'debitCreditBalance',
      name: 'Debit/Credit Balance',
      status: 'fail',
      message: 'IMBALANCED by 5. Total debits: 1,200, Total credits: 1,195',
      outcome: 'imbalanced',
      params: { totalDebit: '1200.000', totalCredit: '1195.000', imbalance: '5.000' },
    },
    {
      id: 'accountBalanceConsistency',
      name: 'Account Balance Consistency',
      status: 'warn',
      message: '2 account(s) have balance drift',
      outcome: 'balanceDrift',
      params: {
        driftCount: 2,
        driftRows: [
          {
            accountNumber: '1100',
            name: 'Cash in Hand',
            runningBalance: '100.000',
            calculatedBalance: '90.000',
            drift: '10.000',
          },
        ],
      },
    },
    {
      id: 'unpostedSales',
      name: 'Unposted Sales',
      status: 'warn',
      message: '3 completed sale(s) without GL entries',
      outcome: 'missingEntries',
      params: { count: 3 },
    },
    {
      id: 'unpostedPurchases',
      name: 'Unposted Purchases',
      status: 'pass',
      message: 'All submitted purchases have GL entries',
      outcome: 'allPosted',
      params: { count: 0 },
    },
    {
      id: 'systemAccountConfiguration',
      name: 'System Account Configuration',
      status: 'fail',
      message: 'Missing: Cash, Bank',
      outcome: 'missingAccounts',
      params: {
        missingAccountIds: ['cash', 'bank'],
        autoPostSales: true,
        autoPostPurchases: false,
      },
    },
    {
      id: 'costCenterCoverageSales',
      name: 'Cost Center Coverage (Sales)',
      status: 'warn',
      message: '75% of completed sales have cost centers assigned (15/20)',
      outcome: 'coverage',
      params: { percent: 75, assigned: 15, total: 20 },
    },
    {
      id: 'orphanedGlEntries',
      name: 'Orphaned GL Entries',
      status: 'warn',
      message: '2 GL entries reference deleted documents',
      outcome: 'orphansFound',
      params: { total: 2, entries: [{ voucherType: 'sale', count: 2 }] },
    },
  ],
  summary: { total: 7, pass: 1, warn: 4, fail: 2, overallStatus: 'fail' },
  auditedAt: '2026-12-11T10:00:00.000Z',
}

/**
 * The response of the old representation: the checks name themselves in
 * English and carry the structured fields of the old contract.
 */
const LEGACY_RESPONSE = {
  checks: [
    {
      name: 'Debit/Credit Balance',
      status: 'fail',
      message: 'IMBALANCED by 5. Total debits: 1,200, Total credits: 1,195',
      details: { totalDebit: 1200, totalCredit: 1195, imbalance: 5 },
    },
    {
      name: 'Account Balance Consistency',
      status: 'warn',
      message: '2 account(s) have balance drift',
      details: [
        {
          accountNumber: '1100',
          name: 'Cash in Hand',
          runningBalance: '100.000000',
          calculatedBalance: '90.000000',
          drift: '10.000000',
        },
      ],
    },
    {
      name: 'Unposted Sales',
      status: 'warn',
      message: '3 completed sale(s) without GL entries',
    },
    {
      name: 'Unposted Purchases',
      status: 'pass',
      message: 'All submitted purchases have GL entries',
    },
    {
      name: 'System Account Configuration',
      status: 'fail',
      message: 'Missing: Cash, Bank',
      details: { autoPostSales: true, autoPostPurchases: false, missing: ['Cash', 'Bank'] },
    },
    {
      name: 'Cost Center Coverage (Sales)',
      status: 'warn',
      message: '75% of completed sales have cost centers assigned (15/20)',
    },
    {
      name: 'Orphaned GL Entries',
      status: 'warn',
      message: '2 GL entries reference deleted documents',
      details: [{ voucher_type: 'sale', count: 2 }],
    },
  ],
  summary: { total: 7, pass: 1, warn: 4, fail: 2, overallStatus: 'fail' },
  auditedAt: '2026-12-11T10:00:00.000Z',
}

/** A check the contract does not describe, and an outcome it does not name. */
const UNKNOWN_RESPONSE = {
  checks: [
    {
      id: 'someNewCheck',
      name: 'Some New Check',
      status: 'warn',
      message: 'Something happened',
    },
    {
      id: 'unpostedSales',
      name: 'Unposted Sales',
      status: 'warn',
      message: '3 completed sale(s) without GL entries',
      outcome: 'somethingElse',
      params: { count: 3 },
    },
  ],
  summary: { total: 2, pass: 0, warn: 2, fail: 0, overallStatus: 'warn' },
  auditedAt: '2026-12-11T10:00:00.000Z',
}

/**
 * The old representation of checks that failed to run: the body carries the
 * status of the check and no details at all.
 */
const LEGACY_FAILED_RESPONSE = {
  checks: [
    {
      name: 'Debit/Credit Balance',
      status: 'fail',
      message: 'Failed to check',
    },
    {
      name: 'Account Balance Consistency',
      status: 'fail',
      message: 'Failed to check',
    },
    {
      name: 'System Account Configuration',
      status: 'fail',
      message: 'Failed to check',
    },
    {
      name: 'Orphaned GL Entries',
      status: 'fail',
      message: 'Failed to check',
    },
  ],
  summary: { total: 4, pass: 0, warn: 0, fail: 4, overallStatus: 'fail' },
  auditedAt: '2026-12-11T10:00:00.000Z',
}

const mockFetch = jest.fn(async (): Promise<{ ok: boolean; json: () => Promise<unknown> }> => ({
  ok: true,
  json: async () => NEW_RESPONSE,
}))

beforeEach(() => {
  mockFetch.mockClear()
  global.fetch = mockFetch as unknown as typeof fetch
})

function auditTree(locale: AppLocale) {
  return (
    <IntlTestProvider locale={locale}>
      <CompanyContextProvider value={BASE_COMPANY}>
        <AccountingAuditPage />
      </CompanyContextProvider>
    </IntlTestProvider>
  )
}

function renderAudit(locale: AppLocale) {
  return renderWithIntl(auditTree(locale), { locale })
}

/** Runs the audit and waits for the result of the route. */
async function runAudit(locale: AppLocale) {
  const view = renderAudit(locale)
  fireEvent.click(screen.getByRole('button', { name: locale === 'ar' ? 'تشغيل التدقيق' : 'Run Audit' }))
  await waitFor(() => expect(screen.getAllByRole('button', { name: /details|تفاصيل/ }).length).toBeGreaterThan(0))
  return view
}

describe('the accounting audit screen — the new representation', () => {
  it('translates the name of every check and the outcome of every check in English', async () => {
    await runAudit('en')

    expect(screen.getByText('Debit/Credit Balance')).toBeInTheDocument()
    expect(screen.getByText('Account Balance Consistency')).toBeInTheDocument()
    expect(screen.getByText('Unposted Sales')).toBeInTheDocument()
    expect(screen.getByText('Unposted Purchases')).toBeInTheDocument()
    expect(screen.getByText('System Account Configuration')).toBeInTheDocument()
    expect(screen.getByText('Cost Center Coverage (Sales)')).toBeInTheDocument()
    expect(screen.getByText('Orphaned GL Entries')).toBeInTheDocument()

    expect(screen.getByText(/Imbalanced by/)).toBeInTheDocument()
    expect(screen.getByText('2 accounts have balance drift')).toBeInTheDocument()
    expect(screen.getByText('3 completed sales have no GL entries')).toBeInTheDocument()
    expect(screen.getByText('All submitted purchases have their entries')).toBeInTheDocument()
    expect(screen.getByText('2 required system accounts are missing')).toBeInTheDocument()
    expect(screen.getByText('75% of completed sales have a cost center (15/20)')).toBeInTheDocument()
    expect(screen.getByText('2 GL entries reference deleted documents')).toBeInTheDocument()
  })

  it('translates the name of every check and the outcome of every check in Arabic', async () => {
    await runAudit('ar')

    expect(screen.getByText('توازن المدين والدائن')).toBeInTheDocument()
    expect(screen.getByText('اتساق أرصدة الحسابات')).toBeInTheDocument()
    expect(screen.getByText('مبيعات غير مرحّلة')).toBeInTheDocument()
    expect(screen.getByText('مشتريات غير مرحّلة')).toBeInTheDocument()
    expect(screen.getByText('إعداد حسابات النظام')).toBeInTheDocument()
    expect(screen.getByText('تغطية مراكز التكلفة (المبيعات)')).toBeInTheDocument()
    expect(screen.getByText('قيود دفتر الأستاذ اليتيمة')).toBeInTheDocument()

    expect(screen.getByText(/غير متوازن بمقدار/)).toBeInTheDocument()
    expect(screen.getByText(/انحراف في الرصيد/)).toBeInTheDocument()
    expect(screen.getByText(/بلا قيود/)).toBeInTheDocument()
    expect(screen.getByText('جميع المشتريات المقدمة لها قيودها')).toBeInTheDocument()
    expect(screen.getByText(/نظام مطلوب/)).toBeInTheDocument()
    expect(screen.getByText('75% من المبيعات المكتملة لها مركز تكلفة (15/20)')).toBeInTheDocument()
    expect(screen.getByText(/محذوف/)).toBeInTheDocument()
  })

  it('shows the missing accounts of the configuration in the language of the screen', async () => {
    await runAudit('en')

    fireEvent.click(screen.getByRole('button', { name: /System Account Configuration/ }))

    expect(screen.getByText('Missing accounts')).toBeInTheDocument()
    expect(screen.getByText('Cash')).toBeInTheDocument()
    expect(screen.getByText('Bank')).toBeInTheDocument()
    expect(screen.getByText('Auto-post sales')).toBeInTheDocument()
    expect(screen.getByText('Enabled')).toBeInTheDocument()
    expect(screen.getByText('Auto-post purchases')).toBeInTheDocument()
    expect(screen.getByText('Disabled')).toBeInTheDocument()
  })

  it('translates the missing accounts and the flags of the configuration in Arabic', async () => {
    await runAudit('ar')

    fireEvent.click(screen.getByRole('button', { name: /إعداد حسابات النظام/ }))

    expect(screen.getByText('الحسابات المفقودة')).toBeInTheDocument()
    expect(screen.getByText('النقد')).toBeInTheDocument()
    expect(screen.getByText('البنك')).toBeInTheDocument()
    expect(screen.getByText('ترحيل المبيعات تلقائيًا')).toBeInTheDocument()
    expect(screen.getByText('مفعّل')).toBeInTheDocument()
    expect(screen.getByText('ترحيل المشتريات تلقائيًا')).toBeInTheDocument()
    expect(screen.getByText('غير مفعّل')).toBeInTheDocument()
  })

  it('keeps the name of a real account and the amounts of the drift as they are in Arabic', async () => {
    await runAudit('ar')

    fireEvent.click(screen.getByRole('button', { name: /اتساق أرصدة الحسابات/ }))

    const table = screen.getByRole('table')
    expect(within(table).getByRole('columnheader', { name: 'رقم الحساب' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'اسم الحساب' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'الرصيد الجاري' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'الرصيد المحتسب' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'الفرق' })).toBeInTheDocument()

    // The name of the account is the data of the company, not a caption.
    expect(within(table).getByText('Cash in Hand')).toBeInTheDocument()
    expect(within(table).getByText('1100')).toBeInTheDocument()
    expect(within(table).getByText(/100\.000/)).toBeInTheDocument()
    expect(within(table).getByText(/10\.000/)).toBeInTheDocument()
  })

  it('keeps the same checks open when the language changes and translates the captions', async () => {
    const view = renderAudit('en')

    fireEvent.click(screen.getByRole('button', { name: 'Run Audit' }))
    await waitFor(() => expect(screen.getByText('Debit/Credit Balance')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /System Account Configuration/ }))
    expect(screen.getByText('Missing accounts')).toBeInTheDocument()

    view.rerender(auditTree('ar'))

    // The check stays open, and its captions follow the language.
    expect(screen.getByText('الحسابات المفقودة')).toBeInTheDocument()
    expect(screen.getByText('النقد')).toBeInTheDocument()
    expect(screen.getByText('مفعّل')).toBeInTheDocument()
    expect(screen.queryByText('Missing accounts')).toBeNull()
  })
})

describe('the accounting audit screen — the legacy representation', () => {
  beforeEach(() => {
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () => LEGACY_RESPONSE,
    }))
  })

  it('maps the seven known names and the structured fields of the old contract', async () => {
    await runAudit('en')

    expect(screen.getByText('Debit/Credit Balance')).toBeInTheDocument()
    expect(screen.getByText('System Account Configuration')).toBeInTheDocument()
    expect(screen.getByText('Orphaned GL Entries')).toBeInTheDocument()

    // The amounts of the balance are structured fields, so they are shown.
    expect(screen.getByText(/Imbalanced by/)).toBeInTheDocument()
    // The number of accounts that drift is not a field of the old body.
    expect(screen.getByText('Some accounts have balance drift')).toBeInTheDocument()
    expect(screen.getByText('Some completed sales have no GL entries')).toBeInTheDocument()
    expect(screen.getByText('2 required system accounts are missing')).toBeInTheDocument()
    expect(screen.getByText('2 GL entries reference deleted documents')).toBeInTheDocument()
  })

  it('shows the missing accounts of the old body in the language of the screen', async () => {
    await runAudit('ar')

    fireEvent.click(screen.getByRole('button', { name: /إعداد حسابات النظام/ }))

    expect(screen.getByText('الحسابات المفقودة')).toBeInTheDocument()
    expect(screen.getByText('النقد')).toBeInTheDocument()
    expect(screen.getByText('البنك')).toBeInTheDocument()
    expect(screen.getByText('مفعّل')).toBeInTheDocument()
    expect(screen.getByText('غير مفعّل')).toBeInTheDocument()
  })

  it('shows the entries of the deleted documents of the old body', async () => {
    await runAudit('en')

    fireEvent.click(screen.getByRole('button', { name: /Orphaned GL Entries/ }))

    const table = screen.getByRole('table')
    expect(within(table).getByRole('columnheader', { name: 'Document type' })).toBeInTheDocument()
    expect(within(table).getByText('Sale')).toBeInTheDocument()
  })
})

describe('the accounting audit screen — a check of the old body that failed', () => {
  beforeEach(() => {
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () => LEGACY_FAILED_RESPONSE,
    }))
  })

  it('never says that a failed check is healthy, and keeps the status', async () => {
    await runAudit('en')

    // Every check of this body says that its details are not available.
    expect(screen.getAllByText('Result details unavailable')).toHaveLength(4)

    // The body of a failed check never shows a healthy outcome.
    expect(screen.queryByText('All account balances match the sum of their entries')).toBeNull()
    expect(screen.queryByText('No orphaned GL entries found')).toBeNull()
    expect(screen.queryByText('All required system accounts are configured')).toBeNull()

    // The status of the check stays as it was.
    expect(screen.getAllByText('fail')).toHaveLength(4)
  })

  it('says that the details are not available in Arabic too', async () => {
    await runAudit('ar')

    expect(screen.getAllByText('تفاصيل النتيجة غير متاحة')).toHaveLength(4)
    expect(screen.getAllByText('فاشل')).toHaveLength(4)
  })
})

describe('the accounting audit screen — an outcome the contract does not name', () => {
  beforeEach(() => {
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () => UNKNOWN_RESPONSE,
    }))
  })

  it('says that the details are not available and keeps the status', async () => {
    await runAudit('en')

    expect(screen.getAllByText('Result details unavailable')).toHaveLength(2)
    expect(screen.getAllByText('warn').length).toBeGreaterThan(0)
    // The name of a check the contract does not describe stays as it is.
    expect(screen.getByText('Some New Check')).toBeInTheDocument()
  })

  it('says that the details are not available in Arabic too', async () => {
    await runAudit('ar')

    expect(screen.getAllByText('تفاصيل النتيجة غير متاحة')).toHaveLength(2)
    expect(screen.getAllByText('تحذير').length).toBeGreaterThan(0)
  })
})

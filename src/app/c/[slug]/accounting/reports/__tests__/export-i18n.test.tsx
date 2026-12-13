import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false, error: null }),
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  usePathname: () => '',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
  },
}))

jest.mock('@/lib/reports/export', () => ({
  exportToExcel: jest.fn(),
  exportToCSV: jest.fn(),
  exportToPrint: jest.fn(),
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { exportToExcel, type ExportColumn } from '@/lib/reports/export'
import CashFlowPage from '@/app/c/[slug]/accounting/reports/cash-flow/page'
import BalanceSheetPage from '@/app/c/[slug]/accounting/reports/balance-sheet/page'
import ProfitAndLossPage from '@/app/c/[slug]/accounting/reports/profit-and-loss/page'
import StockMovementPage from '@/app/c/[slug]/accounting/reports/stock-movement/page'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import enReports from '../../../../../../../messages/en/reports.json'
import arReports from '../../../../../../../messages/ar/reports.json'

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

const KWD_COMPANY: CompanyContext = {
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

const CASH_FLOW_RESPONSE = {
  operating: {
    items: [{ label: 'Cash from Sales', amount: 1200 }],
    total: 1200,
  },
  investing: {
    items: [{ label: 'Purchase of Fixed Assets', amount: -300 }],
    total: -300,
  },
  financing: {
    items: [],
    total: 0,
  },
  netCashFlow: 900,
  openingBalance: 100,
  closingBalance: 1000,
}

function createFetchMock() {
  return jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.startsWith('/api/accounting/reports/cash-flow')) {
      return {
        ok: true,
        status: 200,
        json: async () => CASH_FLOW_RESPONSE,
      } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

describe('report export rows follow the screen language', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    ;(exportToExcel as jest.Mock).mockResolvedValue(undefined)
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it.each([
    { locale: 'en', Page: BalanceSheetPage },
    { locale: 'ar', Page: BalanceSheetPage },
    { locale: 'en', Page: ProfitAndLossPage },
    { locale: 'ar', Page: ProfitAndLossPage },
  ] as const)('groups the signed comparison percentage in $locale', async ({ locale, Page }) => {
    const row = { accountNumber: '001000', accountName: 'Fixture Account', amount: 1235 }
    const baseline = { ...row, amount: 1 }
    const amounts = (entry: typeof row) => ({
      assets: [entry], liabilities: [], equity: [],
      income: [entry], expenses: [],
      totalAssets: entry.amount, totalLiabilities: 0, totalEquity: entry.amount, netProfit: 0,
      totalIncome: entry.amount, totalExpenses: 0, netProfitLoss: entry.amount,
    })
    global.fetch = jest.fn(async (input: string) => ({
      ok: true,
      json: async () => input.includes('/reports/') ? { ...amounts(row), comparison: amounts(baseline) } : [],
    })) as unknown as typeof fetch
    const { container } = renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}><Page /></CompanyContextProvider>,
      { locale },
    )
    for (const input of container.querySelectorAll('input[type="date"]')) {
      fireEvent.change(input, { target: { value: '2026-01-01' } })
    }
    const reports = locale === 'ar' ? arReports : enReports
    await userEvent.click(screen.getByRole('button', { name: reports.common.filters.generate }))
    const percent = locale === 'ar' ? '+123,400.0\u200e%\u200e' : '+123,400.0%'
    expect(await screen.findByRole('row', { name: /Fixture Account/ })).toHaveTextContent(percent)
  })

  it('discards pending stock movements when the branch changes with an incomplete date range', async () => {
    const tenant = { ...KWD_COMPANY, tenantId: 'stock-movement-fixture', timezone: 'UTC' }
    function FixtureBranchSwitch() {
      const { setBranchId } = useSelectedBranch(tenant.tenantId)
      return <button type="button" onClick={() => setBranchId('kuwait')}>Choose Kuwait branch</button>
    }
    let finish!: (response: Response) => void
    const pending = new Promise<Response>(resolve => { finish = resolve })
    const fetchReport = jest.fn(() => pending)
    global.fetch = fetchReport as unknown as typeof fetch
    renderWithIntl(
      <CompanyContextProvider value={tenant}>
        <FixtureBranchSwitch />
        <StockMovementPage />
      </CompanyContextProvider>,
    )

    const fromDate = screen.getByLabelText(enReports.common.filters.fromDate)
    fireEvent.change(fromDate, { target: { value: '2026-01-01' } })
    fireEvent.change(screen.getByLabelText(enReports.common.filters.toDate), { target: { value: '2026-01-02' } })
    await userEvent.click(screen.getByRole('button', { name: enReports.common.filters.generate }))
    expect(fetchReport).toHaveBeenCalledTimes(1)

    fireEvent.change(fromDate, { target: { value: '' } })
    await userEvent.click(screen.getByRole('button', { name: 'Choose Kuwait branch' }))
    await act(async () => finish({
      ok: true,
      headers: { get: () => null },
      json: async () => [{
        id: 'movement', date: '2026-01-01T21:05:00.000Z', itemName: 'Old aggregate result', sku: 'ITEM-1', type: 'out',
        qtyIn: 0, qtyOut: 1, adjustment: 0, referenceType: 'sale', notes: null,
      }],
    } as unknown as Response))
    expect(screen.queryByText('Old aggregate result')).toBeNull()
    expect(screen.getByRole('button', { name: enReports.common.filters.generate })).toBeEnabled()
  })

  it('exports the cash flow rows with Arabic headers and row labels', async () => {
    const user = userEvent.setup({ delay: null })

    const { container } = renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <CashFlowPage />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    const dateInputs = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="date"]'),
    )
    expect(dateInputs).toHaveLength(2)

    fireEvent.change(dateInputs[0], { target: { value: '2026-01-01' } })
    fireEvent.change(dateInputs[1], { target: { value: '2026-12-31' } })

    await user.click(screen.getByRole('button', { name: 'توليد' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/accounting/reports/cash-flow?fromDate=2026-01-01&toDate=2026-12-31',
      )
    })

    await user.click(await screen.findByRole('button', { name: 'تصدير' }))
    await user.click(screen.getByRole('button', { name: 'Excel (.xlsx)' }))

    await waitFor(() => expect(exportToExcel).toHaveBeenCalledTimes(1))

    const [rows, columns] = (exportToExcel as jest.Mock).mock.calls[0] as [
      Record<string, unknown>[],
      ExportColumn[],
    ]

    // The keys of the export columns stay as they are.
    expect(columns.map((column) => column.key)).toEqual(['section', 'label', 'amount'])
    // The headings follow the language of the screen.
    expect(columns.map((column) => column.header)).toEqual(['القسم', 'الوصف', 'المبلغ'])

    // Every row label is the label of the screen, never a hard-coded English text.
    expect(rows.map((row) => row.label)).toEqual([
      'النقد من المبيعات',
      'صافي التدفق النقدي من الأنشطة التشغيلية',
      'شراء الأصول الثابتة',
      'صافي التدفق النقدي من الأنشطة الاستثمارية',
      'صافي التدفق النقدي من الأنشطة التمويلية',
      'صافي التدفق النقدي',
      'رصيد النقد الافتتاحي',
      'رصيد النقد الختامي',
    ])
    expect(rows.map((row) => row.section)).toEqual([
      'أ. التدفقات النقدية من الأنشطة التشغيلية',
      '',
      'ب. التدفقات النقدية من الأنشطة الاستثمارية',
      '',
      '',
      '',
      '',
      '',
    ])

    // The money of the tenant is not touched by the translation.
    expect(rows.map((row) => row.amount)).toEqual([1200, 1200, -300, -300, 0, 900, 100, 1000])
  })
})

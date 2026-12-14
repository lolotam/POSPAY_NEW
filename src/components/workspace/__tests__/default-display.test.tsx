import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { WorkspaceRenderer } from '@/components/workspace/WorkspaceRenderer'
import { getDefaultWorkspace } from '@/lib/workspace/defaults'
import type { WorkspaceConfig } from '@/lib/workspace/types'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next/navigation', () => ({ useParams: () => ({ slug: 'demo' }) }))
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { businessType: 'retail' } } }),
}))
jest.mock('@/hooks', () => ({
  useRealtimeData: jest.fn(),
  useModuleAccess: () => ({ isModuleEnabled: () => true }),
}))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' } }) }))

const cases = [
  {
    key: 'dashboard',
    en: ['Dashboard', 'Quick access to all modules', "Today's Sales", 'Point of Sale', 'Sales - Last 7 Days'],
    ar: ['لوحة التحكم', 'وصول سريع إلى جميع الأقسام', 'مبيعات اليوم', 'نقطة البيع', 'المبيعات في آخر 7 أيام'],
  },
  {
    key: 'stock',
    en: ['Stock', 'Manage your inventory, items, categories, and warehouses', 'Total Items', 'Categories', 'Stock Value by Warehouse'],
    ar: ['المخزون', 'إدارة المخزون والأصناف والتصنيفات والمستودعات', 'إجمالي الأصناف', 'تصنيفات الأصناف', 'قيمة المخزون حسب المستودع'],
  },
  {
    key: 'selling',
    en: ['Selling', 'Point of sale, sales history, and customer management', "Today's Revenue", 'Loyalty', 'Recent Customers'],
    ar: ['المبيعات', 'نقطة البيع وسجل المبيعات وإدارة العملاء', 'إيرادات اليوم', 'الولاء', 'أحدث العملاء'],
  },
  {
    key: 'buying',
    en: ['Buying', 'Manage suppliers, purchase orders, and purchase invoices', 'Pending POs', 'Supplier', 'Purchase Orders by Status'],
    ar: ['المشتريات', 'إدارة المورّدين وأوامر الشراء وفواتير الشراء', 'أوامر الشراء المعلّقة', 'مورّد', 'أوامر الشراء حسب الحالة'],
  },
  {
    key: 'reports',
    en: ['Reports', 'Activity logs, reports, and business analytics', 'Sales Summary', 'Purchase Summary', 'Financial Reports'],
    ar: ['التقارير', 'سجلات النشاط والتقارير وتحليلات الأعمال', 'ملخص المبيعات', 'ملخص المشتريات', 'التقارير المالية'],
  },
] as const

const recentSale = {
  rows: [{ id: 's-1', total: '2.125', createdAt: '2026-12-13T22:00:00Z' }],
  columns: [
    { key: 'total', label: 'Total', type: 'currency' },
    { key: 'createdAt', label: 'Date', type: 'date' },
  ],
}

function mockWorkspace(config: WorkspaceConfig) {
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    let data: unknown
    if (url === `/api/workspace/${config.key}`) {
      data = init?.method === 'PUT' ? { config: { ...config, ...JSON.parse(String(init.body)) } } : { config }
    } else if (url.startsWith('/api/workspace/number-card')) {
      data = { today_sales_total: { value: 3.75 }, low_stock_items: { value: 101 } }
    } else if (url.includes('quick-list?key=recent_sales')) {
      data = recentSale
    } else if (url.includes('quick-list?')) {
      data = { rows: [] }
    } else {
      data = null
    }
    return { ok: true, json: async () => data } as Response
  })
}

describe('workspace default copy', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
  })

  describe.each(['en', 'ar'] as const)('%s', (locale) => {
    it.each(cases)('renders $key in the active language', async ({ key, en, ar }) => {
      mockWorkspace(getDefaultWorkspace(key, 'retail')!)
      renderWithIntl(
        <div dir={locale === 'ar' ? 'rtl' : 'ltr'}>
          <WorkspaceRenderer workspaceKey={key} />
        </div>,
        { locale },
      )

      const [title, description, label, link, widget] = locale === 'ar' ? ar : en
      expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
      expect(screen.getByText(description)).toBeInTheDocument()
      expect(screen.getByText(label)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: link })).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: widget })).toBeInTheDocument()

      if (key === 'selling') {
        expect(await screen.findByRole('columnheader', { name: locale === 'ar' ? 'التاريخ' : 'Date' })).toBeInTheDocument()
        expect(screen.getByText(locale === 'ar' ? '14/12/2026' : '12/14/2026')).toBeInTheDocument()
        expect(screen.getByText(locale === 'ar' ? 'د.ك 2.125' : 'KWD 2.125')).toBeInTheDocument()
      }
      if (key === 'reports') {
        expect(screen.getByRole('link', { name: label })).toHaveAttribute('href', '/accounting/reports/sales-summary')
      }
    })
  })

  it('renders saved default labels and preserves their original text when customizing', async () => {
    const config = getDefaultWorkspace('stock', 'retail')!
    const blocks = config.blocks.map((block) =>
      block.type === 'chart' ? { ...block, data: { ...block.data, title: 'Custom chart title' } } : block,
    )
    mockWorkspace({ ...config, blocks })
    renderWithIntl(<WorkspaceRenderer workspaceKey="stock" />, { locale: 'ar' })

    fireEvent.click(await screen.findByRole('button', { name: 'تخصيص' }))
    expect(screen.getByRole('heading', { name: 'Custom chart title' })).toBeInTheDocument()
    expect(screen.getByText('إجمالي الأصناف', { selector: 'p' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'المخزون' })).toBeInTheDocument()
    await waitFor(() => {
      const calls = (global.fetch as jest.Mock).mock.calls
      const put = calls.find(([, init]) => init?.method === 'PUT')
      expect(JSON.parse(put?.[1].body ?? '{}').blocks).toEqual(blocks)
    })
  })
})

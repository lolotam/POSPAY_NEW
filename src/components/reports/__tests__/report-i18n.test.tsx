import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useTranslations } from 'next-intl'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { ReportPageLayout } from '@/components/reports/ReportPageLayout'
import { ReportExportButton } from '@/components/reports/ReportExportButton'
import { exportToExcel, type ExportColumn } from '@/lib/reports/export'

import enReports from '../../../../messages/en/reports.json'
import arReports from '../../../../messages/ar/reports.json'
import enAccounting from '../../../../messages/en/accounting.json'
import arAccounting from '../../../../messages/ar/accounting.json'
import enAccountingDocs from '../../../../messages/en/accountingDocs.json'
import arAccountingDocs from '../../../../messages/ar/accountingDocs.json'
import enStaff from '../../../../messages/en/staff.json'
import arStaff from '../../../../messages/ar/staff.json'

jest.mock('@/lib/reports/export', () => ({
  exportToExcel: jest.fn(),
  exportToCSV: jest.fn(),
  exportToPrint: jest.fn(),
}))

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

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

/** Every leaf of a message tree, as a dotted path. */
function flatten(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object') return [prefix]
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    flatten(child, prefix ? `${prefix}.${key}` : key),
  )
}

describe('report i18n', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('shows the Arabic breadcrumb, the title and the Arabic export menu', async () => {
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ReportPageLayout
          title="ميزان المراجعة"
          filterBar={<button type="button">إنشاء</button>}
          exportData={[{ accountNumber: '1100' }]}
          exportColumns={[{ key: 'accountNumber', header: 'رقم الحساب' }]}
          exportName="trial-balance"
          hasData={true}
        >
          <div>rows</div>
        </ReportPageLayout>
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect(screen.getByRole('link', { name: 'المحاسبة' })).toHaveAttribute('href', '/c/test-shop/accounting')
    expect(screen.getByText('التقارير')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'ميزان المراجعة' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'لوحة التحكم' })).toHaveAttribute('href', '/c/test-shop/dashboard')

    await user.click(screen.getByRole('button', { name: 'تصدير' }))

    expect(screen.getByRole('button', { name: 'Excel (.xlsx)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'CSV (.csv)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'طباعة / PDF' })).toBeInTheDocument()
  })

  it('keeps the English export menu in the English locale', async () => {
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ReportPageLayout
          title="Trial Balance"
          filterBar={<button type="button">Generate</button>}
          exportData={[{ accountNumber: '1100' }]}
          exportColumns={[{ key: 'accountNumber', header: 'Account #' }]}
          exportName="trial-balance"
          hasData={true}
        >
          <div>rows</div>
        </ReportPageLayout>
      </CompanyContextProvider>,
    )

    expect(screen.getByRole('link', { name: 'Accounting' })).toHaveAttribute('href', '/c/test-shop/accounting')
    expect(screen.getByText('Reports')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Export' }))

    expect(screen.getByRole('button', { name: 'Excel (.xlsx)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'CSV (.csv)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Print / PDF' })).toBeInTheDocument()
  })

  describe('export columns', () => {
    function ColumnProbe() {
      const t = useTranslations('reports.common')
      const columns: ExportColumn[] = [
        { key: 'date', header: t('columns.date') },
        { key: 'amount', header: t('columns.amount'), format: 'currency' },
      ]
      return (
        <ReportExportButton
          data={[{ date: '2026-12-04', amount: 10 }]}
          columns={columns}
          reportName="trial-balance"
        />
      )
    }

    it('translates the headers and keeps the keys in Arabic', async () => {
      const user = userEvent.setup({ delay: null })

      renderWithIntl(<ColumnProbe />, { locale: 'ar' })

      await user.click(screen.getByRole('button', { name: 'تصدير' }))
      await user.click(screen.getByRole('button', { name: 'Excel (.xlsx)' }))

      await waitFor(() => expect(exportToExcel).toHaveBeenCalledTimes(1))

      const columns = (exportToExcel as jest.Mock).mock.calls[0][1] as ExportColumn[]
      expect(columns.map((column) => column.key)).toEqual(['date', 'amount'])
      expect(columns.map((column) => column.header)).toEqual(['التاريخ', 'المبلغ'])
    })

    it('translates the headers and keeps the keys in English', async () => {
      const user = userEvent.setup({ delay: null })

      renderWithIntl(<ColumnProbe />)

      await user.click(screen.getByRole('button', { name: 'Export' }))
      await user.click(screen.getByRole('button', { name: 'Excel (.xlsx)' }))

      await waitFor(() => expect(exportToExcel).toHaveBeenCalledTimes(1))

      const columns = (exportToExcel as jest.Mock).mock.calls[0][1] as ExportColumn[]
      expect(columns.map((column) => column.key)).toEqual(['date', 'amount'])
      expect(columns.map((column) => column.header)).toEqual(['Date', 'Amount'])
    })
  })

  describe('key parity', () => {
    const namespaces = [
      { name: 'reports', en: enReports, ar: arReports },
      { name: 'accounting', en: enAccounting, ar: arAccounting },
      { name: 'accountingDocs', en: enAccountingDocs, ar: arAccountingDocs },
      { name: 'staff', en: enStaff, ar: arStaff },
    ]

    it.each(namespaces)('has the same key set in English and Arabic for $name', ({ en, ar }) => {
      const english = flatten(en).sort()
      const arabic = flatten(ar).sort()

      expect(arabic.filter((key) => !english.includes(key))).toEqual([])
      expect(english.filter((key) => !arabic.includes(key))).toEqual([])
      expect(arabic).toEqual(english)
    })
  })
})

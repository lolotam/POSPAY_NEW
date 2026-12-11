'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Receipt, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface ExpenseRow {
  accountId: string
  accountName: string
  accountNumber: string
  totalAmount: number
  entryCount: number
}

interface ExpenseData {
  summary: {
    totalExpenses: number
    topExpenseCategory: string
    accountCount: number
  }
  data: ExpenseRow[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

function ExpenseReportPageInner() {
  const t = useTranslations('reports.expenseReport')
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<ExpenseData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/expense-report?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  // The API names the category of the top expense 'N/A' when there is none.
  function topCategoryLabel(category: string): string {
    return category === 'N/A' ? t('messages.notAvailable') : category
  }

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'accountNumber', header: t('columns.accountNumber'), width: 12 },
    { key: 'accountName', header: t('columns.accountName'), width: 30 },
    { key: 'totalAmount', header: t('columns.totalAmount'), format: 'currency', width: 15 },
    { key: 'entryCount', header: t('columns.entries'), format: 'number', width: 10 },
    { key: 'pctOfTotal', header: t('columns.percentOfTotal'), format: 'percent', width: 12 },
  ]

  // Calculate contribution percentages for the table
  const totalExpenses = data?.summary.totalExpenses || 0

  const top10 = data?.data.slice(0, 10) || []

  return (
    <ReportPageLayout
      title={t('title')}
      filterBar={
        <div className="flex items-end gap-4 flex-wrap">
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.fromDate')}</label>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={inputClass} />
          </div>
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.toDate')}</label>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={inputClass} />
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Receipt size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<Receipt size={40} />}
      emptyMessage={t('messages.empty')}
      exportData={data?.data.map(row => ({
        ...row,
        pctOfTotal: totalExpenses > 0 ? Math.round((row.totalAmount / totalExpenses) * 10000) / 10000 : 0,
      }))}
      exportColumns={exportColumns}
      exportName="Expense Report"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.totalExpenses')} value={formatCurrency(data.summary.totalExpenses, currency)} color="red" />
        <SummaryCard label={t('summary.topCategory')} value={topCategoryLabel(data.summary.topExpenseCategory)} color="amber" />
        <SummaryCard label={t('summary.expenseAccounts')} value={data.summary.accountCount.toString()} color="blue" />
      </> : undefined}
      chart={top10.length > 0 ? (
        <BarChart
          labels={top10.map((d) => (d.accountName || t('messages.unknown')).slice(0, 20))}
          datasets={[{ label: t('columns.amount'), data: top10.map((d) => d.totalAmount) }]}
          height={250}
          color="red"
        />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.accountNumber')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.accountName')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.amount')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.entries')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.percentOfTotal')}</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row, i) => {
                  const pct = totalExpenses > 0 ? (row.totalAmount / totalExpenses) * 100 : 0
                  return (
                    <tr key={i} className="border-t border-pp-border">
                      <td className="px-4 py-2.5 text-sm text-pp-fg-muted"><bdi dir="ltr">{row.accountNumber}</bdi></td>
                      <td className="px-4 py-2.5 text-sm text-pp-fg">{row.accountName}</td>
                      <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalAmount, currency)}</td>
                      <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.entryCount}</td>
                      <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{Math.round(pct * 100) / 100}%</td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot className="bg-pp-surface-2">
                <tr className="border-t-2 border-pp-border">
                  <td colSpan={2} className="px-4 py-2.5 text-sm font-bold text-pp-fg">{t('columns.total')}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-danger">{formatCurrency(data.summary.totalExpenses, currency)}</td>
                  <td></td>
                  <td className="px-4 py-2.5 text-sm text-end font-bold text-pp-fg">100%</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </ReportPageLayout>
  )
}

export default function ExpenseReportPage() {
  return (
    <CompanyScopeGuard>
      <ExpenseReportPageInner />
    </CompanyScopeGuard>
  )
}
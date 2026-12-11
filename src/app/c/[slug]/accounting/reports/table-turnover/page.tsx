'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { UtensilsCrossed, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface TableRow {
  tableId: string | null
  tableName: string
  capacity: number
  orderCount: number
  totalRevenue: number
  avgOrderValue: number
  totalCustomers: number
  revenuePerSeat: number
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

export default function TableTurnoverPage() {
  const t = useTranslations('reports.tableTurnover')
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<TableRow[] | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/table-turnover?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const totalRevenue = data?.reduce((s, d) => s + d.totalRevenue, 0) || 0
  const totalOrders = data?.reduce((s, d) => s + d.orderCount, 0) || 0
  const totalCustomers = data?.reduce((s, d) => s + d.totalCustomers, 0) || 0

  // The API names the orders without a table 'Unknown'.
  function tableLabel(tableName: string): string {
    if (tableName === 'Unknown') return t('messages.unknown')
    return tableName
  }

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'tableName', header: t('columns.table'), width: 20 },
    { key: 'capacity', header: t('columns.capacity'), format: 'number', width: 10 },
    { key: 'orderCount', header: t('columns.orders'), format: 'number', width: 10 },
    { key: 'totalCustomers', header: t('columns.customers'), format: 'number', width: 10 },
    { key: 'totalRevenue', header: t('columns.revenue'), format: 'currency', width: 15 },
    { key: 'avgOrderValue', header: t('columns.avgOrder'), format: 'currency', width: 15 },
    { key: 'revenuePerSeat', header: t('columns.revPerSeat'), format: 'currency', width: 12 },
  ]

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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <UtensilsCrossed size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.length > 0}
      emptyIcon={<UtensilsCrossed size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data as any}
      exportColumns={exportColumns}
      exportName="Table Turnover"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.totalRevenue')} value={formatCurrency(totalRevenue, currency)} color="blue" />
        <SummaryCard label={t('summary.totalOrders')} value={totalOrders.toString()} color="purple" />
        <SummaryCard label={t('summary.totalCustomers')} value={totalCustomers.toString()} color="green" />
        <SummaryCard label={t('summary.tables')} value={(data?.length || 0).toString()} color="amber" />
      </> : undefined}
      chart={data && data.length > 0 ? (
        <BarChart labels={data.map((d) => tableLabel(d.tableName))} datasets={[{ label: t('columns.revenue'), data: data.map((d) => d.totalRevenue) }]} height={250} color="emerald" />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.table')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.capacity')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.orders')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.customers')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.revenue')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.avgOrder')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.revPerSeat')}</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg font-medium">{tableLabel(row.tableName)}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.capacity}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.orderCount}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.totalCustomers}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalRevenue, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.avgOrderValue, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-primary">{formatCurrency(row.revenuePerSeat, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </ReportPageLayout>
  )
}

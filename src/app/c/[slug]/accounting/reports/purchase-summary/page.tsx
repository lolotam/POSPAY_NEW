'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Truck, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface PurchaseSummaryData {
  summary: { totalPurchases: number; totalReturns: number; netPurchases: number; orderCount: number }
  groupLabel: string
  data: { group: string; totalPurchases: number; totalReturns: number; netPurchases: number; orderCount: number }[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

export default function PurchaseSummaryPage() {
  const t = useTranslations('reports.purchaseSummary')
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [groupBy, setGroupBy] = useState<string>('month')
  const [data, setData] = useState<PurchaseSummaryData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate, groupBy })
      const res = await fetch(`/api/reports/purchase-summary?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'group', header: t('columns.period'), width: 20 },
    { key: 'totalPurchases', header: t('columns.totalPurchases'), format: 'currency', width: 15 },
    { key: 'totalReturns', header: t('columns.returns'), format: 'currency', width: 15 },
    { key: 'netPurchases', header: t('columns.netPurchases'), format: 'currency', width: 15 },
    { key: 'orderCount', header: t('columns.orders'), format: 'number', width: 10 },
  ]

  // The first column of the table holds the group the report is grouped by:
  // the month or the supplier. The heading follows the grouping.
  const groupHeading = groupBy === 'supplier' ? t('columns.supplier') : t('columns.month')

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
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.groupBy')}</label>
            <select value={groupBy} onChange={(e) => setGroupBy(e.target.value)} className={inputClass}>
              <option value="month">{t('filters.month')}</option>
              <option value="supplier">{t('filters.supplier')}</option>
            </select>
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Truck size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data}
      emptyIcon={<Truck size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Purchase Summary"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.totalPurchases')} value={formatCurrency(data.summary.totalPurchases, currency)} color="blue" />
        <SummaryCard label={t('summary.returns')} value={formatCurrency(data.summary.totalReturns, currency)} color="red" />
        <SummaryCard label={t('summary.netPurchases')} value={formatCurrency(data.summary.netPurchases, currency)} color="green" />
        <SummaryCard label={t('summary.orders')} value={data.summary.orderCount.toString()} color="purple" />
      </> : undefined}
      chart={data && data.data.length > 0 ? (
        <BarChart labels={data.data.map((d) => d.group)} datasets={[{ label: t('columns.netPurchases'), data: data.data.map((d) => d.netPurchases) }]} height={250} color="emerald" />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead className="bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-xs sm:text-sm font-medium text-pp-fg-soft">{groupHeading}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('columns.purchases')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('columns.returns')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('columns.net')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('columns.orders')}</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-pp-fg">{row.group}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end font-mono tabular-nums">{formatCurrency(row.totalPurchases, currency)}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end font-mono tabular-nums text-pp-danger">{formatCurrency(row.totalReturns, currency)}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end font-mono tabular-nums font-semibold">{formatCurrency(row.netPurchases, currency)}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end">{row.orderCount}</td>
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

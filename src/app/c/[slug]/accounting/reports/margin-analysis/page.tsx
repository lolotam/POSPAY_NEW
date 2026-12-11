'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { PieChart, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface MarginRow {
  name: string
  sku: string
  totalRevenue: number
  totalCost: number
  grossProfit: number
  marginPct: number
  unitsSold: number
}

interface MarginData {
  summary: {
    totalRevenue: number
    totalCost: number
    totalProfit: number
    overallMarginPct: number
    itemCount: number
  }
  groupBy: string
  data: MarginRow[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

export default function MarginAnalysisPage() {
  const t = useTranslations('reports.marginAnalysis')
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [groupBy, setGroupBy] = useState<string>('item')
  const [data, setData] = useState<MarginData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate, groupBy })
      const res = await fetch(`/api/reports/margin-analysis?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'name', header: t('columns.name'), width: 25 },
    { key: 'sku', header: t('columns.sku'), width: 15 },
    { key: 'totalRevenue', header: t('columns.revenue'), format: 'currency', width: 15 },
    { key: 'totalCost', header: t('columns.cost'), format: 'currency', width: 15 },
    { key: 'grossProfit', header: t('columns.grossProfit'), format: 'currency', width: 15 },
    { key: 'marginPct', header: t('columns.marginPercent'), format: 'number', width: 10 },
    { key: 'unitsSold', header: t('columns.unitsSold'), format: 'number', width: 12 },
  ]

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
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.groupBy')}</label>
            <select value={groupBy} onChange={(e) => setGroupBy(e.target.value)} className={inputClass}>
              <option value="item">{t('filters.item')}</option>
              <option value="category">{t('filters.category')}</option>
            </select>
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <PieChart size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<PieChart size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Margin Analysis"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.totalRevenue')} value={formatCurrency(data.summary.totalRevenue, currency)} color="blue" />
        <SummaryCard label={t('summary.totalCost')} value={formatCurrency(data.summary.totalCost, currency)} color="amber" />
        <SummaryCard label={t('summary.grossProfit')} value={formatCurrency(data.summary.totalProfit, currency)} color="green" />
        <SummaryCard label={t('summary.overallMargin')} value={`${data.summary.overallMarginPct}%`} color="purple" />
      </> : undefined}
      chart={top10.length > 0 ? (
        <BarChart
          labels={top10.map(d => ((d.name as string) || t('messages.unknown')).slice(0, 20))}
          datasets={[
            { label: t('columns.revenue'), data: top10.map(d => d.totalRevenue) },
            { label: t('columns.cost'), data: top10.map(d => d.totalCost) },
          ]}
          height={250}
          color="blue"
        />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{data.groupBy === 'category' ? t('columns.category') : t('columns.item')}</th>
                  {data.groupBy === 'item' && <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.sku')}</th>}
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.revenue')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.cost')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.grossProfit')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.marginPercent')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.unitsSold')}</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{row.name}</td>
                    {data.groupBy === 'item' && <td className="px-4 py-2.5 text-sm font-mono text-pp-fg-muted">{row.sku ? <bdi dir="ltr">{row.sku}</bdi> : '-'}</td>}
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatCurrency(row.totalRevenue, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.totalCost, currency)}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold ${row.grossProfit >= 0 ? 'text-pp-success' : 'text-pp-danger'}`}>
                      {formatCurrency(row.grossProfit, currency)}
                    </td>
                    <td className={`px-4 py-2.5 text-sm text-end font-semibold ${row.marginPct >= 20 ? 'text-pp-success' : row.marginPct >= 0 ? 'text-pp-warning' : 'text-pp-danger'}`}>
                      {row.marginPct}%
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.unitsSold}</td>
                  </tr>
                ))}
                {/* Totals row */}
                <tr className="border-t-2 border-pp-border bg-pp-surface-2">
                  <td className="px-4 py-2.5 text-sm font-bold text-pp-fg" colSpan={data.groupBy === 'item' ? 2 : 1}>{t('columns.total')}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-fg">{formatCurrency(data.summary.totalRevenue, currency)}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-fg-soft">{formatCurrency(data.summary.totalCost, currency)}</td>
                  <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold ${data.summary.totalProfit >= 0 ? 'text-pp-success' : 'text-pp-danger'}`}>
                    {formatCurrency(data.summary.totalProfit, currency)}
                  </td>
                  <td className="px-4 py-2.5 text-sm text-end font-bold text-pp-accent-soft-fg">{data.summary.overallMarginPct}%</td>
                  <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">-</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </ReportPageLayout>
  )
}

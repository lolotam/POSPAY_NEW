'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { PackageSearch, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface ShrinkageRow {
  id: string
  itemName: string
  sku: string
  expectedQty: number
  actualQty: number
  variance: number
  costPrice: number
  varianceValue: number
  stockTakeNo: string
  stockTakeDate: string
  notes: string | null
}

interface ShrinkageData {
  summary: {
    totalShortageValue: number
    totalExcessValue: number
    netVariance: number
    itemsAffected: number
    shortageCount: number
    excessCount: number
  }
  data: ShrinkageRow[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

export default function ShrinkageReportPage() {
  const t = useTranslations('reports.shrinkageReport')
  const formatting = useFormatting()
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<ShrinkageData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/shrinkage-report?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  // Prepare chart data: top 10 items by absolute variance value
  const chartData = data
    ? [...data.data]
        .sort((a, b) => Math.abs(b.varianceValue) - Math.abs(a.varianceValue))
        .slice(0, 10)
    : []

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'stockTakeNo', header: t('columns.stockTakeNumber'), width: 18 },
    { key: 'stockTakeDate', header: t('columns.date'), format: 'date', width: 15 },
    { key: 'itemName', header: t('columns.item'), width: 25 },
    { key: 'sku', header: t('columns.sku'), width: 15 },
    { key: 'expectedQty', header: t('columns.expected'), format: 'number', width: 12 },
    { key: 'actualQty', header: t('columns.actual'), format: 'number', width: 12 },
    { key: 'variance', header: t('columns.variance'), format: 'number', width: 12 },
    { key: 'costPrice', header: t('columns.costPrice'), format: 'currency', width: 12 },
    { key: 'varianceValue', header: t('columns.varianceValue'), format: 'currency', width: 15 },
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <PackageSearch size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<PackageSearch size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Shrinkage Report"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.shortageValue')} value={formatCurrency(data.summary.totalShortageValue, currency)} color="red" />
        <SummaryCard label={t('summary.excessValue')} value={formatCurrency(data.summary.totalExcessValue, currency)} color="green" />
        <SummaryCard label={t('summary.netVariance')} value={formatCurrency(data.summary.netVariance, currency)} color={data.summary.netVariance >= 0 ? 'blue' : 'amber'} />
        <SummaryCard label={t('summary.itemsAffected')} value={data.summary.itemsAffected.toString()} color="purple" />
      </> : undefined}
      chart={chartData.length > 0 ? (
        <BarChart
          labels={chartData.map(d => ((d.itemName as string) || t('messages.unknown')).slice(0, 20))}
          datasets={[{ label: t('columns.varianceValueAbs'), data: chartData.map(d => Math.abs(d.varianceValue)) }]}
          height={250}
          color="amber"
        />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.stockTake')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.item')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.expected')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.actual')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.variance')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.costPrice')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.varianceValue')}</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row) => (
                  <tr key={row.id} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">
                      <span className="font-mono text-xs"><bdi dir="ltr">{row.stockTakeNo}</bdi></span>
                      <br />
                      <span className="text-xs text-pp-fg-muted">{formatting.formatCivilDate(row.stockTakeDate)}</span>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {row.itemName}
                      {row.sku && <span className="ms-2 text-xs text-pp-fg-muted font-mono"><bdi dir="ltr">{row.sku}</bdi></span>}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{row.expectedQty}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{row.actualQty}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold ${row.variance < 0 ? 'text-pp-danger' : 'text-pp-success'}`}>
                      {row.variance > 0 ? '+' : ''}{row.variance}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.costPrice, currency)}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold ${row.varianceValue < 0 ? 'text-pp-danger' : 'text-pp-success'}`}>
                      {row.varianceValue > 0 ? '+' : ''}{formatCurrency(row.varianceValue, currency)}
                    </td>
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

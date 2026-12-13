'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Trash2, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface WasteRow {
  id: string
  itemId: string
  itemName: string
  sku: string
  category: string
  quantity: number
  costPrice: number
  totalValue: number
  reason: string
  notes: string | null
  date: string
}

interface WasteData {
  summary: {
    totalWasteValue: number
    totalItemsWasted: number
    topWastedItem: string
    recordCount: number
  }
  byCategory: Record<string, number>
  data: WasteRow[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

// The reason of the waste comes from the API: the raw value stays for the
// logic and the report, and the label that is shown is translated.
const REASON_KEYS: Record<string, string> = {
  waste: 'reasons.waste',
  write_off: 'reasons.writeOff',
  damage: 'reasons.damage',
  expired: 'reasons.expired',
  adjustment: 'reasons.adjustment',
}

export default function WasteAnalysisPage() {
  const t = useTranslations('reports.wasteAnalysis')
  const formatting = useFormatting()
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<WasteData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/waste-analysis?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const chartLabels = data ? Object.keys(data.byCategory).slice(0, 10) : []
  const chartValues = data ? Object.values(data.byCategory).slice(0, 10) : []

  // The name of a reason: the label that is shown is translated, and a reason
  // the report does not know keeps its raw value.
  function reasonLabel(reason: string): string {
    const key = REASON_KEYS[reason]
    return key ? t(key as Parameters<typeof t>[0]) : reason.replace(/_/g, ' ')
  }

  // The API names the items without a category 'Uncategorized'.
  function categoryLabel(categoryName: string): string {
    return categoryName === 'Uncategorized' ? t('messages.uncategorized') : categoryName
  }

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'date', header: t('columns.date'), format: 'date', width: 15 },
    { key: 'itemName', header: t('columns.item'), width: 25 },
    { key: 'sku', header: t('columns.sku'), width: 15 },
    { key: 'category', header: t('columns.category'), width: 18 },
    { key: 'quantity', header: t('columns.qtyWasted'), format: 'number', width: 12 },
    { key: 'costPrice', header: t('columns.costPrice'), format: 'currency', width: 12 },
    { key: 'totalValue', header: t('columns.totalValue'), format: 'currency', width: 15 },
    { key: 'reason', header: t('columns.reason'), width: 15 },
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<Trash2 size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Waste Analysis"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.totalWasteValue')} value={formatCurrency(data.summary.totalWasteValue, currency)} color="red" />
        <SummaryCard label={t('summary.itemsWasted')} value={formatting.formatQuantity(data.summary.totalItemsWasted)} color="amber" />
        <SummaryCard label={t('summary.records')} value={(data.summary.recordCount ?? 0).toString()} color="blue" />
        <SummaryCard label={t('summary.topWastedItem')} value={data.summary.topWastedItem === 'N/A' ? t('messages.notAvailable') : data.summary.topWastedItem.slice(0, 20)} color="purple" />
      </> : undefined}
      chart={chartLabels.length > 0 ? (
        <BarChart labels={chartLabels.map(categoryLabel)} datasets={[{ label: t('charts.wasteValueByCategory'), data: chartValues }]} height={250} color="red" />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.date')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.item')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.category')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.qty')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.costPrice')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.totalValue')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.reason')}</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row) => (
                  <tr key={row.id} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{formatting.formatCivilDate(row.date)}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {row.itemName}
                      {row.sku && <span className="ms-2 text-xs text-pp-fg-muted font-mono"><bdi dir="ltr">{row.sku}</bdi></span>}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{categoryLabel(row.category)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-danger">{row.quantity}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.costPrice, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-danger">{formatCurrency(row.totalValue, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-muted capitalize">{reasonLabel(row.reason)}</td>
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

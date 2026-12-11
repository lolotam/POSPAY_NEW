'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Activity, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'

interface VelocityRow {
  itemId: string
  itemName: string
  sku: string
  categoryName: string
  currentStock: number
  qtySold: number
  totalRevenue: number
  daysSinceLastSale: number | null
  velocity: 'fast' | 'normal' | 'slow' | 'dead'
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

const VELOCITY_COLORS: Record<string, string> = {
  fast: 'text-pp-success bg-pp-success-soft',
  normal: 'text-pp-info bg-pp-info-soft',
  slow: 'text-pp-warning bg-pp-warning-soft',
  dead: 'text-pp-danger bg-pp-danger-soft',
}

export default function ItemVelocityPage() {
  const t = useTranslations('reports.itemVelocity')
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [velocityFilter, setVelocityFilter] = useState('')
  const [data, setData] = useState<VelocityRow[] | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/item-velocity?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  // The velocity is a value of the API: the label is translated, the raw
  // value still decides the colour of the badge and the filter.
  function velocityLabel(velocity: string): string {
    switch (velocity) {
      case 'fast': return t('velocity.fast')
      case 'normal': return t('velocity.normal')
      case 'slow': return t('velocity.slow')
      case 'dead': return t('velocity.dead')
      default: return velocity
    }
  }

  // The API names the items without a category 'Uncategorized'.
  function categoryLabel(categoryName: string): string {
    return categoryName === 'Uncategorized' ? t('messages.uncategorized') : categoryName
  }

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'itemName', header: t('columns.item'), width: 25 },
    { key: 'sku', header: t('columns.sku'), width: 15 },
    { key: 'categoryName', header: t('columns.category'), width: 15 },
    { key: 'currentStock', header: t('columns.stock'), format: 'number', width: 10 },
    { key: 'qtySold', header: t('columns.qtySold'), format: 'number', width: 10 },
    { key: 'totalRevenue', header: t('columns.revenue'), format: 'currency', width: 15 },
    { key: 'velocity', header: t('columns.velocity'), width: 10 },
  ]

  const filtered = velocityFilter ? data?.filter(d => d.velocity === velocityFilter) : data
  const fastCount = data?.filter(d => d.velocity === 'fast').length || 0
  const normalCount = data?.filter(d => d.velocity === 'normal').length || 0
  const slowCount = data?.filter(d => d.velocity === 'slow').length || 0
  const deadCount = data?.filter(d => d.velocity === 'dead').length || 0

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
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('filters.velocity')}</label>
            <select value={velocityFilter} onChange={(e) => setVelocityFilter(e.target.value)} className={inputClass}>
              <option value="">{tc('filters.all')}</option>
              <option value="fast">{t('filters.fastMoving')}</option>
              <option value="normal">{t('filters.normal')}</option>
              <option value="slow">{t('filters.slowMoving')}</option>
              <option value="dead">{t('filters.deadStock')}</option>
            </select>
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Activity size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!filtered && filtered.length > 0}
      emptyIcon={<Activity size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={filtered as any}
      exportColumns={exportColumns}
      exportName="Item Velocity"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.fastMoving')} value={fastCount.toString()} color="green" />
        <SummaryCard label={t('summary.normal')} value={normalCount.toString()} color="blue" />
        <SummaryCard label={t('summary.slowMoving')} value={slowCount.toString()} color="amber" />
        <SummaryCard label={t('summary.deadStock')} value={deadCount.toString()} color="red" />
      </> : undefined}
    >
      {filtered && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.item')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.category')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.stock')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.qtySold')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.revenue')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.lastSale')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.velocity')}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {row.itemName}
                      <span className="ms-2 text-xs text-pp-fg-muted font-mono"><bdi dir="ltr">{row.sku}</bdi></span>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-muted">{categoryLabel(row.categoryName)}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.currentStock}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.qtySold}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalRevenue, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-muted">
                      {row.daysSinceLastSale != null ? t('messages.daysAgo', { count: row.daysSinceLastSale }) : t('messages.never')}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${VELOCITY_COLORS[row.velocity] || ''}`}>
                        {velocityLabel(row.velocity)}
                      </span>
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

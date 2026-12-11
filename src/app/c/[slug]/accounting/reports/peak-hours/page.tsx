'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Clock, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface PeakHourRow {
  hour: number
  hourLabel: string
  orderCount: number
  totalRevenue: number
  avgOrderValue: number
}

interface PeakHoursData {
  summary: {
    peakHour: string
    peakOrders: number
    totalOrders: number
    totalRevenue: number
    avgHourlyRevenue: number
  }
  data: PeakHourRow[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

export default function PeakHoursPage() {
  const t = useTranslations('reports.peakHours')
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<PeakHoursData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/peak-hours?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const peakHourValue = data?.data.reduce((max, d) => d.orderCount > max.orderCount ? d : max, data.data[0])

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'hourLabel', header: t('columns.hour'), width: 10 },
    { key: 'orderCount', header: t('columns.orders'), format: 'number', width: 10 },
    { key: 'totalRevenue', header: t('columns.revenue'), format: 'currency', width: 15 },
    { key: 'avgOrderValue', header: t('columns.avgOrderValue'), format: 'currency', width: 15 },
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Clock size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<Clock size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Peak Hours Analysis"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.peakHour')} value={data.summary.peakHour} color="amber" />
        <SummaryCard label={t('summary.totalOrders')} value={data.summary.totalOrders.toString()} color="blue" />
        <SummaryCard label={t('summary.totalRevenue')} value={formatCurrency(data.summary.totalRevenue, currency)} color="green" />
        <SummaryCard label={t('summary.avgHourlyRevenue')} value={formatCurrency(data.summary.avgHourlyRevenue, currency)} color="purple" />
      </> : undefined}
      chart={data && data.data.length > 0 ? (
        <BarChart
          labels={data.data.map((d) => d.hourLabel)}
          datasets={[{ label: t('columns.orders'), data: data.data.map((d) => d.orderCount) }]}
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
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.hour')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.orders')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.revenue')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.avgOrderValue')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.volume')}</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row, i) => {
                  const maxOrders = peakHourValue?.orderCount || 1
                  const barWidth = Math.max(5, (row.orderCount / maxOrders) * 100)
                  const isPeak = row.hourLabel === data.summary.peakHour

                  return (
                    <tr key={i} className={`border-t border-pp-border ${isPeak ? 'bg-pp-warning-soft' : ''}`}>
                      <td className="px-4 py-2.5 text-sm text-pp-fg font-medium">
                        <bdi dir="ltr">{row.hourLabel}</bdi>
                        {isPeak && <span className="ms-2 text-xs text-pp-warning font-semibold">{t('messages.peak')}</span>}
                      </td>
                      <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{row.orderCount}</td>
                      <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalRevenue, currency)}</td>
                      <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.avgOrderValue, currency)}</td>
                      <td className="px-4 py-2.5">
                        <div className="w-full bg-pp-surface-3 rounded-full h-2">
                          <div
                            className={`h-2 rounded-full ${isPeak ? 'bg-pp-warning' : 'bg-pp-primary'}`}
                            style={{ width: `${barWidth}%` }}
                          />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot className="bg-pp-surface-2">
                <tr className="border-t-2 border-pp-border">
                  <td className="px-4 py-2.5 text-sm font-bold text-pp-fg">{t('columns.total')}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-fg">{data.summary.totalOrders}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-success">{formatCurrency(data.summary.totalRevenue, currency)}</td>
                  <td></td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </ReportPageLayout>
  )
}

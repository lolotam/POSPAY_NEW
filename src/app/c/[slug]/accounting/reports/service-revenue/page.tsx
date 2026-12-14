'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Wrench, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface ServiceRevenueData {
  services: {
    description: string
    /** The row is a free-text line, not a service type. */
    isCustom?: boolean
    jobCount: number
    totalHours: number
    totalRevenue: number
  }[]
  totalServiceRevenue: number
  totalPartsRevenue: number
  grandTotal: number
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

export default function ServiceRevenuePage() {
  const t = useTranslations('reports.serviceRevenue')
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<ServiceRevenueData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/service-revenue?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'
  const top10 = data?.services.slice(0, 10) || []

  // The API names the service without a description 'General Service'.
  function serviceName(description: string): string {
    if (description === 'General Service') return t('messages.generalService')
    if (!description) return t('messages.unknown')
    return description
  }

  // A line without a service type is not a service type, even when it carries
  // the same name: the row of a free-text line carries a mark of its own.
  function serviceLabel(row: ServiceRevenueData['services'][number]): string {
    const name = serviceName(row.description)
    return row.isCustom ? `${name} ${t('messages.customLabel')}` : name
  }

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'description', header: t('columns.service'), width: 30 },
    { key: 'jobCount', header: t('columns.jobs'), format: 'number', width: 10 },
    { key: 'totalHours', header: t('columns.hours'), format: 'number', width: 10 },
    { key: 'totalRevenue', header: t('columns.revenue'), format: 'currency', width: 15 },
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Wrench size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data}
      emptyIcon={<Wrench size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.services as any}
      exportColumns={exportColumns}
      exportName="Service Revenue"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.serviceRevenue')} value={formatCurrency(data.totalServiceRevenue, currency)} color="blue" />
        <SummaryCard label={t('summary.partsRevenue')} value={formatCurrency(data.totalPartsRevenue, currency)} color="amber" />
        <SummaryCard label={t('summary.grandTotal')} value={formatCurrency(data.grandTotal, currency)} color="green" />
        <SummaryCard label={t('summary.services')} value={(data.services.length).toString()} color="purple" />
      </> : undefined}
      chart={top10.length > 0 ? (
        <BarChart labels={top10.map((d) => serviceLabel(d).slice(0, 20))} datasets={[{ label: t('columns.revenue'), data: top10.map((d) => d.totalRevenue) }]} height={250} color="blue" />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.service')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.jobs')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.hours')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.revenue')}</th>
                </tr>
              </thead>
              <tbody>
                {data.services.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {serviceName(row.description)}
                      {row.isCustom && (
                        <span className="text-pp-fg-soft"> {t('messages.customLabel')}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.jobCount}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.totalHours}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalRevenue, currency)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-pp-surface-2">
                <tr className="border-t-2 border-pp-border">
                  <td colSpan={3} className="px-4 py-2.5 text-sm font-semibold text-pp-fg">{t('summary.partsRevenue')}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-warning">{formatCurrency(data.totalPartsRevenue, currency)}</td>
                </tr>
                <tr className="border-t border-pp-border">
                  <td colSpan={3} className="px-4 py-2.5 text-sm font-bold text-pp-fg">{t('summary.grandTotal')}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-success">{formatCurrency(data.grandTotal, currency)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </ReportPageLayout>
  )
}

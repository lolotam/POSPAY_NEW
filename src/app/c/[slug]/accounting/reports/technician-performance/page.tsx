'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Users, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface TechnicianRow {
  technicianId: string | null
  technicianName: string
  jobsCompleted: number
  jobsTotal: number
  completionRate: number
  totalRevenue: number
  avgJobValue: number
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

export default function TechnicianPerformancePage() {
  const t = useTranslations('reports.technicianPerformance')
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<TechnicianRow[] | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/technician-performance?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const totalRevenue = data?.reduce((s, d) => s + d.totalRevenue, 0) || 0
  const totalJobs = data?.reduce((s, d) => s + d.jobsTotal, 0) || 0
  const totalCompleted = data?.reduce((s, d) => s + d.jobsCompleted, 0) || 0
  const avgRate = totalJobs > 0 ? Math.round((totalCompleted / totalJobs) * 100) : 0

  // The API names the work orders without a technician 'Unassigned'.
  function technicianLabel(technicianName: string): string {
    if (technicianName === 'Unassigned') return t('messages.unassigned')
    if (!technicianName) return t('messages.unknown')
    return technicianName
  }

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'technicianName', header: t('columns.technician'), width: 25 },
    { key: 'jobsCompleted', header: t('columns.completed'), format: 'number', width: 10 },
    { key: 'jobsTotal', header: t('columns.totalJobs'), format: 'number', width: 10 },
    { key: 'completionRate', header: t('columns.completionPercent'), format: 'number', width: 12 },
    { key: 'totalRevenue', header: t('columns.revenue'), format: 'currency', width: 15 },
    { key: 'avgJobValue', header: t('columns.avgJobValue'), format: 'currency', width: 15 },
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.length > 0}
      emptyIcon={<Users size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data as any}
      exportColumns={exportColumns}
      exportName="Technician Performance"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.totalRevenue')} value={formatCurrency(totalRevenue, currency)} color="blue" />
        <SummaryCard label={t('summary.totalJobs')} value={totalJobs.toString()} color="purple" />
        <SummaryCard label={t('summary.completed')} value={totalCompleted.toString()} color="green" />
        <SummaryCard label={t('summary.completionRate')} value={`${avgRate}%`} color="amber" />
      </> : undefined}
      chart={data && data.length > 0 ? (
        <BarChart labels={data.map((d) => technicianLabel(d.technicianName).slice(0, 15))} datasets={[{ label: t('columns.revenue'), data: data.map((d) => d.totalRevenue) }]} height={250} color="blue" />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.technician')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.completed')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.total')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.rate')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.revenue')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.avgJobValue')}</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{technicianLabel(row.technicianName)}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-success">{row.jobsCompleted}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.jobsTotal}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-semibold ${row.completionRate >= 80 ? 'text-pp-success' : row.completionRate >= 50 ? 'text-pp-warning' : 'text-pp-danger'}`}>{row.completionRate}%</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalRevenue, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.avgJobValue, currency)}</td>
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

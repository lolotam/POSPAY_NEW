'use client'

import { useState } from 'react'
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

const exportColumns: ExportColumn[] = [
  { key: 'technicianName', header: 'Technician', width: 25 },
  { key: 'jobsCompleted', header: 'Completed', format: 'number', width: 10 },
  { key: 'jobsTotal', header: 'Total Jobs', format: 'number', width: 10 },
  { key: 'completionRate', header: 'Completion %', format: 'number', width: 12 },
  { key: 'totalRevenue', header: 'Revenue', format: 'currency', width: 15 },
  { key: 'avgJobValue', header: 'Avg Job Value', format: 'currency', width: 15 },
]

export default function TechnicianPerformancePage() {
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<TechnicianRow[] | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error('Please select both dates'); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/technician-performance?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const totalRevenue = data?.reduce((s, d) => s + d.totalRevenue, 0) || 0
  const totalJobs = data?.reduce((s, d) => s + d.jobsTotal, 0) || 0
  const totalCompleted = data?.reduce((s, d) => s + d.jobsCompleted, 0) || 0
  const avgRate = totalJobs > 0 ? Math.round((totalCompleted / totalJobs) * 100) : 0

  return (
    <ReportPageLayout
      title="Technician Performance"
      filterBar={
        <div className="flex items-end gap-4 flex-wrap">
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">From Date</label>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={inputClass} />
          </div>
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">To Date</label>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={inputClass} />
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.length > 0}
      emptyIcon={<Users size={40} />}
      emptyMessage="Select a date range to view technician performance."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data as any}
      exportColumns={exportColumns}
      exportName="Technician Performance"
      summaryCards={data ? <>
        <SummaryCard label="Total Revenue" value={formatCurrency(totalRevenue, currency)} color="blue" />
        <SummaryCard label="Total Jobs" value={totalJobs.toString()} color="purple" />
        <SummaryCard label="Completed" value={totalCompleted.toString()} color="green" />
        <SummaryCard label="Completion Rate" value={`${avgRate}%`} color="amber" />
      </> : undefined}
      chart={data && data.length > 0 ? (
        <BarChart labels={data.map((d) => (d.technicianName || "Unknown").slice(0, 15))} datasets={[{ label: 'Revenue', data: data.map((d) => d.totalRevenue) }]} height={250} color="blue" />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Technician</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Completed</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Total</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Rate</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Revenue</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Avg Job Value</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{row.technicianName}</td>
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

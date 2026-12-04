'use client'

import { useState } from 'react'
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

const exportColumns: ExportColumn[] = [
  { key: 'description', header: 'Service', width: 30 },
  { key: 'jobCount', header: 'Jobs', format: 'number', width: 10 },
  { key: 'totalHours', header: 'Hours', format: 'number', width: 10 },
  { key: 'totalRevenue', header: 'Revenue', format: 'currency', width: 15 },
]

export default function ServiceRevenuePage() {
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<ServiceRevenueData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error('Please select both dates'); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/service-revenue?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'
  const top10 = data?.services.slice(0, 10) || []

  return (
    <ReportPageLayout
      title="Service Revenue"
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Wrench size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data}
      emptyIcon={<Wrench size={40} />}
      emptyMessage="Select a date range to view service revenue."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.services as any}
      exportColumns={exportColumns}
      exportName="Service Revenue"
      summaryCards={data ? <>
        <SummaryCard label="Service Revenue" value={formatCurrency(data.totalServiceRevenue, currency)} color="blue" />
        <SummaryCard label="Parts Revenue" value={formatCurrency(data.totalPartsRevenue, currency)} color="amber" />
        <SummaryCard label="Grand Total" value={formatCurrency(data.grandTotal, currency)} color="green" />
        <SummaryCard label="Services" value={(data.services.length).toString()} color="purple" />
      </> : undefined}
      chart={top10.length > 0 ? (
        <BarChart labels={top10.map((d) => (d.description || "Unknown").slice(0, 20))} datasets={[{ label: 'Revenue', data: top10.map((d) => d.totalRevenue) }]} height={250} color="blue" />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Service</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Jobs</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Hours</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {data.services.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{row.description}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.jobCount}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.totalHours}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalRevenue, currency)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-pp-surface-2">
                <tr className="border-t-2 border-pp-border">
                  <td colSpan={3} className="px-4 py-2.5 text-sm font-semibold text-pp-fg">Parts Revenue</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-warning">{formatCurrency(data.totalPartsRevenue, currency)}</td>
                </tr>
                <tr className="border-t border-pp-border">
                  <td colSpan={3} className="px-4 py-2.5 text-sm font-bold text-pp-fg">Grand Total</td>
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

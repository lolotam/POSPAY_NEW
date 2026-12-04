'use client'

import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Wrench, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface JobCardRow {
  id: string
  workOrderNo: string
  customerName: string
  vehicleInfo: string
  status: string
  partsCost: number
  laborRevenue: number
  totalBilled: number
  profit: number
  margin: number
}

interface JobCardData {
  summary: {
    totalRevenue: number
    totalCost: number
    totalProfit: number
    avgMargin: number
    jobCount: number
  }
  data: JobCardRow[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

const exportColumns: ExportColumn[] = [
  { key: 'workOrderNo', header: 'Work Order #', width: 15 },
  { key: 'customerName', header: 'Customer', width: 20 },
  { key: 'vehicleInfo', header: 'Vehicle', width: 25 },
  { key: 'partsCost', header: 'Parts Cost', format: 'currency', width: 15 },
  { key: 'laborRevenue', header: 'Labor Revenue', format: 'currency', width: 15 },
  { key: 'totalBilled', header: 'Total Billed', format: 'currency', width: 15 },
  { key: 'profit', header: 'Profit', format: 'currency', width: 15 },
  { key: 'margin', header: 'Margin %', format: 'number', width: 10 },
]

export default function JobCardProfitabilityPage() {
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<JobCardData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error('Please select both dates'); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/job-card-profitability?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const top10 = data?.data.slice(0, 10) || []

  return (
    <ReportPageLayout
      title="Job Card Profitability"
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
      hasData={!!data && data.data.length > 0}
      emptyIcon={<Wrench size={40} />}
      emptyMessage="Select a date range to view job card profitability."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Job Card Profitability"
      summaryCards={data ? <>
        <SummaryCard label="Total Revenue" value={formatCurrency(data.summary.totalRevenue, currency)} color="blue" />
        <SummaryCard label="Total Cost" value={formatCurrency(data.summary.totalCost, currency)} color="red" />
        <SummaryCard label="Total Profit" value={formatCurrency(data.summary.totalProfit, currency)} color="green" />
        <SummaryCard label="Avg Margin" value={`${data.summary.avgMargin}%`} color="purple" />
      </> : undefined}
      chart={top10.length > 0 ? (
        <BarChart
          labels={top10.map((d) => d.workOrderNo)}
          datasets={[
            { label: 'Revenue', data: top10.map((d) => d.totalBilled) },
            { label: 'Cost', data: top10.map((d) => d.partsCost) },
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
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Work Order #</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Customer</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Vehicle</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Parts Cost</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Labor</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Total Billed</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Profit</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Margin</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm font-medium text-pp-primary">{row.workOrderNo}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{row.customerName}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft max-w-[200px] truncate">{row.vehicleInfo}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-danger">{formatCurrency(row.partsCost, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.laborRevenue, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalBilled, currency)}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold ${row.profit >= 0 ? 'text-pp-success' : 'text-pp-danger'}`}>{formatCurrency(row.profit, currency)}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-semibold ${row.margin >= 30 ? 'text-pp-success' : row.margin >= 15 ? 'text-pp-warning' : 'text-pp-danger'}`}>{row.margin}%</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-pp-surface-2">
                <tr className="border-t-2 border-pp-border">
                  <td colSpan={3} className="px-4 py-2.5 text-sm font-bold text-pp-fg">Total ({data.summary.jobCount} jobs)</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-danger">{formatCurrency(data.summary.totalCost, currency)}</td>
                  <td></td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-fg">{formatCurrency(data.summary.totalRevenue, currency)}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-success">{formatCurrency(data.summary.totalProfit, currency)}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-bold text-pp-accent-soft-fg">{data.summary.avgMargin}%</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </ReportPageLayout>
  )
}

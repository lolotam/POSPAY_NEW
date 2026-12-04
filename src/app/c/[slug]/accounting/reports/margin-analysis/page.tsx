'use client'

import { useState } from 'react'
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

const exportColumns: ExportColumn[] = [
  { key: 'name', header: 'Name', width: 25 },
  { key: 'sku', header: 'SKU', width: 15 },
  { key: 'totalRevenue', header: 'Revenue', format: 'currency', width: 15 },
  { key: 'totalCost', header: 'Cost', format: 'currency', width: 15 },
  { key: 'grossProfit', header: 'Gross Profit', format: 'currency', width: 15 },
  { key: 'marginPct', header: 'Margin %', format: 'number', width: 10 },
  { key: 'unitsSold', header: 'Units Sold', format: 'number', width: 12 },
]

export default function MarginAnalysisPage() {
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [groupBy, setGroupBy] = useState<string>('item')
  const [data, setData] = useState<MarginData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error('Please select both dates'); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate, groupBy })
      const res = await fetch(`/api/reports/margin-analysis?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const top10 = data?.data.slice(0, 10) || []

  return (
    <ReportPageLayout
      title="Margin Analysis"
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
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Group By</label>
            <select value={groupBy} onChange={(e) => setGroupBy(e.target.value)} className={inputClass}>
              <option value="item">Item</option>
              <option value="category">Category</option>
            </select>
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <PieChart size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<PieChart size={40} />}
      emptyMessage="Select a date range and grouping to view margin analysis."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Margin Analysis"
      summaryCards={data ? <>
        <SummaryCard label="Total Revenue" value={formatCurrency(data.summary.totalRevenue, currency)} color="blue" />
        <SummaryCard label="Total Cost" value={formatCurrency(data.summary.totalCost, currency)} color="amber" />
        <SummaryCard label="Gross Profit" value={formatCurrency(data.summary.totalProfit, currency)} color="green" />
        <SummaryCard label="Overall Margin" value={`${data.summary.overallMarginPct}%`} color="purple" />
      </> : undefined}
      chart={top10.length > 0 ? (
        <BarChart
          labels={top10.map(d => ((d.name as string) || "Unknown").slice(0, 20))}
          datasets={[
            { label: 'Revenue', data: top10.map(d => d.totalRevenue) },
            { label: 'Cost', data: top10.map(d => d.totalCost) },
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
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{data.groupBy === 'category' ? 'Category' : 'Item'}</th>
                  {data.groupBy === 'item' && <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">SKU</th>}
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Revenue</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Cost</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Gross Profit</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Margin %</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Units Sold</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{row.name}</td>
                    {data.groupBy === 'item' && <td className="px-4 py-2.5 text-sm font-mono text-pp-fg-muted">{row.sku || '-'}</td>}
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
                  <td className="px-4 py-2.5 text-sm font-bold text-pp-fg" colSpan={data.groupBy === 'item' ? 2 : 1}>Total</td>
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

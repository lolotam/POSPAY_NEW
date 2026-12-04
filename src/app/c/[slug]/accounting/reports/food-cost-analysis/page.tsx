'use client'

import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { UtensilsCrossed, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface FoodCostRow {
  itemId: string | null
  itemName: string
  categoryName: string
  totalSold: number
  revenue: number
  costOfGoods: number
  foodCostPct: number
  grossProfit: number
}

interface FoodCostData {
  summary: {
    overallFoodCostPct: number
    totalRevenue: number
    totalCost: number
    totalProfit: number
    itemCount: number
  }
  data: FoodCostRow[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

const exportColumns: ExportColumn[] = [
  { key: 'itemName', header: 'Item Name', width: 25 },
  { key: 'categoryName', header: 'Category', width: 15 },
  { key: 'totalSold', header: 'Qty Sold', format: 'number', width: 10 },
  { key: 'revenue', header: 'Revenue', format: 'currency', width: 15 },
  { key: 'costOfGoods', header: 'Cost', format: 'currency', width: 15 },
  { key: 'foodCostPct', header: 'Food Cost %', format: 'number', width: 12 },
  { key: 'grossProfit', header: 'Gross Profit', format: 'currency', width: 15 },
]

export default function FoodCostAnalysisPage() {
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<FoodCostData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error('Please select both dates'); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/food-cost-analysis?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const top10 = data?.data.slice(0, 10) || []

  return (
    <ReportPageLayout
      title="Food Cost Analysis"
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <UtensilsCrossed size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<UtensilsCrossed size={40} />}
      emptyMessage="Select a date range to view food cost analysis."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Food Cost Analysis"
      summaryCards={data ? <>
        <SummaryCard label="Food Cost %" value={`${data.summary.overallFoodCostPct}%`} color={data.summary.overallFoodCostPct <= 35 ? 'green' : data.summary.overallFoodCostPct <= 45 ? 'amber' : 'red'} />
        <SummaryCard label="Total Revenue" value={formatCurrency(data.summary.totalRevenue, currency)} color="blue" />
        <SummaryCard label="Total Cost" value={formatCurrency(data.summary.totalCost, currency)} color="red" />
        <SummaryCard label="Gross Profit" value={formatCurrency(data.summary.totalProfit, currency)} color="green" />
      </> : undefined}
      chart={top10.length > 0 ? (
        <BarChart
          labels={top10.map((d) => (d.itemName || "Unknown").slice(0, 20))}
          datasets={[
            { label: 'Revenue', data: top10.map((d) => d.revenue) },
            { label: 'Cost', data: top10.map((d) => d.costOfGoods) },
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
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Item</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Category</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Qty Sold</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Revenue</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Cost</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Food Cost %</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Gross Profit</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{row.itemName}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-muted">{row.categoryName}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.totalSold}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatCurrency(row.revenue, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-danger">{formatCurrency(row.costOfGoods, currency)}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-semibold ${row.foodCostPct <= 35 ? 'text-pp-success' : row.foodCostPct <= 45 ? 'text-pp-warning' : 'text-pp-danger'}`}>{row.foodCostPct}%</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold ${row.grossProfit >= 0 ? 'text-pp-success' : 'text-pp-danger'}`}>{formatCurrency(row.grossProfit, currency)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-pp-surface-2">
                <tr className="border-t-2 border-pp-border">
                  <td colSpan={3} className="px-4 py-2.5 text-sm font-bold text-pp-fg">Total ({data.summary.itemCount} items)</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-fg">{formatCurrency(data.summary.totalRevenue, currency)}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-danger">{formatCurrency(data.summary.totalCost, currency)}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-bold text-pp-accent-soft-fg">{data.summary.overallFoodCostPct}%</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-success">{formatCurrency(data.summary.totalProfit, currency)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </ReportPageLayout>
  )
}

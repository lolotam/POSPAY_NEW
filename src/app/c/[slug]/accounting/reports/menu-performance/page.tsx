'use client'

import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { ChefHat, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface MenuRow {
  itemId: string | null
  itemName: string
  categoryName: string
  timesOrdered: number
  totalRevenue: number
  orderCount: number
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

const exportColumns: ExportColumn[] = [
  { key: 'itemName', header: 'Menu Item', width: 25 },
  { key: 'categoryName', header: 'Category', width: 15 },
  { key: 'timesOrdered', header: 'Qty Ordered', format: 'number', width: 12 },
  { key: 'orderCount', header: 'Orders', format: 'number', width: 10 },
  { key: 'totalRevenue', header: 'Revenue', format: 'currency', width: 15 },
]

export default function MenuPerformancePage() {
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<MenuRow[] | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error('Please select both dates'); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/menu-performance?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const totalRevenue = data?.reduce((s, d) => s + d.totalRevenue, 0) || 0
  const totalOrdered = data?.reduce((s, d) => s + d.timesOrdered, 0) || 0
  const top10 = data?.slice(0, 10) || []

  return (
    <ReportPageLayout
      title="Menu Performance"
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <ChefHat size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.length > 0}
      emptyIcon={<ChefHat size={40} />}
      emptyMessage="Select a date range to view menu performance."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data as any}
      exportColumns={exportColumns}
      exportName="Menu Performance"
      summaryCards={data ? <>
        <SummaryCard label="Total Revenue" value={formatCurrency(totalRevenue, currency)} color="blue" />
        <SummaryCard label="Total Ordered" value={totalOrdered.toString()} color="green" />
        <SummaryCard label="Menu Items" value={(data?.length || 0).toString()} color="purple" />
      </> : undefined}
      chart={top10.length > 0 ? (
        <BarChart labels={top10.map((d) => (d.itemName || "Unknown").slice(0, 20))} datasets={[{ label: 'Revenue', data: top10.map((d) => d.totalRevenue) }]} height={250} color="emerald" />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Menu Item</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Category</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Qty Ordered</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Orders</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{row.itemName}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-muted">{row.categoryName}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.timesOrdered}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.orderCount}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalRevenue, currency)}</td>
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

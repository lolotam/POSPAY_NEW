'use client'

import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Trash2, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface WasteRow {
  id: string
  itemId: string
  itemName: string
  sku: string
  category: string
  quantity: number
  costPrice: number
  totalValue: number
  reason: string
  notes: string | null
  date: string
}

interface WasteData {
  summary: {
    totalWasteValue: number
    totalItemsWasted: number
    topWastedItem: string
    recordCount: number
  }
  byCategory: Record<string, number>
  data: WasteRow[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

const exportColumns: ExportColumn[] = [
  { key: 'date', header: 'Date', format: 'date', width: 15 },
  { key: 'itemName', header: 'Item', width: 25 },
  { key: 'sku', header: 'SKU', width: 15 },
  { key: 'category', header: 'Category', width: 18 },
  { key: 'quantity', header: 'Qty Wasted', format: 'number', width: 12 },
  { key: 'costPrice', header: 'Cost Price', format: 'currency', width: 12 },
  { key: 'totalValue', header: 'Total Value', format: 'currency', width: 15 },
  { key: 'reason', header: 'Reason', width: 15 },
]

export default function WasteAnalysisPage() {
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<WasteData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error('Please select both dates'); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/waste-analysis?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const chartLabels = data ? Object.keys(data.byCategory).slice(0, 10) : []
  const chartValues = data ? Object.values(data.byCategory).slice(0, 10) : []

  return (
    <ReportPageLayout
      title="Waste Analysis"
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<Trash2 size={40} />}
      emptyMessage="Select a date range to view waste and write-off analysis."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Waste Analysis"
      summaryCards={data ? <>
        <SummaryCard label="Total Waste Value" value={formatCurrency(data.summary.totalWasteValue, currency)} color="red" />
        <SummaryCard label="Items Wasted" value={(Number(data.summary.totalItemsWasted) || 0).toFixed(0)} color="amber" />
        <SummaryCard label="Records" value={(data.summary.recordCount ?? 0).toString()} color="blue" />
        <SummaryCard label="Top Wasted Item" value={(data.summary.topWastedItem || '-').slice(0, 20)} color="purple" />
      </> : undefined}
      chart={chartLabels.length > 0 ? (
        <BarChart labels={chartLabels} datasets={[{ label: 'Waste Value by Category', data: chartValues }]} height={250} color="red" />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Date</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Item</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Category</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Qty</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Cost Price</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Total Value</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Reason</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row) => (
                  <tr key={row.id} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{new Date(row.date).toLocaleDateString()}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {row.itemName}
                      {row.sku && <span className="ms-2 text-xs text-pp-fg-muted font-mono">{row.sku}</span>}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{row.category}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-danger">{row.quantity}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.costPrice, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-danger">{formatCurrency(row.totalValue, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-muted capitalize">{row.reason.replace(/_/g, ' ')}</td>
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

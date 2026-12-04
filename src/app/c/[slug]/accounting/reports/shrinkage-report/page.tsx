'use client'

import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { PackageSearch, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface ShrinkageRow {
  id: string
  itemName: string
  sku: string
  expectedQty: number
  actualQty: number
  variance: number
  costPrice: number
  varianceValue: number
  stockTakeNo: string
  stockTakeDate: string
  notes: string | null
}

interface ShrinkageData {
  summary: {
    totalShortageValue: number
    totalExcessValue: number
    netVariance: number
    itemsAffected: number
    shortageCount: number
    excessCount: number
  }
  data: ShrinkageRow[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

const exportColumns: ExportColumn[] = [
  { key: 'stockTakeNo', header: 'Stock Take #', width: 18 },
  { key: 'stockTakeDate', header: 'Date', format: 'date', width: 15 },
  { key: 'itemName', header: 'Item', width: 25 },
  { key: 'sku', header: 'SKU', width: 15 },
  { key: 'expectedQty', header: 'Expected', format: 'number', width: 12 },
  { key: 'actualQty', header: 'Actual', format: 'number', width: 12 },
  { key: 'variance', header: 'Variance', format: 'number', width: 12 },
  { key: 'costPrice', header: 'Cost Price', format: 'currency', width: 12 },
  { key: 'varianceValue', header: 'Variance Value', format: 'currency', width: 15 },
]

export default function ShrinkageReportPage() {
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<ShrinkageData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error('Please select both dates'); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/shrinkage-report?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  // Prepare chart data: top 10 items by absolute variance value
  const chartData = data
    ? [...data.data]
        .sort((a, b) => Math.abs(b.varianceValue) - Math.abs(a.varianceValue))
        .slice(0, 10)
    : []

  return (
    <ReportPageLayout
      title="Shrinkage Report"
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <PackageSearch size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<PackageSearch size={40} />}
      emptyMessage="Select a date range to view stock take shrinkage."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Shrinkage Report"
      summaryCards={data ? <>
        <SummaryCard label="Shortage Value" value={formatCurrency(data.summary.totalShortageValue, currency)} color="red" />
        <SummaryCard label="Excess Value" value={formatCurrency(data.summary.totalExcessValue, currency)} color="green" />
        <SummaryCard label="Net Variance" value={formatCurrency(data.summary.netVariance, currency)} color={data.summary.netVariance >= 0 ? 'blue' : 'amber'} />
        <SummaryCard label="Items Affected" value={data.summary.itemsAffected.toString()} color="purple" />
      </> : undefined}
      chart={chartData.length > 0 ? (
        <BarChart
          labels={chartData.map(d => ((d.itemName as string) || "Unknown").slice(0, 20))}
          datasets={[{ label: 'Variance Value (Abs)', data: chartData.map(d => Math.abs(d.varianceValue)) }]}
          height={250}
          color="amber"
        />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Stock Take</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Item</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Expected</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Actual</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Variance</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Cost Price</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Variance Value</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row) => (
                  <tr key={row.id} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">
                      <span className="font-mono text-xs">{row.stockTakeNo}</span>
                      <br />
                      <span className="text-xs text-pp-fg-muted">{new Date(row.stockTakeDate).toLocaleDateString()}</span>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {row.itemName}
                      {row.sku && <span className="ms-2 text-xs text-pp-fg-muted font-mono">{row.sku}</span>}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{row.expectedQty}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{row.actualQty}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold ${row.variance < 0 ? 'text-pp-danger' : 'text-pp-success'}`}>
                      {row.variance > 0 ? '+' : ''}{row.variance}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.costPrice, currency)}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold ${row.varianceValue < 0 ? 'text-pp-danger' : 'text-pp-success'}`}>
                      {row.varianceValue > 0 ? '+' : ''}{formatCurrency(row.varianceValue, currency)}
                    </td>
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

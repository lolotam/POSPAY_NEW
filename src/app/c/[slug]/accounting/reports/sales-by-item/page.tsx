'use client'

import { useEffect, useRef, useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { Package, Loader2 } from 'lucide-react'
import { ReportPageLayout } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface ItemRow {
  itemId: string | null
  itemName: string
  sku: string
  qtySold: number
  qtyReturned: number
  revenue: number
  avgPrice: number
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

const exportColumns: ExportColumn[] = [
  { key: 'itemName', header: 'Item', width: 25 },
  { key: 'sku', header: 'SKU', width: 15 },
  { key: 'qtySold', header: 'Qty Sold', format: 'number', width: 12 },
  { key: 'qtyReturned', header: 'Qty Returned', format: 'number', width: 12 },
  { key: 'revenue', header: 'Revenue', format: 'currency', width: 15 },
  { key: 'avgPrice', header: 'Avg Price', format: 'currency', width: 15 },
]

export default function SalesByItemPage() {
  const { currency } = useCurrency()
  // The branch the reports are read of (station 1.8): the choice of the
  // header, remembered for the user.
  const company = useCompanyOptional()
  const { branchId } = useSelectedBranch(company?.tenantId)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<ItemRow[] | null>(null)
  const [loading, setLoading] = useState(false)

  // Station 1.8 (K1): the report on the screen belongs to the branch of the
  // header. When the branch changes, the report is generated again, so the
  // numbers never belong to another branch than the one in the header.
  const branchIdRef = useRef(branchId)
  useEffect(() => {
    if (branchIdRef.current === branchId) return
    branchIdRef.current = branchId
    if (data !== null) void handleGenerate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId])

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error('Please select both dates'); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      if (branchId) params.set('branchId', branchId)
      const res = await fetch(`/api/reports/sales-by-item?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'
  const top10 = data?.slice(0, 10) || []

  return (
    <ReportPageLayout
      title="Sales by Item"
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Package size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.length > 0}
      emptyIcon={<Package size={40} />}
      emptyMessage="Select a date range and click Generate to view sales by item."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data as any}
      exportColumns={exportColumns}
      exportName="Sales by Item"
      chart={top10.length > 0 ? (
        <BarChart
          labels={top10.map((d) => (d.itemName || "Unknown").slice(0, 20))}
          datasets={[{ label: 'Revenue', data: top10.map((d) => d.revenue) }]}
          height={250}
          color="green"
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
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">SKU</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Qty Sold</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Returned</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Revenue</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Avg Price</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{row.itemName}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-muted font-mono">{row.sku}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg">{row.qtySold}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-danger">{row.qtyReturned || '-'}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.revenue, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.avgPrice, currency)}</td>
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

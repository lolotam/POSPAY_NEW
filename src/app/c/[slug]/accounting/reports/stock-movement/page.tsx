'use client'

import { useEffect, useRef, useState } from 'react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { History, Loader2 } from 'lucide-react'
import { ReportPageLayout } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'

interface MovementRow {
  id: string
  date: string
  itemName: string
  sku: string
  type: string
  qtyIn: number
  qtyOut: number
  adjustment: number
  referenceType: string
  notes: string | null
}

const TYPE_LABELS: Record<string, string> = { in: 'In', out: 'Out', adjustment: 'Adjustment' }
const TYPE_COLORS: Record<string, string> = {
  in: 'text-pp-success bg-pp-success-soft',
  out: 'text-pp-danger bg-pp-danger-soft',
  adjustment: 'text-pp-warning bg-pp-warning-soft',
}

const exportColumns: ExportColumn[] = [
  { key: 'date', header: 'Date', format: 'date', width: 18 },
  { key: 'itemName', header: 'Item', width: 25 },
  { key: 'sku', header: 'SKU', width: 15 },
  { key: 'type', header: 'Type', width: 12 },
  { key: 'qtyIn', header: 'Qty In', format: 'number', width: 10 },
  { key: 'qtyOut', header: 'Qty Out', format: 'number', width: 10 },
  { key: 'referenceType', header: 'Reference', width: 15 },
]

export default function StockMovementPage() {
  // The branch the reports are read of (station 1.8): the choice of the
  // header, remembered for the user.
  const company = useCompanyOptional()
  const { branchId } = useSelectedBranch(company?.tenantId)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [movementType, setMovementType] = useState('')
  const [data, setData] = useState<MovementRow[] | null>(null)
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
      if (movementType) params.set('movementType', movementType)
      if (branchId) params.set('branchId', branchId)
      const res = await fetch(`/api/reports/stock-movement?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  return (
    <ReportPageLayout
      title="Stock Movement"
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
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Type</label>
            <select value={movementType} onChange={(e) => setMovementType(e.target.value)} className={inputClass}>
              <option value="">All</option>
              <option value="in">Stock In</option>
              <option value="out">Stock Out</option>
              <option value="adjustment">Adjustment</option>
            </select>
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <History size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.length > 0}
      emptyIcon={<History size={40} />}
      emptyMessage="Select a date range to view stock movements."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data as any}
      exportColumns={exportColumns}
      exportName="Stock Movement"
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Date</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Item</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Type</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Qty In</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Qty Out</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Reference</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row) => (
                  <tr key={row.id} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{new Date(row.date).toLocaleDateString()}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {row.itemName}
                      <span className="ms-2 text-xs text-pp-fg-muted font-mono">{row.sku}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${TYPE_COLORS[row.type] || ''}`}>
                        {TYPE_LABELS[row.type] || row.type}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono text-pp-success">{row.qtyIn || '-'}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono text-pp-danger">{row.qtyOut || '-'}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-muted">{row.referenceType}</td>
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

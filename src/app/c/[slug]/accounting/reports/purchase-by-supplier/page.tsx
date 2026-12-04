'use client'

import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Building2, Loader2 } from 'lucide-react'
import { ReportPageLayout } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'

interface SupplierRow {
  supplierId: string | null
  supplierName: string
  orderCount: number
  totalAmount: number
  outstanding: number
  lastPurchaseDate: string
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

const exportColumns: ExportColumn[] = [
  { key: 'supplierName', header: 'Supplier', width: 25 },
  { key: 'orderCount', header: 'Orders', format: 'number', width: 10 },
  { key: 'totalAmount', header: 'Total Amount', format: 'currency', width: 15 },
  { key: 'outstanding', header: 'Outstanding', format: 'currency', width: 15 },
  { key: 'lastPurchaseDate', header: 'Last Purchase', width: 15 },
]

export default function PurchaseBySupplierPage() {
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<SupplierRow[] | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error('Please select both dates'); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/purchase-by-supplier?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  return (
    <ReportPageLayout
      title="Purchase by Supplier"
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Building2 size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.length > 0}
      emptyIcon={<Building2 size={40} />}
      emptyMessage="Select a date range to view purchases by supplier."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data as any}
      exportColumns={exportColumns}
      exportName="Purchase by Supplier"
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Supplier</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Orders</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Total Amount</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Outstanding</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Last Purchase</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{row.supplierName}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.orderCount}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalAmount, currency)}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums ${row.outstanding > 0 ? 'text-pp-danger' : 'text-pp-fg-muted'}`}>{formatCurrency(row.outstanding, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-muted">{row.lastPurchaseDate ? new Date(row.lastPurchaseDate).toLocaleDateString() : '-'}</td>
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

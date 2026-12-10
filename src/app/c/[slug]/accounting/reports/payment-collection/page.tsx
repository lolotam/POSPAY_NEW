'use client'

import { useEffect, useRef, useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { Wallet, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import PieChart from '@/components/workspace/charts/PieChart'

interface PaymentCollectionData {
  data: { method: string; totalAmount: number; transactionCount: number; percentage: number }[]
  grandTotal: number
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

const METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  bank_transfer: 'Bank Transfer',
  credit: 'Credit',
  gift_card: 'Gift Card',
  online: 'Online',
  knet: 'KNET',
}

const exportColumns: ExportColumn[] = [
  { key: 'method', header: 'Payment Method', width: 20 },
  { key: 'totalAmount', header: 'Amount', format: 'currency', width: 15 },
  { key: 'transactionCount', header: 'Transactions', format: 'number', width: 12 },
  { key: 'percentage', header: 'Percentage', format: 'percent', width: 12 },
]

export default function PaymentCollectionPage() {
  const { currency } = useCurrency()
  // The branch the reports are read of (station 1.8): the choice of the
  // header, remembered for the user.
  const company = useCompanyOptional()
  const { branchId } = useSelectedBranch(company?.tenantId)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<PaymentCollectionData | null>(null)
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
      const res = await fetch(`/api/reports/payment-collection?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'
  const totalTxn = data?.data.reduce((s, d) => s + d.transactionCount, 0) || 0

  return (
    <ReportPageLayout
      title="Payment Collection"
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Wallet size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<Wallet size={40} />}
      emptyMessage="Select a date range to view payment collection breakdown."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data.map(d => ({ ...d, method: METHOD_LABELS[d.method] || d.method, percentage: d.percentage / 100 })) as any}
      exportColumns={exportColumns}
      exportName="Payment Collection"
      summaryCards={data ? <>
        <SummaryCard label="Total Collected" value={formatCurrency(data.grandTotal, currency)} color="green" />
        <SummaryCard label="Transactions" value={totalTxn.toString()} color="blue" />
        <SummaryCard label="Payment Methods" value={data.data.length.toString()} color="purple" />
      </> : undefined}
      chart={data && data.data.length > 0 ? (
        <PieChart
          labels={data.data.map((d) => METHOD_LABELS[d.method] || d.method)}
          datasets={[{ label: 'Amount', data: data.data.map((d) => d.totalAmount) }]}
          height={250}
        />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Payment Method</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Amount</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Transactions</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">%</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg capitalize">{METHOD_LABELS[row.method] || row.method}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalAmount, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.transactionCount}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-muted">{(Number(row.percentage) || 0).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-pp-border bg-pp-surface-2">
                  <td className="px-4 py-3 text-sm font-semibold text-pp-fg">Total</td>
                  <td className="px-4 py-3 text-sm text-end font-mono tabular-nums font-bold text-pp-fg">{formatCurrency(data.grandTotal, currency)}</td>
                  <td className="px-4 py-3 text-sm text-end font-semibold text-pp-fg-soft">{totalTxn}</td>
                  <td className="px-4 py-3 text-sm text-end text-pp-fg-muted">100%</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </ReportPageLayout>
  )
}

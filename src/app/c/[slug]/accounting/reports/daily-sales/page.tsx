'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { CalendarDays, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface DailyRow {
  date: string
  totalSales: number
  orderCount: number
  avgOrder: number
  payments: Record<string, number>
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

export default function DailySalesPage() {
  const { currency } = useCurrency()
  // The branch the reports are read of (station 1.8): the choice of the
  // header, remembered for the user.
  const company = useCompanyOptional()
  const { branchId } = useSelectedBranch(company?.tenantId)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<DailyRow[] | null>(null)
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
      const res = await fetch(`/api/reports/daily-sales?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const totalSales = data?.reduce((s, d) => s + d.totalSales, 0) || 0
  const totalOrders = data?.reduce((s, d) => s + d.orderCount, 0) || 0

  // Collect all unique payment methods from data dynamically
  const paymentMethods = useMemo(() => {
    if (!data) return []
    const methods = new Set<string>()
    for (const row of data) {
      for (const method of Object.keys(row.payments)) {
        if (row.payments[method] > 0) methods.add(method)
      }
    }
    // Sort with known methods first, then alphabetical for any new ones
    // KNET is a method of its own (station 3.4, decision D1): it sorts
    // with the other money methods, not after them.
    const knownOrder = ['cash', 'card', 'knet', 'bank_transfer', 'credit', 'gift_card', 'online']
    return Array.from(methods).sort((a, b) => {
      const ai = knownOrder.indexOf(a)
      const bi = knownOrder.indexOf(b)
      if (ai !== -1 && bi !== -1) return ai - bi
      if (ai !== -1) return -1
      if (bi !== -1) return 1
      return a.localeCompare(b)
    })
  }, [data])

  // Build export columns dynamically
  const exportColumns: ExportColumn[] = useMemo(() => {
    const base: ExportColumn[] = [
      { key: 'date', header: 'Date', width: 15 },
      { key: 'totalSales', header: 'Total Sales', format: 'currency', width: 15 },
      { key: 'orderCount', header: 'Orders', format: 'number', width: 10 },
      { key: 'avgOrder', header: 'Avg Order', format: 'currency', width: 15 },
    ]
    for (const method of paymentMethods) {
      base.push({ key: method, header: METHOD_LABELS[method] || method, format: 'currency', width: 15 })
    }
    return base
  }, [paymentMethods])

  // Flatten payments for export
  const exportData = data?.map((d) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const row: any = { ...d }
    for (const method of paymentMethods) {
      row[method] = d.payments[method] || 0
    }
    return row
  })

  return (
    <ReportPageLayout
      title="Daily Sales"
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <CalendarDays size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.length > 0}
      emptyIcon={<CalendarDays size={40} />}
      emptyMessage="Select a date range to view daily sales breakdown."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={exportData as any}
      exportColumns={exportColumns}
      exportName="Daily Sales"
      summaryCards={data ? <>
        <SummaryCard label="Total Sales" value={formatCurrency(totalSales, currency)} color="blue" />
        <SummaryCard label="Total Orders" value={totalOrders.toString()} color="green" />
        <SummaryCard label="Avg Daily Sales" value={formatCurrency(data.length > 0 ? totalSales / data.length : 0, currency)} color="purple" />
        <SummaryCard label="Days" value={data.length.toString()} color="amber" />
      </> : undefined}
      chart={data && data.length > 0 && paymentMethods.length > 0 ? (
        <BarChart
          labels={data.map((d) => d.date.slice(5))}
          datasets={paymentMethods.map((method) => ({
            label: METHOD_LABELS[method] || method,
            data: data.map((d) => d.payments[method] || 0),
          }))}
          height={250}
        />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Date</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Total Sales</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Orders</th>
                  {paymentMethods.map((method) => (
                    <th key={method} className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{METHOD_LABELS[method] || method}</th>
                  ))}
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Avg Order</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{row.date}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalSales, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.orderCount}</td>
                    {paymentMethods.map((method) => (
                      <td key={method} className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.payments[method] || 0, currency)}</td>
                    ))}
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-muted">{formatCurrency(row.avgOrder, currency)}</td>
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

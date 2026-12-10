'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { TrendingUp, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface SalesSummaryData {
  summary: {
    totalSales: number
    totalReturns: number
    netSales: number
    avgOrderValue: number
    orderCount: number
    returnCount: number
  }
  groupLabel: string
  data: { group: string; totalSales: number; totalReturns: number; netSales: number; orderCount: number }[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

/**
 * The name of a payment method in the report.
 *
 * Station 3.4: the group of a sale that is paid with several tenders is the
 * method of its payment rows, so the group carries the raw code of the
 * method (knet, gift_card). The report shows the name of the method, and a
 * method the report does not know keeps its raw code.
 *
 * Station 3.4 (decision D4): the report has a row of its own for the money
 * that was not collected: the part of the sales that is on the account of the
 * customer and the part of the returns that took the receivable down.
 *
 * The names live in the messages, in English and in Arabic, so the report
 * shows the name of the method in the language of the screen.
 */
const PAYMENT_METHOD_LABEL_KEYS = {
  cash: 'reportPaymentMethods.cash',
  card: 'reportPaymentMethods.card',
  bank_transfer: 'reportPaymentMethods.bankTransfer',
  credit: 'reportPaymentMethods.credit',
  gift_card: 'reportPaymentMethods.giftCard',
  mobile_payment: 'reportPaymentMethods.mobilePayment',
  knet: 'reportPaymentMethods.knet',
  online: 'reportPaymentMethods.online',
  on_account: 'reportPaymentMethods.onAccount',
} as const

const exportColumns: ExportColumn[] = [
  { key: 'group', header: 'Period', width: 20 },
  { key: 'totalSales', header: 'Total Sales', format: 'currency', width: 15 },
  { key: 'totalReturns', header: 'Returns', format: 'currency', width: 15 },
  { key: 'netSales', header: 'Net Sales', format: 'currency', width: 15 },
  { key: 'orderCount', header: 'Orders', format: 'number', width: 10 },
]

export default function SalesSummaryPage() {
  const { currency } = useCurrency()
  const t = useTranslations('sales')
  // The branch the reports are read of (station 1.8): the choice of the
  // header, remembered for the user.
  const company = useCompanyOptional()
  const { branchId } = useSelectedBranch(company?.tenantId)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [groupBy, setGroupBy] = useState<string>('day')
  const [data, setData] = useState<SalesSummaryData | null>(null)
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
      const params = new URLSearchParams({ fromDate, toDate, groupBy })
      if (branchId) params.set('branchId', branchId)
      const res = await fetch(`/api/reports/sales-summary?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  // The name of the group: the name of the payment method in the language of
  // the screen, and the raw group when the report does not know it.
  const groupLabel = (group: string): string => {
    const key = PAYMENT_METHOD_LABEL_KEYS[group as keyof typeof PAYMENT_METHOD_LABEL_KEYS]
    if (!key) return group
    return t(key)
  }

  return (
    <ReportPageLayout
      title="Sales Summary"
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
              <option value="day">Day</option>
              <option value="week">Week</option>
              <option value="month">Month</option>
              <option value="customer">Customer</option>
              <option value="salesperson">Salesperson</option>
              <option value="payment_method">Payment Method</option>
            </select>
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <TrendingUp size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data}
      emptyIcon={<TrendingUp size={40} />}
      emptyMessage="Select a date range and click Generate to view the sales summary."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Sales Summary"
      summaryCards={data ? <>
        <SummaryCard label="Total Sales" value={formatCurrency(data.summary.totalSales, currency)} color="blue" />
        <SummaryCard label="Returns" value={formatCurrency(data.summary.totalReturns, currency)} color="red" />
        <SummaryCard label="Net Sales" value={formatCurrency(data.summary.netSales, currency)} color="green" />
        <SummaryCard label="Avg Order Value" value={formatCurrency(data.summary.avgOrderValue, currency)} color="purple" />
      </> : undefined}
      chart={data && data.data.length > 0 ? (
        <BarChart
          labels={data.data.map((d) => d.group)}
          datasets={[{ label: 'Net Sales', data: data.data.map((d) => d.netSales) }]}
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
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{data.groupLabel}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Sales</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Returns</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Net Sales</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Orders</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{groupLabel(row.group)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatCurrency(row.totalSales, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-danger">{formatCurrency(row.totalReturns, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.netSales, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.orderCount}</td>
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

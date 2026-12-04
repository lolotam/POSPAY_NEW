'use client'

import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { BookText, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface DayBookEntry {
  id: string
  postingDate: string
  voucherType: string
  voucherNumber: string
  accountName: string
  accountNumber: string
  debit: number
  credit: number
  remarks: string
}

interface VoucherSummary {
  voucherType: string
  count: number
  totalDebit: number
  totalCredit: number
}

interface DayBookData {
  summary: {
    totalDebits: number
    totalCredits: number
    transactionCount: number
  }
  voucherSummary: VoucherSummary[]
  data: DayBookEntry[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

const exportColumns: ExportColumn[] = [
  { key: 'postingDate', header: 'Date', width: 12 },
  { key: 'voucherType', header: 'Voucher Type', width: 15 },
  { key: 'voucherNumber', header: 'Voucher #', width: 15 },
  { key: 'accountName', header: 'Account', width: 25 },
  { key: 'accountNumber', header: 'Acc #', width: 10 },
  { key: 'debit', header: 'Debit', format: 'currency', width: 15 },
  { key: 'credit', header: 'Credit', format: 'currency', width: 15 },
]

export default function DayBookPage() {
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<DayBookData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error('Please select both dates'); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/day-book?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error('Failed to generate report')
    } catch { toast.error('Error generating report') }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  return (
    <ReportPageLayout
      title="Day Book"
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <BookText size={14} />}
            Generate
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<BookText size={40} />}
      emptyMessage="Select a date range and click Generate to view the day book."
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Day Book"
      summaryCards={data ? <>
        <SummaryCard label="Total Debits" value={formatCurrency(data.summary.totalDebits, currency)} color="blue" />
        <SummaryCard label="Total Credits" value={formatCurrency(data.summary.totalCredits, currency)} color="green" />
        <SummaryCard label="Transactions" value={data.summary.transactionCount.toString()} color="purple" />
        <SummaryCard label="Voucher Types" value={data.voucherSummary.length.toString()} color="amber" />
      </> : undefined}
      chart={data && data.voucherSummary.length > 0 ? (
        <BarChart
          labels={data.voucherSummary.map((d) => d.voucherType.replace(/_/g, ' '))}
          datasets={[
            { label: 'Debit', data: data.voucherSummary.map((d) => d.totalDebit) },
            { label: 'Credit', data: data.voucherSummary.map((d) => d.totalCredit) },
          ]}
          height={250}
          color="blue"
        />
      ) : undefined}
    >
      {data && (
        <>
          {/* Voucher Type Summary */}
          {data.voucherSummary.length > 0 && (
            <div className="bg-pp-surface rounded border border-pp-border">
              <div className="px-4 py-3 border-b border-pp-border">
                <p className="text-sm font-semibold text-pp-fg">Summary by Voucher Type</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Voucher Type</th>
                      <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Count</th>
                      <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Total Debit</th>
                      <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Total Credit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.voucherSummary.map((row, i) => (
                      <tr key={i} className="border-t border-pp-border">
                        <td className="px-4 py-2.5 text-sm text-pp-fg capitalize">{row.voucherType.replace(/_/g, ' ')}</td>
                        <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.count}</td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatCurrency(row.totalDebit, currency)}</td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatCurrency(row.totalCredit, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Detailed Entries */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border">
              <p className="text-sm font-semibold text-pp-fg">All Entries</p>
            </div>
            <div className="overflow-x-auto list-container-xl">
              <table className="w-full">
                <thead className="table-sticky-header bg-pp-surface-2">
                  <tr>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Date</th>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Voucher Type</th>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Voucher #</th>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">Account</th>
                    <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Debit</th>
                    <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {data.data.map((row, i) => (
                    <tr key={i} className="border-t border-pp-border">
                      <td className="px-4 py-2.5 text-sm text-pp-fg">{row.postingDate}</td>
                      <td className="px-4 py-2.5 text-sm text-pp-fg-soft capitalize">{row.voucherType.replace(/_/g, ' ')}</td>
                      <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{row.voucherNumber}</td>
                      <td className="px-4 py-2.5 text-sm text-pp-fg">
                        <span className="text-pp-fg-muted text-xs me-1">{row.accountNumber}</span>
                        {row.accountName}
                      </td>
                      <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{row.debit > 0 ? formatCurrency(row.debit, currency) : '-'}</td>
                      <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{row.credit > 0 ? formatCurrency(row.credit, currency) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-pp-surface-2">
                  <tr className="border-t-2 border-pp-border">
                    <td colSpan={4} className="px-4 py-2.5 text-sm font-bold text-pp-fg">Total</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-fg">{formatCurrency(data.summary.totalDebits, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-fg">{formatCurrency(data.summary.totalCredits, currency)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </>
      )}
    </ReportPageLayout>
  )
}

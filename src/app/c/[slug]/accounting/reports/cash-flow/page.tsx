'use client'

import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useParams } from 'next/navigation'
import { DollarSign, Loader2 } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { toast } from '@/components/ui/toast'
import { ReportExportButton } from '@/components/reports/ReportExportButton'

interface CashFlowLineItem {
  label: string
  amount: number
}

interface CashFlowSection {
  items: CashFlowLineItem[]
  total: number
}

interface CashFlowData {
  operating: CashFlowSection
  investing: CashFlowSection
  financing: CashFlowSection
  netCashFlow: number
  openingBalance: number
  closingBalance: number
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

function formatAmount(amount: number, currency: string): string {
  if (amount < 0) {
    return `(${formatCurrency(Math.abs(amount), currency)})`
  }
  return formatCurrency(amount, currency)
}

export default function CashFlowPage() {
  const { currency } = useCurrency()
  const params = useParams()
  const _slug = params.slug as string

  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<CashFlowData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) {
      toast.error('Please select both from and to dates')
      return
    }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/accounting/reports/cash-flow?${params}`)
      if (res.ok) {
        const result = await res.json()
        setData(result)
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to generate cash flow statement')
      }
    } catch {
      toast.error('Error generating cash flow statement')
    } finally {
      setLoading(false)
    }
  }

  const inputClass =
    'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'

  return (
    <ListPageLayout
      module="Accounting"
      moduleHref="/accounting"
      title="Cash Flow Statement"
    >
      <div className="p-4 space-y-4 max-w-5xl mx-auto overflow-y-auto" style={{ maxHeight: 'calc(100dvh - 10rem)' }}>
        {/* Export Button */}
        {data && (
          <div className="flex justify-end">
            <ReportExportButton
              data={[
                ...data.operating.items.map(i => ({ section: 'Operating', label: i.label, amount: i.amount })),
                { section: '', label: 'Net Cash from Operating', amount: data.operating.total },
                ...data.investing.items.map(i => ({ section: 'Investing', label: i.label, amount: i.amount })),
                { section: '', label: 'Net Cash from Investing', amount: data.investing.total },
                ...data.financing.items.map(i => ({ section: 'Financing', label: i.label, amount: i.amount })),
                { section: '', label: 'Net Cash from Financing', amount: data.financing.total },
                { section: '', label: 'Net Cash Flow', amount: data.netCashFlow },
                { section: '', label: 'Opening Cash Balance', amount: data.openingBalance },
                { section: '', label: 'Closing Cash Balance', amount: data.closingBalance },
              ]}
              columns={[
                { key: 'section', header: 'Section', width: 15 },
                { key: 'label', header: 'Description', width: 30 },
                { key: 'amount', header: 'Amount', format: 'currency' as const, width: 15 },
              ]}
              reportName="Cash Flow Statement"
            />
          </div>
        )}
        {/* Filter Bar */}
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <div className="flex items-end gap-4 flex-wrap">
            <div className="flex-1 min-w-[180px]">
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                From Date
              </label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className={inputClass}
              />
            </div>
            <div className="flex-1 min-w-[180px]">
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                To Date
              </label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className={inputClass}
              />
            </div>
            <button
              onClick={handleGenerate}
              disabled={loading}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {loading ? <Loader2 size={14} className="animate-spin" /> : <DollarSign size={14} />}
              Generate
            </button>
          </div>
        </div>

        {/* Report Content */}
        {data && (
          <div className="space-y-4">
            {/* Operating Activities */}
            <div className="bg-pp-surface rounded border border-pp-border">
              <div className="px-4 py-3 border-b border-pp-border bg-pp-info-soft rounded-t-lg">
                <h2 className="text-sm font-semibold text-pp-info">
                  A. Cash Flow from Operating Activities
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <caption className="sr-only">Operating activities cash flow</caption>
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th scope="col" className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">
                        Description
                      </th>
                      <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft w-48">
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.operating.items.length === 0 ? (
                      <tr>
                        <td colSpan={2} className="px-4 py-4 text-center text-sm text-pp-fg-muted">
                          No operating activity items for this period.
                        </td>
                      </tr>
                    ) : (
                      data.operating.items.map((item, idx) => (
                        <tr key={idx} className="border-t border-pp-border">
                          <td className="px-4 py-2.5 text-sm text-pp-fg">
                            {item.label}
                          </td>
                          <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums ${
                            item.amount >= 0
                              ? 'text-pp-fg'
                              : 'text-pp-danger'
                          }`}>
                            {formatAmount(item.amount, currency)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-pp-info bg-pp-info-soft">
                      <td className="px-4 py-3 text-sm font-semibold text-pp-info">
                        Net Cash from Operating Activities
                      </td>
                      <td className={`px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums ${
                        data.operating.total >= 0
                          ? 'text-pp-info'
                          : 'text-pp-danger'
                      }`}>
                        {formatAmount(data.operating.total, currency)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Investing Activities */}
            <div className="bg-pp-surface rounded border border-pp-border">
              <div className="px-4 py-3 border-b border-pp-border bg-pp-accent-soft rounded-t-lg">
                <h2 className="text-sm font-semibold text-pp-accent-soft-fg">
                  B. Cash Flow from Investing Activities
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <caption className="sr-only">Investing activities cash flow</caption>
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th scope="col" className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">
                        Description
                      </th>
                      <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft w-48">
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.investing.items.length === 0 ? (
                      <tr>
                        <td colSpan={2} className="px-4 py-4 text-center text-sm text-pp-fg-muted">
                          No investing activity items for this period.
                        </td>
                      </tr>
                    ) : (
                      data.investing.items.map((item, idx) => (
                        <tr key={idx} className="border-t border-pp-border">
                          <td className="px-4 py-2.5 text-sm text-pp-fg">
                            {item.label}
                          </td>
                          <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums ${
                            item.amount >= 0
                              ? 'text-pp-fg'
                              : 'text-pp-danger'
                          }`}>
                            {formatAmount(item.amount, currency)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-pp-accent bg-pp-accent-soft">
                      <td className="px-4 py-3 text-sm font-semibold text-pp-accent-soft-fg">
                        Net Cash from Investing Activities
                      </td>
                      <td className={`px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums ${
                        data.investing.total >= 0
                          ? 'text-pp-accent-soft-fg'
                          : 'text-pp-danger'
                      }`}>
                        {formatAmount(data.investing.total, currency)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Financing Activities */}
            <div className="bg-pp-surface rounded border border-pp-border">
              <div className="px-4 py-3 border-b border-pp-border bg-pp-warning-soft rounded-t-lg">
                <h2 className="text-sm font-semibold text-pp-warning">
                  C. Cash Flow from Financing Activities
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <caption className="sr-only">Financing activities cash flow</caption>
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th scope="col" className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">
                        Description
                      </th>
                      <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft w-48">
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.financing.items.length === 0 ? (
                      <tr>
                        <td colSpan={2} className="px-4 py-4 text-center text-sm text-pp-fg-muted">
                          No financing activity items for this period.
                        </td>
                      </tr>
                    ) : (
                      data.financing.items.map((item, idx) => (
                        <tr key={idx} className="border-t border-pp-border">
                          <td className="px-4 py-2.5 text-sm text-pp-fg">
                            {item.label}
                          </td>
                          <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums ${
                            item.amount >= 0
                              ? 'text-pp-fg'
                              : 'text-pp-danger'
                          }`}>
                            {formatAmount(item.amount, currency)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-pp-warning bg-pp-warning-soft">
                      <td className="px-4 py-3 text-sm font-semibold text-pp-warning">
                        Net Cash from Financing Activities
                      </td>
                      <td className={`px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums ${
                        data.financing.total >= 0
                          ? 'text-pp-warning'
                          : 'text-pp-danger'
                      }`}>
                        {formatAmount(data.financing.total, currency)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Net Cash Flow Summary */}
            <div className={`rounded border p-4 ${
              data.netCashFlow >= 0
                ? 'bg-pp-success-soft border-pp-success'
                : 'bg-pp-danger-soft border-pp-danger'
            }`}>
              <div className="flex items-center justify-between">
                <span className={`text-base font-semibold ${
                  data.netCashFlow >= 0
                    ? 'text-pp-success'
                    : 'text-pp-danger'
                }`}>
                  Net Cash Flow (A + B + C)
                </span>
                <span className={`text-lg font-bold font-mono tabular-nums ${
                  data.netCashFlow >= 0
                    ? 'text-pp-success'
                    : 'text-pp-danger'
                }`}>
                  {formatAmount(data.netCashFlow, currency)}
                </span>
              </div>
            </div>

            {/* Cash Balance Summary */}
            <div className="bg-pp-surface rounded border border-pp-border">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <caption className="sr-only">Cash balance summary</caption>
                  <tbody>
                    <tr className="border-b border-pp-border">
                      <td className="px-4 py-3 text-sm text-pp-fg-soft">
                        Opening Cash Balance
                      </td>
                      <td className="px-4 py-3 text-sm text-end font-mono tabular-nums text-pp-fg w-48">
                        {formatCurrency(data.openingBalance, currency)}
                      </td>
                    </tr>
                    <tr className="border-b border-pp-border">
                      <td className="px-4 py-3 text-sm text-pp-fg-soft">
                        Net Cash Flow
                      </td>
                      <td className={`px-4 py-3 text-sm text-end font-mono tabular-nums w-48 ${
                        data.netCashFlow >= 0
                          ? 'text-pp-success'
                          : 'text-pp-danger'
                      }`}>
                        {formatAmount(data.netCashFlow, currency)}
                      </td>
                    </tr>
                    <tr className="bg-pp-surface-2">
                      <td className="px-4 py-3 text-sm font-semibold text-pp-fg">
                        Closing Cash Balance
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-end font-mono tabular-nums text-pp-fg w-48">
                        {formatCurrency(data.closingBalance, currency)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {!data && !loading && (
          <div className="bg-pp-surface rounded border border-pp-border p-12 text-center">
            <DollarSign size={40} className="mx-auto mb-3 text-pp-fg-muted" />
            <p className="text-pp-fg-muted">
              Select a date range and click Generate to view the cash flow statement.
            </p>
          </div>
        )}
      </div>
    </ListPageLayout>
  )
}

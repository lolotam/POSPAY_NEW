'use client'

import { useState, useEffect } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { Home, ChevronRight, BarChart3, Loader2 } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { ReportExportButton } from '@/components/reports/ReportExportButton'

interface TrialBalanceRow {
  accountNumber: string
  accountName: string
  openingDebit: number
  openingCredit: number
  periodDebit: number
  periodCredit: number
  closingDebit: number
  closingCredit: number
}

interface TrialBalanceData {
  rows: TrialBalanceRow[]
  totals: {
    openingDebit: number
    openingCredit: number
    periodDebit: number
    periodCredit: number
    closingDebit: number
    closingCredit: number
  }
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

export default function TrialBalancePage() {
  const { tenantSlug, currency } = useCompany()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [costCenterId, setCostCenterId] = useState('')
  const [costCentersList, setCostCentersList] = useState<{ id: string; name: string }[]>([])
  const [data, setData] = useState<TrialBalanceData | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    async function loadCostCenters() {
      try {
        const res = await fetch('/api/accounting/cost-centers?all=true')
        if (res.ok) {
          const data = await res.json()
          setCostCentersList(Array.isArray(data) ? data : data.data || [])
        }
      } catch {
        // Silently fail
      }
    }
    loadCostCenters()
  }, [])

  async function handleGenerate() {
    if (!fromDate || !toDate) {
      toast.error('Please select both from and to dates')
      return
    }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      if (costCenterId) params.set('costCenterId', costCenterId)
      const res = await fetch(`/api/accounting/reports/trial-balance?${params}`)
      if (res.ok) {
        const result = await res.json()
        setData(result)
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to generate trial balance')
      }
    } catch {
      toast.error('Error generating trial balance')
    } finally {
      setLoading(false)
    }
  }

  const inputClass =
    'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring focus:border-pp-primary'

  return (
    <div className="space-y-4 p-4 max-w-7xl mx-auto">
      {/* Breadcrumb */}
      <div className="text-sm text-pp-fg-muted flex items-center gap-2">
        <Link href={`/c/${tenantSlug}/dashboard`} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center hover:text-pp-primary">
          <Home size={14} />
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <Link href={`/c/${tenantSlug}/accounting`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">
          Accounting
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <span className="text-pp-fg-muted">Reports</span>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <span className="text-pp-fg font-medium">Trial Balance</span>
      </div>

      {/* Title + Export */}
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-pp-fg">Trial Balance</h1>
        {data && data.rows.length > 0 && <ReportExportButton
          data={data.rows.map(r => ({
            accountNumber: r.accountNumber,
            accountName: r.accountName,
            openingDebit: r.openingDebit,
            openingCredit: r.openingCredit,
            periodDebit: r.periodDebit,
            periodCredit: r.periodCredit,
            closingDebit: r.closingDebit,
            closingCredit: r.closingCredit,
          }))}
          columns={[
            { key: 'accountNumber', header: 'Account #', width: 12 },
            { key: 'accountName', header: 'Account', width: 25 },
            { key: 'openingDebit', header: 'Opening Debit', format: 'currency' as const, width: 12 },
            { key: 'openingCredit', header: 'Opening Credit', format: 'currency' as const, width: 12 },
            { key: 'periodDebit', header: 'Period Debit', format: 'currency' as const, width: 12 },
            { key: 'periodCredit', header: 'Period Credit', format: 'currency' as const, width: 12 },
            { key: 'closingDebit', header: 'Closing Debit', format: 'currency' as const, width: 12 },
            { key: 'closingCredit', header: 'Closing Credit', format: 'currency' as const, width: 12 },
          ]}
          reportName="Trial Balance"
        />}
      </div>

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
          <div className="flex-1 min-w-[180px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Cost Center
            </label>
            <select
              value={costCenterId}
              onChange={(e) => setCostCenterId(e.target.value)}
              className={inputClass}
            >
              <option value="">All Cost Centers</option>
              {costCentersList.map((cc) => (
                <option key={cc.id} value={cc.id}>{cc.name}</option>
              ))}
            </select>
          </div>
          <button
            onClick={handleGenerate}
            disabled={loading}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <BarChart3 size={14} />}
            Generate
          </button>
        </div>
      </div>

      {/* Report Content */}
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
          <table className="w-full">
            <caption className="sr-only">Trial Balance Report</caption>
            <thead className="bg-pp-surface-2">
              <tr>
                <th scope="col" rowSpan={2} className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft border-b border-pp-border">
                  Account Number
                </th>
                <th scope="col" rowSpan={2} className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft border-b border-pp-border">
                  Account Name
                </th>
                <th scope="col" colSpan={2} className="px-4 py-2 text-center text-sm font-medium text-pp-fg-soft border-b border-pp-border">
                  Opening
                </th>
                <th scope="col" colSpan={2} className="px-4 py-2 text-center text-sm font-medium text-pp-fg-soft border-b border-pp-border">
                  Period
                </th>
                <th scope="col" colSpan={2} className="px-4 py-2 text-center text-sm font-medium text-pp-fg-soft border-b border-pp-border">
                  Closing
                </th>
              </tr>
              <tr>
                <th scope="col" className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">
                  Debit
                </th>
                <th scope="col" className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">
                  Credit
                </th>
                <th scope="col" className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">
                  Debit
                </th>
                <th scope="col" className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">
                  Credit
                </th>
                <th scope="col" className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">
                  Debit
                </th>
                <th scope="col" className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">
                  Credit
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-pp-fg-muted">
                    No data available for the selected period.
                  </td>
                </tr>
              ) : (
                data.rows.map((row, idx) => (
                  <tr
                    key={idx}
                    className="border-t border-pp-border hover:bg-pp-surface-2"
                  >
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft font-mono">
                      {row.accountNumber}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg">
                      {row.accountName}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">
                      {row.openingDebit > 0 ? formatCurrency(row.openingDebit, currency) : '-'}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">
                      {row.openingCredit > 0 ? formatCurrency(row.openingCredit, currency) : '-'}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">
                      {row.periodDebit > 0 ? formatCurrency(row.periodDebit, currency) : '-'}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">
                      {row.periodCredit > 0 ? formatCurrency(row.periodCredit, currency) : '-'}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">
                      {row.closingDebit > 0 ? formatCurrency(row.closingDebit, currency) : '-'}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">
                      {row.closingCredit > 0 ? formatCurrency(row.closingCredit, currency) : '-'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {data.rows.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-pp-border bg-pp-surface-2">
                  <td colSpan={2} className="px-4 py-3 text-sm font-semibold text-pp-fg text-end">
                    Totals
                  </td>
                  <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                    {formatCurrency(data.totals.openingDebit, currency)}
                  </td>
                  <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                    {formatCurrency(data.totals.openingCredit, currency)}
                  </td>
                  <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                    {formatCurrency(data.totals.periodDebit, currency)}
                  </td>
                  <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                    {formatCurrency(data.totals.periodCredit, currency)}
                  </td>
                  <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                    {formatCurrency(data.totals.closingDebit, currency)}
                  </td>
                  <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                    {formatCurrency(data.totals.closingCredit, currency)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {!data && !loading && (
        <div className="bg-pp-surface rounded border border-pp-border p-12 text-center">
          <BarChart3 size={40} className="mx-auto mb-3 text-pp-fg-muted" />
          <p className="text-pp-fg-muted">
            Select a date range and click Generate to view the trial balance.
          </p>
        </div>
      )}
    </div>
  )
}

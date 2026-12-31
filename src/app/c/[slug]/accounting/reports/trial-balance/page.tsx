'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { Home, ChevronRight, BarChart3, Loader2 } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { ReportExportButton } from '@/components/reports/ReportExportButton'
import { useTranslations } from 'next-intl'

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

function TrialBalancePageInner() {
  const t = useTranslations('reports.trialBalance')
  const tc = useTranslations('reports.common')
  const ts = useTranslations('reports.shell')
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
      toast.error(tc('messages.selectBothFromAndToDates'))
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
        toast.error(err.error || t('messages.failedToGenerate'))
      }
    } catch {
      toast.error(t('messages.errorGenerating'))
    } finally {
      setLoading(false)
    }
  }

  const inputClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring focus:border-pp-primary'

  return (
    <div className="space-y-4 p-4 max-w-7xl mx-auto">
      {/* Breadcrumb */}
      <div className="text-sm text-pp-fg-muted flex items-center gap-2">
        <Link href={`/c/${tenantSlug}/dashboard`} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center hover:text-pp-primary">
          <Home size={14} />
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <Link href={`/c/${tenantSlug}/accounting`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">
          {ts('breadcrumb.accounting')}
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <span className="text-pp-fg-muted">{ts('breadcrumb.reports')}</span>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <span className="text-pp-fg font-medium">{t('title')}</span>
      </div>

      {/* Title + Export */}
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-pp-fg">{t('title')}</h1>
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
            { key: 'accountNumber', header: t('columns.accountNumber'), width: 12 },
            { key: 'accountName', header: t('columns.accountName'), width: 25 },
            { key: 'openingDebit', header: t('columns.openingDebit'), format: 'currency' as const, currencyCode: currency, width: 12 },
            { key: 'openingCredit', header: t('columns.openingCredit'), format: 'currency' as const, currencyCode: currency, width: 12 },
            { key: 'periodDebit', header: t('columns.periodDebit'), format: 'currency' as const, currencyCode: currency, width: 12 },
            { key: 'periodCredit', header: t('columns.periodCredit'), format: 'currency' as const, currencyCode: currency, width: 12 },
            { key: 'closingDebit', header: t('columns.closingDebit'), format: 'currency' as const, currencyCode: currency, width: 12 },
            { key: 'closingCredit', header: t('columns.closingCredit'), format: 'currency' as const, currencyCode: currency, width: 12 },
          ]}
          reportName="Trial Balance"
        />}
      </div>

      {/* Filter Bar */}
      <div className="bg-pp-surface rounded border border-pp-border p-4">
        <div className="flex items-end gap-4 flex-wrap">
          <div className="flex-1 min-w-[180px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {tc('filters.fromDate')}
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
              {tc('filters.toDate')}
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
              {tc('filters.costCenter')}
            </label>
            <select
              value={costCenterId}
              onChange={(e) => setCostCenterId(e.target.value)}
              className={inputClass}
            >
              <option value="">{tc('filters.allCostCenters')}</option>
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
            {tc('filters.generate')}
          </button>
        </div>
      </div>

      {/* Report Content */}
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
          <table className="w-full">
            <caption className="sr-only">{t('caption')}</caption>
            <thead className="bg-pp-surface-2">
              <tr>
                <th scope="col" rowSpan={2} className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft border-b border-pp-border">
                  {t('columns.accountNumber')}
                </th>
                <th scope="col" rowSpan={2} className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft border-b border-pp-border">
                  {t('columns.accountName')}
                </th>
                <th scope="col" colSpan={2} className="px-4 py-2 text-center text-sm font-medium text-pp-fg-soft border-b border-pp-border">
                  {t('columns.opening')}
                </th>
                <th scope="col" colSpan={2} className="px-4 py-2 text-center text-sm font-medium text-pp-fg-soft border-b border-pp-border">
                  {t('columns.period')}
                </th>
                <th scope="col" colSpan={2} className="px-4 py-2 text-center text-sm font-medium text-pp-fg-soft border-b border-pp-border">
                  {t('columns.closing')}
                </th>
              </tr>
              <tr>
                <th scope="col" className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">
                  {t('columns.debit')}
                </th>
                <th scope="col" className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">
                  {t('columns.credit')}
                </th>
                <th scope="col" className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">
                  {t('columns.debit')}
                </th>
                <th scope="col" className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">
                  {t('columns.credit')}
                </th>
                <th scope="col" className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">
                  {t('columns.debit')}
                </th>
                <th scope="col" className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">
                  {t('columns.credit')}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-pp-fg-muted">
                    {t('messages.noData')}
                  </td>
                </tr>
              ) : (
                data.rows.map((row, idx) => (
                  <tr
                    key={idx}
                    className="border-t border-pp-border hover:bg-pp-surface-2"
                  >
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft font-mono">
                      <bdi dir="ltr">{row.accountNumber}</bdi>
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
                    {t('summary.totals')}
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
            {t('messages.emptyHint')}
          </p>
        </div>
      )}
    </div>
  )
}

export default function TrialBalancePage() {
  return (
    <CompanyScopeGuard>
      <TrialBalancePageInner />
    </CompanyScopeGuard>
  )
}
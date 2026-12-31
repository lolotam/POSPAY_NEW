'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { Home, ChevronRight, TrendingUp, Loader2 } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { ReportExportButton } from '@/components/reports/ReportExportButton'
import type { ExportColumn } from '@/lib/reports/export'
import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { reportVariance } from '@/lib/reports/variance'

interface AccountRow {
  accountNumber: string
  accountName: string
  accountId?: string
  amount: number
}

interface ComparisonData {
  income: AccountRow[]
  expenses: AccountRow[]
  totalIncome: number
  totalExpenses: number
  netProfitLoss: number
}

interface ProfitAndLossData {
  income: AccountRow[]
  expenses: AccountRow[]
  totalIncome: number
  totalExpenses: number
  netProfitLoss: number
  comparison?: ComparisonData
}

function getComparisonAmount(rows: AccountRow[], accountName: string, accountNumber: string): number {
  const match = rows.find(
    r => r.accountName === accountName || r.accountNumber === accountNumber
  )
  return match?.amount ?? 0
}

function ProfitAndLossPageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('reports.profitAndLoss')
  const tc = useTranslations('reports.common')
  const ts = useTranslations('reports.shell')
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()
  const formatting = useFormatting()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [costCenterId, setCostCenterId] = useState('')
  const [costCentersList, setCostCentersList] = useState<{ id: string; name: string }[]>([])
  const [compareMode, setCompareMode] = useState<'none' | 'previous' | 'same_period_last_year'>('none')
  const [data, setData] = useState<ProfitAndLossData | null>(null)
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

      // Calculate comparison dates
      if (compareMode !== 'none') {
        const from = new Date(fromDate)
        const to = new Date(toDate)

        if (compareMode === 'previous') {
          // Same-length period ending the day before fromDate
          const durationMs = to.getTime() - from.getTime()
          const compareEnd = new Date(from)
          compareEnd.setDate(compareEnd.getDate() - 1)
          const compareStart = new Date(compareEnd.getTime() - durationMs)
          params.set('compareFromDate', compareStart.toISOString().split('T')[0])
          params.set('compareToDate', compareEnd.toISOString().split('T')[0])
        } else if (compareMode === 'same_period_last_year') {
          const compareFrom = new Date(from)
          compareFrom.setFullYear(compareFrom.getFullYear() - 1)
          const compareTo = new Date(to)
          compareTo.setFullYear(compareTo.getFullYear() - 1)
          params.set('compareFromDate', compareFrom.toISOString().split('T')[0])
          params.set('compareToDate', compareTo.toISOString().split('T')[0])
        }
      }

      const res = await fetch(`/api/accounting/reports/profit-and-loss?${params}`)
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

  const hasComparison = !!data?.comparison

  const exportColumns: ExportColumn[] = [
    { key: 'type', header: t('columns.type'), width: 10 },
    { key: 'accountNumber', header: t('columns.accountNumber'), width: 15 },
    { key: 'accountName', header: t('columns.account'), width: 30 },
    { key: 'amount', header: t('columns.amount'), format: 'currency', currencyCode: currency, width: 15 },
  ]

  const exportData = data ? [
    ...data.income.map(r => ({ type: t('sections.income'), ...r })),
    { type: '', accountNumber: '', accountName: t('summary.totalIncome'), amount: data.totalIncome },
    ...data.expenses.map(r => ({ type: t('sections.expenses'), ...r })),
    { type: '', accountNumber: '', accountName: t('summary.totalExpenses'), amount: data.totalExpenses },
    { type: '', accountNumber: '', accountName: data.netProfitLoss >= 0 ? t('summary.netProfit') : t('summary.netLoss'), amount: data.netProfitLoss },
  ] : []

  const inputClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring focus:border-pp-primary'

  const colSpanAll = hasComparison ? 5 : 2

  function renderVariance(current: number, comparison: number, favorableWhenPositive: boolean) {
    const variance = reportVariance(current, comparison, currency, formatting)
    // For income: increase is favorable. For expenses: decrease is favorable.
    const isFavorable = favorableWhenPositive ? variance.direction >= 0 : variance.direction <= 0
    const colorClass = variance.direction === 0
      ? 'text-pp-fg-muted'
      : isFavorable
        ? 'text-pp-success'
        : 'text-pp-danger'

    return (
      <>
        <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums ${colorClass}`}>
          <bdi dir="ltr">{variance.amount}</bdi>
        </td>
        <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums ${colorClass}`}>
          <bdi dir="ltr">{variance.percent}</bdi>
        </td>
      </>
    )
  }

  return (
    <div className="space-y-4 p-4 max-w-6xl mx-auto">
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
        {data && <ReportExportButton data={exportData} columns={exportColumns} reportName="Profit and Loss" />}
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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <TrendingUp size={14} />}
            {tc('filters.generate')}
          </button>
          <div className="flex-1 min-w-[180px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('filters.compareWith')}
            </label>
            <select
              value={compareMode}
              onChange={(e) => setCompareMode(e.target.value as 'none' | 'previous' | 'same_period_last_year')}
              className={inputClass}
            >
              <option value="none">{t('filters.noComparison')}</option>
              <option value="previous">{t('filters.previousPeriod')}</option>
              <option value="same_period_last_year">{t('filters.samePeriodLastYear')}</option>
            </select>
          </div>
        </div>
      </div>

      {/* Report Content */}
      {data && (
        <div className="space-y-4">
          {/* Income Section */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border bg-pp-success-soft rounded-t-lg">
              <h2 className="text-sm font-semibold text-pp-success">{t('sections.income')}</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <caption className="sr-only">{t('sections.incomeAccounts')}</caption>
                <thead className="bg-pp-surface-2">
                  <tr>
                    <th scope="col" className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">
                      {t('columns.account')}
                    </th>
                    {hasComparison ? (
                      <>
                        <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">
                          {t('columns.current')}
                        </th>
                        <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">
                          {t('columns.comparison')}
                        </th>
                        <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">
                          {t('columns.variance')}
                        </th>
                        <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">
                          {t('columns.percent')}
                        </th>
                      </>
                    ) : (
                      <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">
                        {t('columns.amount')}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {data.income.length === 0 ? (
                    <tr>
                      <td colSpan={colSpanAll} className="px-4 py-4 text-center text-sm text-pp-fg-muted">
                        {t('messages.noIncomeTransactions')}
                      </td>
                    </tr>
                  ) : (
                    data.income.map((row, idx) => {
                      const compAmount = hasComparison
                        ? getComparisonAmount(data.comparison!.income, row.accountName, row.accountNumber)
                        : 0
                      return (
                        <tr key={idx} className="border-t border-pp-border">
                          <td className="px-4 py-2.5">
                            <span className="text-sm text-pp-fg">{row.accountName}</span>
                            <span className="ms-2 text-xs text-pp-fg-muted font-mono">
                              <bdi dir="ltr">{row.accountNumber}</bdi>
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">
                            {displayMoney(row.amount, currency, { symbol: true, locale: moneyLocale })}
                          </td>
                          {hasComparison && (
                            <>
                              <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-muted">
                                {displayMoney(compAmount, currency, { symbol: true, locale: moneyLocale })}
                              </td>
                              {renderVariance(row.amount, compAmount, true)}
                            </>
                          )}
                        </tr>
                      )
                    })
                  )}
                  {/* Render accounts that exist only in comparison */}
                  {hasComparison && data.comparison!.income
                    .filter(cr => !data.income.some(r => r.accountName === cr.accountName || r.accountNumber === cr.accountNumber))
                    .map((cr, idx) => (
                      <tr key={`comp-inc-${idx}`} className="border-t border-pp-border">
                        <td className="px-4 py-2.5">
                          <span className="text-sm text-pp-fg">{cr.accountName}</span>
                          <span className="ms-2 text-xs text-pp-fg-muted font-mono">
                            <bdi dir="ltr">{cr.accountNumber}</bdi>
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">
                          {displayMoney(0, currency, { symbol: true, locale: moneyLocale })}
                        </td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-muted">
                          {displayMoney(cr.amount, currency, { symbol: true, locale: moneyLocale })}
                        </td>
                        {renderVariance(0, cr.amount, true)}
                      </tr>
                    ))
                  }
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-pp-success bg-pp-success-soft">
                    <td className="px-4 py-3 text-sm font-semibold text-pp-success">
                      {t('summary.totalIncome')}
                    </td>
                    <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-success">
                      {displayMoney(data.totalIncome, currency, { symbol: true, locale: moneyLocale })}
                    </td>
                    {hasComparison && (
                      <>
                        <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg-muted">
                          {displayMoney(data.comparison!.totalIncome, currency, { symbol: true, locale: moneyLocale })}
                        </td>
                        {renderVariance(data.totalIncome, data.comparison!.totalIncome, true)}
                      </>
                    )}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Expenses Section */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border bg-pp-danger-soft rounded-t-lg">
              <h2 className="text-sm font-semibold text-pp-danger">{t('sections.expenses')}</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <caption className="sr-only">{t('sections.expenseAccounts')}</caption>
                <thead className="bg-pp-surface-2">
                  <tr>
                    <th scope="col" className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">
                      {t('columns.account')}
                    </th>
                    {hasComparison ? (
                      <>
                        <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">
                          {t('columns.current')}
                        </th>
                        <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">
                          {t('columns.comparison')}
                        </th>
                        <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">
                          {t('columns.variance')}
                        </th>
                        <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">
                          {t('columns.percent')}
                        </th>
                      </>
                    ) : (
                      <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">
                        {t('columns.amount')}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {data.expenses.length === 0 ? (
                    <tr>
                      <td colSpan={colSpanAll} className="px-4 py-4 text-center text-sm text-pp-fg-muted">
                        {t('messages.noExpenseTransactions')}
                      </td>
                    </tr>
                  ) : (
                    data.expenses.map((row, idx) => {
                      const compAmount = hasComparison
                        ? getComparisonAmount(data.comparison!.expenses, row.accountName, row.accountNumber)
                        : 0
                      return (
                        <tr key={idx} className="border-t border-pp-border">
                          <td className="px-4 py-2.5">
                            <span className="text-sm text-pp-fg">{row.accountName}</span>
                            <span className="ms-2 text-xs text-pp-fg-muted font-mono">
                              <bdi dir="ltr">{row.accountNumber}</bdi>
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">
                            {displayMoney(row.amount, currency, { symbol: true, locale: moneyLocale })}
                          </td>
                          {hasComparison && (
                            <>
                              <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-muted">
                                {displayMoney(compAmount, currency, { symbol: true, locale: moneyLocale })}
                              </td>
                              {/* Expenses: decrease is favorable, so favorableWhenPositive = false */}
                              {renderVariance(row.amount, compAmount, false)}
                            </>
                          )}
                        </tr>
                      )
                    })
                  )}
                  {/* Render accounts that exist only in comparison */}
                  {hasComparison && data.comparison!.expenses
                    .filter(cr => !data.expenses.some(r => r.accountName === cr.accountName || r.accountNumber === cr.accountNumber))
                    .map((cr, idx) => (
                      <tr key={`comp-exp-${idx}`} className="border-t border-pp-border">
                        <td className="px-4 py-2.5">
                          <span className="text-sm text-pp-fg">{cr.accountName}</span>
                          <span className="ms-2 text-xs text-pp-fg-muted font-mono">
                            <bdi dir="ltr">{cr.accountNumber}</bdi>
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">
                          {displayMoney(0, currency, { symbol: true, locale: moneyLocale })}
                        </td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-muted">
                          {displayMoney(cr.amount, currency, { symbol: true, locale: moneyLocale })}
                        </td>
                        {renderVariance(0, cr.amount, false)}
                      </tr>
                    ))
                  }
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-pp-danger bg-pp-danger-soft">
                    <td className="px-4 py-3 text-sm font-semibold text-pp-danger">
                      {t('summary.totalExpenses')}
                    </td>
                    <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-danger">
                      {displayMoney(data.totalExpenses, currency, { symbol: true, locale: moneyLocale })}
                    </td>
                    {hasComparison && (
                      <>
                        <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg-muted">
                          {displayMoney(data.comparison!.totalExpenses, currency, { symbol: true, locale: moneyLocale })}
                        </td>
                        {renderVariance(data.totalExpenses, data.comparison!.totalExpenses, false)}
                      </>
                    )}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Net Profit/Loss */}
          <div className={`rounded border p-4 ${
            data.netProfitLoss >= 0
              ? 'bg-pp-success-soft border-pp-success'
              : 'bg-pp-danger-soft border-pp-danger'
          }`}>
            <div className={`flex items-center ${hasComparison ? 'justify-between' : 'justify-between'}`}>
              <span className={`text-lg font-semibold ${
                data.netProfitLoss >= 0
                  ? 'text-pp-success'
                  : 'text-pp-danger'
              }`}>
                {data.netProfitLoss >= 0 ? t('summary.netProfit') : t('summary.netLoss')}
              </span>
              <div className="flex items-center gap-6">
                <span className={`text-lg font-bold font-mono tabular-nums ${
                  data.netProfitLoss >= 0
                    ? 'text-pp-success'
                    : 'text-pp-danger'
                }`}>
                  {displayMoney(Math.abs(data.netProfitLoss), currency, { symbol: true, locale: moneyLocale })}
                </span>
                {hasComparison && (
                  <>
                    <span className="text-sm text-pp-fg-muted font-mono tabular-nums">
                      {t('summary.vs', { amount: displayMoney(Math.abs(data.comparison!.netProfitLoss), currency, { symbol: true, locale: moneyLocale }) })}
                    </span>
                    {(() => {
                      const variance = reportVariance(data.netProfitLoss, data.comparison!.netProfitLoss, currency, formatting)
                      const colorClass = variance.direction === 0
                        ? 'text-pp-fg-muted'
                        : variance.direction > 0
                          ? 'text-pp-success'
                          : 'text-pp-danger'
                      return (
                        <span className={`text-sm font-mono tabular-nums font-semibold ${colorClass}`}>
                          <bdi dir="ltr">{variance.amount}</bdi>
                          {' '}
                          <bdi dir="ltr">({variance.percent})</bdi>
                        </span>
                      )
                    })()}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {!data && !loading && (
        <div className="bg-pp-surface rounded border border-pp-border p-12 text-center">
          <TrendingUp size={40} className="mx-auto mb-3 text-pp-fg-muted" />
          <p className="text-pp-fg-muted">
            {t('messages.emptyHint')}
          </p>
        </div>
      )}
    </div>
  )
}

export default function ProfitAndLossPage() {
  return (
    <CompanyScopeGuard>
      <ProfitAndLossPageInner />
    </CompanyScopeGuard>
  )
}

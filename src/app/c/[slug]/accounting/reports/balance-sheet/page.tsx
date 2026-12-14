'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { Home, ChevronRight, BarChart3, Loader2 } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { ReportExportButton } from '@/components/reports/ReportExportButton'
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
  assets: AccountRow[]
  liabilities: AccountRow[]
  equity: AccountRow[]
  totalAssets: number
  totalLiabilities: number
  totalEquity: number
  netProfit: number
}

interface BalanceSheetData {
  assets: AccountRow[]
  liabilities: AccountRow[]
  equity: AccountRow[]
  totalAssets: number
  totalLiabilities: number
  totalEquity: number
  netProfit: number
  totalLiabilitiesAndEquity: number
  comparison?: ComparisonData
}

function getComparisonAmount(rows: AccountRow[], accountName: string, accountNumber: string): number {
  const match = rows.find(
    r => r.accountName === accountName || r.accountNumber === accountNumber
  )
  return match?.amount ?? 0
}

function BalanceSheetPageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('reports.balanceSheet')
  const tc = useTranslations('reports.common')
  const ts = useTranslations('reports.shell')
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()
  const formatting = useFormatting()
  const [asOfDate, setAsOfDate] = useState('')
  const [costCenterId, setCostCenterId] = useState('')
  const [costCentersList, setCostCentersList] = useState<{ id: string; name: string }[]>([])
  const [compareAsOfDate, setCompareAsOfDate] = useState('')
  const [data, setData] = useState<BalanceSheetData | null>(null)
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
    if (!asOfDate) {
      toast.error(tc('messages.selectAsOfDate'))
      return
    }
    setLoading(true)
    try {
      const params = new URLSearchParams({ asOfDate })
      if (costCenterId) params.set('costCenterId', costCenterId)
      if (compareAsOfDate) params.set('compareAsOfDate', compareAsOfDate)
      const res = await fetch(`/api/accounting/reports/balance-sheet?${params}`)
      if (res.ok) {
        const result = await res.json()
        // Map API field 'balance' → client field 'amount'
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const mapRows = (rows: any[]) => (rows || []).map((r: any) => ({
          accountNumber: r.accountNumber,
          accountName: r.accountName,
          accountId: r.accountId,
          amount: r.balance ?? r.amount ?? 0,
        }))
        const totalLiabPlusEquity = (result.totalLiabilities || 0) + (result.totalEquity || 0) + (result.netProfit || 0)
        setData({
          assets: mapRows(result.assets),
          liabilities: mapRows(result.liabilities),
          equity: mapRows(result.equity),
          totalAssets: result.totalAssets || 0,
          totalLiabilities: result.totalLiabilities || 0,
          totalEquity: result.totalEquity || 0,
          netProfit: result.netProfit || 0,
          totalLiabilitiesAndEquity: Math.round(totalLiabPlusEquity * 100) / 100,
          comparison: result.comparison ? {
            assets: mapRows(result.comparison.assets),
            liabilities: mapRows(result.comparison.liabilities),
            equity: mapRows(result.comparison.equity),
            totalAssets: result.comparison.totalAssets || 0,
            totalLiabilities: result.comparison.totalLiabilities || 0,
            totalEquity: result.comparison.totalEquity || 0,
            netProfit: result.comparison.netProfit || 0,
          } : undefined,
        })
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

  const inputClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring focus:border-pp-primary'

  const colSpanAll = hasComparison ? 4 : 2

  function renderChange(current: number, comparison: number) {
    const change = reportVariance(current, comparison, currency, formatting)
    const colorClass = change.direction === 0
      ? 'text-pp-fg-muted'
      : change.direction > 0
        ? 'text-pp-success'
        : 'text-pp-danger'

    return (
      <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums ${colorClass}`}>
        <bdi dir="ltr">{change.amount}</bdi>
        {' '}
        <bdi dir="ltr" className="text-xs">({change.percent})</bdi>
      </td>
    )
  }

  function renderSection(
    title: string,
    rows: AccountRow[],
    total: number,
    comparisonRows: AccountRow[] | undefined,
    comparisonTotal: number | undefined,
    colorClass: string,
    bgClass: string,
    borderClass: string
  ) {
    return (
      <div className="bg-pp-surface rounded border border-pp-border">
        <div className={`px-4 py-3 border-b border-pp-border ${bgClass} rounded-t-lg`}>
          <h2 className={`text-sm font-semibold ${colorClass}`}>{title}</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <caption className="sr-only">{title}</caption>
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
                      {t('columns.change')}
                    </th>
                  </>
                ) : (
                  <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">
                    {t('columns.balance')}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={colSpanAll} className="px-4 py-4 text-center text-sm text-pp-fg-muted">
                    {t('messages.noAccountsWithBalances')}
                  </td>
                </tr>
              ) : (
                rows.map((row, idx) => {
                  const compAmount = hasComparison && comparisonRows
                    ? getComparisonAmount(comparisonRows, row.accountName, row.accountNumber)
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
                          {renderChange(row.amount, compAmount)}
                        </>
                      )}
                    </tr>
                  )
                })
              )}
              {/* Render accounts that exist only in comparison */}
              {hasComparison && comparisonRows && comparisonRows
                .filter(cr => !rows.some(r => r.accountName === cr.accountName || r.accountNumber === cr.accountNumber))
                .map((cr, idx) => (
                  <tr key={`comp-${idx}`} className="border-t border-pp-border">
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
                    {renderChange(0, cr.amount)}
                  </tr>
                ))
              }
            </tbody>
            <tfoot>
              <tr className={`border-t-2 ${borderClass}`}>
                <td className={`px-4 py-3 text-sm font-semibold ${colorClass}`}>
                  {t('summary.totalSection', { section: title })}
                </td>
                <td className={`px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums ${colorClass}`}>
                  {displayMoney(total, currency, { symbol: true, locale: moneyLocale })}
                </td>
                {hasComparison && comparisonTotal !== undefined && (
                  <>
                    <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg-muted">
                      {displayMoney(comparisonTotal, currency, { symbol: true, locale: moneyLocale })}
                    </td>
                    {renderChange(total, comparisonTotal)}
                  </>
                )}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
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
        {data && <ReportExportButton
          data={[
            ...data.assets.map(r => ({ section: t('sections.assets'), accountNumber: r.accountNumber, accountName: r.accountName, amount: r.amount })),
            { section: '', accountNumber: '', accountName: t('summary.totalAssets'), amount: data.totalAssets },
            ...data.liabilities.map(r => ({ section: t('sections.liabilities'), accountNumber: r.accountNumber, accountName: r.accountName, amount: r.amount })),
            { section: '', accountNumber: '', accountName: t('summary.totalLiabilities'), amount: data.totalLiabilities },
            ...data.equity.map(r => ({ section: t('sections.equity'), accountNumber: r.accountNumber, accountName: r.accountName, amount: r.amount })),
            { section: t('sections.equity'), accountNumber: '', accountName: t('summary.netProfitCurrentPeriod'), amount: data.netProfit },
            { section: '', accountNumber: '', accountName: t('summary.totalEquity'), amount: data.totalEquity + data.netProfit },
          ]}
          columns={[
            { key: 'section', header: t('columns.section'), width: 12 },
            { key: 'accountNumber', header: t('columns.accountNumber'), width: 15 },
            { key: 'accountName', header: t('columns.account'), width: 30 },
            { key: 'amount', header: t('columns.balance'), format: 'currency' as const, width: 15 },
          ]}
          reportName="Balance Sheet"
        />}
      </div>

      {/* Filter Bar */}
      <div className="bg-pp-surface rounded border border-pp-border p-4">
        <div className="flex items-end gap-4 flex-wrap">
          <div className="flex-1 min-w-[180px] max-w-xs">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {tc('filters.asOfDate')}
            </label>
            <input
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className={inputClass}
            />
          </div>
          <div className="flex-1 min-w-[180px] max-w-xs">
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
          <div className="flex-1 min-w-[180px] max-w-xs">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('filters.compareAsOfDate')}
            </label>
            <input
              type="date"
              value={compareAsOfDate}
              onChange={(e) => setCompareAsOfDate(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>
      </div>

      {/* Report Content */}
      {data && (
        <div className="space-y-4">
          {/* Assets */}
          {renderSection(
            t('sections.assets'),
            data.assets,
            data.totalAssets,
            data.comparison?.assets,
            data.comparison?.totalAssets,
            'text-pp-info',
            'bg-pp-info-soft',
            'border-pp-primary'
          )}

          {/* Liabilities */}
          {renderSection(
            t('sections.liabilities'),
            data.liabilities,
            data.totalLiabilities,
            data.comparison?.liabilities,
            data.comparison?.totalLiabilities,
            'text-pp-danger',
            'bg-pp-danger-soft',
            'border-pp-danger'
          )}

          {/* Equity */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border bg-pp-accent-soft rounded-t-lg">
              <h2 className="text-sm font-semibold text-pp-accent-soft-fg">{t('sections.equity')}</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <caption className="sr-only">{t('sections.equity')}</caption>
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
                          {t('columns.change')}
                        </th>
                      </>
                    ) : (
                      <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">
                        {t('columns.balance')}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {data.equity.length === 0 && data.netProfit === 0 ? (
                    <tr>
                      <td colSpan={colSpanAll} className="px-4 py-4 text-center text-sm text-pp-fg-muted">
                        {t('messages.noEquityAccounts')}
                      </td>
                    </tr>
                  ) : (
                    <>
                      {data.equity.map((row, idx) => {
                        const compAmount = hasComparison && data.comparison
                          ? getComparisonAmount(data.comparison.equity, row.accountName, row.accountNumber)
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
                                {renderChange(row.amount, compAmount)}
                              </>
                            )}
                          </tr>
                        )
                      })}
                      {/* Comparison-only equity accounts */}
                      {hasComparison && data.comparison && data.comparison.equity
                        .filter(cr => !data.equity.some(r => r.accountName === cr.accountName || r.accountNumber === cr.accountNumber))
                        .map((cr, idx) => (
                          <tr key={`comp-eq-${idx}`} className="border-t border-pp-border">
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
                            {renderChange(0, cr.amount)}
                          </tr>
                        ))
                      }
                      {/* Net Profit line within equity */}
                      <tr className="border-t border-pp-border bg-pp-surface-2">
                        <td className="px-4 py-2.5">
                          <span className={`text-sm font-medium ${
                            data.netProfit >= 0
                              ? 'text-pp-success'
                              : 'text-pp-danger'
                          }`}>
                            {t('summary.netProfitCurrentPeriod')}
                          </span>
                        </td>
                        <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-medium ${
                          data.netProfit >= 0
                            ? 'text-pp-success'
                            : 'text-pp-danger'
                        }`}>
                          {displayMoney(data.netProfit, currency, { symbol: true, locale: moneyLocale })}
                        </td>
                        {hasComparison && data.comparison && (
                          <>
                            <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-muted">
                              {displayMoney(data.comparison.netProfit, currency, { symbol: true, locale: moneyLocale })}
                            </td>
                            {renderChange(data.netProfit, data.comparison.netProfit)}
                          </>
                        )}
                      </tr>
                    </>
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-pp-accent">
                    <td className="px-4 py-3 text-sm font-semibold text-pp-accent-soft-fg">
                      {t('summary.totalEquity')}
                    </td>
                    <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-accent-soft-fg">
                      {displayMoney(data.totalEquity + data.netProfit, currency, { symbol: true, locale: moneyLocale })}
                    </td>
                    {hasComparison && data.comparison && (
                      <>
                        <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg-muted">
                          {displayMoney(data.comparison.totalEquity + data.comparison.netProfit, currency, { symbol: true, locale: moneyLocale })}
                        </td>
                        {renderChange(
                          data.totalEquity + data.netProfit,
                          data.comparison.totalEquity + data.comparison.netProfit
                        )}
                      </>
                    )}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Summary */}
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="space-y-2">
              <div className="flex justify-between items-center text-sm">
                <span className="font-medium text-pp-fg-soft">{t('summary.totalAssets')}</span>
                <div className="flex items-center gap-4">
                  <span className="font-mono tabular-nums font-semibold text-pp-fg">
                    {displayMoney(data.totalAssets, currency, { symbol: true, locale: moneyLocale })}
                  </span>
                  {hasComparison && data.comparison && (
                    <span className="text-xs text-pp-fg-muted font-mono tabular-nums">
                      {t('summary.vs', { amount: displayMoney(data.comparison.totalAssets, currency, { symbol: true, locale: moneyLocale }) })}
                    </span>
                  )}
                </div>
              </div>
              <div className="border-t border-pp-border" />
              <div className="flex justify-between items-center text-sm">
                <span className="font-medium text-pp-fg-soft">{t('summary.totalLiabilities')}</span>
                <div className="flex items-center gap-4">
                  <span className="font-mono tabular-nums text-pp-fg">
                    {displayMoney(data.totalLiabilities, currency, { symbol: true, locale: moneyLocale })}
                  </span>
                  {hasComparison && data.comparison && (
                    <span className="text-xs text-pp-fg-muted font-mono tabular-nums">
                      {t('summary.vs', { amount: displayMoney(data.comparison.totalLiabilities, currency, { symbol: true, locale: moneyLocale }) })}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex justify-between items-center text-sm">
                <span className="font-medium text-pp-fg-soft">{t('summary.totalEquity')}</span>
                <div className="flex items-center gap-4">
                  <span className="font-mono tabular-nums text-pp-fg">
                    {displayMoney(data.totalEquity + data.netProfit, currency, { symbol: true, locale: moneyLocale })}
                  </span>
                  {hasComparison && data.comparison && (
                    <span className="text-xs text-pp-fg-muted font-mono tabular-nums">
                      {t('summary.vs', { amount: displayMoney(data.comparison.totalEquity + data.comparison.netProfit, currency, { symbol: true, locale: moneyLocale }) })}
                    </span>
                  )}
                </div>
              </div>
              <div className="border-t-2 border-pp-border pt-2">
                <div className="flex justify-between items-center text-sm">
                  <span className="font-semibold text-pp-fg">
                    {t('summary.totalLiabilitiesAndEquity')}
                  </span>
                  <div className="flex items-center gap-4">
                    <span className="font-mono tabular-nums font-bold text-pp-fg">
                      {displayMoney(data.totalLiabilitiesAndEquity, currency, { symbol: true, locale: moneyLocale })}
                    </span>
                    {hasComparison && data.comparison && (
                      <span className="text-xs text-pp-fg-muted font-mono tabular-nums">
                        {t('summary.vs', { amount: displayMoney(data.comparison.totalLiabilities + data.comparison.totalEquity + data.comparison.netProfit, currency, { symbol: true, locale: moneyLocale }) })}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              {Math.abs(data.totalAssets - data.totalLiabilitiesAndEquity) > 0.01 && (
                <div className="mt-2 p-2 bg-pp-danger-soft rounded text-sm text-pp-danger">
                  {t('messages.balanceWarning', {
                    amount: displayMoney(Math.abs(data.totalAssets - data.totalLiabilitiesAndEquity), currency, { symbol: true, locale: moneyLocale }),
                  })}
                </div>
              )}
            </div>
          </div>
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

export default function BalanceSheetPage() {
  return (
    <CompanyScopeGuard>
      <BalanceSheetPageInner />
    </CompanyScopeGuard>
  )
}

'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useParams } from 'next/navigation'
import { DollarSign, Loader2 } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { toast } from '@/components/ui/toast'
import { ReportExportButton } from '@/components/reports/ReportExportButton'
import { useTranslations } from 'next-intl'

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

// The API sends the line labels of the statement in English. The label that
// is shown is translated; the raw label stays the value the report was built
// from, and a label the API invents on the fly is shown as it came.
const LINE_LABEL_KEYS: Record<string, string> = {
  'Cash from Sales': 'labels.cashFromSales',
  'Cash paid for Purchases': 'labels.cashPaidForPurchases',
  'Cash Payments': 'labels.cashPayments',
  'Cash Refunds': 'labels.cashRefunds',
  'Journal Entries': 'labels.journalEntries',
  'Proceeds from Asset Sales': 'labels.proceedsFromAssetSales',
  'Purchase of Fixed Assets': 'labels.purchaseOfFixedAssets',
  'Capital / Equity Inflows': 'labels.capitalEquityInflows',
  'Capital / Equity Withdrawals': 'labels.capitalEquityWithdrawals',
}

function formatAmount(amount: number, currency: string): string {
  if (amount < 0) {
    return `(${formatCurrency(Math.abs(amount), currency)})`
  }
  return formatCurrency(amount, currency)
}

function CashFlowPageInner() {
  const t = useTranslations('reports.cashFlow')
  const tc = useTranslations('reports.common')
  const ts = useTranslations('reports.shell')
  const { currency } = useCurrency()
  const params = useParams()
  const _slug = params.slug as string

  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<CashFlowData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) {
      toast.error(tc('messages.selectBothFromAndToDates'))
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
        toast.error(err.error || t('messages.failedToGenerate'))
      }
    } catch {
      toast.error(t('messages.errorGenerating'))
    } finally {
      setLoading(false)
    }
  }

  const inputClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'

  function lineLabel(label: string): string {
    const key = LINE_LABEL_KEYS[label]
    return key ? t(key as Parameters<typeof t>[0]) : label
  }

  return (
    <ListPageLayout
      module={ts('breadcrumb.accounting')}
      moduleHref="/accounting"
      title={t('title')}
    >
      <div className="p-4 space-y-4 max-w-5xl mx-auto overflow-y-auto" style={{ maxHeight: 'calc(100dvh - 10rem)' }}>
        {/* Export Button */}
        {data && (
          <div className="flex justify-end">
            <ReportExportButton
              data={[
                ...data.operating.items.map(i => ({ section: t('sections.operating'), label: lineLabel(i.label), amount: i.amount })),
                { section: '', label: t('sections.operatingTotal'), amount: data.operating.total },
                ...data.investing.items.map(i => ({ section: t('sections.investing'), label: lineLabel(i.label), amount: i.amount })),
                { section: '', label: t('sections.investingTotal'), amount: data.investing.total },
                ...data.financing.items.map(i => ({ section: t('sections.financing'), label: lineLabel(i.label), amount: i.amount })),
                { section: '', label: t('sections.financingTotal'), amount: data.financing.total },
                { section: '', label: t('summary.netCashFlow'), amount: data.netCashFlow },
                { section: '', label: t('summary.openingCashBalance'), amount: data.openingBalance },
                { section: '', label: t('summary.closingCashBalance'), amount: data.closingBalance },
              ]}
              columns={[
                { key: 'section', header: t('columns.section'), width: 15 },
                { key: 'label', header: t('columns.description'), width: 30 },
                { key: 'amount', header: t('columns.amount'), format: 'currency' as const, width: 15 },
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
            <button
              onClick={handleGenerate}
              disabled={loading}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {loading ? <Loader2 size={14} className="animate-spin" /> : <DollarSign size={14} />}
              {tc('filters.generate')}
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
                  {t('sections.operating')}
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <caption className="sr-only">{t('sections.operatingCaption')}</caption>
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th scope="col" className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">
                        {t('columns.description')}
                      </th>
                      <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft w-48">
                        {t('columns.amount')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.operating.items.length === 0 ? (
                      <tr>
                        <td colSpan={2} className="px-4 py-4 text-center text-sm text-pp-fg-muted">
                          {t('messages.noOperatingItems')}
                        </td>
                      </tr>
                    ) : (
                      data.operating.items.map((item, idx) => (
                        <tr key={idx} className="border-t border-pp-border">
                          <td className="px-4 py-2.5 text-sm text-pp-fg">
                            {lineLabel(item.label)}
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
                        {t('sections.operatingTotal')}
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
                  {t('sections.investing')}
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <caption className="sr-only">{t('sections.investingCaption')}</caption>
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th scope="col" className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">
                        {t('columns.description')}
                      </th>
                      <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft w-48">
                        {t('columns.amount')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.investing.items.length === 0 ? (
                      <tr>
                        <td colSpan={2} className="px-4 py-4 text-center text-sm text-pp-fg-muted">
                          {t('messages.noInvestingItems')}
                        </td>
                      </tr>
                    ) : (
                      data.investing.items.map((item, idx) => (
                        <tr key={idx} className="border-t border-pp-border">
                          <td className="px-4 py-2.5 text-sm text-pp-fg">
                            {lineLabel(item.label)}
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
                        {t('sections.investingTotal')}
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
                  {t('sections.financing')}
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <caption className="sr-only">{t('sections.financingCaption')}</caption>
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th scope="col" className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">
                        {t('columns.description')}
                      </th>
                      <th scope="col" className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft w-48">
                        {t('columns.amount')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.financing.items.length === 0 ? (
                      <tr>
                        <td colSpan={2} className="px-4 py-4 text-center text-sm text-pp-fg-muted">
                          {t('messages.noFinancingItems')}
                        </td>
                      </tr>
                    ) : (
                      data.financing.items.map((item, idx) => (
                        <tr key={idx} className="border-t border-pp-border">
                          <td className="px-4 py-2.5 text-sm text-pp-fg">
                            {lineLabel(item.label)}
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
                        {t('sections.financingTotal')}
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
                  {t('summary.netCashFlowTotal')}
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
                  <caption className="sr-only">{t('summary.cashBalanceSummary')}</caption>
                  <tbody>
                    <tr className="border-b border-pp-border">
                      <td className="px-4 py-3 text-sm text-pp-fg-soft">
                        {t('summary.openingCashBalance')}
                      </td>
                      <td className="px-4 py-3 text-sm text-end font-mono tabular-nums text-pp-fg w-48">
                        {formatCurrency(data.openingBalance, currency)}
                      </td>
                    </tr>
                    <tr className="border-b border-pp-border">
                      <td className="px-4 py-3 text-sm text-pp-fg-soft">
                        {t('summary.netCashFlow')}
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
                        {t('summary.closingCashBalance')}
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
              {t('messages.emptyHint')}
            </p>
          </div>
        )}
      </div>
    </ListPageLayout>
  )
}

export default function CashFlowPage() {
  return (
    <CompanyScopeGuard>
      <CashFlowPageInner />
    </CompanyScopeGuard>
  )
}
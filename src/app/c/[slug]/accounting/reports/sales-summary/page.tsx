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

export default function SalesSummaryPage() {
  const { currency } = useCurrency()
  const t = useTranslations('reports.salesSummary')
  const tc = useTranslations('reports.common')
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
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate, groupBy })
      if (branchId) params.set('branchId', branchId)
      const res = await fetch(`/api/reports/sales-summary?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  /**
   * The name of a payment method in the report.
   *
   * Station 3.4: the group of a sale that is paid with several tenders is the
   * method of its payment rows, so the group carries the raw code of the
   * method (knet, gift_card). The report shows the name of the method, and a
   * method the report does not know keeps its raw code.
   *
   * Station 3.4 (decision D4): the report has a row of its own for the money
   * that was not collected: the part of the sales that is on the account of
   * the customer and the part of the returns that took the receivable down.
   *
   * The names live in the shared messages of the reports, in English and in
   * Arabic, so the report shows the name of the method in the language of the
   * screen.
   */
  const PAYMENT_METHOD_LABELS: Record<string, string> = {
    cash: tc('paymentMethods.cash'),
    card: tc('paymentMethods.card'),
    bank_transfer: tc('paymentMethods.bankTransfer'),
    credit: tc('paymentMethods.credit'),
    gift_card: tc('paymentMethods.giftCard'),
    mobile_payment: tc('paymentMethods.mobilePayment'),
    knet: tc('paymentMethods.knet'),
    online: tc('paymentMethods.online'),
    on_account: tc('paymentMethods.onAccount'),
  }

  // The name of the group: the name of the payment method in the language of
  // the screen, and the raw group when the report does not know it.
  const groupLabel = (group: string): string => {
    const label = PAYMENT_METHOD_LABELS[group]
    if (label) return label
    // The customer of the sale and the salesperson of the sale are names of
    // the company: the report shows them as they are.
    if (group === 'Walk-in') return t('messages.walkIn')
    if (group === 'Unknown') return t('messages.unknown')
    return group
  }

  // The name of the column of the group: the report names the grouping it
  // made in English, and the screen shows that name in its own language.
  const groupColumnLabel = (): string => {
    const labels: Record<string, string> = {
      Date: tc('columns.date'),
      Week: t('filters.groupByOptions.week'),
      Month: t('filters.groupByOptions.month'),
      Customer: t('filters.groupByOptions.customer'),
      Salesperson: t('filters.groupByOptions.salesperson'),
      'Payment Method': t('filters.groupByOptions.paymentMethod'),
    }
    if (!data) return tc('columns.date')
    return labels[data.groupLabel] ?? data.groupLabel
  }

  const exportColumns: ExportColumn[] = [
    { key: 'group', header: t('columns.period'), width: 20 },
    { key: 'totalSales', header: t('columns.totalSales'), format: 'currency', width: 15 },
    { key: 'totalReturns', header: t('columns.returns'), format: 'currency', width: 15 },
    { key: 'netSales', header: t('columns.netSales'), format: 'currency', width: 15 },
    { key: 'orderCount', header: t('columns.orders'), format: 'number', width: 10 },
  ]

  return (
    <ReportPageLayout
      title={t('title')}
      filterBar={
        <div className="flex items-end gap-4 flex-wrap">
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.fromDate')}</label>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={inputClass} />
          </div>
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.toDate')}</label>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={inputClass} />
          </div>
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.groupBy')}</label>
            <select value={groupBy} onChange={(e) => setGroupBy(e.target.value)} className={inputClass}>
              <option value="day">{t('filters.groupByOptions.day')}</option>
              <option value="week">{t('filters.groupByOptions.week')}</option>
              <option value="month">{t('filters.groupByOptions.month')}</option>
              <option value="customer">{t('filters.groupByOptions.customer')}</option>
              <option value="salesperson">{t('filters.groupByOptions.salesperson')}</option>
              <option value="payment_method">{t('filters.groupByOptions.paymentMethod')}</option>
            </select>
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <TrendingUp size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data}
      emptyIcon={<TrendingUp size={40} />}
      emptyMessage={t('messages.empty')}
      // The group of a row is a name of the company or a code of the report:
      // the export row shows the same name the table shows.
      exportData={data?.data.map((row) => ({ ...row, group: groupLabel(row.group) }))}
      exportColumns={exportColumns}
      exportName="Sales Summary"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.totalSales')} value={formatCurrency(data.summary.totalSales, currency)} color="blue" />
        <SummaryCard label={t('summary.returns')} value={formatCurrency(data.summary.totalReturns, currency)} color="red" />
        <SummaryCard label={t('summary.netSales')} value={formatCurrency(data.summary.netSales, currency)} color="green" />
        <SummaryCard label={t('summary.avgOrderValue')} value={formatCurrency(data.summary.avgOrderValue, currency)} color="purple" />
      </> : undefined}
      chart={data && data.data.length > 0 ? (
        <BarChart
          labels={data.data.map((d) => d.group)}
          datasets={[{ label: t('columns.netSales'), data: data.data.map((d) => d.netSales) }]}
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
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{groupColumnLabel()}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.sales')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.returns')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.netSales')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.orders')}</th>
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

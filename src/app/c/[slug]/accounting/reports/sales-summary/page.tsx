'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useFormatting } from '@/hooks/useFormatting'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { intlLocaleOf } from '@/i18n/config'
import { TrendingUp, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money'
import BarChart from '@/components/workspace/charts/BarChart'
import { ReportDateField } from './ReportDateField'

interface SalesSummaryData {
  summary: {
    splitIssued?:string
    splitUnissued?:string
    splitUnissuedCount?:number
    splitReceivable?:string
    splitRefunded?:string
    splitAddedTips?:string
    splitLoyalty?:string
    totalSales: number
    totalReturns: number
    netSales: number
    serviceGross: number
    serviceReversed: number
    serviceNet: number
    avgOrderValue: number
    orderCount: number
    returnCount: number
  }
  groupLabel: string
  data: { group: string; totalSales: number; totalReturns: number; netSales: number; serviceGross: number; serviceReversed: number; serviceNet: number; orderCount: number }[]
}

// A request of the report, with the tenant and the branch it was made for (T11).
interface ReportRequest {
  scope: string
}

// The report on the screen, with the tenant and the branch it was read for (T11).
interface ScopedReport {
  scope: string
  data: SalesSummaryData
}

export default function SalesSummaryPage() {
  const formatting = useFormatting()
  const formatMoney = (amount: number) => formatting.formatMoney(amount, { symbol: true })
  const { locale, referenceTime, timeZone } = formatting.context
  // The currency of the report's amounts; the formatting layer falls back to
  // the default currency the report API uses when the tenant has none.
  const reportCurrency = formatting.context.currency ?? DEFAULT_CURRENCY_CODE
  const dateLocale = new Intl.Locale(intlLocaleOf(locale), { calendar: 'gregory' }).toString()
  const businessDay = formatting.formatDayNumber(referenceTime)
  const today = businessDay === null ? undefined : new Date(businessDay * 86_400_000).toISOString().slice(0, 10)
  const split=useTranslations('pos.billSplit')
  const t = useTranslations('reports.salesSummary')
  const tc = useTranslations('reports.common')
  // The branch the reports are read of (station 1.8): the choice of the
  // header, remembered for the user.
  const company = useCompanyOptional()
  const tenantId = company?.tenantId ?? null
  const { branchId } = useSelectedBranch(tenantId)
  // T11: the identity of a report and of the request that reads it: the
  // tenant and the branch of the header.
  const scope = JSON.stringify([tenantId, branchId])
  const [fromDate, setFromDate] = useState<string | null>(today ?? null)
  const [toDate, setToDate] = useState<string | null>(today ?? null)
  // A field that holds a text which is not a day of the tenant stops the
  // report: the old day is never sent while the text is there (2.7-gap
  // review round 1).
  const [fromInvalid, setFromInvalid] = useState(false)
  const [toInvalid, setToInvalid] = useState(false)
  const [groupBy, setGroupBy] = useState<string>('day')
  const [scopedReport, setScopedReport] = useState<ScopedReport | null>(null)
  const [pendingRequest, setPendingRequest] = useState<ReportRequest | null>(null)
  // The request the screen waits for. A request that is not this one any
  // more (the request of a retired tenant or branch, the first A of A → B → A
  // too) changes nothing when it settles.
  const activeRequestRef = useRef<ReportRequest | null>(null)
  // T11: the tenant in which the user has generated the report. That intent
  // lasts while the tenant is the same, whatever became of the report and of
  // its request, so a change of branch makes the report again after a failed
  // one too.
  const generatedTenantRef = useRef<string | null>(null)
  // T11 (station 1.8, K1): only the tenant and the branch of the header have
  // a report and a request on the screen. A change of either takes them off
  // on that very render: the numbers, the chart, the table and the exports of
  // the old one are never shown under the new one.
  const data = scopedReport?.scope === scope ? scopedReport.data : null
  const loading = pendingRequest?.scope === scope

  // T11: a change of the tenant or the branch retires the report and the
  // request of the old one. The report is made again for the branch of the
  // header as long as the user has generated one in this tenant, even while
  // that one is still being read or after it failed. A change of tenant ends
  // that intent: nothing is asked for under a tenant whose membership of the
  // user is not known on this page.
  const previousScopeRef = useRef({ scope, tenantId })
  useEffect(() => {
    const previous = previousScopeRef.current
    if (previous.scope === scope) return
    previousScopeRef.current = { scope, tenantId }
    const sameTenant = previous.tenantId === tenantId
    if (!sameTenant) generatedTenantRef.current = null
    const wasGenerated = sameTenant && generatedTenantRef.current !== null
    activeRequestRef.current = null
    setScopedReport(null)
    setPendingRequest(null)
    // A day that cannot be read stops the report: the numbers of the other
    // branch are taken off the screen instead of staying under this one.
    if (!wasGenerated || fromInvalid || toInvalid) return
    void handleGenerate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope])

  // T11: a request still being read when the page closes is retired with it,
  // and the intent to generate ends with the page, so neither one changes the
  // screen nor speaks after the page is gone.
  useEffect(() => () => {
    activeRequestRef.current = null
    generatedTenantRef.current = null
  }, [])

  async function handleGenerate() {
    if (fromInvalid || toInvalid) return
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    // T11: this request takes the place of the one before it. The identity is
    // read again after every wait, so only the request the screen waits for
    // now may change the screen or speak.
    const request = { scope }
    activeRequestRef.current = request
    setPendingRequest(request)
    generatedTenantRef.current = tenantId
    const isCurrent = () => activeRequestRef.current === request
    try {
      const params = new URLSearchParams({ fromDate, toDate, groupBy })
      if (branchId) params.set('branchId', branchId)
      const res = await fetch(`/api/reports/sales-summary?${params}`)
      if (!isCurrent()) return
      if (!res.ok) { toast.error(tc('messages.failedToGenerate')); return }
      const report: SalesSummaryData = await res.json()
      if (!isCurrent()) return
      setScopedReport({ scope, data: report })
    } catch { if (isCurrent()) toast.error(tc('messages.errorGenerating')) }
    finally { if (isCurrent()) setPendingRequest(null) }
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

  const displayGroupLabel = (group: string): string => {
    if (data?.groupLabel === 'Date') return formatting.formatCivilDate(group)
    if (data?.groupLabel === 'Month') return formatting.formatMonth(`${group}-01`, { includeYear: true })
    return groupLabel(group)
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
    { key: 'totalSales', header: t('columns.totalSales'), format: 'currency', currencyCode: reportCurrency, width: 15 },
    { key: 'totalReturns', header: t('columns.returns'), format: 'currency', currencyCode: reportCurrency, width: 15 },
    { key: 'netSales', header: t('columns.netSales'), format: 'currency', currencyCode: reportCurrency, width: 15 },
    { key: 'serviceGross', header: t('columns.serviceGross'), format: 'currency', currencyCode: reportCurrency, width: 15 },
    { key: 'serviceReversed', header: t('columns.serviceReversed'), format: 'currency', currencyCode: reportCurrency, width: 15 },
    { key: 'serviceNet', header: t('columns.serviceNet'), format: 'currency', currencyCode: reportCurrency, width: 15 },
    { key: 'orderCount', header: t('columns.orders'), format: 'number', width: 10 },
  ]

  return (
    <ReportPageLayout
      title={t('title')}
      filterBar={
        <form className="flex items-end gap-4 flex-wrap" onSubmit={(event) => {
          event.preventDefault()
          void handleGenerate()
        }}>
          <ReportDateField id="sales-summary-from" label={tc('filters.fromDate')} value={fromDate} onChange={setFromDate} onInvalid={setFromInvalid} today={today} locale={dateLocale} timeZone={timeZone} />
          <ReportDateField id="sales-summary-to" label={tc('filters.toDate')} value={toDate} onChange={setToDate} onInvalid={setToInvalid} today={today} locale={dateLocale} timeZone={timeZone} />
          <div className="flex-1 min-w-[150px]">
            <label htmlFor="sales-summary-group" className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.groupBy')}</label>
            <select id="sales-summary-group" value={groupBy} onChange={(e) => setGroupBy(e.target.value)} className={inputClass}>
              <option value="day">{t('filters.groupByOptions.day')}</option>
              <option value="week">{t('filters.groupByOptions.week')}</option>
              <option value="month">{t('filters.groupByOptions.month')}</option>
              <option value="customer">{t('filters.groupByOptions.customer')}</option>
              <option value="salesperson">{t('filters.groupByOptions.salesperson')}</option>
              <option value="payment_method">{t('filters.groupByOptions.paymentMethod')}</option>
            </select>
          </div>
          <button type="submit" disabled={loading || fromInvalid || toInvalid} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <TrendingUp size={14} />}
            {tc('filters.generate')}
          </button>
        </form>
      }
      loading={loading}
      hasData={!!data}
      emptyIcon={<TrendingUp size={40} />}
      emptyMessage={t('messages.empty')}
      // Exports preserve the report's date keys so they can be used in spreadsheets.
      exportData={data?.data.map((row) => ({ ...row, group: groupLabel(row.group) }))}
      exportColumns={exportColumns}
      exportName={t('title')}
      summaryCards={data ? <>
        <SummaryCard label={t('summary.totalSales')} value={formatMoney(data.summary.totalSales)} color="blue" />
        <SummaryCard label={t('summary.returns')} value={formatMoney(data.summary.totalReturns)} color="red" />
        <SummaryCard label={t('summary.netSales')} value={formatMoney(data.summary.netSales)} color="green" />
        <SummaryCard label={t('summary.serviceNet')} value={formatMoney(data.summary.serviceNet ?? 0)} color="blue" />
        <SummaryCard label={t('summary.avgOrderValue')} value={formatMoney(data.summary.avgOrderValue)} color="purple" />
      </> : undefined}
      chart={data && data.data.length > 0 ? (
        <BarChart
          labels={data.data.map((d) => displayGroupLabel(d.group))}
          datasets={[{ label: t('columns.netSales'), data: data.data.map((d) => d.netSales) }]}
          height={250}
          color="blue"
        />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          {data.summary.splitIssued!==undefined&&<dl data-testid="split-summary" className="grid grid-cols-2 gap-3 p-4 md:grid-cols-3">
            {([['issued',data.summary.splitIssued],['unissued',data.summary.splitUnissued],['balance',data.summary.splitReceivable],
              ['tip',data.summary.splitAddedTips],['reduction',data.summary.splitLoyalty],['refunds',data.summary.splitRefunded]] as const)
              .map(([label,value])=><div key={label}><dt>{split(label)} {label==='unissued'&&<bdi>({data.summary.splitUnissuedCount})</bdi>}</dt>
                <dd><bdi>{value}</bdi></dd></div>)}
          </dl>}
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{groupColumnLabel()}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.sales')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.returns')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.netSales')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.serviceGross')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.serviceReversed')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.serviceNet')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.orders')}</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row) => (
                  <tr key={row.group} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{displayGroupLabel(row.group)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatMoney(row.totalSales)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-danger">{formatMoney(row.totalReturns)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatMoney(row.netSales)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatMoney(row.serviceGross ?? 0)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-danger">{formatMoney(row.serviceReversed ?? 0)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatMoney(row.serviceNet ?? 0)}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{formatting.formatCount(row.orderCount)}</td>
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

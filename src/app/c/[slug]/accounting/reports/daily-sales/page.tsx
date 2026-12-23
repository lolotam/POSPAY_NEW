'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { CalendarDays, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import { useTranslations } from 'next-intl'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface DailyRow {
  date: string
  totalSales: number
  orderCount: number
  avgOrder: number
  serviceGross?: number
  serviceReversed?: number
  serviceNet?: number
  payments: Record<string, number>
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

export default function DailySalesPage() {
  const { currency } = useCurrency()
  const t = useTranslations('reports.dailySales')
  const tc = useTranslations('reports.common')
  // The branch the reports are read of (station 1.8): the choice of the
  // header, remembered for the user.
  const company = useCompanyOptional()
  const { branchId } = useSelectedBranch(company?.tenantId)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<DailyRow[] | null>(null)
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
      const params = new URLSearchParams({ fromDate, toDate })
      if (branchId) params.set('branchId', branchId)
      const res = await fetch(`/api/reports/daily-sales?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  // The name of the payment method, in the language of the screen. A method
  // the report does not know keeps its raw code.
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

  const methodLabel = (method: string): string => PAYMENT_METHOD_LABELS[method] ?? method

  const totalSales = data?.reduce((s, d) => s + d.totalSales, 0) || 0
  const totalOrders = data?.reduce((s, d) => s + d.orderCount, 0) || 0
  const totalServiceNet = data?.reduce((s, d) => s + (d.serviceNet ?? 0), 0) || 0

  // Collect all unique payment methods from data dynamically
  const paymentMethods = useMemo(() => {
    if (!data) return []
    const methods = new Set<string>()
    for (const row of data) {
      for (const method of Object.keys(row.payments)) {
        if (row.payments[method] > 0) methods.add(method)
      }
    }
    // Sort with known methods first, then alphabetical for any new ones
    // KNET is a method of its own (station 3.4, decision D1): it sorts
    // with the other money methods, not after them.
    const knownOrder = ['cash', 'card', 'knet', 'bank_transfer', 'credit', 'gift_card', 'online']
    return Array.from(methods).sort((a, b) => {
      const ai = knownOrder.indexOf(a)
      const bi = knownOrder.indexOf(b)
      if (ai !== -1 && bi !== -1) return ai - bi
      if (ai !== -1) return -1
      if (bi !== -1) return 1
      return a.localeCompare(b)
    })
  }, [data])

  // Build export columns dynamically. The money columns carry the currency
  // of the report so Excel writes the decimals of that currency.
  const exportColumns: ExportColumn[] = [
    { key: 'date', header: tc('columns.date'), width: 15 },
    { key: 'totalSales', header: t('columns.totalSales'), format: 'currency', currencyCode: currency, width: 15 },
    { key: 'orderCount', header: t('columns.orders'), format: 'number', width: 10 },
    { key: 'avgOrder', header: t('columns.avgOrder'), format: 'currency', currencyCode: currency, width: 15 },
    { key: 'serviceGross', header: t('columns.serviceGross'), format: 'currency', currencyCode: currency, width: 15 },
    { key: 'serviceReversed', header: t('columns.serviceReversed'), format: 'currency', currencyCode: currency, width: 15 },
    { key: 'serviceNet', header: t('columns.serviceNet'), format: 'currency', currencyCode: currency, width: 15 },
    ...paymentMethods.map((method) => ({
      key: method,
      header: methodLabel(method),
      format: 'currency' as const,
      currencyCode: currency,
      width: 15,
    })),
  ]

  // Flatten payments for export
  const exportData = data?.map((d) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const row: any = { ...d }
    for (const method of paymentMethods) {
      row[method] = d.payments[method] || 0
    }
    return row
  })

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
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <CalendarDays size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.length > 0}
      emptyIcon={<CalendarDays size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={exportData as any}
      exportColumns={exportColumns}
      exportName="Daily Sales"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.totalSales')} value={formatCurrency(totalSales, currency)} color="blue" />
        <SummaryCard label={t('summary.totalOrders')} value={totalOrders.toString()} color="green" />
        <SummaryCard label={t('summary.serviceNet')} value={formatCurrency(totalServiceNet, currency)} color="green" />
        <SummaryCard label={t('summary.avgDailySales')} value={formatCurrency(data.length > 0 ? totalSales / data.length : 0, currency)} color="purple" />
        <SummaryCard label={t('summary.days')} value={data.length.toString()} color="amber" />
      </> : undefined}
      chart={data && data.length > 0 && paymentMethods.length > 0 ? (
        <BarChart
          labels={data.map((d) => d.date.slice(5))}
          datasets={paymentMethods.map((method) => ({
            label: methodLabel(method),
            data: data.map((d) => d.payments[method] || 0),
          }))}
          height={250}
        />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{tc('columns.date')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.totalSales')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.orders')}</th>
                  {paymentMethods.map((method) => (
                    <th key={method} className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{methodLabel(method)}</th>
                  ))}
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.serviceGross')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.serviceReversed')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.serviceNet')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.avgOrder')}</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{row.date}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.totalSales, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.orderCount}</td>
                    {paymentMethods.map((method) => (
                      <td key={method} className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.payments[method] || 0, currency)}</td>
                    ))}
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatCurrency(row.serviceGross ?? 0, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-danger">{formatCurrency(row.serviceReversed ?? 0, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-fg">{formatCurrency(row.serviceNet ?? 0, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-muted">{formatCurrency(row.avgOrder, currency)}</td>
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

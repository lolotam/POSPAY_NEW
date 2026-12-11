'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { Receipt, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import LineChart from '@/components/workspace/charts/LineChart'

interface TaxReportData {
  data: {
    month: string
    salesTotal: number
    taxCollected: number
    purchaseTotal: number
    taxPaid: number
    netTax: number
  }[]
  totals: {
    totalTaxCollected: number
    totalTaxPaid: number
    netTaxLiability: number
  }
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

export default function TaxReportPage() {
  const t = useTranslations('reports.taxReport')
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  // The branch the reports are read of (station 1.8): the choice of the
  // header, remembered for the user.
  const company = useCompanyOptional()
  const { branchId } = useSelectedBranch(company?.tenantId)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<TaxReportData | null>(null)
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
      const res = await fetch(`/api/reports/tax-report?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'month', header: t('columns.month'), width: 12 },
    { key: 'salesTotal', header: t('columns.salesTotal'), format: 'currency', width: 15 },
    { key: 'taxCollected', header: t('columns.taxCollected'), format: 'currency', width: 15 },
    { key: 'purchaseTotal', header: t('columns.purchaseTotal'), format: 'currency', width: 15 },
    { key: 'taxPaid', header: t('columns.taxPaid'), format: 'currency', width: 15 },
    { key: 'netTax', header: t('columns.netTax'), format: 'currency', width: 15 },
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
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Receipt size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<Receipt size={40} />}
      emptyMessage={t('messages.empty')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Tax Report"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.taxCollected')} value={formatCurrency(data.totals.totalTaxCollected, currency)} color="green" />
        <SummaryCard label={t('summary.taxPaid')} value={formatCurrency(data.totals.totalTaxPaid, currency)} color="red" />
        <SummaryCard label={t('summary.netTaxLiability')} value={formatCurrency(data.totals.netTaxLiability, currency)} color={data.totals.netTaxLiability >= 0 ? 'amber' : 'green'} />
      </> : undefined}
      chart={data && data.data.length > 0 ? (
        <LineChart
          labels={data.data.map((d) => d.month)}
          datasets={[
            { label: t('columns.taxCollected'), data: data.data.map((d) => d.taxCollected) },
            { label: t('columns.taxPaid'), data: data.data.map((d) => d.taxPaid) },
          ]}
          height={250}
        />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.month')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.sales')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.taxCollected')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.purchases')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.taxPaid')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.netTax')}</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg"><bdi dir="ltr">{row.month}</bdi></td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.salesTotal, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-success">{formatCurrency(row.taxCollected, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(row.purchaseTotal, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-danger">{formatCurrency(row.taxPaid, currency)}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold ${row.netTax >= 0 ? 'text-pp-warning' : 'text-pp-success'}`}>{formatCurrency(row.netTax, currency)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-pp-border bg-pp-surface-2">
                  <td className="px-4 py-3 text-sm font-semibold text-pp-fg">{t('columns.total')}</td>
                  <td className="px-4 py-3" />
                  <td className="px-4 py-3 text-sm text-end font-mono tabular-nums font-bold text-pp-success">{formatCurrency(data.totals.totalTaxCollected, currency)}</td>
                  <td className="px-4 py-3" />
                  <td className="px-4 py-3 text-sm text-end font-mono tabular-nums font-bold text-pp-danger">{formatCurrency(data.totals.totalTaxPaid, currency)}</td>
                  <td className={`px-4 py-3 text-sm text-end font-mono tabular-nums font-bold ${data.totals.netTaxLiability >= 0 ? 'text-pp-warning' : 'text-pp-success'}`}>{formatCurrency(data.totals.netTaxLiability, currency)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </ReportPageLayout>
  )
}

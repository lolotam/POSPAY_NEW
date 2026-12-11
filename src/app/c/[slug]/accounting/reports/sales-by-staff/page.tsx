'use client'

import { useEffect, useRef, useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { Users, Loader2 } from 'lucide-react'
import { ReportPageLayout } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import { useTranslations } from 'next-intl'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface StaffRow {
  userId: string | null
  staffName: string | null
  lines: number
  quantity: number
  soldLines: number
  returnedLines: number
  soldQuantity: number
  returnedQuantity: number
  // Money is decimal text at the decimals of the currency.
  netSales: string
  returns: string
  netAfterReturns: string
}

export default function SalesByStaffPage() {
  const t = useTranslations('sales.salesByStaff')
  const { currency } = useCurrency()
  // The branch the reports are read of (station 1.8): the choice of the
  // header, remembered for the user.
  const company = useCompanyOptional()
  const { branchId } = useSelectedBranch(company?.tenantId)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<StaffRow[] | null>(null)
  const [loading, setLoading] = useState(false)

  // Station 1.8 (K1): the report on the screen belongs to the branch of the
  // header. When the branch changes, the report is generated again, so the
  // numbers never belong to another branch than the one in the header.
  const branchIdRef = useRef(branchId)
  // The number of the request that is on its way. The answer of a request
  // that is not the last one is dropped: the branch or the dates changed
  // while it was on its way, so its numbers belong to another report.
  const requestIdRef = useRef(0)
  // The report on the screen belongs to the filters of the header. When they
  // change, the numbers of the old report are dropped: the screen must never
  // show - nor export - the figures of another branch or another period.
  function dropCurrentReport() {
    // The answer of a request that is on its way belongs to the old filters,
    // so it is dropped.
    requestIdRef.current += 1
    setData(null)
    setLoading(false)
  }
  useEffect(() => {
    if (branchIdRef.current === branchId) return
    branchIdRef.current = branchId
    // The report of the previous branch is dropped: the figures of another
    // branch must never stay on the screen, nor in the export.
    dropCurrentReport()
    // The report is generated again, even when the first answer is still on
    // its way: the screen must never show the numbers of another branch than
    // the one in the header.
    if (!fromDate || !toDate) return
    void handleGenerate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId])

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(t('pickDates')); return }
    const requestId = ++requestIdRef.current
    // The report of the previous filters is dropped: the screen shows the
    // report of the filters in the header, never a mixture of two reports.
    setData(null)
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      if (branchId) params.set('branchId', branchId)
      const res = await fetch(`/api/reports/sales-by-staff?${params}`)
      // An answer of an older request is dropped: the branch or the dates
      // changed while it was on its way.
      if (requestId !== requestIdRef.current) return
      if (res.ok) {
        const body = await res.json()
        // The filters may have changed while the answer was read.
        if (requestId !== requestIdRef.current) return
        setData(body?.data ?? [])
      } else {
        toast.error(t('failed'))
      }
    } catch {
      if (requestId !== requestIdRef.current) return
      toast.error(t('failed'))
    } finally {
      if (requestId === requestIdRef.current) setLoading(false)
    }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'
  const top10 = (data ?? []).slice(0, 10)
  // The chart card draws its own "no data" box when every value it plots is
  // zero. The table below it has rows, so the chart is only drawn when it has
  // something to plot: the empty state of the report belongs to the report,
  // not to the card of the chart.
  const chartHasValues = top10.some((row) => Number(row.netAfterReturns) !== 0)

  const exportColumns: ExportColumn[] = [
    { key: 'staffName', header: t('staff'), width: 25 },
    { key: 'soldLines', header: t('soldLines'), format: 'number', width: 12 },
    { key: 'returnedLines', header: t('returnedLines'), format: 'number', width: 12 },
    { key: 'soldQuantity', header: t('soldQuantity'), format: 'number', width: 12 },
    { key: 'returnedQuantity', header: t('returnedQuantity'), format: 'number', width: 14 },
    { key: 'netSales', header: t('netSales'), format: 'currency', width: 17 },
    { key: 'returns', header: t('returns'), format: 'currency', width: 16 },
    { key: 'netAfterReturns', header: t('netAfterReturns'), format: 'currency', width: 16 },
  ]

  const staffLabel = (row: StaffRow) => row.staffName ?? t('notAssigned')

  return (
    <ReportPageLayout
      title={t('title')}
      filterBar={
        <div className="flex items-end gap-4 flex-wrap">
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('fromDate')}</label>
            <input type="date" value={fromDate} onChange={(e) => { dropCurrentReport(); setFromDate(e.target.value) }} className={inputClass} />
          </div>
          <div className="flex-1 min-w-[150px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('toDate')}</label>
            <input type="date" value={toDate} onChange={(e) => { dropCurrentReport(); setToDate(e.target.value) }} className={inputClass} />
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />}
            {t('generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.length > 0}
      emptyIcon={<Users size={40} />}
      emptyMessage={t('empty')}
      exportData={(data ?? []).map((row) => ({ ...row, staffName: staffLabel(row) }))}
      exportColumns={exportColumns}
      exportName="sales-by-staff"
      chart={top10.length > 0 && chartHasValues ? (
        <BarChart
          labels={top10.map((d) => staffLabel(d).slice(0, 20))}
          datasets={[{ label: t('netAfterReturns'), data: top10.map((d) => Number(d.netAfterReturns)) }]}
          height={250}
          color="green"
        />
      ) : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full min-w-[720px]">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-xs sm:text-sm font-medium text-pp-fg-soft">{t('staff')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft whitespace-nowrap">{t('soldLines')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft whitespace-nowrap">{t('returnedLines')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft whitespace-nowrap">{t('soldQuantity')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft whitespace-nowrap">{t('returnedQuantity')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('netSales')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('returns')}</th>
                  <th className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('netAfterReturns')}</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row, i) => (
                  <tr key={row.userId ?? `not-assigned-${i}`} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-pp-fg">{staffLabel(row)}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end text-pp-fg whitespace-nowrap">{row.soldLines}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end text-pp-fg whitespace-nowrap">{row.returnedLines}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end text-pp-fg whitespace-nowrap">{row.soldQuantity}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end text-pp-danger whitespace-nowrap">{row.returnedQuantity}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end font-mono tabular-nums font-semibold text-pp-fg whitespace-nowrap">{displayMoney(row.netSales, currency)}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end font-mono tabular-nums text-pp-danger whitespace-nowrap">{Number(row.returns) !== 0 ? displayMoney(row.returns, currency) : '-'}</td>
                    <td className="px-4 py-2.5 text-xs sm:text-sm text-end font-mono tabular-nums text-pp-fg-soft whitespace-nowrap">{displayMoney(row.netAfterReturns, currency)}</td>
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

'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { BookText, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import BarChart from '@/components/workspace/charts/BarChart'

interface DayBookEntry {
  id: string
  postingDate: string
  voucherType: string
  voucherNumber: string
  accountName: string
  accountNumber: string
  debit: number
  credit: number
  remarks: string
}

interface VoucherSummary {
  voucherType: string
  count: number
  totalDebit: number
  totalCredit: number
}

interface DayBookData {
  summary: {
    totalDebits: number
    totalCredits: number
    transactionCount: number
  }
  voucherSummary: VoucherSummary[]
  data: DayBookEntry[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

// The voucher type is a value the API sends. The label that is shown is
// translated; the raw value stays the value of the report, and a type the
// API invents on the fly is shown as it came.
const VOUCHER_TYPE_KEYS: Record<string, string> = {
  sale: 'voucherTypes.sale',
  purchase: 'voucherTypes.purchase',
  payment: 'voucherTypes.payment',
  payment_entry: 'voucherTypes.paymentEntry',
  journal: 'voucherTypes.journal',
  journal_entry: 'voucherTypes.journalEntry',
  refund: 'voucherTypes.refund',
  stock_adjustment: 'voucherTypes.stockAdjustment',
}

function DayBookPageInner() {
  const t = useTranslations('reports.dayBook')
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<DayBookData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate })
      const res = await fetch(`/api/reports/day-book?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  // The export columns are built here: the header is a translated text, the
  // key stays the value of the API.
  const exportColumns: ExportColumn[] = [
    { key: 'postingDate', header: t('columns.date'), width: 12 },
    { key: 'voucherType', header: t('columns.voucherType'), width: 15 },
    { key: 'voucherNumber', header: t('columns.voucherNumber'), width: 15 },
    { key: 'accountName', header: t('columns.account'), width: 25 },
    { key: 'accountNumber', header: t('columns.accountNumber'), width: 10 },
    { key: 'debit', header: t('columns.debit'), format: 'currency', width: 15 },
    { key: 'credit', header: t('columns.credit'), format: 'currency', width: 15 },
  ]

  function voucherTypeLabel(voucherType: string): string {
    const key = VOUCHER_TYPE_KEYS[voucherType]
    return key ? t(key as Parameters<typeof t>[0]) : voucherType.replace(/_/g, ' ')
  }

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
            {loading ? <Loader2 size={14} className="animate-spin" /> : <BookText size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data && data.data.length > 0}
      emptyIcon={<BookText size={40} />}
      emptyMessage={t('messages.emptyHint')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data as any}
      exportColumns={exportColumns}
      exportName="Day Book"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.totalDebits')} value={formatCurrency(data.summary.totalDebits, currency)} color="blue" />
        <SummaryCard label={t('summary.totalCredits')} value={formatCurrency(data.summary.totalCredits, currency)} color="green" />
        <SummaryCard label={t('summary.transactions')} value={data.summary.transactionCount.toString()} color="purple" />
        <SummaryCard label={t('summary.voucherTypes')} value={data.voucherSummary.length.toString()} color="amber" />
      </> : undefined}
      chart={data && data.voucherSummary.length > 0 ? (
        <BarChart
          labels={data.voucherSummary.map((d) => voucherTypeLabel(d.voucherType))}
          datasets={[
            { label: t('columns.debit'), data: data.voucherSummary.map((d) => d.totalDebit) },
            { label: t('columns.credit'), data: data.voucherSummary.map((d) => d.totalCredit) },
          ]}
          height={250}
          color="blue"
        />
      ) : undefined}
    >
      {data && (
        <>
          {/* Voucher Type Summary */}
          {data.voucherSummary.length > 0 && (
            <div className="bg-pp-surface rounded border border-pp-border">
              <div className="px-4 py-3 border-b border-pp-border">
                <p className="text-sm font-semibold text-pp-fg">{t('sections.summaryByVoucherType')}</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.voucherType')}</th>
                      <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.count')}</th>
                      <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.totalDebit')}</th>
                      <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.totalCredit')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.voucherSummary.map((row, i) => (
                      <tr key={i} className="border-t border-pp-border">
                        <td className="px-4 py-2.5 text-sm text-pp-fg capitalize">{voucherTypeLabel(row.voucherType)}</td>
                        <td className="px-4 py-2.5 text-sm text-end text-pp-fg-soft">{row.count}</td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatCurrency(row.totalDebit, currency)}</td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{formatCurrency(row.totalCredit, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Detailed Entries */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border">
              <p className="text-sm font-semibold text-pp-fg">{t('sections.allEntries')}</p>
            </div>
            <div className="overflow-x-auto list-container-xl">
              <table className="w-full">
                <thead className="table-sticky-header bg-pp-surface-2">
                  <tr>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.date')}</th>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.voucherType')}</th>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.voucherNumber')}</th>
                    <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.account')}</th>
                    <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.debit')}</th>
                    <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.credit')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.data.map((row, i) => (
                    <tr key={i} className="border-t border-pp-border">
                      <td className="px-4 py-2.5 text-sm text-pp-fg">{row.postingDate}</td>
                      <td className="px-4 py-2.5 text-sm text-pp-fg-soft capitalize">{voucherTypeLabel(row.voucherType)}</td>
                      <td className="px-4 py-2.5 text-sm text-pp-fg-soft"><bdi dir="ltr">{row.voucherNumber}</bdi></td>
                      <td className="px-4 py-2.5 text-sm text-pp-fg">
                        <span className="text-pp-fg-muted text-xs me-1"><bdi dir="ltr">{row.accountNumber}</bdi></span>
                        {row.accountName}
                      </td>
                      <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{row.debit > 0 ? formatCurrency(row.debit, currency) : '-'}</td>
                      <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{row.credit > 0 ? formatCurrency(row.credit, currency) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-pp-surface-2">
                  <tr className="border-t-2 border-pp-border">
                    <td colSpan={4} className="px-4 py-2.5 text-sm font-bold text-pp-fg">{t('summary.total')}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-fg">{formatCurrency(data.summary.totalDebits, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-fg">{formatCurrency(data.summary.totalCredits, currency)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </>
      )}
    </ReportPageLayout>
  )
}

export default function DayBookPage() {
  return (
    <CompanyScopeGuard>
      <DayBookPageInner />
    </CompanyScopeGuard>
  )
}
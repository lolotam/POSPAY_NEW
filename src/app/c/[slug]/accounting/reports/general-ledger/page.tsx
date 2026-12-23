'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { BookOpen, Loader2 } from 'lucide-react'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'
import { toast } from '@/components/ui/toast'
import type { ExportColumn } from '@/lib/reports/export'
import { useTranslations } from 'next-intl'

interface AccountOption {
  id: string
  name: string
  accountNumber: string
}

interface GLEntry {
  id: string
  postingDate: string
  voucherType: string
  voucherNumber: string
  debit: number
  credit: number
  balance: number
  remarks: string
  partyType: string
  lineKind: string
}

interface GeneralLedgerData {
  account: {
    id: string
    name: string
    accountNumber: string
    rootType: string
  }
  summary: {
    openingBalance: number
    totalDebit: number
    totalCredit: number
    closingBalance: number
  }
  data: GLEntry[]
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

// The voucher type and the root type are values the API sends. The label that
// is shown is translated; the raw value stays the value of the report, and a
// type the API invents on the fly is shown as it came.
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

const LINE_KIND_KEYS: Record<string, string> = {
  goods: 'lineKinds.goods',
  service_charge: 'lineKinds.serviceCharge',
}

const ROOT_TYPE_KEYS: Record<string, string> = {
  asset: 'rootTypes.asset',
  liability: 'rootTypes.liability',
  income: 'rootTypes.income',
  expense: 'rootTypes.expense',
  equity: 'rootTypes.equity',
}

function GeneralLedgerPageInner() {
  const t = useTranslations('reports.generalLedger')
  const tc = useTranslations('reports.common')
  const { currency } = useCurrency()
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [accountId, setAccountId] = useState('')
  const [accounts, setAccounts] = useState<AccountOption[]>([])
  const [data, setData] = useState<GeneralLedgerData | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    async function fetchAccounts() {
      try {
        const res = await fetch('/api/chart-of-accounts?all=true')
        if (res.ok) {
          const result = await res.json()
          const list = Array.isArray(result) ? result : result.data || []
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          setAccounts(list.filter((a: any) => !a.isGroup).map((a: any) => ({
            id: a.id,
            name: a.name,
            accountNumber: a.accountNumber,
          })))
        }
      } catch { /* ignore */ }
    }
    fetchAccounts()
  }, [])

  async function handleGenerate() {
    if (!fromDate || !toDate) { toast.error(tc('messages.selectBothDates')); return }
    if (!accountId) { toast.error(tc('messages.selectAccountRequired')); return }
    setLoading(true)
    try {
      const params = new URLSearchParams({ fromDate, toDate, accountId })
      const res = await fetch(`/api/reports/general-ledger?${params}`)
      if (res.ok) setData(await res.json())
      else toast.error(tc('messages.failedToGenerate'))
    } catch { toast.error(tc('messages.errorGenerating')) }
    finally { setLoading(false) }
  }

  const inputClass = 'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring'

  const exportColumns: ExportColumn[] = [
    { key: 'postingDate', header: t('columns.date'), width: 12 },
    { key: 'voucherType', header: t('columns.voucherType'), width: 15 },
    { key: 'classification', header: t('columns.classification'), width: 15 },
    { key: 'voucherNumber', header: t('columns.voucherNumber'), width: 15 },
    { key: 'debit', header: t('columns.debit'), format: 'currency', width: 15 },
    { key: 'credit', header: t('columns.credit'), format: 'currency', width: 15 },
    { key: 'balance', header: t('columns.balance'), format: 'currency', width: 15 },
    { key: 'remarks', header: t('columns.remarks'), width: 25 },
  ]

  function voucherTypeLabel(voucherType: string): string {
    const key = VOUCHER_TYPE_KEYS[voucherType]
    return key ? t(key as Parameters<typeof t>[0]) : voucherType.replace(/_/g, ' ')
  }

  function lineKindLabel(lineKind: string): string {
    const key = LINE_KIND_KEYS[lineKind]
    return key ? t(key as Parameters<typeof t>[0]) : '-'
  }

  function rootTypeLabel(rootType: string): string {
    const key = ROOT_TYPE_KEYS[rootType]
    return key ? t(key as Parameters<typeof t>[0]) : rootType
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
          <div className="flex-1 min-w-[200px]">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{tc('filters.account')}</label>
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputClass}>
              <option value="">{tc('filters.selectAccount')}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.accountNumber} - {a.name}</option>
              ))}
            </select>
          </div>
          <button onClick={handleGenerate} disabled={loading} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <BookOpen size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      }
      loading={loading}
      hasData={!!data}
      emptyIcon={<BookOpen size={40} />}
      emptyMessage={t('messages.emptyHint')}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exportData={data?.data.map((row) => ({ ...row, classification: lineKindLabel(row.lineKind) })) as any}
      exportColumns={exportColumns}
      exportName="General Ledger"
      summaryCards={data ? <>
        <SummaryCard label={t('summary.openingBalance')} value={formatCurrency(data.summary.openingBalance, currency)} color="blue" />
        <SummaryCard label={t('summary.totalDebit')} value={formatCurrency(data.summary.totalDebit, currency)} color="green" />
        <SummaryCard label={t('summary.totalCredit')} value={formatCurrency(data.summary.totalCredit, currency)} color="red" />
        <SummaryCard label={t('summary.closingBalance')} value={formatCurrency(data.summary.closingBalance, currency)} color="purple" />
      </> : undefined}
    >
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border">
            <p className="text-sm font-medium text-pp-fg">
              <bdi dir="ltr">{data.account.accountNumber}</bdi> - {data.account.name}
              <span className="ms-2 text-xs text-pp-fg-muted">({rootTypeLabel(data.account.rootType)})</span>
            </p>
          </div>
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.date')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.voucherType')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.classification')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.voucherNumber')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.debit')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.credit')}</th>
                  <th className="px-4 py-2 text-end text-sm font-medium text-pp-fg-soft">{t('columns.balance')}</th>
                  <th className="px-4 py-2 text-start text-sm font-medium text-pp-fg-soft">{t('columns.remarks')}</th>
                </tr>
              </thead>
              <tbody>
                {/* Opening balance row */}
                <tr className="bg-pp-info-soft">
                  <td colSpan={6} className="px-4 py-2.5 text-sm font-semibold text-pp-fg">{t('summary.openingBalance')}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold text-pp-primary">{formatCurrency(data.summary.openingBalance, currency)}</td>
                  <td></td>
                </tr>
                {data.data.map((row, i) => (
                  <tr key={i} className="border-t border-pp-border">
                    <td className="px-4 py-2.5 text-sm text-pp-fg">{row.postingDate}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft capitalize">{voucherTypeLabel(row.voucherType)}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">{lineKindLabel(row.lineKind)}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft"><bdi dir="ltr">{row.voucherNumber}</bdi></td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{row.debit > 0 ? formatCurrency(row.debit, currency) : '-'}</td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums text-pp-fg">{row.credit > 0 ? formatCurrency(row.credit, currency) : '-'}</td>
                    <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold ${row.balance >= 0 ? 'text-pp-success' : 'text-pp-danger'}`}>{formatCurrency(row.balance, currency)}</td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-muted max-w-[200px] truncate">{row.remarks}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-pp-surface-2">
                <tr className="border-t-2 border-pp-border">
                  <td colSpan={4} className="px-4 py-2.5 text-sm font-bold text-pp-fg">{t('summary.closingBalance')}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-fg">{formatCurrency(data.summary.totalDebit, currency)}</td>
                  <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold text-pp-fg">{formatCurrency(data.summary.totalCredit, currency)}</td>
                  <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-bold ${data.summary.closingBalance >= 0 ? 'text-pp-success' : 'text-pp-danger'}`}>{formatCurrency(data.summary.closingBalance, currency)}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </ReportPageLayout>
  )
}

export default function GeneralLedgerPage() {
  return (
    <CompanyScopeGuard>
      <GeneralLedgerPageInner />
    </CompanyScopeGuard>
  )
}
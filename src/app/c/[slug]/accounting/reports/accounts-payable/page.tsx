'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import React, { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { Home, ChevronRight as ChevronRightIcon, ChevronDown, Truck, Loader2 } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { ReportExportButton } from '@/components/reports/ReportExportButton'
import { useTranslations } from 'next-intl'

interface APInvoice {
  id: string
  purchaseNo: string | null
  supplierInvoiceNo: string | null
  date: string
  total: number
  paidAmount: number
  outstanding: number
  status: string | null
  agingBucket: string
}

interface APPayment {
  id: string
  entryNumber: string
  sourceType: 'payment_entry' | 'journal_entry'
  date: string
  totalAmount: number
  allocatedAmount: number
  unallocated: number
  agingBucket: string
}

interface APRow {
  supplierId: string
  supplierName: string
  current: number
  days31to60: number
  days61to90: number
  over90: number
  total: number
  invoices: APInvoice[]
  payments: APPayment[]
}

interface AgingTotals {
  current: number
  days31to60: number
  days61to90: number
  over90: number
  total: number
}

interface APData {
  rows: APRow[]
  totals: AgingTotals
}

function formatCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency)
}

function formatNetAmount(amount: number, currency: string): string {
  if (amount < 0) return `(${formatCurrency(Math.abs(amount), currency)})`
  return formatCurrency(amount, currency)
}

function AccountsPayablePageInner() {
  const t = useTranslations('reports.accountsPayable')
  const tc = useTranslations('reports.common')
  const ts = useTranslations('reports.shell')
  const tn = useTranslations('nav')
  const { tenantSlug, currency } = useCompany()
  const [asOfDate, setAsOfDate] = useState('')
  const [data, setData] = useState<APData | null>(null)
  const [loading, setLoading] = useState(false)
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set())

  async function handleGenerate() {
    if (!asOfDate) {
      toast.error(tc('messages.selectAsOfDate'))
      return
    }
    setLoading(true)
    try {
      const params = new URLSearchParams({ asOfDate })
      const res = await fetch(`/api/accounting/reports/accounts-payable?${params}`)
      if (res.ok) {
        const result = await res.json()
        setData({
          rows: result.data || [],
          totals: result.totals || { current: 0, days31to60: 0, days61to90: 0, over90: 0, total: 0 },
        })
      } else {
        const err = await res.json()
        toast.error(err.error || tc('messages.failedToGenerate'))
      }
    } catch {
      toast.error(tc('messages.errorGenerating'))
    } finally {
      setLoading(false)
    }
  }

  function toggleRow(key: string) {
    setExpandedRows(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  // The aging bucket is a code from the API: the label is translated,
  // the code itself stays for the logic.
  function agingBucketLabel(bucket: string) {
    if (bucket === 'current') return t('buckets.current')
    if (bucket === 'over90') return t('buckets.over90')
    if (bucket === '31-60') return t('buckets.days31to60')
    if (bucket === '61-90') return t('buckets.days61to90')
    return bucket
  }

  // The status is a code from the API: the label is translated, the code
  // itself stays for the logic.
  function statusLabel(status: string | null) {
    if (!status) return '-'
    if (status === 'draft') return t('status.draft')
    if (status === 'pending') return t('status.pending')
    if (status === 'partial') return t('status.partial')
    if (status === 'paid') return t('status.paid')
    if (status === 'cancelled') return t('status.cancelled')
    return status
  }

  // The source of a credit is a code from the API: the badge and the export
  // row show its label in the language of the screen.
  function sourceTypeLabel(sourceType: string) {
    if (sourceType === 'journal_entry') return tc('sourceTypes.journalEntry')
    if (sourceType === 'payment_entry') return tc('sourceTypes.paymentEntry')
    return sourceType
  }

  const inputClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring focus:border-pp-primary'

  return (
    <div className="space-y-4 p-4 max-w-7xl mx-auto">
      {/* Breadcrumb */}
      <div className="text-sm text-pp-fg-muted flex items-center gap-2">
        <Link href={`/c/${tenantSlug}/dashboard`} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center hover:text-pp-primary">
          <Home size={14} />
        </Link>
        <ChevronRightIcon size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/accounting`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">
          {ts('breadcrumb.accounting')}
        </Link>
        <ChevronRightIcon size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg-muted">{ts('breadcrumb.reports')}</span>
        <ChevronRightIcon size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">{tn('labels.accountsPayable')}</span>
      </div>

      {/* Title + Export */}
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-pp-fg">{t('title')}</h1>
        {data && data.rows.length > 0 && <ReportExportButton
          data={data.rows.flatMap(row => [
            { supplierName: row.supplierName, type: '', ref: '', supplierInvoiceNo: '', date: '', amount: '', paid: '', outstanding: '', status: '', current: row.current, days31to60: row.days31to60, days61to90: row.days61to90, over90: row.over90, total: row.total },
            ...row.invoices.map(inv => ({ supplierName: '', type: t('columns.invoice'), ref: inv.purchaseNo || '-', supplierInvoiceNo: inv.supplierInvoiceNo || '-', date: inv.date, amount: inv.total, paid: inv.paidAmount, outstanding: inv.outstanding, status: statusLabel(inv.status), current: '', days31to60: '', days61to90: '', over90: '', total: '' })),
            ...row.payments.map(pmt => ({ supplierName: '', type: t('columns.credit'), ref: pmt.entryNumber, supplierInvoiceNo: '-', date: pmt.date, amount: pmt.totalAmount, paid: pmt.allocatedAmount, outstanding: -pmt.unallocated, status: sourceTypeLabel(pmt.sourceType), current: '', days31to60: '', days61to90: '', over90: '', total: '' })),
          ]) as unknown as Record<string, unknown>[]}
          columns={[
            { key: 'supplierName', header: t('columns.supplier'), width: 20 },
            { key: 'type', header: t('columns.type'), width: 8 },
            { key: 'ref', header: t('columns.reference'), width: 12 },
            { key: 'supplierInvoiceNo', header: t('columns.supplierInvoiceNo'), width: 12 },
            { key: 'date', header: t('columns.date'), width: 10 },
            { key: 'amount', header: t('columns.amount'), format: 'currency' as const, width: 12 },
            { key: 'paid', header: t('columns.paidAllocated'), format: 'currency' as const, width: 12 },
            { key: 'outstanding', header: t('columns.outstanding'), format: 'currency' as const, width: 12 },
            { key: 'status', header: t('columns.status'), width: 10 },
            { key: 'current', header: t('columns.current'), format: 'currency' as const, width: 12 },
            { key: 'days31to60', header: t('columns.days31to60'), format: 'currency' as const, width: 10 },
            { key: 'days61to90', header: t('columns.days61to90'), format: 'currency' as const, width: 10 },
            { key: 'over90', header: t('columns.over90'), format: 'currency' as const, width: 10 },
            { key: 'total', header: t('columns.netTotal'), format: 'currency' as const, width: 12 },
          ]}
          reportName="Accounts Payable Aging"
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
          <button
            onClick={handleGenerate}
            disabled={loading}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Truck size={14} />}
            {tc('filters.generate')}
          </button>
        </div>
      </div>

      {/* Report Content */}
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
          <table className="w-full">
            <caption className="sr-only">{t('caption')}</caption>
            <thead className="bg-pp-surface-2">
              <tr>
                <th scope="col" className="w-8 px-2 py-3"></th>
                <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                  {t('columns.supplierName')}
                </th>
                <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                  {t('columns.current')}
                </th>
                <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                  {t('columns.days31to60')}
                </th>
                <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                  {t('columns.days61to90')}
                </th>
                <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                  {t('columns.over90')}
                </th>
                <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                  {t('columns.netTotal')}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-pp-fg-muted">
                    {t('messages.empty')}
                  </td>
                </tr>
              ) : (
                data.rows.map((row) => {
                  const key = row.supplierId || 'unknown'
                  const isExpanded = expandedRows.has(key)
                  const hasCredits = row.payments.length > 0
                  return (
                    <React.Fragment key={key}>
                      <tr
                        className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                        onClick={() => toggleRow(key)}
                      >
                        <td className="w-8 px-2 py-2.5 text-center">
                          {isExpanded
                            ? <ChevronDown size={14} className="inline text-pp-fg-muted" />
                            : <ChevronRightIcon size={14} className="inline text-pp-fg-muted rtl:-scale-x-100" />
                          }
                        </td>
                        <td className="px-4 py-2.5 text-sm font-medium text-pp-fg">
                          {row.supplierName}
                          {hasCredits && (
                            <span className="ms-2 text-[10px] px-1.5 py-0.5 rounded bg-pp-success-soft text-pp-success">
                              {t('messages.hasCredits')}
                            </span>
                          )}
                        </td>
                        <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums ${row.current < 0 ? 'text-pp-success' : 'text-pp-fg'}`}>
                          {row.current !== 0 ? formatNetAmount(row.current, currency) : '-'}
                        </td>
                        <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums ${row.days31to60 < 0 ? 'text-pp-success' : 'text-pp-fg'}`}>
                          {row.days31to60 !== 0 ? formatNetAmount(row.days31to60, currency) : '-'}
                        </td>
                        <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums ${row.days61to90 < 0 ? 'text-pp-success' : 'text-pp-fg'}`}>
                          {row.days61to90 !== 0 ? formatNetAmount(row.days61to90, currency) : '-'}
                        </td>
                        <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums ${row.over90 < 0 ? 'text-pp-success' : row.over90 > 0 ? 'text-pp-danger' : 'text-pp-fg'}`}>
                          {row.over90 !== 0 ? formatNetAmount(row.over90, currency) : '-'}
                        </td>
                        <td className={`px-4 py-2.5 text-sm text-end font-mono tabular-nums font-semibold ${row.total < 0 ? 'text-pp-success' : 'text-pp-fg'}`}>
                          {formatNetAmount(row.total, currency)}
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr>
                          <td colSpan={7} className="px-0 py-0">
                            <div className="bg-pp-surface-2 px-8 py-3 border-t border-pp-border">
                              <table className="w-full">
                                <thead>
                                  <tr className="text-xs text-pp-fg-muted">
                                    <th className="text-start py-1.5 px-3 font-medium">{t('columns.type')}</th>
                                    <th className="text-start py-1.5 px-3 font-medium">{t('columns.reference')}</th>
                                    <th className="text-start py-1.5 px-3 font-medium">{t('columns.date')}</th>
                                    <th className="text-start py-1.5 px-3 font-medium">{t('columns.aging')}</th>
                                    <th className="text-end py-1.5 px-3 font-medium">{t('columns.amount')}</th>
                                    <th className="text-end py-1.5 px-3 font-medium">{t('columns.paidAllocated')}</th>
                                    <th className="text-end py-1.5 px-3 font-medium">{t('columns.outstanding')}</th>
                                    <th className="text-start py-1.5 px-3 font-medium">{t('columns.status')}</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {/* Invoice rows */}
                                  {row.invoices.map((inv) => (
                                    <tr key={inv.id} className="border-t border-pp-border text-xs">
                                      <td className="py-1.5 px-3 text-pp-fg-soft">{t('columns.invoice')}</td>
                                      <td className="py-1.5 px-3 text-pp-fg-soft">
                                        <bdi dir="ltr">{inv.purchaseNo || '-'}</bdi>
                                        {inv.supplierInvoiceNo && <span className="ms-1 text-pp-fg-muted">(<bdi dir="ltr">{inv.supplierInvoiceNo}</bdi>)</span>}
                                      </td>
                                      <td className="py-1.5 px-3 text-pp-fg-soft">{inv.date}</td>
                                      <td className="py-1.5 px-3">
                                        <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                          inv.agingBucket === 'current' ? 'bg-pp-success-soft text-pp-success' :
                                          inv.agingBucket === '31-60' ? 'border border-pp-warning text-pp-warning' :
                                          inv.agingBucket === '61-90' ? 'bg-pp-warning-soft text-pp-warning' :
                                          'bg-pp-danger-soft text-pp-danger'
                                        }`}>
                                          {agingBucketLabel(inv.agingBucket)}
                                        </span>
                                      </td>
                                      <td className="py-1.5 px-3 text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(inv.total, currency)}</td>
                                      <td className="py-1.5 px-3 text-end font-mono tabular-nums text-pp-fg-soft">{formatCurrency(inv.paidAmount, currency)}</td>
                                      <td className="py-1.5 px-3 text-end font-mono tabular-nums font-medium text-pp-fg">{formatCurrency(inv.outstanding, currency)}</td>
                                      <td className="py-1.5 px-3 text-pp-fg-soft capitalize">{statusLabel(inv.status)}</td>
                                    </tr>
                                  ))}
                                  {/* Payment credit rows */}
                                  {row.payments.map((pmt) => (
                                    <tr key={pmt.id} className="border-t border-pp-border text-xs bg-pp-success-soft/50">
                                      <td className="py-1.5 px-3 text-pp-success font-medium">{t('columns.credit')}</td>
                                      <td className="py-1.5 px-3 text-pp-success">
                                        <bdi dir="ltr">{pmt.entryNumber}</bdi>
                                        <span className={`ms-1.5 inline-block px-1 py-0.5 rounded text-[10px] font-medium ${
                                          pmt.sourceType === 'journal_entry'
                                            ? 'bg-pp-accent-soft text-pp-accent-soft-fg'
                                            : 'bg-pp-info-soft text-pp-info'
                                        }`}>
                                          {sourceTypeLabel(pmt.sourceType)}
                                        </span>
                                      </td>
                                      <td className="py-1.5 px-3 text-pp-success">{pmt.date}</td>
                                      <td className="py-1.5 px-3">
                                        <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                          pmt.agingBucket === 'current' ? 'bg-pp-success-soft text-pp-success' :
                                          pmt.agingBucket === '31-60' ? 'border border-pp-warning text-pp-warning' :
                                          pmt.agingBucket === '61-90' ? 'bg-pp-warning-soft text-pp-warning' :
                                          'bg-pp-danger-soft text-pp-danger'
                                        }`}>
                                          {agingBucketLabel(pmt.agingBucket)}
                                        </span>
                                      </td>
                                      <td className="py-1.5 px-3 text-end font-mono tabular-nums text-pp-success">{formatCurrency(pmt.totalAmount, currency)}</td>
                                      <td className="py-1.5 px-3 text-end font-mono tabular-nums text-pp-success">{formatCurrency(pmt.allocatedAmount, currency)}</td>
                                      <td className="py-1.5 px-3 text-end font-mono tabular-nums font-medium text-pp-success">({formatCurrency(pmt.unallocated, currency)})</td>
                                      <td className="py-1.5 px-3 text-pp-success text-[10px]">{t('columns.unallocated')}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  )
                })
              )}
            </tbody>
            {data.rows.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-pp-border bg-pp-surface-2">
                  <td className="w-8 px-2 py-3"></td>
                  <td className="px-4 py-3 text-sm font-semibold text-pp-fg">
                    {t('columns.netTotals')}
                  </td>
                  <td className={`px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums ${data.totals.current < 0 ? 'text-pp-success' : 'text-pp-fg'}`}>
                    {formatNetAmount(data.totals.current, currency)}
                  </td>
                  <td className={`px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums ${data.totals.days31to60 < 0 ? 'text-pp-success' : 'text-pp-fg'}`}>
                    {formatNetAmount(data.totals.days31to60, currency)}
                  </td>
                  <td className={`px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums ${data.totals.days61to90 < 0 ? 'text-pp-success' : 'text-pp-fg'}`}>
                    {formatNetAmount(data.totals.days61to90, currency)}
                  </td>
                  <td className={`px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums ${data.totals.over90 < 0 ? 'text-pp-success' : data.totals.over90 > 0 ? 'text-pp-danger' : 'text-pp-fg'}`}>
                    {formatNetAmount(data.totals.over90, currency)}
                  </td>
                  <td className={`px-4 py-3 text-sm font-bold text-end font-mono tabular-nums ${data.totals.total < 0 ? 'text-pp-success' : 'text-pp-fg'}`}>
                    {formatNetAmount(data.totals.total, currency)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {!data && !loading && (
        <div className="bg-pp-surface rounded border border-pp-border p-12 text-center">
          <Truck size={40} className="mx-auto mb-3 text-pp-fg-muted" />
          <p className="text-pp-fg-muted">
            {t('messages.hint')}
          </p>
        </div>
      )}
    </div>
  )
}

export default function AccountsPayablePage() {
  return (
    <CompanyScopeGuard>
      <AccountsPayablePageInner />
    </CompanyScopeGuard>
  )
}
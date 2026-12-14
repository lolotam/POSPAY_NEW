'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { moneyInputStep } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'
import {
  Plus,
  Loader2,
  Mail,
  Send,
} from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData, useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination } from '@/components/ui'
import { format } from 'date-fns'

interface PaymentRequest {
  id: string
  requestNumber: string
  requestType: 'inward' | 'outward'
  referenceType: string
  referenceId: string
  partyType: string | null
  partyId: string | null
  amount: string
  currency: string
  emailTo: string | null
  status: 'draft' | 'requested' | 'paid' | 'cancelled'
  paidAt: string | null
  createdAt: string
}

const emptyForm = {
  requestType: 'inward' as 'inward' | 'outward',
  referenceType: 'sale',
  referenceId: '',
  partyType: 'customer',
  partyId: '',
  amount: '',
  currency: DEFAULT_CURRENCY_CODE,
  emailTo: '',
  subject: '',
  message: '',
}

const inputClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'
const selectClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'

function PaymentRequestsPageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('accountingDocs')
  const { currency } = useCurrency()
  const [showModal, setShowModal] = useState(false)
  // The request is created in the tenant's currency, not in the product default.
  const [form, setForm] = useState({ ...emptyForm, currency })
  const [saving, setSaving] = useState(false)
  const [statusFilter, setStatusFilter] = useState('')

  const {
    data: requests,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<PaymentRequest>({
    endpoint: '/api/accounting/payment-requests',
    entityType: 'payment-request',
    storageKey: 'payment-requests-page-size',
    additionalParams: statusFilter ? { status: statusFilter } : {},
  })

  // The stored enum code stays untouched; only its display label is translated.
  const requestTypeLabels: Record<string, string> = {
    inward: t('paymentRequests.inward'),
    outward: t('paymentRequests.outward'),
  }

  const statusColors: Record<string, string> = {
    draft: 'bg-pp-warning-soft text-pp-warning',
    submitted: 'bg-pp-info-soft text-pp-info',
    cancelled: 'bg-pp-surface-2 text-pp-fg-soft',
    requested: 'bg-pp-warning-soft text-pp-warning',
    paid: 'bg-pp-success-soft text-pp-success',
    active: 'bg-pp-success-soft text-pp-success',
    inactive: 'bg-pp-surface-2 text-pp-fg-soft',
    unmatched: 'bg-pp-warning-soft text-pp-warning',
    matched: 'bg-pp-info-soft text-pp-info',
    reconciled: 'bg-pp-success-soft text-pp-success',
  }

  const statusLabels: Record<string, string> = {
    draft: t('statuses.draft'),
    submitted: t('statuses.submitted'),
    cancelled: t('statuses.cancelled'),
    active: t('statuses.active'),
    inactive: t('statuses.inactive'),
    requested: t('statuses.requested'),
    paid: t('statuses.paid'),
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.amount || !form.referenceId) {
      toast.error(t('paymentRequests.requiredFields'))
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/accounting/payment-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          amount: parseFloat(form.amount),
        }),
      })

      if (res.ok) {
        toast.success(t('paymentRequests.created'))
        setShowModal(false)
        setForm({ ...emptyForm, currency })
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('paymentRequests.createFailed'))
      }
    } catch {
      toast.error(t('paymentRequests.createError'))
    } finally {
      setSaving(false)
    }
  }

  async function markAsSent(id: string) {
    try {
      const res = await fetch(`/api/accounting/payment-requests/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'requested' }),
      })
      if (res.ok) {
        toast.success(t('paymentRequests.markedSent'))
        refresh()
      }
    } catch {
      toast.error(t('paymentRequests.updateFailed'))
    }
  }

  async function markAsPaid(id: string) {
    try {
      const res = await fetch(`/api/accounting/payment-requests/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'paid' }),
      })
      if (res.ok) {
        toast.success(t('paymentRequests.markedPaid'))
        refresh()
      }
    } catch {
      toast.error(t('paymentRequests.updateFailed'))
    }
  }

  if (loading && requests.length === 0) {
    return <PageLoading text={t('paymentRequests.loading')} />
  }

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('paymentRequests.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('paymentRequests.searchPlaceholder')}
      actionContent={
        <button
          onClick={() => { setForm({ ...emptyForm, currency }); setShowModal(true) }}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('paymentRequests.newRequest')}
        </button>
      }
    >
      {/* Filters */}
      <div className="flex items-center gap-3 px-4 py-2 bg-pp-surface border-b border-pp-border">
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
          className="min-h-[44px] xl:min-h-0 border border-pp-border-strong rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg"
        >
          <option value="">{t('common.allStatuses')}</option>
          <option value="draft">{t('statuses.draft')}</option>
          <option value="requested">{t('statuses.requested')}</option>
          <option value="paid">{t('statuses.paid')}</option>
          <option value="cancelled">{t('statuses.cancelled')}</option>
        </select>
      </div>

      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('paymentRequests.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentRequests.requestNoColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentRequests.typeColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentRequests.emailToColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentRequests.amountColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentRequests.statusColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentRequests.dateColumn')}</th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentRequests.actionsColumn')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {requests.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <Mail size={32} className="text-pp-fg-muted" />
                    <p>{t('paymentRequests.empty')}</p>
                  </div>
                </td>
              </tr>
            ) : (
              requests.map((req) => (
                <tr key={req.id} className="hover:bg-pp-surface-2 transition-colors">
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-medium text-pp-primary">
                    <bdi dir="ltr">{req.requestNumber}</bdi>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${
                      req.requestType === 'inward' ? 'bg-pp-success-soft text-pp-success' : 'bg-pp-danger-soft text-pp-danger'
                    }`}>
                      {requestTypeLabels[req.requestType] ?? req.requestType}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft">
                    {req.emailTo ? <bdi dir="ltr">{req.emailTo}</bdi> : '-'}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-medium text-pp-fg whitespace-nowrap">
                    <bdi dir="ltr">{req.currency}</bdi> {displayMoney(Number(req.amount), req.currency, { symbol: true, locale: moneyLocale })}
                  </td>
                  <td className="px-3 py-2.5 text-center text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${statusColors[req.status] ?? 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                      {statusLabels[req.status] ?? req.status}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                    <bdi dir="ltr">{format(new Date(req.createdAt), 'MMM dd, yyyy')}</bdi>
                  </td>
                  <td className="px-3 py-2.5 text-end">
                    <div className="flex items-center justify-end gap-1">
                      {req.status === 'draft' && (
                        <button
                          onClick={() => markAsSent(req.id)}
                          className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                          title={t('paymentRequests.markSent')}
                          aria-label={t('paymentRequests.markSent')}
                        >
                          <Send size={16} />
                        </button>
                      )}
                      {req.status === 'requested' && (
                        <button
                          onClick={() => markAsPaid(req.id)}
                          className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-success hover:bg-pp-success-soft rounded transition-colors"
                          title={t('paymentRequests.markPaid')}
                          aria-label={t('paymentRequests.markPaid')}
                        >
                          <Mail size={16} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t border-pp-border px-4 pagination-sticky"
        />
      </div>

      {/* Create Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-md p-6 max-h-[90dvh] overflow-y-auto">
            <h2 className="text-lg font-semibold text-pp-fg mb-4">{t('paymentRequests.modalTitle')}</h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentRequests.requestTypeLabel')}</label>
                <select value={form.requestType} onChange={(e) => setForm({ ...form, requestType: e.target.value as 'inward' | 'outward' })} className={selectClass}>
                  <option value="inward">{t('paymentRequests.inwardOption')}</option>
                  <option value="outward">{t('paymentRequests.outwardOption')}</option>
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentRequests.referenceTypeLabel')}</label>
                  <select value={form.referenceType} onChange={(e) => setForm({ ...form, referenceType: e.target.value })} className={selectClass}>
                    <option value="sale">{t('referenceTypes.sale')}</option>
                    <option value="purchase">{t('referenceTypes.purchase')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentRequests.referenceIdLabel')}</label>
                  <input type="text" value={form.referenceId} onChange={(e) => setForm({ ...form, referenceId: e.target.value })} className={inputClass} placeholder={t('paymentRequests.referenceIdPlaceholder')} required />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentRequests.amountLabel')}</label>
                  <input type="number" step={moneyInputStep(currency)} min="0" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={inputClass} required />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentRequests.currencyLabel')}</label>
                  <input type="text" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} className={inputClass} />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentRequests.emailToLabel')}</label>
                <input type="email" value={form.emailTo} onChange={(e) => setForm({ ...form, emailTo: e.target.value })} className={inputClass} placeholder={t('paymentRequests.emailPlaceholder')} />
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentRequests.subjectLabel')}</label>
                <input type="text" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} className={inputClass} />
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentRequests.messageLabel')}</label>
                <textarea value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} className={inputClass} rows={3} />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowModal(false)} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors">
                  {t('common.cancel')}
                </button>
                <button type="submit" disabled={saving} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                  {saving && <Loader2 size={14} className="animate-spin" />}
                  {t('paymentRequests.createAction')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ListPageLayout>
  )
}

export default function PaymentRequestsPage() {
  return (
    <CompanyScopeGuard>
      <PaymentRequestsPageInner />
    </CompanyScopeGuard>
  )
}
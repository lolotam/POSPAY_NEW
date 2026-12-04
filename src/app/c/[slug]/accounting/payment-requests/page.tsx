'use client'

import { useState } from 'react'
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
import { Pagination, StatusBadge } from '@/components/ui'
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
  'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'
const selectClass =
  'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'

export default function PaymentRequestsPage() {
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

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.amount || !form.referenceId) {
      toast.error('Amount and reference are required')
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
        toast.success('Payment request created')
        setShowModal(false)
        setForm({ ...emptyForm, currency })
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to create')
      }
    } catch {
      toast.error('Error creating payment request')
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
        toast.success('Marked as sent')
        refresh()
      }
    } catch {
      toast.error('Failed to update')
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
        toast.success('Marked as paid')
        refresh()
      }
    } catch {
      toast.error('Failed to update')
    }
  }

  if (loading && requests.length === 0) {
    return <PageLoading text="Loading payment requests..." />
  }

  return (
    <ListPageLayout
      module="Accounting"
      moduleHref="/accounting"
      title="Payment Requests"
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Search requests..."
      actionContent={
        <button
          onClick={() => { setForm({ ...emptyForm, currency }); setShowModal(true) }}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          New Request
        </button>
      }
    >
      {/* Filters */}
      <div className="flex items-center gap-3 px-4 py-2 bg-pp-surface border-b border-pp-border">
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
          className="border border-pp-border-strong rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg"
        >
          <option value="">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="requested">Requested</option>
          <option value="paid">Paid</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">Payment Requests</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Request #</th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Type</th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Email To</th>
              <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">Amount</th>
              <th scope="col" className="px-4 py-3 text-center text-sm font-medium text-pp-fg-soft">Status</th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">Date</th>
              <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {requests.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <Mail size={32} className="text-pp-fg-muted" />
                    <p>No payment requests found.</p>
                  </div>
                </td>
              </tr>
            ) : (
              requests.map((req) => (
                <tr key={req.id} className="hover:bg-pp-surface-2 transition-colors">
                  <td className="px-4 py-3 font-medium text-pp-primary text-sm">{req.requestNumber}</td>
                  <td className="px-4 py-3 text-sm">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                      req.requestType === 'inward' ? 'bg-pp-success-soft text-pp-success' : 'bg-pp-danger-soft text-pp-danger'
                    }`}>
                      {req.requestType === 'inward' ? 'Inward' : 'Outward'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-sm text-pp-fg-soft">{req.emailTo || '-'}</td>
                  <td className="px-4 py-3 text-sm text-end font-medium text-pp-fg">
                    {req.currency} {displayMoney(Number(req.amount), req.currency, { symbol: true })}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <StatusBadge status={req.status} size="sm" />
                  </td>
                  <td className="px-4 py-3 text-sm text-pp-fg-soft">
                    {format(new Date(req.createdAt), 'MMM dd, yyyy')}
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="flex items-center justify-end gap-1">
                      {req.status === 'draft' && (
                        <button
                          onClick={() => markAsSent(req.id)}
                          className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                          title="Mark as Sent"
                        >
                          <Send size={16} />
                        </button>
                      )}
                      {req.status === 'requested' && (
                        <button
                          onClick={() => markAsPaid(req.id)}
                          className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-success hover:bg-pp-success-soft rounded transition-colors"
                          title="Mark as Paid"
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
            <h2 className="text-lg font-semibold text-pp-fg mb-4">New Payment Request</h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">Request Type *</label>
                <select value={form.requestType} onChange={(e) => setForm({ ...form, requestType: e.target.value as 'inward' | 'outward' })} className={selectClass}>
                  <option value="inward">Inward (Request payment)</option>
                  <option value="outward">Outward (Request to pay)</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">Reference Type</label>
                  <select value={form.referenceType} onChange={(e) => setForm({ ...form, referenceType: e.target.value })} className={selectClass}>
                    <option value="sale">Sale</option>
                    <option value="purchase">Purchase</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">Reference ID *</label>
                  <input type="text" value={form.referenceId} onChange={(e) => setForm({ ...form, referenceId: e.target.value })} className={inputClass} placeholder="Invoice ID" required />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">Amount *</label>
                  <input type="number" step={moneyInputStep(currency)} min="0" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={inputClass} required />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">Currency</label>
                  <input type="text" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} className={inputClass} />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">Email To</label>
                <input type="email" value={form.emailTo} onChange={(e) => setForm({ ...form, emailTo: e.target.value })} className={inputClass} placeholder="customer@example.com" />
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">Subject</label>
                <input type="text" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} className={inputClass} />
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">Message</label>
                <textarea value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} className={inputClass} rows={3} />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowModal(false)} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors">Cancel</button>
                <button type="submit" disabled={saving} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors">
                  {saving && <Loader2 size={14} className="animate-spin" />}
                  Create
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ListPageLayout>
  )
}

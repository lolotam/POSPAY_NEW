'use client'

import { useState, useCallback, use } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Home,
  ChevronRight,
  ArrowDownRight,
  ArrowUpRight,
  ArrowRightLeft,
  CheckCircle,
  XCircle,
} from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeDocument, useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { StatusBadge } from '@/components/ui'
import { format } from 'date-fns'
import { CancellationReasonModal } from '@/components/modals'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'

interface PaymentEntryDetail {
  id: string
  entryNumber: string
  paymentType: 'receive' | 'pay' | 'internal_transfer'
  postingDate: string
  partyType: string | null
  partyId: string | null
  partyName: string | null
  paidFromAccountId: string | null
  paidToAccountId: string | null
  modeOfPaymentId: string | null
  paidAmount: string
  receivedAmount: string
  totalAllocatedAmount: string
  unallocatedAmount: string
  writeOffAmount: string
  referenceNo: string | null
  referenceDate: string | null
  bankAccountId: string | null
  clearanceDate: string | null
  status: 'draft' | 'submitted' | 'cancelled'
  remarks: string | null
  cancellationReason: string | null
  submittedAt: string | null
  cancelledAt: string | null
  createdAt: string
  updatedAt: string
  createdByName: string | null
  submittedByName: string | null
  references?: {
    id: string
    referenceType: string
    referenceId: string
    referenceNumber: string
    totalAmount: string
    outstandingAmount: string
    allocatedAmount: string
  }[]
  deductions?: {
    id: string
    accountId: string
    amount: string
    description: string | null
  }[]
  paidFromAccount?: { name: string; accountNumber: string } | null
  paidToAccount?: { name: string; accountNumber: string } | null
  modeOfPayment?: { name: string } | null
}

const typeConfig = {
  receive: { icon: ArrowDownRight, label: 'Receive', color: 'text-pp-success bg-pp-success-soft' },
  pay: { icon: ArrowUpRight, label: 'Pay', color: 'text-pp-danger bg-pp-danger-soft' },
  internal_transfer: { icon: ArrowRightLeft, label: 'Internal Transfer', color: 'text-pp-info bg-pp-info-soft' },
}

export default function PaymentEntryDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()
  const [entry, setEntry] = useState<PaymentEntryDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [cancelling, setCancelling] = useState(false)

  const fetchEntry = useCallback(async () => {
    try {
      const res = await fetch(`/api/accounting/payment-entries/${id}`)
      if (res.ok) {
        const data = await res.json()
        setEntry(data)
      } else {
        toast.error('Payment entry not found')
        router.push(`/c/${tenantSlug}/accounting/payment-entries`)
      }
    } catch {
      toast.error('Failed to load payment entry')
    } finally {
      setLoading(false)
    }
  }, [id, router, tenantSlug])

  useRealtimeDocument('payment-entry', id, fetchEntry)

  async function handleSubmit() {
    const res = await fetch(`/api/accounting/payment-entries/${id}/submit`, { method: 'POST' })
    if (res.ok) {
      toast.success('Payment entry submitted')
      fetchEntry()
    } else {
      const err = await res.json()
      toast.error(err.error || 'Failed to submit')
    }
  }

  async function handleCancel(reason: string) {
    setCancelling(true)
    try {
      const res = await fetch(`/api/accounting/payment-entries/${id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cancellationReason: reason }),
      })
      if (res.ok) {
        toast.success('Payment entry cancelled')
        setShowCancelModal(false)
        fetchEntry()
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to cancel')
      }
    } catch {
      toast.error('Error cancelling payment entry')
    } finally {
      setCancelling(false)
    }
  }

  if (loading) return <PageLoading text="Loading payment entry..." />
  if (!entry) return null

  const config = typeConfig[entry.paymentType]
  const TypeIcon = config.icon

  return (
    <div className="h-full flex flex-col -m-5">
      {/* Breadcrumb */}
      <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border text-sm">
        <div className="flex items-center gap-2 text-pp-fg-muted">
          <Link href={`/c/${tenantSlug}/dashboard`} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center hover:text-pp-primary"><Home size={14} /></Link>
          <ChevronRight className="rtl:-scale-x-100" size={14} />
          <Link href={`/c/${tenantSlug}/accounting`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">Accounting</Link>
          <ChevronRight className="rtl:-scale-x-100" size={14} />
          <Link href={`/c/${tenantSlug}/accounting/payment-entries`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">Payment Entries</Link>
          <ChevronRight className="rtl:-scale-x-100" size={14} />
          <span className="text-pp-fg font-medium">{entry.entryNumber}</span>
        </div>
      </div>

      {/* Title Bar */}
      <div className="px-4 py-3 bg-pp-surface border-b border-pp-border">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-semibold text-pp-fg">{entry.entryNumber}</h1>
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${config.color}`}>
              <TypeIcon size={12} />
              {config.label}
            </span>
            <StatusBadge status={entry.status} size="sm" />
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto bg-pp-surface-2 p-4">
        <div className="max-w-4xl mx-auto space-y-4">
          {/* Details Card */}
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
              <div>
                <span className="text-pp-fg-muted block">Posting Date</span>
                <span className="font-medium text-pp-fg">{format(new Date(entry.postingDate), 'MMM dd, yyyy')}</span>
              </div>
              {entry.partyName && (
                <div>
                  <span className="text-pp-fg-muted block capitalize">{entry.partyType || 'Party'}</span>
                  <span className="font-medium text-pp-fg">{entry.partyName}</span>
                </div>
              )}
              {entry.modeOfPayment && (
                <div>
                  <span className="text-pp-fg-muted block">Mode of Payment</span>
                  <span className="font-medium text-pp-fg">{entry.modeOfPayment.name}</span>
                </div>
              )}
              {entry.paidFromAccount && (
                <div>
                  <span className="text-pp-fg-muted block">Paid From</span>
                  <span className="font-medium text-pp-fg">{entry.paidFromAccount.accountNumber} - {entry.paidFromAccount.name}</span>
                </div>
              )}
              {entry.paidToAccount && (
                <div>
                  <span className="text-pp-fg-muted block">Paid To</span>
                  <span className="font-medium text-pp-fg">{entry.paidToAccount.accountNumber} - {entry.paidToAccount.name}</span>
                </div>
              )}
              {entry.referenceNo && (
                <div>
                  <span className="text-pp-fg-muted block">Reference No</span>
                  <span className="font-medium text-pp-fg">{entry.referenceNo}</span>
                </div>
              )}
            </div>
          </div>

          {/* Amounts Card */}
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="text-center p-3 bg-pp-surface-2 rounded">
                <div className="text-xs text-pp-fg-muted mb-1">Paid Amount</div>
                <div className="text-lg font-semibold text-pp-fg">{displayMoney(Number(entry.paidAmount), currency, { symbol: true })}</div>
              </div>
              <div className="text-center p-3 bg-pp-success-soft rounded">
                <div className="text-xs text-pp-success mb-1">Allocated</div>
                <div className="text-lg font-semibold text-pp-success">{displayMoney(Number(entry.totalAllocatedAmount), currency, { symbol: true })}</div>
              </div>
              <div className="text-center p-3 bg-pp-warning-soft rounded">
                <div className="text-xs text-pp-warning mb-1">Unallocated</div>
                <div className="text-lg font-semibold text-pp-warning">{displayMoney(Number(entry.unallocatedAmount), currency, { symbol: true })}</div>
              </div>
              {Number(entry.writeOffAmount) > 0 && (
                <div className="text-center p-3 bg-pp-danger-soft rounded">
                  <div className="text-xs text-pp-danger mb-1">Write-off</div>
                  <div className="text-lg font-semibold text-pp-danger">{displayMoney(Number(entry.writeOffAmount), currency, { symbol: true })}</div>
                </div>
              )}
            </div>
          </div>

          {/* References */}
          {entry.references && entry.references.length > 0 && (
            <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
              <div className="px-4 py-3 border-b border-pp-border">
                <h3 className="text-sm font-medium text-pp-fg-soft">Invoice References</h3>
              </div>
              <table className="w-full">
                <thead className="bg-pp-surface-2">
                  <tr>
                    <th className="px-4 py-2 text-start text-xs font-medium text-pp-fg-muted">Type</th>
                    <th className="px-4 py-2 text-start text-xs font-medium text-pp-fg-muted">Invoice #</th>
                    <th className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">Total</th>
                    <th className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">Outstanding</th>
                    <th className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">Allocated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {entry.references.map((ref) => (
                    <tr key={ref.id}>
                      <td className="px-4 py-2 text-sm capitalize text-pp-fg-soft">{ref.referenceType}</td>
                      <td className="px-4 py-2 text-sm font-medium text-pp-fg">{ref.referenceNumber}</td>
                      <td className="px-4 py-2 text-sm text-end text-pp-fg-soft">{displayMoney(Number(ref.totalAmount), currency, { symbol: true })}</td>
                      <td className="px-4 py-2 text-sm text-end text-pp-fg-soft">{displayMoney(Number(ref.outstandingAmount), currency, { symbol: true })}</td>
                      <td className="px-4 py-2 text-sm text-end font-medium text-pp-fg">{displayMoney(Number(ref.allocatedAmount), currency, { symbol: true })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Remarks */}
          {entry.remarks && (
            <div className="bg-pp-surface rounded border border-pp-border p-4">
              <h3 className="text-sm font-medium text-pp-fg-soft mb-1">Remarks</h3>
              <p className="text-sm text-pp-fg-soft">{entry.remarks}</p>
            </div>
          )}

          {/* Cancellation Info */}
          {entry.status === 'cancelled' && entry.cancellationReason && (
            <div className="bg-pp-danger-soft rounded border border-pp-danger p-4">
              <h3 className="text-sm font-medium text-pp-danger mb-1">Cancellation Reason</h3>
              <p className="text-sm text-pp-danger">{entry.cancellationReason}</p>
              {entry.cancelledAt && (
                <p className="text-xs text-pp-danger mt-1">Cancelled on {format(new Date(entry.cancelledAt), 'MMM dd, yyyy HH:mm')}</p>
              )}
            </div>
          )}

          {/* Comments & Activity */}
          <DocumentCommentsAndActivity
            documentType="payment_entry"
            documentId={id}
            entityType="payment-entry"
          />
        </div>
      </div>

      <DetailPageActions actions={(() => {
        const a: ActionConfig[] = []
        if (entry.status === 'draft') {
          a.push({
            key: 'submit',
            label: 'Submit',
            icon: <CheckCircle size={14} />,
            variant: 'success',
            onClick: handleSubmit,
            confirmation: {
              title: 'Submit Payment Entry',
              message: `Submit ${entry.entryNumber}? This will post the entry to the ledger.`,
              variant: 'success',
              confirmText: 'Submit',
            },
          })
        }
        if (entry.status === 'submitted') {
          a.push({
            key: 'cancel',
            label: 'Cancel',
            icon: <XCircle size={14} />,
            variant: 'danger',
            position: 'left',
            onClick: () => setShowCancelModal(true),
          })
        }
        return a
      })()} />

      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        onConfirm={handleCancel}
        title="Cancel Payment Entry"
        itemName={`Payment Entry ${entry.entryNumber}`}
        processing={cancelling}
      />
    </div>
  )
}

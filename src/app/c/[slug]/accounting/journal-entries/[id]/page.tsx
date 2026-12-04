'use client'

import { useState, useCallback } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useRouter, useParams } from 'next/navigation'
import Link from 'next/link'
import {
  Home,
  ChevronRight,
  Send,
  XCircle,
  Trash2,
  ArrowLeft,
} from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeData, useDateFormat, useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { StatusBadge } from '@/components/ui'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { CancellationReasonModal } from '@/components/modals'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'

interface JournalEntryItem {
  id: string
  accountId: string
  accountNumber: string
  accountName: string
  debit: string
  credit: string
  partyType: string | null
  remarks: string | null
}

interface JournalEntry {
  id: string
  entryNumber: string
  postingDate: string
  entryType: string
  totalDebit: string
  totalCredit: string
  status: string
  remarks: string | null
  cancellationReason: string | null
  cancelledAt: string | null
  createdAt: string
  updatedAt: string
  createdByName: string | null
  items: JournalEntryItem[]
}

export default function JournalEntryDetailPage() {
  const { tenantSlug } = useCompany()
  const { fDate, fDateTime } = useDateFormat()
  const { currency } = useCurrency()
  const router = useRouter()
  const params = useParams()
  const id = params.id as string

  const [entry, setEntry] = useState<JournalEntry | null>(null)
  const [loading, setLoading] = useState(true)
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [cancelling, setCancelling] = useState(false)

  const fetchEntry = useCallback(async () => {
    try {
      const res = await fetch(`/api/accounting/journal-entries/${id}`)
      if (res.ok) {
        const data = await res.json()
        setEntry(data)
      } else {
        toast.error('Failed to load journal entry')
      }
    } catch {
      toast.error('Error loading journal entry')
    } finally {
      setLoading(false)
    }
  }, [id])

  useRealtimeData(fetchEntry, { entityType: 'journal-entry' })

  async function handleSubmit() {
    const res = await fetch(`/api/accounting/journal-entries/${id}/submit`, {
      method: 'POST',
    })
    if (res.ok) {
      toast.success('Journal entry submitted')
      fetchEntry()
    } else {
      const data = await res.json()
      toast.error(data.error || 'Failed to submit journal entry')
    }
  }

  async function handleCancel(reason: string) {
    setCancelling(true)
    try {
      const res = await fetch(`/api/accounting/journal-entries/${id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cancellationReason: reason }),
      })
      if (res.ok) {
        toast.success('Journal entry cancelled')
        setShowCancelModal(false)
        fetchEntry()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to cancel journal entry')
      }
    } catch {
      toast.error('Error cancelling journal entry')
    } finally {
      setCancelling(false)
    }
  }

  async function handleDelete() {
    const res = await fetch(`/api/accounting/journal-entries/${id}`, {
      method: 'DELETE',
    })
    if (res.ok) {
      toast.success('Journal entry deleted')
      router.push(`/c/${tenantSlug}/accounting/journal-entries`)
    } else {
      const data = await res.json()
      toast.error(data.error || 'Failed to delete journal entry')
    }
  }

  if (loading) {
    return <PageLoading text="Loading journal entry..." />
  }

  if (!entry) {
    return (
      <div className="p-6 text-center">
        <p className="text-pp-fg-muted">Journal entry not found.</p>
        <Link
          href={`/c/${tenantSlug}/accounting/journal-entries`}
          className="min-h-[44px] xl:min-h-0 mt-4 inline-flex items-center gap-1.5 text-sm text-pp-primary hover:underline"
        >
          <ArrowLeft className="rtl:-scale-x-100" size={14} />
          Back to Journal Entries
        </Link>
      </div>
    )
  }

  const totalDebit = parseFloat(entry.totalDebit || '0')
  const totalCredit = parseFloat(entry.totalCredit || '0')

  return (
    <div className="space-y-4 p-4 max-w-7xl mx-auto">
      {/* Breadcrumb */}
      <div className="text-sm text-pp-fg-muted flex items-center gap-2">
        <Link href={`/c/${tenantSlug}/dashboard`} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center hover:text-pp-primary">
          <Home size={14} />
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <Link href={`/c/${tenantSlug}/accounting`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">
          Accounting
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <Link href={`/c/${tenantSlug}/accounting/journal-entries`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">
          Journal Entries
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <span className="text-pp-fg font-medium">{entry.entryNumber}</span>
      </div>

      {/* Header */}
      <div className="bg-pp-surface rounded border border-pp-border p-4">
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <h1 className="text-xl font-semibold text-pp-fg">
                {entry.entryNumber}
              </h1>
              <StatusBadge status={entry.status} />
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div>
                <span className="text-pp-fg-muted">Posting Date</span>
                <p className="font-medium text-pp-fg">
                  {fDate(entry.postingDate)}
                </p>
              </div>
              <div>
                <span className="text-pp-fg-muted">Entry Type</span>
                <p className="font-medium text-pp-fg capitalize">
                  {entry.entryType}
                </p>
              </div>
              <div>
                <span className="text-pp-fg-muted">Total Debit</span>
                <p className="font-medium text-pp-fg font-mono">
                  {displayMoney(totalDebit, currency, { symbol: true })}
                </p>
              </div>
              <div>
                <span className="text-pp-fg-muted">Total Credit</span>
                <p className="font-medium text-pp-fg font-mono">
                  {displayMoney(totalCredit, currency, { symbol: true })}
                </p>
              </div>
            </div>
            {entry.remarks && (
              <div className="mt-3 text-sm">
                <span className="text-pp-fg-muted">Remarks: </span>
                <span className="text-pp-fg">{entry.remarks}</span>
              </div>
            )}
          </div>

        </div>

        {/* Cancellation Info */}
        {entry.status === 'cancelled' && (
          <div className="mt-4 p-3 bg-pp-danger-soft border border-pp-danger rounded">
            <p className="text-sm font-medium text-pp-danger">Cancelled</p>
            {entry.cancellationReason && (
              <p className="text-sm text-pp-danger mt-1">
                Reason: {entry.cancellationReason}
              </p>
            )}
            {entry.cancelledAt && (
              <p className="text-xs text-pp-danger mt-1">
                Cancelled on: {fDateTime(entry.cancelledAt)}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Line Items */}
      <div className="bg-pp-surface rounded border border-pp-border">
        <div className="px-4 py-3 border-b border-pp-border">
          <h2 className="text-sm font-semibold text-pp-fg">Line Items</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <caption className="sr-only">Journal entry line items</caption>
            <thead className="bg-pp-surface-2">
              <tr>
                <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                  Account
                </th>
                <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                  Debit
                </th>
                <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                  Credit
                </th>
                <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                  Party Type
                </th>
                <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                  Remarks
                </th>
              </tr>
            </thead>
            <tbody>
              {(entry.items || []).map((item) => {
                const debit = parseFloat(item.debit || '0')
                const credit = parseFloat(item.credit || '0')
                return (
                  <tr
                    key={item.id}
                    className="border-t border-pp-border"
                  >
                    <td className="px-4 py-2.5">
                      <div className="text-sm font-medium text-pp-fg">
                        {item.accountName}
                      </div>
                      <div className="text-xs text-pp-fg-muted font-mono">
                        {item.accountNumber}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums">
                      {debit > 0 ? (
                        <span className="text-pp-fg">{displayMoney(debit, currency, { symbol: true })}</span>
                      ) : (
                        <span className="text-pp-fg-muted">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums">
                      {credit > 0 ? (
                        <span className="text-pp-fg">{displayMoney(credit, currency, { symbol: true })}</span>
                      ) : (
                        <span className="text-pp-fg-muted">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft capitalize">
                      {item.partyType || '-'}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-muted">
                      {item.remarks || '-'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-pp-border bg-pp-surface-2">
                <td className="px-4 py-3 text-sm font-semibold text-pp-fg text-end">
                  Totals
                </td>
                <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                  {displayMoney(totalDebit, currency, { symbol: true })}
                </td>
                <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                  {displayMoney(totalCredit, currency, { symbol: true })}
                </td>
                <td colSpan={2}></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Comments & Activity */}
      <DocumentCommentsAndActivity
        documentType="journal_entry"
        documentId={id}
        entityType="journal-entry"
      />

      {/* Action Bar */}
      <DetailPageActions actions={(() => {
        const a: ActionConfig[] = []
        if (entry.status === 'draft') {
          a.push({
            key: 'delete',
            label: 'Delete',
            icon: <Trash2 size={14} />,
            variant: 'danger',
            position: 'left',
            onClick: handleDelete,
            confirmation: {
              title: 'Delete Journal Entry',
              message: `Are you sure you want to delete "${entry.entryNumber}"? This action cannot be undone.`,
              variant: 'danger',
            },
          })
          a.push({
            key: 'submit',
            label: 'Submit',
            icon: <Send size={14} />,
            variant: 'success',
            onClick: handleSubmit,
            confirmation: {
              title: 'Submit Journal Entry',
              message: `Submit "${entry.entryNumber}"? This will post debit/credit entries to the general ledger.`,
              variant: 'success',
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

      {/* Cancellation Reason Modal */}
      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        onConfirm={handleCancel}
        title="Cancel Journal Entry"
        itemName={`Journal Entry ${entry.entryNumber}`}
        processing={cancelling}
        documentType="journal-entry"
      />
    </div>
  )
}

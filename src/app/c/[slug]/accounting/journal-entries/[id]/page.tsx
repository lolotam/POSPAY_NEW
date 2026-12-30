'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback } from 'react'
import { useTranslations } from 'next-intl'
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

function JournalEntryDetailPageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('accountingDocs')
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

  // The stored enum code stays untouched; only its display label is translated.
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
    requested: t('statuses.requested'),
    paid: t('statuses.paid'),
    active: t('statuses.active'),
    inactive: t('statuses.inactive'),
    unmatched: t('statuses.unmatched'),
    matched: t('statuses.matched'),
    reconciled: t('statuses.reconciled'),
  }
  const typeLabels: Record<string, string> = {
    journal: t('entryTypes.journal'),
    opening: t('entryTypes.opening'),
    adjustment: t('entryTypes.adjustment'),
    depreciation: t('entryTypes.depreciation'),
    closing: t('entryTypes.closing'),
  }
  const partyTypeLabels: Record<string, string> = {
    none: t('partyTypes.none'),
    customer: t('partyTypes.customer'),
    supplier: t('partyTypes.supplier'),
    employee: t('partyTypes.employee'),
  }

  const fetchEntry = useCallback(async () => {
    try {
      const res = await fetch(`/api/accounting/journal-entries/${id}`)
      if (res.ok) {
        const data = await res.json()
        setEntry(data)
      } else {
        toast.error(t('journalEntryDetail.loadFailed'))
      }
    } catch {
      toast.error(t('journalEntryDetail.loadError'))
    } finally {
      setLoading(false)
    }
  }, [id, t])

  useRealtimeData(fetchEntry, { entityType: 'journal-entry' })

  async function handleSubmit() {
    const res = await fetch(`/api/accounting/journal-entries/${id}/submit`, {
      method: 'POST',
    })
    if (res.ok) {
      toast.success(t('journalEntryDetail.submitted'))
      fetchEntry()
    } else {
      const data = await res.json()
      toast.error(data.error || t('journalEntryDetail.submitFailed'))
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
        toast.success(t('journalEntryDetail.cancelled'))
        setShowCancelModal(false)
        fetchEntry()
      } else {
        const data: unknown = await res.json().catch(() => null)
        let message = t('journalEntryDetail.cancelFailed')
        let code: unknown = null
        if (data && typeof data === 'object') {
          const body = data as { error?: unknown; code?: unknown }
          code = body.code
          if (typeof body.error === 'string' && body.error.trim()) {
            message = body.error
          }
        }
        if (res.status === 409 && code === 'JOURNAL_HAS_ACCOUNTING_ALLOCATIONS') {
          toast.error(t('journalEntryDetail.hasAccountingAllocations'))
        } else {
          toast.error(message)
        }
      }
    } catch {
      toast.error(t('journalEntryDetail.cancelError'))
    } finally {
      setCancelling(false)
    }
  }

  async function handleDelete() {
    const res = await fetch(`/api/accounting/journal-entries/${id}`, {
      method: 'DELETE',
    })
    if (res.ok) {
      toast.success(t('journalEntryDetail.deleted'))
      router.push(`/c/${tenantSlug}/accounting/journal-entries`)
    } else {
      const data = await res.json()
      toast.error(data.error || t('journalEntryDetail.deleteFailed'))
    }
  }

  if (loading) {
    return <PageLoading text={t('journalEntryDetail.loading')} />
  }

  if (!entry) {
    return (
      <div className="p-6 text-center">
        <p className="text-pp-fg-muted">{t('journalEntryDetail.notFound')}</p>
        <Link
          href={`/c/${tenantSlug}/accounting/journal-entries`}
          className="min-h-[44px] xl:min-h-0 mt-4 inline-flex items-center gap-1.5 text-sm text-pp-primary hover:underline"
        >
          <ArrowLeft className="rtl:-scale-x-100" size={14} />
          {t('journalEntryDetail.backToList')}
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
          {t('common.module')}
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <Link href={`/c/${tenantSlug}/accounting/journal-entries`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">
          {t('journalEntries.title')}
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <span className="text-pp-fg font-medium">
          <bdi dir="ltr">{entry.entryNumber}</bdi>
        </span>
      </div>

      {/* Header */}
      <div className="bg-pp-surface rounded border border-pp-border p-4">
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <h1 className="text-xl font-semibold text-pp-fg">
                <bdi dir="ltr">{entry.entryNumber}</bdi>
              </h1>
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${statusColors[entry.status] ?? 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                {statusLabels[entry.status] ?? entry.status}
              </span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div>
                <span className="text-pp-fg-muted">{t('journalEntryDetail.postingDate')}</span>
                <p className="font-medium text-pp-fg">
                  <bdi dir="ltr">{fDate(entry.postingDate)}</bdi>
                </p>
              </div>
              <div>
                <span className="text-pp-fg-muted">{t('journalEntryDetail.entryType')}</span>
                <p className="font-medium text-pp-fg">
                  {typeLabels[entry.entryType] ?? entry.entryType}
                </p>
              </div>
              <div>
                <span className="text-pp-fg-muted">{t('common.totalDebit')}</span>
                <p className="font-medium text-pp-fg font-mono">
                  {displayMoney(totalDebit, currency, { symbol: true, locale: moneyLocale })}
                </p>
              </div>
              <div>
                <span className="text-pp-fg-muted">{t('common.totalCredit')}</span>
                <p className="font-medium text-pp-fg font-mono">
                  {displayMoney(totalCredit, currency, { symbol: true, locale: moneyLocale })}
                </p>
              </div>
            </div>
            {entry.remarks && (
              <div className="mt-3 text-sm">
                <span className="text-pp-fg-muted">{t('common.remarks')}: </span>
                <span className="text-pp-fg">{entry.remarks}</span>
              </div>
            )}
          </div>

        </div>

        {/* Cancellation Info */}
        {entry.status === 'cancelled' && (
          <div className="mt-4 p-3 bg-pp-danger-soft border border-pp-danger rounded">
            <p className="text-sm font-medium text-pp-danger">{t('journalEntryDetail.cancelledTitle')}</p>
            {entry.cancellationReason && (
              <p className="text-sm text-pp-danger mt-1">
                {t('journalEntryDetail.reasonLabel')} {entry.cancellationReason}
              </p>
            )}
            {entry.cancelledAt && (
              <p className="text-xs text-pp-danger mt-1">
                {t('journalEntryDetail.cancelledOnLabel')}{' '}
                <bdi dir="ltr">{fDateTime(entry.cancelledAt)}</bdi>
              </p>
            )}
          </div>
        )}
      </div>

      {/* Line Items */}
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <div className="px-4 py-3 border-b border-pp-border">
          <h2 className="text-sm font-semibold text-pp-fg">{t('common.lineItems')}</h2>
        </div>
        <table className="w-full">
          <caption className="sr-only">{t('journalEntryDetail.lineItemsCaption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('journalEntryDetail.accountColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('journalEntryDetail.debitColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('journalEntryDetail.creditColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('journalEntryDetail.partyTypeColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('journalEntryDetail.remarksColumn')}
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
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    <div className="font-medium text-pp-fg">
                      {item.accountName}
                    </div>
                    <div className="text-xs text-pp-fg-muted font-mono">
                      <bdi dir="ltr">{item.accountNumber}</bdi>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-mono tabular-nums">
                    {debit > 0 ? (
                      <span className="text-pp-fg">{displayMoney(debit, currency, { symbol: true, locale: moneyLocale })}</span>
                    ) : (
                      <span className="text-pp-fg-muted">-</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-mono tabular-nums">
                    {credit > 0 ? (
                      <span className="text-pp-fg">{displayMoney(credit, currency, { symbol: true, locale: moneyLocale })}</span>
                    ) : (
                      <span className="text-pp-fg-muted">-</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                    {item.partyType ? (partyTypeLabels[item.partyType] ?? item.partyType) : '-'}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-muted">
                    {item.remarks || '-'}
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-pp-border bg-pp-surface-2">
              <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-semibold text-pp-fg text-end">
                {t('common.totals')}
              </td>
              <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                {displayMoney(totalDebit, currency, { symbol: true, locale: moneyLocale })}
              </td>
              <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                {displayMoney(totalCredit, currency, { symbol: true, locale: moneyLocale })}
              </td>
              <td colSpan={2}></td>
            </tr>
          </tfoot>
        </table>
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
            label: t('common.delete'),
            icon: <Trash2 size={14} />,
            variant: 'danger',
            position: 'left',
            onClick: handleDelete,
            confirmation: {
              title: t('journalEntryDetail.deleteTitle'),
              message: t('journalEntryDetail.deleteMessage', { entryNumber: entry.entryNumber }),
              confirmText: t('common.delete'),
              variant: 'danger',
            },
          })
          a.push({
            key: 'submit',
            label: t('journalEntryDetail.submitTitle'),
            icon: <Send size={14} />,
            variant: 'success',
            onClick: handleSubmit,
            confirmation: {
              title: t('journalEntryDetail.submitTitle'),
              message: t('journalEntryDetail.submitMessage', { entryNumber: entry.entryNumber }),
              confirmText: t('journalEntryDetail.submitTitle'),
              variant: 'success',
            },
          })
        }
        if (entry.status === 'submitted') {
          a.push({
            key: 'cancel',
            label: t('common.cancel'),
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
        title={t('journalEntryDetail.cancelTitle')}
        itemName={t('journalEntryDetail.cancelItem', { entryNumber: entry.entryNumber })}
        processing={cancelling}
        documentType="journal-entry"
      />
    </div>
  )
}

export default function JournalEntryDetailPage() {
  return (
    <CompanyScopeGuard>
      <JournalEntryDetailPageInner />
    </CompanyScopeGuard>
  )
}
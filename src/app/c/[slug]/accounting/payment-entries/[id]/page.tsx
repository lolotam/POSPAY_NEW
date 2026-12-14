'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback, use } from 'react'
import { useTranslations } from 'next-intl'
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

const typeIcons = {
  receive: ArrowDownRight,
  pay: ArrowUpRight,
  internal_transfer: ArrowRightLeft,
}

const typeColors = {
  receive: 'text-pp-success bg-pp-success-soft',
  pay: 'text-pp-danger bg-pp-danger-soft',
  internal_transfer: 'text-pp-info bg-pp-info-soft',
}

function PaymentEntryDetailPageInner({ params }: { params: Promise<{ id: string }> }) {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('accountingDocs')
  const { id } = use(params)
  const router = useRouter()
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()
  const [entry, setEntry] = useState<PaymentEntryDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [cancelling, setCancelling] = useState(false)

  // The stored enum code stays untouched; only its display label is translated.
  const typeLabels: Record<string, string> = {
    receive: t('paymentTypes.receive'),
    pay: t('paymentTypes.pay'),
    internal_transfer: t('paymentTypes.internal_transfer'),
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
    requested: t('statuses.requested'),
    paid: t('statuses.paid'),
    active: t('statuses.active'),
    inactive: t('statuses.inactive'),
    unmatched: t('statuses.unmatched'),
    matched: t('statuses.matched'),
    reconciled: t('statuses.reconciled'),
  }
  const partyTypeLabels: Record<string, string> = {
    none: t('partyTypes.none'),
    customer: t('partyTypes.customer'),
    supplier: t('partyTypes.supplier'),
    employee: t('partyTypes.employee'),
  }
  const referenceTypeLabels: Record<string, string> = {
    sale: t('referenceTypes.sale'),
    purchase: t('referenceTypes.purchase'),
    journal_entry: t('referenceTypes.journal_entry'),
    payment_entry: t('referenceTypes.payment_entry'),
  }

  const fetchEntry = useCallback(async () => {
    try {
      const res = await fetch(`/api/accounting/payment-entries/${id}`)
      if (res.ok) {
        const data = await res.json()
        setEntry(data)
      } else {
        toast.error(t('paymentEntryDetail.notFound'))
        router.push(`/c/${tenantSlug}/accounting/payment-entries`)
      }
    } catch {
      toast.error(t('paymentEntryDetail.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [id, router, tenantSlug, t])

  useRealtimeDocument('payment-entry', id, fetchEntry)

  async function handleSubmit() {
    const res = await fetch(`/api/accounting/payment-entries/${id}/submit`, { method: 'POST' })
    if (res.ok) {
      toast.success(t('paymentEntryDetail.submitted'))
      fetchEntry()
    } else {
      const err = await res.json()
      toast.error(err.code === 'SALE_NOT_PAYABLE'
        ? t('paymentEntryDetail.saleNotPayable')
        : err.error || t('paymentEntryDetail.submitFailed'))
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
        toast.success(t('paymentEntryDetail.cancelled'))
        setShowCancelModal(false)
        fetchEntry()
      } else {
        const err = await res.json()
        toast.error(err.error || t('paymentEntryDetail.cancelFailed'))
      }
    } catch {
      toast.error(t('paymentEntryDetail.cancelError'))
    } finally {
      setCancelling(false)
    }
  }

  if (loading) return <PageLoading text={t('paymentEntryDetail.loading')} />
  if (!entry) return null

  const TypeIcon = typeIcons[entry.paymentType]

  return (
    <div className="h-full flex flex-col -m-5">
      {/* Breadcrumb */}
      <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border text-sm">
        <div className="flex items-center gap-2 text-pp-fg-muted">
          <Link href={`/c/${tenantSlug}/dashboard`} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center hover:text-pp-primary"><Home size={14} /></Link>
          <ChevronRight className="rtl:-scale-x-100" size={14} />
          <Link href={`/c/${tenantSlug}/accounting`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">{t('common.module')}</Link>
          <ChevronRight className="rtl:-scale-x-100" size={14} />
          <Link href={`/c/${tenantSlug}/accounting/payment-entries`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">{t('paymentEntries.title')}</Link>
          <ChevronRight className="rtl:-scale-x-100" size={14} />
          <span className="text-pp-fg font-medium">
            <bdi dir="ltr">{entry.entryNumber}</bdi>
          </span>
        </div>
      </div>

      {/* Title Bar */}
      <div className="px-4 py-3 bg-pp-surface border-b border-pp-border">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-semibold text-pp-fg">
              <bdi dir="ltr">{entry.entryNumber}</bdi>
            </h1>
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${typeColors[entry.paymentType]}`}>
              <TypeIcon size={12} />
              {typeLabels[entry.paymentType] ?? entry.paymentType}
            </span>
            <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${statusColors[entry.status] ?? 'bg-pp-surface-2 text-pp-fg-soft'}`}>
              {statusLabels[entry.status] ?? entry.status}
            </span>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto bg-pp-surface-2 p-4">
        <div className="max-w-4xl mx-auto space-y-4">
          {/* Details Card */}
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 text-sm">
              <div>
                <span className="text-pp-fg-muted block">{t('paymentEntryDetail.postingDate')}</span>
                <span className="font-medium text-pp-fg">
                  <bdi dir="ltr">{format(new Date(entry.postingDate), 'MMM dd, yyyy')}</bdi>
                </span>
              </div>
              {entry.partyName && (
                <div>
                  <span className="text-pp-fg-muted block">{partyTypeLabels[entry.partyType ?? ''] ?? t('common.party')}</span>
                  <span className="font-medium text-pp-fg">
                    <bdi dir="ltr">{entry.partyName}</bdi>
                  </span>
                </div>
              )}
              {entry.modeOfPayment && (
                <div>
                  <span className="text-pp-fg-muted block">{t('paymentEntryDetail.modeOfPayment')}</span>
                  <span className="font-medium text-pp-fg">
                    <bdi dir="ltr">{entry.modeOfPayment.name}</bdi>
                  </span>
                </div>
              )}
              {entry.paidFromAccount && (
                <div>
                  <span className="text-pp-fg-muted block">{t('paymentEntryDetail.paidFrom')}</span>
                  <span className="font-medium text-pp-fg">
                    <bdi dir="ltr">{entry.paidFromAccount.accountNumber} - {entry.paidFromAccount.name}</bdi>
                  </span>
                </div>
              )}
              {entry.paidToAccount && (
                <div>
                  <span className="text-pp-fg-muted block">{t('paymentEntryDetail.paidTo')}</span>
                  <span className="font-medium text-pp-fg">
                    <bdi dir="ltr">{entry.paidToAccount.accountNumber} - {entry.paidToAccount.name}</bdi>
                  </span>
                </div>
              )}
              {entry.referenceNo && (
                <div>
                  <span className="text-pp-fg-muted block">{t('paymentEntryDetail.referenceNo')}</span>
                  <span className="font-medium text-pp-fg">
                    <bdi dir="ltr">{entry.referenceNo}</bdi>
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Amounts Card */}
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="text-center p-3 bg-pp-surface-2 rounded">
                <div className="text-xs text-pp-fg-muted mb-1">{t('paymentEntryDetail.paidAmount')}</div>
                <div className="text-lg font-semibold text-pp-fg">{displayMoney(Number(entry.paidAmount), currency, { symbol: true, locale: moneyLocale })}</div>
              </div>
              <div className="text-center p-3 bg-pp-success-soft rounded">
                <div className="text-xs text-pp-success mb-1">{t('paymentEntryDetail.allocated')}</div>
                <div className="text-lg font-semibold text-pp-success">{displayMoney(Number(entry.totalAllocatedAmount), currency, { symbol: true, locale: moneyLocale })}</div>
              </div>
              <div className="text-center p-3 bg-pp-warning-soft rounded">
                <div className="text-xs text-pp-warning mb-1">{t('paymentEntryDetail.unallocated')}</div>
                <div className="text-lg font-semibold text-pp-warning">{displayMoney(Number(entry.unallocatedAmount), currency, { symbol: true, locale: moneyLocale })}</div>
              </div>
              {Number(entry.writeOffAmount) > 0 && (
                <div className="text-center p-3 bg-pp-danger-soft rounded">
                  <div className="text-xs text-pp-danger mb-1">{t('paymentEntryDetail.writeOff')}</div>
                  <div className="text-lg font-semibold text-pp-danger">{displayMoney(Number(entry.writeOffAmount), currency, { symbol: true, locale: moneyLocale })}</div>
                </div>
              )}
            </div>
          </div>

          {/* References */}
          {entry.references && entry.references.length > 0 && (
            <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
              <div className="px-4 py-3 border-b border-pp-border">
                <h3 className="text-sm font-medium text-pp-fg-soft">{t('paymentEntryDetail.invoiceReferences')}</h3>
              </div>
              <table className="w-full">
                <thead className="bg-pp-surface-2 table-sticky-header">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentEntryDetail.typeColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentEntryDetail.invoiceNoColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentEntryDetail.totalColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentEntryDetail.outstandingColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentEntryDetail.allocatedColumn')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {entry.references.map((ref) => (
                    <tr key={ref.id}>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                        {referenceTypeLabels[ref.referenceType] ?? ref.referenceType}
                      </td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-medium text-pp-fg whitespace-nowrap">
                        <bdi dir="ltr">{ref.referenceNumber}</bdi>
                      </td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end text-pp-fg-soft whitespace-nowrap">{displayMoney(Number(ref.totalAmount), currency, { symbol: true, locale: moneyLocale })}</td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end text-pp-fg-soft whitespace-nowrap">{displayMoney(Number(ref.outstandingAmount), currency, { symbol: true, locale: moneyLocale })}</td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-medium text-pp-fg whitespace-nowrap">{displayMoney(Number(ref.allocatedAmount), currency, { symbol: true, locale: moneyLocale })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Remarks */}
          {entry.remarks && (
            <div className="bg-pp-surface rounded border border-pp-border p-4">
              <h3 className="text-sm font-medium text-pp-fg-soft mb-1">{t('paymentEntryDetail.remarks')}</h3>
              <p className="text-sm text-pp-fg-soft">{entry.remarks}</p>
            </div>
          )}

          {/* Cancellation Info */}
          {entry.status === 'cancelled' && entry.cancellationReason && (
            <div className="bg-pp-danger-soft rounded border border-pp-danger p-4">
              <h3 className="text-sm font-medium text-pp-danger mb-1">{t('paymentEntryDetail.cancellationReason')}</h3>
              <p className="text-sm text-pp-danger">{entry.cancellationReason}</p>
              {entry.cancelledAt && (
                <p className="text-xs text-pp-danger mt-1">
                  {t('paymentEntryDetail.cancelledOn', { date: '' })}
                  <bdi dir="ltr">{format(new Date(entry.cancelledAt), 'MMM dd, yyyy HH:mm')}</bdi>
                </p>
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
            label: t('paymentEntryDetail.submitTitle'),
            icon: <CheckCircle size={14} />,
            variant: 'success',
            onClick: handleSubmit,
            confirmation: {
              title: t('paymentEntryDetail.submitTitle'),
              message: t('paymentEntryDetail.submitMessage', { entryNumber: entry.entryNumber }),
              variant: 'success',
              confirmText: t('paymentEntryDetail.submitTitle'),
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

      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        onConfirm={handleCancel}
        title={t('paymentEntryDetail.cancelTitle')}
        itemName={t('paymentEntryDetail.cancelItem', { entryNumber: entry.entryNumber })}
        processing={cancelling}
      />
    </div>
  )
}

export default function PaymentEntryDetailPage(props: Parameters<typeof PaymentEntryDetailPageInner>[0]) {
  return (
    <CompanyScopeGuard>
      <PaymentEntryDetailPageInner {...props} />
    </CompanyScopeGuard>
  )
}
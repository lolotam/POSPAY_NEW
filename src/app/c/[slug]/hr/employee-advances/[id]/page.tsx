'use client'
import { useFormatting } from '@/hooks/useFormatting'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback, use } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useRealtimeDocument } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { CancellationReasonModal } from '@/components/modals'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Loader2, ArrowLeft, CheckCircle, XCircle, DollarSign } from 'lucide-react'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { Button } from '@/components/ui/button'
import { useStaffStatusLabel } from '@/app/c/[slug]/hr/_shared/staff-i18n'
import Link from 'next/link'

interface RecoveryRecord {
  id: string
  amount: string
  balanceAfter: string
  createdAt: string
}

interface AdvanceDetail {
  id: string
  advanceNo: string
  employeeName: string
  requestedAmount: string
  approvedAmount: string | null
  disbursedAmount: string | null
  recoveredAmount: string
  balanceAmount: string
  recoveryMethod: string
  recoveryInstallments: number | null
  recoveryAmountPerInstallment: string | null
  purpose: string | null
  reason: string | null
  status: string
  requestedAt: string | null
  approvedAt: string | null
  approvalNotes: string | null
  disbursedAt: string | null
  disbursementMethod: string | null
  disbursementReference: string | null
  cancelledAt: string | null
  cancellationReason: string | null
  notes: string | null
  recoveryRecords: RecoveryRecord[]
}

const statusColors: Record<string, string> = {
  draft: 'bg-pp-surface-2 text-pp-fg',
  pending_approval: 'bg-pp-warning-soft text-pp-warning',
  approved: 'bg-pp-info-soft text-pp-info',
  disbursed: 'border border-pp-info text-pp-info',
  partially_recovered: 'border border-pp-warning text-pp-warning',
  fully_recovered: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

function fmt(val: string | number | null, currency: string) {
  if (val == null) return '—'
  return displayMoney(val, currency)
}

function AdvanceDetailPageInner({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const t = useTranslations('staff')
  const formatting = useFormatting()
  const statusLabel = useStaffStatusLabel()
  const { currency } = useCurrency()
  const { slug, id } = use(params)
  const [advance, setAdvance] = useState<AdvanceDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [approvalNotes, setApprovalNotes] = useState('')
  const [showApproveModal, setShowApproveModal] = useState(false)

  // The stored recovery method stays the payload; only the caption is translated.
  const recoveryMethodLabels: Record<string, string> = {
    salary_deduction: t('advanceForm.recoveryMethods.salaryDeduction'),
    lump_sum: t('advanceForm.recoveryMethods.lumpSum'),
  }

  const fetchAdvance = useCallback(async () => {
    try {
      const res = await fetch(`/api/employee-advances/${id}`)
      if (res.ok) setAdvance(await res.json())
    } catch {
      toast.error(t('advanceDetail.messages.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [id, t])

  useRealtimeDocument('employee-advance', id, fetchAdvance)

  async function handleApprove() {
    setProcessing(true)
    try {
      const res = await fetch(`/api/employee-advances/${id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          approvedAmount: advance?.requestedAmount,
          approvalNotes: approvalNotes || null,
        }),
      })
      if (res.ok) {
        toast.success(t('advanceDetail.messages.approved'))
        setShowApproveModal(false)
        fetchAdvance()
      } else {
        const err = await res.json()
        toast.error(err.error || t('advanceDetail.messages.approveFailed'))
      }
    } catch {
      toast.error(t('advanceDetail.messages.approveFailed'))
    } finally {
      setProcessing(false)
    }
  }

  async function handleDisburse() {
    const res = await fetch(`/api/employee-advances/${id}/disburse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    if (res.ok) {
      toast.success(t('advanceDetail.messages.disbursed'))
      fetchAdvance()
    } else {
      const err = await res.json()
      toast.error(err.error || t('advanceDetail.messages.disburseFailed'))
    }
  }

  async function handleCancel(reason: string) {
    setProcessing(true)
    try {
      const res = await fetch(`/api/employee-advances/${id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cancellationReason: reason }),
      })
      if (res.ok) {
        toast.success(t('advanceDetail.messages.cancelled'))
        setShowCancelModal(false)
        fetchAdvance()
      } else {
        const err = await res.json()
        toast.error(err.error || t('advanceDetail.messages.cancelFailed'))
      }
    } catch {
      toast.error(t('advanceDetail.messages.cancelFailed'))
    } finally {
      setProcessing(false)
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center py-24"><Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" /></div>
  }
  if (!advance) {
    return <div className="p-6 text-center text-pp-fg-muted">{t('advanceDetail.notFound')}</div>
  }

  const canApprove = advance.status === 'draft' || advance.status === 'pending_approval'
  const canDisburse = advance.status === 'approved'
  const canCancel = !['cancelled', 'fully_recovered'].includes(advance.status)

  return (
    <PermissionGuard permission="approveAdvances">
      <div className="p-6 space-y-6 max-w-3xl mx-auto">
        <div className="flex items-center gap-4">
          <Link
            href={`/c/${slug}/hr/employee-advances`}
            aria-label={t('common.actions.back')}
            className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center text-pp-fg-muted hover:text-pp-fg-soft"
          >
            <ArrowLeft className="w-5 h-5 rtl:-scale-x-100" />
          </Link>
          <Breadcrumb
            items={[
              { label: t('common.breadcrumb.hr') },
              { label: t('advances.title'), href: `/c/${slug}/hr/employee-advances` },
              { label: advance.advanceNo },
            ]}
          />
        </div>

        <div className="bg-pp-surface rounded border border-pp-border p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold">
                <bdi dir="ltr">{advance.advanceNo}</bdi>
              </h1>
              <p className="text-pp-fg-soft mt-1">{advance.employeeName}</p>
            </div>
            <span className={`px-3 py-1 text-sm font-medium rounded-full flex-shrink-0 ${statusColors[advance.status] || ''}`}>
              {statusLabel(advance.status)}
            </span>
          </div>

          {advance.cancellationReason && (
            <div className="mt-4 p-3 bg-pp-danger-soft border border-pp-danger rounded text-sm text-pp-danger">
              <strong>{t('advanceDetail.cancelled')}</strong> {advance.cancellationReason}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('advanceDetail.summary.requested')}</p>
            <p className="text-lg font-semibold mt-1">{fmt(advance.requestedAmount, currency)}</p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('advanceDetail.summary.approved')}</p>
            <p className="text-lg font-semibold mt-1">{fmt(advance.approvedAmount, currency)}</p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('advanceDetail.summary.recovered')}</p>
            <p className="text-lg font-semibold mt-1 text-pp-success">{fmt(advance.recoveredAmount, currency)}</p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <p className="text-xs text-pp-fg-muted uppercase">{t('advanceDetail.summary.balance')}</p>
            <p className="text-lg font-bold mt-1 text-pp-warning">{fmt(advance.balanceAmount, currency)}</p>
          </div>
        </div>

        <div className="bg-pp-surface rounded border border-pp-border p-4 space-y-3">
          <h3 className="text-sm font-semibold">{t('advanceDetail.details')}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div>
              <span className="text-pp-fg-muted">{t('advanceDetail.labels.recoveryMethod')}</span>{' '}
              <span className="font-medium">
                {recoveryMethodLabels[advance.recoveryMethod] ?? advance.recoveryMethod}
              </span>
            </div>
            <div>
              <span className="text-pp-fg-muted">{t('advanceDetail.labels.installments')}</span>{' '}
              <span className="font-medium">
                <bdi dir="ltr">{advance.recoveryInstallments || '—'}</bdi>
              </span>
            </div>
            <div>
              <span className="text-pp-fg-muted">{t('advanceDetail.labels.perInstallment')}</span>{' '}
              <span className="font-medium">{fmt(advance.recoveryAmountPerInstallment, currency)}</span>
            </div>
            <div>
              <span className="text-pp-fg-muted">{t('advanceDetail.labels.purpose')}</span>{' '}
              <span className="font-medium">{advance.purpose || '—'}</span>
            </div>
          </div>
          {advance.reason && (
            <div className="text-sm">
              <span className="text-pp-fg-muted">{t('advanceDetail.labels.reason')}</span>{' '}
              <span className="font-medium">{advance.reason}</span>
            </div>
          )}
          {advance.approvalNotes && (
            <div className="text-sm">
              <span className="text-pp-fg-muted">{t('advanceDetail.labels.approvalNotes')}</span>{' '}
              <span className="font-medium">{advance.approvalNotes}</span>
            </div>
          )}
        </div>

        {advance.recoveryRecords && advance.recoveryRecords.length > 0 && (
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border">
              <h3 className="text-sm font-semibold">{t('advanceDetail.recoveryRecords')}</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase">
                    <th className="px-4 py-2">{t('advanceDetail.columns.date')}</th>
                    <th className="px-4 py-2 text-end">{t('advanceDetail.columns.amount')}</th>
                    <th className="px-4 py-2 text-end">{t('advanceDetail.columns.balanceAfter')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {advance.recoveryRecords.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2 text-sm">
                        <bdi dir="ltr">{formatting.formatCivilDate(r.createdAt)}</bdi>
                      </td>
                      <td className="px-4 py-2 text-sm text-end">{fmt(r.amount, currency)}</td>
                      <td className="px-4 py-2 text-sm text-end">{fmt(r.balanceAfter, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Comments & Activity */}
        <DocumentCommentsAndActivity
          documentType="employee_advance"
          documentId={id}
          entityType="employee-advance"
        />

        {/* Approve Modal */}
        <Modal
          isOpen={showApproveModal}
          onClose={() => setShowApproveModal(false)}
          title={t('advanceDetail.approveTitle')}
          size="md"
          footer={
            <ModalFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowApproveModal(false)}
                className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-2 text-sm border border-pp-border rounded hover:bg-pp-surface-2"
              >
                {t('common.actions.cancel')}
              </Button>
              <Button
                type="button"
                onClick={handleApprove}
                disabled={processing}
                className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-2 text-sm bg-pp-success text-pp-primary-fg rounded hover:brightness-95 disabled:opacity-50 flex items-center gap-2"
              >
                {processing && <Loader2 className="w-4 h-4 animate-spin" />}{' '}
                {t('advanceDetail.actions.approve')}
              </Button>
            </ModalFooter>
          }
        >
          <div className="space-y-4">
            <p className="text-sm text-pp-fg-soft">
              {t('advanceDetail.approveDescription', {
                advanceNo: advance.advanceNo,
                employeeName: advance.employeeName,
              })}
            </p>
            <div>
              <label htmlFor="approval-notes" className="block text-sm font-medium text-pp-fg-soft mb-1">
                {t('advanceDetail.approvalNotesLabel')}
              </label>
              <textarea
                id="approval-notes"
                value={approvalNotes}
                onChange={(e) => setApprovalNotes(e.target.value)}
                className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg"
                rows={3}
              />
            </div>
          </div>
        </Modal>

        {/* Action Bar */}
        <DetailPageActions actions={(() => {
          const a: ActionConfig[] = []
          if (canCancel) {
            a.push({
              key: 'cancel',
              label: t('advanceDetail.actions.cancel'),
              icon: <XCircle className="w-4 h-4" />,
              variant: 'danger',
              position: 'left',
              onClick: () => setShowCancelModal(true),
            })
          }
          if (canApprove) {
            a.push({
              key: 'approve',
              label: t('advanceDetail.actions.approve'),
              icon: <CheckCircle className="w-4 h-4" />,
              variant: 'success',
              onClick: () => setShowApproveModal(true),
            })
          }
          if (canDisburse) {
            a.push({
              key: 'disburse',
              label: t('advanceDetail.actions.disburse'),
              icon: <DollarSign className="w-4 h-4" />,
              variant: 'primary',
              onClick: handleDisburse,
              confirmation: {
                title: t('advanceDetail.confirmDisburse.title'),
                message: t('advanceDetail.confirmDisburse.message', {
                  advanceNo: advance.advanceNo,
                  amount: fmt(advance.approvedAmount, currency),
                  employeeName: advance.employeeName,
                }),
                variant: 'success',
                confirmText: t('advanceDetail.confirmDisburse.confirm'),
              },
            })
          }
          return a
        })()} />

        <CancellationReasonModal
          isOpen={showCancelModal}
          onClose={() => setShowCancelModal(false)}
          onConfirm={handleCancel}
          title={t('advanceDetail.cancelModal.title')}
          itemName={t('advanceDetail.cancelModal.itemName', { advanceNo: advance.advanceNo })}
          processing={processing}
        />
      </div>
    </PermissionGuard>
  )
}

export default function AdvanceDetailPage(props: Parameters<typeof AdvanceDetailPageInner>[0]) {
  return (
    <CompanyScopeGuard>
      <AdvanceDetailPageInner {...props} />
    </CompanyScopeGuard>
  )
}
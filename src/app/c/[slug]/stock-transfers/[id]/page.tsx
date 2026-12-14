'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowRightLeft, ChevronLeft, Warehouse, ArrowRight, Loader2, Check, X, Truck, Package } from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { builtinReasonKey } from '@/components/modals/cancellation-reasons'
import { CancellationReasonModal } from '@/components/modals'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { useRealtimeDocument } from '@/hooks'
import { PageLoading } from '@/components/ui/loading-spinner'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { formatItemLabel } from '@/lib/utils/item-display'
import { buildReceivedItems } from '@/lib/stock/received-items'

interface TransferItem {
  id: string
  itemId: string
  quantity: string
  receivedQuantity: string | null
  notes: string | null
  item: {
    id: string
    name: string
    sku: string | null
    barcode?: string | null
    oemPartNumber?: string | null
    pluCode?: string | null
  }
}

interface StockTransfer {
  id: string
  transferNo: string
  status: 'draft' | 'pending_approval' | 'approved' | 'in_transit' | 'completed' | 'cancelled' | 'rejected'
  notes: string | null
  cancellationReason: string | null
  rejectionReason: string | null
  fromWarehouse: { id: string; name: string; code: string }
  toWarehouse: { id: string; name: string; code: string }
  requestedBy: { id: string; fullName: string } | null
  approvedBy: { id: string; fullName: string } | null
  receivedBy: { id: string; fullName: string } | null
  createdAt: string
  approvedAt: string | null
  shippedAt: string | null
  receivedAt: string | null
  cancelledAt: string | null
  updatedAt: string
  items: TransferItem[]
  transitLosses?: { itemId: string; quantity: string; reason: string | null }[]
}

const statusColors: Record<string, string> = {
  draft: 'bg-pp-surface-2 text-pp-fg-soft',
  pending_approval: 'bg-pp-warning-soft text-pp-warning',
  approved: 'bg-pp-info-soft text-pp-primary',
  in_transit: 'bg-pp-accent-soft text-pp-accent',
  completed: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
  rejected: 'bg-pp-danger-soft text-pp-danger',
}


export default function StockTransferDetailPage() {
  const formatting = useFormatting()
  const t = useTranslations('inventory')
  const tUi = useTranslations('ui')
  const tCommon = useTranslations('common')
  const tSales = useTranslations('sales')
  // QA #226: a built-in reason of a transfer is stored as its fixed value and
  // shown in the language of the screen; a reason someone typed stays as is.
  const reasonCaption = (reason: string) => {
    const key = builtinReasonKey(reason, 'stock_transfer')
    return key ? tSales(key) : reason
  }
  const params = useParams()
  const router = useRouter()
  const { tenantSlug, businessType } = useCompany()
  const id = params.id as string

  const [transfer, setTransfer] = useState<StockTransfer | null>(null)
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState(false)
  // A second click before the first receipt answers must not send it again.
  const receivingRef = useRef(false)
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [showRejectModal, setShowRejectModal] = useState(false)

  // Receiving state
  const [showReceiveModal, setShowReceiveModal] = useState(false)
  const [receivedQuantities, setReceivedQuantities] = useState<Record<string, string>>({})
  const [shortfallReason, setShortfallReason] = useState('')

  const statusLabels: Record<string, string> = {
    draft: tUi('status.draft'),
    pending_approval: t('common.statuses.pendingApproval'),
    approved: tUi('status.approved'),
    in_transit: t('common.statuses.inTransit'),
    completed: tUi('status.completed'),
    cancelled: tUi('status.cancelled'),
    rejected: t('common.statuses.rejected'),
  }

  const actionMessages: Record<string, string> = {
    submit_for_approval: t('stockTransfers.detail.actionSubmitted'),
    approve: t('stockTransfers.detail.actionApproved'),
    reject: t('stockTransfers.detail.actionRejected'),
    ship: t('stockTransfers.detail.actionShipped'),
    receive: t('stockTransfers.detail.actionReceived'),
    cancel: t('stockTransfers.detail.actionCancelled'),
  }

  const fetchTransfer = useCallback(async () => {
    try {
      const res = await fetch(`/api/stock-transfers/${id}`)
      if (res.ok) {
        const data = await res.json()
        // The API names the people by relation (`requestedByUser`...): the
        // page reads them as `requestedBy`..., so they were always empty.
        setTransfer({
          ...data,
          requestedBy: data.requestedByUser ?? null,
          approvedBy: data.approvedByUser ?? null,
          receivedBy: data.receivedByUser ?? null,
        })
        // Initialize received quantities
        const quantities: Record<string, string> = {}
        data.items?.forEach((item: TransferItem) => {
          quantities[item.id] = item.receivedQuantity || item.quantity
        })
        setReceivedQuantities(quantities)
      } else if (res.status === 404) {
        toast.error(t('stockTransfers.detail.notFound'))
        router.push(`/c/${tenantSlug}/stock-transfers`)
      }
    } catch (error) {
      console.error('Error fetching transfer:', error)
      toast.error(t('stockTransfers.detail.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [id, router, tenantSlug, t])

  useRealtimeDocument('stock-transfer', id, fetchTransfer)

  useEffect(() => {
    fetchTransfer()
  }, [fetchTransfer])

  async function performAction(action: string, data?: Record<string, unknown>): Promise<boolean> {
    const res = await fetch(`/api/stock-transfers/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...data }),
    })

    if (res.ok) {
      toast.success(actionMessages[action] || t('stockTransfers.detail.actionCompleted'))
      fetchTransfer()
      return true
    }
    const error = await res.json()
    toast.error(error.error || t('stockTransfers.detail.actionFailed'))
    return false
  }

  const receiptIsShort = (transfer?.items ?? []).some((item) => {
    const typed = Number((receivedQuantities[item.id] ?? '').trim())
    // Compared in thousandths, as the server does (numeric(12,3)).
    return Number.isFinite(typed) && Math.round(typed * 1000) < Math.round(parseFloat(item.quantity) * 1000)
  })

  async function handleReceive() {
    const built = buildReceivedItems(receivedQuantities)
    if (!built.ok) {
      const line = transfer?.items?.find((item) => item.id === built.transferItemId)
      const name = line?.item ? formatItemLabel(line.item, businessType) : t('stockTransfers.detail.unknownItem')
      toast.error(t('stockTransfers.detail.receiveQuantityInvalid', { item: name }))
      return
    }

    // QA #226: a line received short is a transit loss and needs a reason.
    if (receiptIsShort && !shortfallReason.trim()) {
      toast.error(t('stockTransfers.detail.shortfallReasonRequired'))
      return
    }

    if (receivingRef.current) return
    receivingRef.current = true
    setProcessing(true)
    try {
      const received = await performAction('receive', {
        receivedItems: built.receivedItems,
        ...(receiptIsShort ? { shortfallReason: shortfallReason.trim() } : {}),
      })
      // A refused receipt keeps the dialog open so the quantities can be fixed.
      if (received) setShowReceiveModal(false)
    } finally {
      receivingRef.current = false
      setProcessing(false)
    }
  }

  if (loading) {
    return <PageLoading text={t('stockTransfers.detail.loading')} />
  }

  if (!transfer) {
    return null
  }

  const canSubmitForApproval = transfer.status === 'draft'
  const canApprove = transfer.status === 'pending_approval'
  const canShip = transfer.status === 'approved'
  const canReceive = transfer.status === 'in_transit'
  const canCancel = ['draft', 'pending_approval', 'approved'].includes(transfer.status)

  return (
    <div className="max-w-4xl mx-auto">
      <div className="flex items-center gap-4 mb-6">
        <Link
          href={`/c/${tenantSlug}/stock-transfers`}
          aria-label={t('stockTransfers.new.backLabel')}
          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 hover:bg-pp-surface-2 rounded"
        >
          <ChevronLeft size={20} className="rtl:-scale-x-100" />
        </Link>
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <ArrowRightLeft size={24} />
            <bdi dir="ltr">{transfer.transferNo}</bdi>
          </h1>
          <div className="flex flex-wrap items-center gap-3 mt-1">
            <span className={`px-2 py-1 rounded text-xs font-medium ${statusColors[transfer.status]}`}>
              {statusLabels[transfer.status]}
            </span>
            <span className="text-sm text-pp-fg-muted">
              {t('stockTransfers.detail.createdLabel')} {formatting.formatInstant(transfer.createdAt)}
            </span>
          </div>
        </div>
      </div>

      {/* Transfer Info */}
      <div className="bg-pp-surface rounded-md border p-6 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Warehouses */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 bg-pp-surface-2 rounded">
            <div className="flex-1">
              <div className="text-xs text-pp-fg-muted mb-1">{t('stockTransfers.detail.from')}</div>
              <div className="flex items-center gap-2">
                <Warehouse size={18} className="text-pp-fg-muted" />
                <div>
                  <div className="font-medium">{transfer.fromWarehouse?.name}</div>
                  <div className="text-sm text-pp-fg-muted"><bdi dir="ltr">{transfer.fromWarehouse?.code}</bdi></div>
                </div>
              </div>
            </div>
            <ArrowRight size={24} className="text-pp-fg-muted rtl:-scale-x-100 shrink-0" />
            <div className="flex-1">
              <div className="text-xs text-pp-fg-muted mb-1">{t('stockTransfers.detail.to')}</div>
              <div className="flex items-center gap-2">
                <Warehouse size={18} className="text-pp-fg-muted" />
                <div>
                  <div className="font-medium">{transfer.toWarehouse?.name}</div>
                  <div className="text-sm text-pp-fg-muted"><bdi dir="ltr">{transfer.toWarehouse?.code}</bdi></div>
                </div>
              </div>
            </div>
          </div>

          {/* Timeline */}
          <div className="space-y-2 text-sm">
            {transfer.requestedBy && (
              <div className="flex justify-between">
                <span className="text-pp-fg-muted">{t('stockTransfers.detail.requestedBy')}</span>
                <span>{transfer.requestedBy.fullName}</span>
              </div>
            )}
            {transfer.approvedBy && (
              <div className="flex justify-between">
                <span className="text-pp-fg-muted">{t('stockTransfers.detail.approvedBy')}</span>
                <span>{transfer.approvedBy.fullName} ({formatting.formatInstant(transfer.approvedAt)})</span>
              </div>
            )}
            {transfer.shippedAt && (
              <div className="flex justify-between">
                <span className="text-pp-fg-muted">{t('stockTransfers.detail.shippedAt')}</span>
                <span>{formatting.formatInstant(transfer.shippedAt)}</span>
              </div>
            )}
            {transfer.receivedBy && (
              <div className="flex justify-between">
                <span className="text-pp-fg-muted">{t('stockTransfers.detail.receivedBy')}</span>
                <span>{transfer.receivedBy.fullName} ({formatting.formatInstant(transfer.receivedAt)})</span>
              </div>
            )}
          </div>
        </div>

        {/* Notes */}
        {transfer.notes && (
          <div className="mt-4 p-3 bg-pp-surface-2 rounded">
            <div className="text-xs text-pp-fg-muted mb-1">{t('common.notes')}</div>
            <div className="text-sm">{transfer.notes}</div>
          </div>
        )}

        {/* Rejection Reason */}
        {transfer.status === 'rejected' && transfer.rejectionReason && (
          <div className="mt-4 p-3 bg-pp-danger-soft rounded border border-pp-danger">
            <div className="text-xs text-pp-danger mb-1">{t('stockTransfers.detail.rejectionReason')}</div>
            <div className="text-sm text-pp-danger">{reasonCaption(transfer.rejectionReason)}</div>
          </div>
        )}

        {/* QA #226: transit losses of the receipt */}
        {(transfer.transitLosses?.length ?? 0) > 0 && (
          <div className="mt-4 p-3 bg-pp-warning-soft rounded border border-pp-warning">
            <div className="text-xs text-pp-warning mb-1">{t('stockTransfers.detail.transitLossTitle')}</div>
            <ul className="text-sm space-y-1">
              {transfer.transitLosses!.map((loss, index) => {
                const line = transfer.items?.find((item) => item.itemId === loss.itemId)
                const name = line?.item ? formatItemLabel(line.item, businessType) : t('stockTransfers.detail.unknownItem')
                return (
                  <li key={`${loss.itemId}-${index}`}>
                    {/* bdi keeps a name or reason in the other script in its own direction */}
                    <div className="font-medium">
                      {t.rich('stockTransfers.detail.transitLossLine', {
                        item: name,
                        quantity: formatting.formatQuantity(String(Math.abs(parseFloat(loss.quantity)))),
                        bdi: (chunks) => <bdi>{chunks}</bdi>,
                      })}
                    </div>
                    {loss.reason && <div className="text-pp-fg-muted break-words"><bdi>{loss.reason}</bdi></div>}
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {/* Cancellation Reason */}
        {transfer.cancellationReason && (
          <div className="mt-4 p-3 bg-pp-danger-soft rounded border border-pp-danger">
            <div className="text-xs text-pp-danger mb-1">{t('stockTransfers.detail.cancellationReason')}</div>
            <div className="text-sm text-pp-danger">{reasonCaption(transfer.cancellationReason)}</div>
          </div>
        )}
      </div>

      {/* Items */}
      <div className="bg-pp-surface rounded-md border overflow-hidden mb-6">
        <div className="px-4 py-3 bg-pp-surface-2 border-b font-medium flex items-center gap-2">
          <Package size={18} />
          {t('stockTransfers.detail.transferItems', { countText: String(transfer.items?.length || 0) })}
        </div>
        <div className="overflow-x-auto">
        <table className="w-full text-xs md:text-sm">
          <thead className="bg-pp-surface-2">
            <tr>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.item')}</th>
              <th className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.quantity')}</th>
              {transfer.status === 'completed' && (
                <th className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('stockTransfers.detail.columnReceived')}</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y">
            {transfer.items?.map((item) => (
              <tr key={item.id}>
                <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                  <div className="font-medium">{item.item ? formatItemLabel(item.item, businessType) : t('stockTransfers.detail.unknownItem')}</div>
                </td>
                <td className="px-4 py-3 text-end text-[12px] md:text-sm whitespace-nowrap font-medium">
                  {formatting.formatQuantity(item.quantity)}
                </td>
                {transfer.status === 'completed' && (
                  <td className="px-4 py-3 text-end text-[12px] md:text-sm whitespace-nowrap">
                    <span className={parseFloat(item.receivedQuantity || '0') < parseFloat(item.quantity) ? 'text-pp-warning' : 'text-pp-success'}>
                      {formatting.formatQuantity(item.receivedQuantity || '0')}
                    </span>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>

      <DetailPageActions actions={(() => {
        const a: ActionConfig[] = []
        if (canCancel) {
          a.push({
            key: 'cancel',
            label: t('stockTransfers.detail.cancelTransfer'),
            icon: <X className="w-4 h-4" />,
            variant: 'danger',
            position: 'left',
            onClick: () => setShowCancelModal(true),
          })
        }
        if (canSubmitForApproval) {
          a.push({
            key: 'submit',
            label: t('stockTransfers.detail.submitForApproval'),
            variant: 'primary',
            onClick: async () => { await performAction('submit_for_approval') },
            confirmation: {
              title: t('stockTransfers.detail.submitForApproval'),
              message: t('stockTransfers.detail.submitConfirmMessage'),
              variant: 'default',
              confirmText: t('stockTransfers.detail.confirmSubmit'),
            },
          })
        }
        if (canApprove) {
          a.push({
            key: 'reject',
            label: t('stockTransfers.detail.reject'),
            icon: <X className="w-4 h-4" />,
            variant: 'danger',
            position: 'left',
            onClick: () => setShowRejectModal(true),
          })
          a.push({
            key: 'approve',
            label: t('stockTransfers.detail.approve'),
            icon: <Check className="w-4 h-4" />,
            variant: 'success',
            onClick: async () => { await performAction('approve') },
            confirmation: {
              title: t('stockTransfers.detail.approveTitle'),
              message: t('stockTransfers.detail.approveMessage'),
              variant: 'success',
              confirmText: t('stockTransfers.detail.approve'),
            },
          })
        }
        if (canShip) {
          a.push({
            key: 'ship',
            label: t('stockTransfers.detail.ship'),
            icon: <Truck className="w-4 h-4" />,
            variant: 'primary',
            onClick: async () => { await performAction('ship') },
            confirmation: {
              title: t('stockTransfers.detail.shipTitle'),
              message: t('stockTransfers.detail.shipMessage'),
              variant: 'warning',
              confirmText: t('stockTransfers.detail.ship'),
            },
          })
        }
        if (canReceive) {
          a.push({
            key: 'receive',
            label: t('stockTransfers.detail.receive'),
            icon: <Package className="w-4 h-4" />,
            variant: 'success',
            onClick: () => setShowReceiveModal(true),
          })
        }
        return a
      })()} />

      <DocumentCommentsAndActivity
        documentType="stock_transfer"
        documentId={id}
        entityType="stock-transfer"
      />

      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        onConfirm={(reason) => {
          performAction('cancel', { cancellationReason: reason })
          setShowCancelModal(false)
        }}
        title={t('stockTransfers.detail.cancelTransfer')}
        itemName={t('stockTransfers.detail.cancelItemName', { transferNo: transfer.transferNo })}
        processing={processing}
        documentType="purchase_order"
        builtinSet="stock_transfer"
      />

      <CancellationReasonModal
        isOpen={showRejectModal}
        onClose={() => setShowRejectModal(false)}
        onConfirm={(reason) => {
          performAction('reject', { cancellationReason: reason })
          setShowRejectModal(false)
        }}
        title={t('stockTransfers.detail.rejectTitle')}
        itemName={t('stockTransfers.detail.cancelItemName', { transferNo: transfer.transferNo })}
        processing={processing}
        builtinSet="stock_transfer"
        captions={{
          confirmTitle: t('stockTransfers.detail.rejectTitle'),
          body: t('stockTransfers.detail.rejectMessage'),
          reasonLabel: t('stockTransfers.detail.rejectReasonLabel'),
          confirm: t('stockTransfers.detail.reject'),
        }}
      />

      {/* Receive Modal */}
      <Modal
        isOpen={showReceiveModal}
        onClose={() => setShowReceiveModal(false)}
        title={t('stockTransfers.detail.receiveTitle')}
        size="md"
        footer={
          <div className="flex flex-wrap justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowReceiveModal(false)}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
            >
              {tCommon('cancel')}
            </Button>
            <Button
              type="button"
              onClick={() => { if (showReceiveModal) handleReceive() }}
              disabled={processing || !showReceiveModal}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-success text-pp-primary-fg rounded hover:bg-pp-success active:bg-pp-success disabled:opacity-50 flex items-center gap-2"
            >
              {processing && <Loader2 size={16} className="animate-spin" />}
              {t('stockTransfers.detail.confirmReceipt')}
            </Button>
          </div>
        }
      >
        <p className="text-sm text-pp-fg-muted mb-4">{t('stockTransfers.detail.receiveHint')}</p>
        <div className="overflow-x-auto overflow-y-auto max-h-[50dvh]">
          <table className="w-full text-xs md:text-sm">
            <thead className="bg-pp-surface-2">
              <tr>
                <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.item')}</th>
                <th className="px-3 py-2 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.expected')}</th>
                <th className="px-3 py-2 text-center text-[11px] md:text-xs font-medium text-pp-fg-soft w-32">{t('stockTransfers.detail.columnReceived')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {transfer.items?.map((item) => (
                <tr key={item.id}>
                  <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                    <div id={`receive-item-${item.id}`} className="font-medium">{item.item ? formatItemLabel(item.item, businessType) : t('stockTransfers.detail.unknownItem')}</div>
                  </td>
                  <td className="px-3 py-2 text-end text-[12px] md:text-sm whitespace-nowrap">
                    {formatting.formatQuantity(item.quantity)}
                  </td>
                  <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">

                    <Input
                      type="number"
                      value={receivedQuantities[item.id] || ''}
                      onChange={(e) => setReceivedQuantities({
                        ...receivedQuantities,
                        [item.id]: e.target.value,
                      })}
                      min={0}
                      max={parseFloat(item.quantity)}
                      aria-labelledby={`receive-item-${item.id}`}
                      className="h-auto min-h-[44px] xl:min-h-0 w-full px-2 py-1 text-center border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-pp-ring focus-visible:border-pp-primary text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {receiptIsShort && (
          <div className="mt-4">
            <label htmlFor="transfer-shortfall-reason" className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('stockTransfers.detail.shortfallReasonLabel')}
            </label>
            <Input
              id="transfer-shortfall-reason"
              value={shortfallReason}
              onChange={(e) => setShortfallReason(e.target.value)}
              maxLength={500}
              required
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border bg-pp-surface text-pp-fg rounded text-[16px] md:text-sm"
            />
            <p className="text-xs text-pp-fg-muted mt-1">{t('stockTransfers.detail.shortfallReasonHint')}</p>
          </div>
        )}
      </Modal>
    </div>
  )
}

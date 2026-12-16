'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback } from 'react'
import { ArrowRightLeft, Warehouse, ArrowRight, Loader2, Check, X, Truck, Package, FileText, ClipboardList, History } from 'lucide-react'
import { Timeline, TimelineItemData } from '@/components/ui/timeline'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { CancellationReasonModal } from './CancellationReasonModal'
import { useRealtimeDocument } from '@/hooks'

type TabType = 'details' | 'items' | 'timeline'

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
  }
}

interface StockTransfer {
  id: string
  transferNo: string
  status: 'draft' | 'pending_approval' | 'approved' | 'in_transit' | 'completed' | 'cancelled'
  notes: string | null
  cancellationReason: string | null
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
}

const statusColors: Record<string, string> = {
  draft: 'bg-pp-surface-2 text-pp-fg-soft',
  pending_approval: 'bg-pp-warning-soft text-pp-warning',
  approved: 'bg-pp-info-soft text-pp-primary',
  in_transit: 'bg-pp-accent-soft text-pp-accent',
  completed: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

interface StockTransferDetailModalProps {
  isOpen: boolean
  onClose: () => void
  transferId: string | null
  onUpdated?: () => void
}

export function StockTransferDetailModal({
  isOpen,
  onClose,
  transferId,
  onUpdated,
}: StockTransferDetailModalProps) {
  const t = useTranslations('inventory')

  const statusLabels: Record<string, string> = {
    draft: t('stockTransferDetailModal.draft'),
    pending_approval: t('stockTransferDetailModal.pendingApproval'),
    approved: t('stockTransferDetailModal.approved'),
    in_transit: t('stockTransferDetailModal.inTransit'),
    completed: t('stockTransferDetailModal.completed'),
    cancelled: t('stockTransferDetailModal.cancelled'),
  }
  const [activeTab, setActiveTab] = useState<TabType>('details')
  const [transfer, setTransfer] = useState<StockTransfer | null>(null)
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [actionType, setActionType] = useState<string | null>(null)

  // Modal states
  const [showConfirm, setShowConfirm] = useState(false)
  const [confirmAction, setConfirmAction] = useState<{ action: string; title: string; message: string } | null>(null)
  const [showCancelModal, setShowCancelModal] = useState(false)

  // Receiving state
  const [showReceiveModal, setShowReceiveModal] = useState(false)
  const [receivedQuantities, setReceivedQuantities] = useState<Record<string, string>>({})

  const tabs: { key: TabType; label: string; icon: React.ReactNode }[] = [
    { key: 'details', label: t('stockTransferDetailModal.details'), icon: <FileText size={16} /> },
    { key: 'items', label: t('stockTransferDetailModal.items'), icon: <ClipboardList size={16} /> },
    { key: 'timeline', label: t('stockTransferDetailModal.activity'), icon: <History size={16} /> },
  ]

  // Generate timeline items
  const timelineItems: TimelineItemData[] = transfer ? (() => {
    const items: TimelineItemData[] = []

    // Created event
    items.push({
      id: 'created',
      type: 'created',
      title: t('stockTransferDetailModal.requestCreated'),
      description: t('stockTransferDetailModal.route', { number: transfer.transferNo, source: transfer.fromWarehouse?.name ?? '—', destination: transfer.toWarehouse?.name ?? '—' }),
      timestamp: transfer.createdAt,
      user: transfer.requestedBy?.fullName ? { name: transfer.requestedBy.fullName } : undefined,
    })

    // Items added
    if (transfer.items?.length > 0) {
      items.push({
        id: 'items-added',
        type: 'document',
        title: t('stockTransferDetailModal.itemsAdded', { count: transfer.items.length }),
        description: transfer.items.slice(0, 3).map(i => `${i.item?.name} (${parseFloat(i.quantity)})`).join(', ') + (transfer.items.length > 3 ? '...' : ''),
        timestamp: transfer.createdAt,
      })
    }

    // Submitted for approval
    if (['pending_approval', 'approved', 'in_transit', 'completed'].includes(transfer.status)) {
      items.push({
        id: 'submitted',
        type: 'status_change',
        title: t('stockTransferDetailModal.submitted'),
        description: t('stockTransferDetailModal.submittedDescription'),
        timestamp: transfer.updatedAt,
        metadata: { fromStatus: t('stockTransferDetailModal.draft'), toStatus: t('stockTransferDetailModal.pendingApproval') },
      })
    }

    // Approved
    if (transfer.approvedAt) {
      items.push({
        id: 'approved',
        type: 'status_change',
        title: t('stockTransferDetailModal.transferApproved'),
        description: t('stockTransferDetailModal.approvedDescription'),
        timestamp: transfer.approvedAt,
        user: transfer.approvedBy?.fullName ? { name: transfer.approvedBy.fullName } : undefined,
        metadata: { fromStatus: t('stockTransferDetailModal.pendingApproval'), toStatus: t('stockTransferDetailModal.approved') },
      })
    }

    // Shipped
    if (transfer.shippedAt) {
      items.push({
        id: 'shipped',
        type: 'status_change',
        title: t('stockTransferDetailModal.transferShipped'),
        description: t('stockTransferDetailModal.shippedDescription', { name: transfer.fromWarehouse?.name ?? '—' }),
        timestamp: transfer.shippedAt,
        metadata: { fromStatus: t('stockTransferDetailModal.approved'), toStatus: t('stockTransferDetailModal.inTransit') },
      })
    }

    // Received
    if (transfer.receivedAt) {
      items.push({
        id: 'received',
        type: 'status_change',
        title: t('stockTransferDetailModal.transferReceived'),
        description: t('stockTransferDetailModal.receivedDescription', { name: transfer.toWarehouse?.name ?? '—' }),
        timestamp: transfer.receivedAt,
        user: transfer.receivedBy?.fullName ? { name: transfer.receivedBy.fullName } : undefined,
        metadata: { fromStatus: t('stockTransferDetailModal.inTransit'), toStatus: t('stockTransferDetailModal.completed') },
      })
    }

    // Cancelled
    if (transfer.status === 'cancelled' && transfer.cancelledAt) {
      items.push({
        id: 'cancelled',
        type: 'deleted',
        title: t('stockTransferDetailModal.transferCancelled'),
        description: transfer.cancellationReason || t('stockTransferDetailModal.cancelledDescription'),
        timestamp: transfer.cancelledAt,
      })
    }

    return items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
  })() : []

  const fetchTransfer = useCallback(async () => {
    if (!transferId) return

    try {
      const res = await fetch(`/api/stock-transfers/${transferId}`)
      if (res.ok) {
        const data = await res.json()
        setTransfer(data)
        // Initialize received quantities
        const quantities: Record<string, string> = {}
        data.items?.forEach((item: TransferItem) => {
          quantities[item.id] = item.receivedQuantity || item.quantity
        })
        setReceivedQuantities(quantities)
      } else if (res.status === 404) {
        toast.error(t('stockTransferDetailModal.notFound'))
        onClose()
      }
    } catch (error) {
      console.error('Error fetching transfer:', error)
      toast.error(t('stockTransferDetailModal.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [transferId, onClose, t])

  useRealtimeDocument('stock-transfer', transferId || '', fetchTransfer)

  useEffect(() => {
    if (isOpen && transferId) {
      setLoading(true)
      setActiveTab('details')
      fetchTransfer()
    }
  }, [isOpen, transferId, fetchTransfer])

  async function performAction(action: string, data?: Record<string, unknown>) {
    if (!transferId) return

    setProcessing(true)
    setActionType(action)

    try {
      const res = await fetch(`/api/stock-transfers/${transferId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...data }),
      })

      if (res.ok) {
        const actionMessages: Record<string, string> = {
          submit_for_approval: t('stockTransferDetailModal.submitSuccess'),
          approve: t('stockTransferDetailModal.approveSuccess'),
          reject: t('stockTransferDetailModal.rejectSuccess'),
          ship: t('stockTransferDetailModal.shipSuccess'),
          receive: t('stockTransferDetailModal.receiveSuccess'),
          cancel: t('stockTransferDetailModal.cancelSuccess'),
        }
        toast.success(actionMessages[action] || t('stockTransferDetailModal.actionComplete'))
        fetchTransfer()
        onUpdated?.()
      } else {
        const error = await res.json()
        toast.error(error.error || t('stockTransferDetailModal.actionFailed'))
      }
    } catch (error) {
      console.error('Error performing action:', error)
      toast.error(t('stockTransferDetailModal.performFailed'))
    } finally {
      setProcessing(false)
      setActionType(null)
      setShowConfirm(false)
      setConfirmAction(null)
    }
  }

  function openConfirmModal(action: string, title: string, message: string) {
    setConfirmAction({ action, title, message })
    setShowConfirm(true)
  }

  async function handleReceive() {
    const items = Object.entries(receivedQuantities).map(([itemId, qty]) => ({
      itemId,
      receivedQuantity: parseFloat(qty),
    }))

    await performAction('receive', { items })
    setShowReceiveModal(false)
  }

  function formatDate(dateString: string | null) {
    if (!dateString) return '-'
    return new Date(dateString).toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  function handleClose() {
    setTransfer(null)
    setActiveTab('details')
    onClose()
  }

  if (!transferId) return null

  const canSubmitForApproval = transfer?.status === 'draft'
  const canApprove = transfer?.status === 'pending_approval'
  const canShip = transfer?.status === 'approved'
  const canReceive = transfer?.status === 'in_transit'
  const canCancel = transfer && ['draft', 'pending_approval', 'approved'].includes(transfer.status)

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={handleClose}
        title={
          <div className="flex items-center gap-2">
            <ArrowRightLeft size={20} />
            <span><bdi dir="ltr">{transfer?.transferNo || t('stockTransferDetailModal.loading')}</bdi></span>
            {transfer && (
              <span className={`px-2 py-0.5 rounded text-xs font-medium ${statusColors[transfer.status]}`}>
                {statusLabels[transfer.status]}
              </span>
            )}
          </div>
        }
        size="5xl"
      >
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 size={32} className="animate-spin text-pp-primary" />
          </div>
        ) : transfer ? (
          <div className="flex flex-col h-full">
            {/* Tabs */}
            <div className="flex gap-1 mb-4 border-b overflow-x-auto">
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`min-h-[44px] xl:min-h-0 whitespace-nowrap flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 transition ${
                    activeTab === tab.key
                      ? 'border-pp-primary text-pp-primary'
                      : 'border-transparent text-pp-fg-muted hover:text-pp-fg-soft'
                  }`}
                >
                  {tab.icon}
                  {tab.label}
                  {tab.key === 'items' && transfer.items && (
                    <span className="ms-1 px-1.5 py-0.5 text-xs bg-pp-surface-2 rounded">
                      {transfer.items.length}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {/* Tab Content */}
            <div className="flex-1 overflow-y-auto min-h-[400px] max-h-[60dvh]">
              {/* Details Tab */}
              {activeTab === 'details' && (
                <div className="space-y-4">
                  {/* Warehouses */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 bg-pp-surface-2 rounded">
                    <div className="flex-1">
                      <div className="text-xs text-pp-fg-muted mb-1">{t('stockTransferDetailModal.from')}</div>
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
                      <div className="text-xs text-pp-fg-muted mb-1">{t('stockTransferDetailModal.to')}</div>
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
                  <div className="p-4 bg-pp-surface-2 rounded space-y-2 text-sm">
                    <div className="font-medium mb-2">{t('stockTransferDetailModal.timeline')}</div>
                    <div className="flex justify-between">
                      <span className="text-pp-fg-muted">{t('stockTransferDetailModal.created')}</span>
                      <span className="">{formatDate(transfer.createdAt)}</span>
                    </div>
                    {transfer.requestedBy && (
                      <div className="flex justify-between">
                        <span className="text-pp-fg-muted">{t('stockTransferDetailModal.requestedBy')}</span>
                        <span className="">{transfer.requestedBy.fullName}</span>
                      </div>
                    )}
                    {transfer.approvedBy && (
                      <div className="flex justify-between">
                        <span className="text-pp-fg-muted">{t('stockTransferDetailModal.approvedBy')}</span>
                        <span className="">{transfer.approvedBy.fullName} ({formatDate(transfer.approvedAt)})</span>
                      </div>
                    )}
                    {transfer.shippedAt && (
                      <div className="flex justify-between">
                        <span className="text-pp-fg-muted">{t('stockTransferDetailModal.shipped')}</span>
                        <span className="">{formatDate(transfer.shippedAt)}</span>
                      </div>
                    )}
                    {transfer.receivedBy && (
                      <div className="flex justify-between">
                        <span className="text-pp-fg-muted">{t('stockTransferDetailModal.receivedBy')}</span>
                        <span className="">{transfer.receivedBy.fullName} ({formatDate(transfer.receivedAt)})</span>
                      </div>
                    )}
                  </div>

                  {/* Notes */}
                  {transfer.notes && (
                    <div className="p-4 bg-pp-surface-2 rounded">
                      <div className="text-xs text-pp-fg-muted mb-1">{t('stockTransferDetailModal.notes')}</div>
                      <div className="text-sm">{transfer.notes}</div>
                    </div>
                  )}

                  {/* Cancellation Reason */}
                  {transfer.cancellationReason && (
                    <div className="p-4 bg-pp-danger-soft rounded border border-pp-danger">
                      <div className="text-xs text-pp-danger mb-1">{t('stockTransferDetailModal.cancelReason')}</div>
                      <div className="text-sm text-pp-danger">{transfer.cancellationReason}</div>
                    </div>
                  )}
                </div>
              )}

              {/* Items Tab */}
              {activeTab === 'items' && (
                <div className="border rounded overflow-hidden">
                  <div className="overflow-x-auto">
                  <table className="w-full text-xs md:text-sm">
                    <thead className="bg-pp-surface-2">
                      <tr>
                        <th className="px-4 py-3 text-start text-xs md:text-sm font-medium text-pp-fg-soft">{t('stockTransferDetailModal.item')}</th>
                        <th className="px-4 py-3 text-end text-xs md:text-sm font-medium text-pp-fg-soft">{t('stockTransferDetailModal.quantity')}</th>
                        {transfer.status === 'completed' && (
                          <th className="px-4 py-3 text-end text-xs md:text-sm font-medium text-pp-fg-soft">{t('stockTransferDetailModal.received')}</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {transfer.items?.length === 0 ? (
                        <tr>
                          <td colSpan={transfer.status === 'completed' ? 3 : 2} className="px-4 py-8 text-center text-pp-fg-muted">
                            {t('stockTransferDetailModal.noItems')}
                          </td>
                        </tr>
                      ) : (
                        transfer.items?.map((item) => (
                          <tr key={item.id}>
                            <td className="px-4 py-3">
                              <div className="font-medium">{item.item?.name}</div>
                              <div className="text-sm text-pp-fg-muted">{item.item?.sku ? <bdi dir="ltr">{item.item.sku}</bdi> : t('stockTransferDetailModal.noSku')}</div>
                            </td>
                            <td className="px-4 py-3 text-end font-medium">
                              {parseFloat(item.quantity).toFixed(0)}
                            </td>
                            {transfer.status === 'completed' && (
                              <td className="px-4 py-3 text-end">
                                <span className={parseFloat(item.receivedQuantity || '0') < parseFloat(item.quantity) ? 'text-pp-warning' : 'text-pp-success'}>
                                  {parseFloat(item.receivedQuantity || '0').toFixed(0)}
                                </span>
                              </td>
                            )}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                  </div>
                </div>
              )}

              {/* Timeline Tab */}
              {activeTab === 'timeline' && (
                <div className="space-y-4">
                  {timelineItems.length > 0 ? (
                    <Timeline items={timelineItems} />
                  ) : (
                    <div className="text-center py-8 text-pp-fg-muted">
                      {t('stockTransferDetailModal.noActivity')}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Actions Footer */}
            {(canSubmitForApproval || canApprove || canShip || canReceive || canCancel) && (
              <div className="flex flex-wrap gap-3 justify-end pt-4 mt-4 border-t">
                {canCancel && (
                  <Button
                    variant="outline"
                    onClick={() => setShowCancelModal(true)}
                    disabled={processing}
                    className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-danger text-pp-danger rounded hover:bg-pp-danger-soft hover:text-pp-danger disabled:opacity-50 dark:bg-transparent dark:border-pp-danger dark:text-pp-danger dark:hover:bg-pp-danger-soft active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
                  >
                    {t('stockTransferDetailModal.cancelTransfer')}
                  </Button>
                )}

                {canSubmitForApproval && (
                  <Button
                    onClick={() => openConfirmModal('submit_for_approval', t('stockTransferDetailModal.submit'), t('stockTransferDetailModal.submitMessage'))}
                    disabled={processing}
                    className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
                  >
                    {processing && actionType === 'submit_for_approval' && <Loader2 size={16} className="animate-spin" />}
                    {t('stockTransferDetailModal.submit')}
                  </Button>
                )}

                {canApprove && (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => openConfirmModal('reject', t('stockTransferDetailModal.rejectTransfer'), t('stockTransferDetailModal.rejectMessage'))}
                      disabled={processing}
                      className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-danger text-pp-danger rounded hover:bg-pp-danger-soft hover:text-pp-danger disabled:opacity-50 flex items-center gap-2 dark:bg-transparent dark:border-pp-danger dark:text-pp-danger dark:hover:bg-pp-danger-soft active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
                    >
                      {processing && actionType === 'reject' && <Loader2 size={16} className="animate-spin" />}
                      <X size={16} />
                      {t('stockTransferDetailModal.reject')}
                    </Button>
                    <Button
                      onClick={() => openConfirmModal('approve', t('stockTransferDetailModal.approveTransfer'), t('stockTransferDetailModal.approveMessage'))}
                      disabled={processing}
                      className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-success text-pp-primary-fg rounded hover:bg-pp-success active:bg-pp-success disabled:opacity-50 flex items-center gap-2"
                    >
                      {processing && actionType === 'approve' && <Loader2 size={16} className="animate-spin" />}
                      <Check size={16} />
                      {t('stockTransferDetailModal.approve')}
                    </Button>
                  </>
                )}

                {canShip && (
                  <Button
                    onClick={() => openConfirmModal('ship', t('stockTransferDetailModal.shipTransfer'), t('stockTransferDetailModal.shipMessage'))}
                    disabled={processing}
                    className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-accent text-pp-primary-fg rounded hover:bg-pp-accent active:bg-pp-accent disabled:opacity-50 flex items-center gap-2"
                  >
                    {processing && actionType === 'ship' && <Loader2 size={16} className="animate-spin" />}
                    <Truck size={16} />
                    {t('stockTransferDetailModal.ship')}
                  </Button>
                )}

                {canReceive && (
                  <Button
                    onClick={() => setShowReceiveModal(true)}
                    disabled={processing}
                    className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-success text-pp-primary-fg rounded hover:bg-pp-success active:bg-pp-success disabled:opacity-50 flex items-center gap-2"
                  >
                    {processing && actionType === 'receive' && <Loader2 size={16} className="animate-spin" />}
                    <Package size={16} />
                    {t('stockTransferDetailModal.receive')}
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      {/* Confirm Modal */}
      <ConfirmModal
        isOpen={showConfirm}
        onClose={() => {
          setShowConfirm(false)
          setConfirmAction(null)
        }}
        onConfirm={() => confirmAction && performAction(confirmAction.action)}
        title={confirmAction?.title || ''}
        message={confirmAction?.message || ''}
        confirmText={t('stockTransferDetailModal.confirm')}
        processing={processing}
      />

      {/* Cancel Modal */}
      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        onConfirm={(reason) => {
          performAction('cancel', { cancellationReason: reason })
          setShowCancelModal(false)
        }}
        title={t('stockTransferDetailModal.cancelTransfer')}
        itemName={t('stockTransferDetailModal.transferName', { number: transfer?.transferNo ?? '' })}
        processing={processing}
        documentType="purchase_order"
      />

      {/* Receive Modal */}
      <Modal
        isOpen={showReceiveModal}
        onClose={() => setShowReceiveModal(false)}
        title={t('stockTransferDetailModal.receiveTitle')}
        size="lg"
      >
        <p className="text-sm text-pp-fg-muted mb-4">{t('stockTransferDetailModal.receiveMessage')}</p>
        <div className="overflow-x-auto overflow-y-auto max-h-[50dvh]">
          <table className="w-full text-xs md:text-sm">
            <thead className="bg-pp-surface-2">
              <tr>
                <th className="px-3 py-2 text-start text-xs md:text-sm font-medium text-pp-fg-soft">{t('stockTransferDetailModal.item')}</th>
                <th className="px-3 py-2 text-end text-xs md:text-sm font-medium text-pp-fg-soft">{t('stockTransferDetailModal.expected')}</th>
                <th className="px-3 py-2 text-center text-xs md:text-sm font-medium text-pp-fg-soft w-32">{t('stockTransferDetailModal.received')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {transfer?.items?.map((item) => (
                <tr key={item.id}>
                  <td className="px-3 py-2">
                    <div className="font-medium">{item.item?.name}</div>
                  </td>
                  <td className="px-3 py-2 text-end">
                    {parseFloat(item.quantity).toFixed(0)}
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      type="number"
                      value={receivedQuantities[item.id] || ''}
                      onChange={(e) => setReceivedQuantities({
                        ...receivedQuantities,
                        [item.id]: e.target.value,
                      })}
                      min={0}
                      max={parseFloat(item.quantity)}
                      aria-label={t('stockTransferDetailModal.receivedFor', { name: item.item?.name || t('stockTransferDetailModal.item') })}
                      className="h-auto min-h-[44px] xl:min-h-0 w-full px-2 py-1 text-center border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-pp-ring focus-visible:border-pp-primary text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="pt-4 mt-4 border-t flex flex-wrap justify-end gap-3">
          <Button
            variant="outline"
            onClick={() => setShowReceiveModal(false)}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            {t('stockAdjustmentModal.cancel')}
          </Button>
          <Button
            onClick={() => { if (showReceiveModal) handleReceive() }}
            disabled={processing || !showReceiveModal}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-success text-pp-primary-fg rounded hover:bg-pp-success active:bg-pp-success disabled:opacity-50 flex items-center gap-2"
          >
            {processing && <Loader2 size={16} className="animate-spin" />}
            {t('stockTransferDetailModal.confirmReceipt')}
          </Button>
        </div>
      </Modal>
    </>
  )
}

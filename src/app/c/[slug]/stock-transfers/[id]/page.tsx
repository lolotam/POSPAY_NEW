'use client'

import { useState, useEffect, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowRightLeft, ChevronLeft, Warehouse, ArrowRight, Loader2, Check, X, Truck, Package } from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { CancellationReasonModal } from '@/components/modals'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { useRealtimeDocument } from '@/hooks'
import { PageLoading } from '@/components/ui/loading-spinner'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { formatItemLabel } from '@/lib/utils/item-display'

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

const statusLabels: Record<string, string> = {
  draft: 'Draft',
  pending_approval: 'Pending Approval',
  approved: 'Approved',
  in_transit: 'In Transit',
  completed: 'Completed',
  cancelled: 'Cancelled',
}

export default function StockTransferDetailPage() {
  const params = useParams()
  const router = useRouter()
  const { tenantSlug, businessType } = useCompany()
  const id = params.id as string

  const [transfer, setTransfer] = useState<StockTransfer | null>(null)
  const [loading, setLoading] = useState(true)
  const [processing, _setProcessing] = useState(false)
  const [showCancelModal, setShowCancelModal] = useState(false)

  // Receiving state
  const [showReceiveModal, setShowReceiveModal] = useState(false)
  const [receivedQuantities, setReceivedQuantities] = useState<Record<string, string>>({})

  const fetchTransfer = useCallback(async () => {
    try {
      const res = await fetch(`/api/stock-transfers/${id}`)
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
        toast.error('Transfer not found')
        router.push(`/c/${tenantSlug}/stock-transfers`)
      }
    } catch (error) {
      console.error('Error fetching transfer:', error)
      toast.error('Failed to load transfer')
    } finally {
      setLoading(false)
    }
  }, [id, router, tenantSlug])

  useRealtimeDocument('stock-transfer', id, fetchTransfer)

  useEffect(() => {
    fetchTransfer()
  }, [fetchTransfer])

  async function performAction(action: string, data?: Record<string, unknown>) {
    const res = await fetch(`/api/stock-transfers/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...data }),
    })

    if (res.ok) {
      const actionMessages: Record<string, string> = {
        submit_for_approval: 'Submitted for approval',
        approve: 'Transfer approved',
        reject: 'Transfer rejected',
        ship: 'Transfer shipped',
        receive: 'Transfer received',
        cancel: 'Transfer cancelled',
      }
      toast.success(actionMessages[action] || 'Action completed')
      fetchTransfer()
    } else {
      const error = await res.json()
      toast.error(error.error || 'Action failed')
    }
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

  if (loading) {
    return <PageLoading text="Loading transfer..." />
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
          aria-label="Back to stock transfers"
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
              Created {formatDate(transfer.createdAt)}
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
              <div className="text-xs text-pp-fg-muted mb-1">From</div>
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
              <div className="text-xs text-pp-fg-muted mb-1">To</div>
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
                <span className="text-pp-fg-muted">Requested by:</span>
                <span>{transfer.requestedBy.fullName}</span>
              </div>
            )}
            {transfer.approvedBy && (
              <div className="flex justify-between">
                <span className="text-pp-fg-muted">Approved by:</span>
                <span>{transfer.approvedBy.fullName} ({formatDate(transfer.approvedAt)})</span>
              </div>
            )}
            {transfer.shippedAt && (
              <div className="flex justify-between">
                <span className="text-pp-fg-muted">Shipped:</span>
                <span>{formatDate(transfer.shippedAt)}</span>
              </div>
            )}
            {transfer.receivedBy && (
              <div className="flex justify-between">
                <span className="text-pp-fg-muted">Received by:</span>
                <span>{transfer.receivedBy.fullName} ({formatDate(transfer.receivedAt)})</span>
              </div>
            )}
          </div>
        </div>

        {/* Notes */}
        {transfer.notes && (
          <div className="mt-4 p-3 bg-pp-surface-2 rounded">
            <div className="text-xs text-pp-fg-muted mb-1">Notes</div>
            <div className="text-sm">{transfer.notes}</div>
          </div>
        )}

        {/* Cancellation Reason */}
        {transfer.cancellationReason && (
          <div className="mt-4 p-3 bg-pp-danger-soft rounded border border-pp-danger">
            <div className="text-xs text-pp-danger mb-1">Cancellation Reason</div>
            <div className="text-sm text-pp-danger">{transfer.cancellationReason}</div>
          </div>
        )}
      </div>

      {/* Items */}
      <div className="bg-pp-surface rounded-md border overflow-hidden mb-6">
        <div className="px-4 py-3 bg-pp-surface-2 border-b font-medium flex items-center gap-2">
          <Package size={18} />
          Transfer Items ({transfer.items?.length || 0})
        </div>
        <div className="overflow-x-auto">
        <table className="w-full text-xs md:text-sm">
          <thead className="bg-pp-surface-2">
            <tr>
              <th className="px-4 py-3 text-start text-xs md:text-sm font-medium text-pp-fg-soft">Item</th>
              <th className="px-4 py-3 text-end text-xs md:text-sm font-medium text-pp-fg-soft">Quantity</th>
              {transfer.status === 'completed' && (
                <th className="px-4 py-3 text-end text-xs md:text-sm font-medium text-pp-fg-soft">Received</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y">
            {transfer.items?.map((item) => (
              <tr key={item.id}>
                <td className="px-4 py-3">
                  <div className="font-medium">{item.item ? formatItemLabel(item.item, businessType) : 'Unknown Item'}</div>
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
            label: 'Cancel Transfer',
            icon: <X className="w-4 h-4" />,
            variant: 'danger',
            position: 'left',
            onClick: () => setShowCancelModal(true),
          })
        }
        if (canSubmitForApproval) {
          a.push({
            key: 'submit',
            label: 'Submit for Approval',
            variant: 'primary',
            onClick: () => performAction('submit_for_approval'),
            confirmation: {
              title: 'Submit for Approval',
              message: 'This will submit the transfer for manager/owner approval.',
              variant: 'default',
              confirmText: 'Submit',
            },
          })
        }
        if (canApprove) {
          a.push({
            key: 'reject',
            label: 'Reject',
            icon: <X className="w-4 h-4" />,
            variant: 'danger',
            position: 'left',
            onClick: () => performAction('reject'),
            confirmation: {
              title: 'Reject Transfer',
              message: 'Are you sure you want to reject this transfer request?',
              variant: 'danger',
              confirmText: 'Reject',
            },
          })
          a.push({
            key: 'approve',
            label: 'Approve',
            icon: <Check className="w-4 h-4" />,
            variant: 'success',
            onClick: () => performAction('approve'),
            confirmation: {
              title: 'Approve Transfer',
              message: 'Approve this transfer request? It can then be shipped.',
              variant: 'success',
              confirmText: 'Approve',
            },
          })
        }
        if (canShip) {
          a.push({
            key: 'ship',
            label: 'Ship',
            icon: <Truck className="w-4 h-4" />,
            variant: 'primary',
            onClick: () => performAction('ship'),
            confirmation: {
              title: 'Ship Transfer',
              message: 'Mark this transfer as shipped? Stock will be deducted from the source warehouse.',
              variant: 'warning',
              confirmText: 'Ship',
            },
          })
        }
        if (canReceive) {
          a.push({
            key: 'receive',
            label: 'Receive',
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
        title="Cancel Transfer"
        itemName={`Transfer ${transfer.transferNo}`}
        processing={processing}
        documentType="purchase_order"
      />

      {/* Receive Modal */}
      <Modal
        isOpen={showReceiveModal}
        onClose={() => setShowReceiveModal(false)}
        title="Receive Transfer"
        size="md"
        footer={
          <div className="flex flex-wrap justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowReceiveModal(false)}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => { if (showReceiveModal) handleReceive() }}
              disabled={processing || !showReceiveModal}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-success text-pp-primary-fg rounded hover:bg-pp-success active:bg-pp-success disabled:opacity-50 flex items-center gap-2"
            >
              {processing && <Loader2 size={16} className="animate-spin" />}
              Confirm Receipt
            </Button>
          </div>
        }
      >
        <p className="text-sm text-pp-fg-muted mb-4">Confirm the quantities received</p>
        <div className="overflow-x-auto overflow-y-auto max-h-[50dvh]">
          <table className="w-full text-xs md:text-sm">
            <thead className="bg-pp-surface-2">
              <tr>
                <th className="px-3 py-2 text-start text-xs md:text-sm font-medium text-pp-fg-soft">Item</th>
                <th className="px-3 py-2 text-end text-xs md:text-sm font-medium text-pp-fg-soft">Expected</th>
                <th className="px-3 py-2 text-center text-xs md:text-sm font-medium text-pp-fg-soft w-32">Received</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {transfer.items?.map((item) => (
                <tr key={item.id}>
                  <td className="px-3 py-2">
                    <div id={`receive-item-${item.id}`} className="font-medium">{item.item ? formatItemLabel(item.item, businessType) : 'Unknown Item'}</div>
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
                      aria-labelledby={`receive-item-${item.id}`}
                      className="h-auto min-h-[44px] xl:min-h-0 w-full px-2 py-1 text-center border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-pp-ring focus-visible:border-pp-primary text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Modal>
    </div>
  )
}

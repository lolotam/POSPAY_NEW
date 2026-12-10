'use client'

import { useState, useEffect, useCallback, use } from 'react'
import { moneyInputStep } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Home, ChevronRight, ArrowLeft, Loader2, Trash2, Send,
  CheckCircle, XCircle, ShoppingCart, Plus, Save
} from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeData, usePermission } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { formatDate } from '@/lib/utils/date-format'
import { CancellationReasonModal } from '@/components/modals'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { AsyncCreatableSelect } from '@/components/ui/async-creatable-select'
import { formatItemLabel, buildItemSearchOption } from '@/lib/utils/item-display'

interface RequisitionItem {
  id: string
  itemId: string | null
  itemName: string
  itemSku: string | null
  itemBarcode: string | null
  itemOemPartNumber: string | null
  itemPluCode: string | null
  quantity: string
  orderedQuantity: string
  estimatedUnitPrice: string
  estimatedTotal: string
  preferredSupplierId: string | null
  preferredSupplierName: string | null
  warehouseId: string | null
  warehouseName: string | null
  notes: string | null
}

interface RequisitionDetail {
  id: string
  requisitionNo: string
  status: string
  requestedBy: string | null
  requestedByName: string | null
  department: string | null
  costCenterId: string | null
  costCenterName: string | null
  requiredByDate: string | null
  purpose: string | null
  notes: string | null
  estimatedTotal: string
  approvedBy: string | null
  approvedAt: string | null
  approvalNotes: string | null
  rejectedBy: string | null
  rejectedAt: string | null
  rejectionReason: string | null
  cancellationReason: string | null
  cancelledAt: string | null
  createdAt: string
  updatedAt: string
  items: RequisitionItem[]
}

interface Supplier {
  id: string
  name: string
}

interface Warehouse {
  id: string
  name: string
}

const statusConfig: Record<string, { label: string; color: string; bg: string }> = {
  draft: { label: 'Draft', color: 'text-pp-fg-soft', bg: 'bg-pp-surface-2' },
  pending_approval: { label: 'Pending Approval', color: 'text-pp-warning', bg: 'bg-pp-warning-soft' },
  approved: { label: 'Approved', color: 'text-pp-success', bg: 'bg-pp-success-soft' },
  partially_ordered: { label: 'Partially Ordered', color: 'text-pp-info', bg: 'bg-pp-info-soft' },
  ordered: { label: 'Ordered', color: 'text-pp-accent-soft-fg', bg: 'bg-pp-accent-soft' },
  rejected: { label: 'Rejected', color: 'text-pp-danger', bg: 'bg-pp-danger-soft' },
  cancelled: { label: 'Cancelled', color: 'text-pp-fg-muted', bg: 'bg-pp-surface-3' },
}

export default function PurchaseRequisitionDetailPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { id, slug: _slug } = use(params)
  const router = useRouter()
  const { tenantSlug, businessType, currency } = useCompany()
  const canApprove = usePermission('approveRequisitions')
  const canCreate = usePermission('createRequisitions')
  const canManagePurchases = usePermission('managePurchases')

  const [requisition, setRequisition] = useState<RequisitionDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])

  // Inline edit state for header
  const [editPurpose, setEditPurpose] = useState('')
  const [editDepartment, setEditDepartment] = useState('')
  const [editRequiredBy, setEditRequiredBy] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [headerDirty, setHeaderDirty] = useState(false)

  // Add item state
  const [showAddItem, setShowAddItem] = useState(false)
  const [newItemName, setNewItemName] = useState('')
  const [newItemQty, setNewItemQty] = useState('1')
  const [newItemPrice, setNewItemPrice] = useState('0')
  const [newItemSupplierId, setNewItemSupplierId] = useState('')
  const [addingItem, setAddingItem] = useState(false)

  // Convert to PO state
  const [showConvertModal, setShowConvertModal] = useState(false)
  const [convertSupplierId, setConvertSupplierId] = useState('')
  const [convertWarehouseId, setConvertWarehouseId] = useState('')

  // Cancel state
  const [showCancelModal, setShowCancelModal] = useState(false)

  // Reject state
  const [showRejectModal, setShowRejectModal] = useState(false)
  const [rejectReason, setRejectReason] = useState('')

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch(`/api/purchase-requisitions/${id}`)
      if (!res.ok) throw new Error('Not found')
      const data = await res.json()
      setRequisition(data)
      setEditPurpose(data.purpose || '')
      setEditDepartment(data.department || '')
      setEditRequiredBy(data.requiredByDate || '')
      setEditNotes(data.notes || '')
      setHeaderDirty(false)
    } catch {
      toast.error('Failed to load requisition')
    } finally {
      setLoading(false)
    }
  }, [id])

  useRealtimeData(fetchData, { entityType: 'purchase-requisition' })

  useEffect(() => {
    async function loadDropdowns() {
      const [suppRes, whRes] = await Promise.all([
        fetch('/api/suppliers?all=true'),
        fetch('/api/warehouses?all=true'),
      ])
      if (suppRes.ok) {
        const data = await suppRes.json()
        setSuppliers(Array.isArray(data) ? data : data.data || [])
      }
      if (whRes.ok) {
        const data = await whRes.json()
        setWarehouses(Array.isArray(data) ? data : data.data || [])
      }
    }
    loadDropdowns()
  }, [])

  async function saveHeader() {
    if (!requisition || requisition.status !== 'draft') return
    setProcessing(true)
    try {
      const res = await fetch(`/api/purchase-requisitions/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purpose: editPurpose || null,
          department: editDepartment || null,
          requiredByDate: editRequiredBy || null,
          notes: editNotes || null,
        }),
      })
      if (!res.ok) throw new Error('Failed to save')
      toast.success('Saved')
      setHeaderDirty(false)
      fetchData()
    } catch {
      toast.error('Failed to save')
    } finally {
      setProcessing(false)
    }
  }

  async function handleSubmit() {
    setProcessing(true)
    try {
      const res = await fetch(`/api/purchase-requisitions/${id}/submit`, { method: 'POST' })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || 'Failed')
      }
      toast.success('Submitted for approval')
      fetchData()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to submit')
    } finally {
      setProcessing(false)
    }
  }

  async function handleApprove() {
    setProcessing(true)
    try {
      const res = await fetch(`/api/purchase-requisitions/${id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      if (!res.ok) throw new Error('Failed')
      toast.success('Approved')
      fetchData()
    } catch {
      toast.error('Failed to approve')
    } finally {
      setProcessing(false)
    }
  }

  async function handleReject() {
    if (!rejectReason.trim()) return
    setProcessing(true)
    try {
      const res = await fetch(`/api/purchase-requisitions/${id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rejectionReason: rejectReason }),
      })
      if (!res.ok) throw new Error('Failed')
      toast.success('Rejected')
      setShowRejectModal(false)
      setRejectReason('')
      fetchData()
    } catch {
      toast.error('Failed to reject')
    } finally {
      setProcessing(false)
    }
  }

  async function handleCancel(reason: string) {
    setProcessing(true)
    try {
      const res = await fetch(`/api/purchase-requisitions/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', cancellationReason: reason }),
      })
      if (!res.ok) throw new Error('Failed')
      toast.success('Cancelled')
      setShowCancelModal(false)
      fetchData()
    } catch {
      toast.error('Failed to cancel')
    } finally {
      setProcessing(false)
    }
  }

  async function handleDelete() {
    const res = await fetch(`/api/purchase-requisitions/${id}`, { method: 'DELETE' })
    if (res.ok) {
      toast.success('Deleted')
      router.push(`/c/${tenantSlug}/purchase-requisitions`)
    } else {
      toast.error('Failed to delete')
    }
  }

  async function handleAddItem() {
    if (!newItemName.trim()) return
    setAddingItem(true)
    try {
      const res = await fetch(`/api/purchase-requisitions/${id}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemName: newItemName,
          quantity: parseFloat(newItemQty) || 1,
          estimatedUnitPrice: parseFloat(newItemPrice) || 0,
          preferredSupplierId: newItemSupplierId || undefined,
        }),
      })
      if (!res.ok) throw new Error('Failed')
      toast.success('Item added')
      setNewItemName('')
      setNewItemQty('1')
      setNewItemPrice('0')
      setNewItemSupplierId('')
      setShowAddItem(false)
      fetchData()
    } catch {
      toast.error('Failed to add item')
    } finally {
      setAddingItem(false)
    }
  }

  async function handleConvertToPO() {
    if (!convertSupplierId || !convertWarehouseId) {
      toast.error('Supplier and warehouse are required')
      return
    }
    setProcessing(true)
    try {
      const res = await fetch(`/api/purchase-requisitions/${id}/convert-to-po`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierId: convertSupplierId,
          warehouseId: convertWarehouseId,
        }),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || 'Failed')
      }
      const data = await res.json()
      toast.success(`Purchase Order ${data.orderNo} created`)
      setShowConvertModal(false)
      router.push(`/c/${tenantSlug}/purchase-orders/${data.purchaseOrderId}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to convert')
    } finally {
      setProcessing(false)
    }
  }

  async function searchItems(search: string) {
    const params = new URLSearchParams({ pageSize: '15' })
    if (search) params.set('search', search)
    const res = await fetch(`/api/items?${params}`)
    const result = await res.json()
    const data = result.data || result
    return data.map((item: { id: string; name: string; barcode?: string; sku?: string; oemPartNumber?: string; pluCode?: string; costPrice: string }) =>
      buildItemSearchOption(item, businessType, { useCostPrice: true })
    )
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-6 w-6 animate-spin text-pp-primary" />
      </div>
    )
  }

  if (!requisition) {
    return (
      <div className="text-center py-20 text-pp-fg-muted">
        <p>Requisition not found</p>
        <Link
          href={`/c/${tenantSlug}/purchase-requisitions`}
          className="text-pp-primary hover:underline mt-2 inline-flex items-center min-h-[44px] xl:min-h-0"
        >
          Back to list
        </Link>
      </div>
    )
  }

  const status = statusConfig[requisition.status] || statusConfig.draft
  const isDraft = requisition.status === 'draft'
  const isPending = requisition.status === 'pending_approval'
  const isApproved = requisition.status === 'approved' || requisition.status === 'partially_ordered'

  return (
    <div className="space-y-4">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center gap-2 text-sm text-pp-fg-muted">
        <Link
          href={`/c/${tenantSlug}/dashboard`}
          aria-label="Dashboard"
          className="hover:text-pp-fg inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"
        >
          <Home className="h-4 w-4" />
        </Link>
        <ChevronRight className="h-3 w-3 rtl:-scale-x-100" />
        <Link
          href={`/c/${tenantSlug}/purchase-requisitions`}
          className="hover:text-pp-fg inline-flex items-center min-h-[44px] xl:min-h-0"
        >
          Purchase Requisitions
        </Link>
        <ChevronRight className="h-3 w-3 rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium"><bdi dir="ltr">{requisition.requisitionNo}</bdi></span>
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => router.push(`/c/${tenantSlug}/purchase-requisitions`)}
            aria-label="Back to purchase requisitions"
            className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
          >
            <ArrowLeft className="h-4 w-4 rtl:-scale-x-100" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold text-pp-fg"><bdi dir="ltr">{requisition.requisitionNo}</bdi></h1>
            <div className="flex flex-wrap items-center gap-3 mt-1">
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded text-xs font-medium ${status.color} ${status.bg}`}>
                {status.label}
              </span>
              {requisition.requestedByName && (
                <span className="text-sm text-pp-fg-muted">by {requisition.requestedByName}</span>
              )}
              <span className="text-sm text-pp-fg-muted">{formatDate(requisition.createdAt)}</span>
            </div>
          </div>
        </div>

      </div>

      {/* Rejection info */}
      {requisition.status === 'rejected' && requisition.rejectionReason && (
        <div className="bg-pp-danger-soft border border-pp-danger rounded p-4">
          <p className="text-sm font-medium text-pp-danger">Rejected</p>
          <p className="text-sm text-pp-danger mt-1">{requisition.rejectionReason}</p>
        </div>
      )}

      {/* Cancellation info */}
      {requisition.status === 'cancelled' && requisition.cancellationReason && (
        <div className="bg-pp-surface-2 border border-pp-border rounded p-4">
          <p className="text-sm font-medium text-pp-fg">Cancelled</p>
          <p className="text-sm text-pp-fg-muted mt-1">{requisition.cancellationReason}</p>
        </div>
      )}

      {/* Details Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-pp-surface rounded border border-pp-border p-4 space-y-3">
          <h3 className="text-sm font-medium text-pp-fg">Details</h3>
          <div className="space-y-2">
            <div>
              <label className="text-xs text-pp-fg-muted">Purpose</label>
              {isDraft ? (
                <Input
                  value={editPurpose}
                  onChange={e => { setEditPurpose(e.target.value); setHeaderDirty(true) }}
                  placeholder="Purpose of this requisition..."
                  className="w-full mt-1 h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                />
              ) : (
                <p className="text-sm text-pp-fg mt-1">{requisition.purpose || '-'}</p>
              )}
            </div>
            <div>
              <label className="text-xs text-pp-fg-muted">Department</label>
              {isDraft ? (
                <Input
                  value={editDepartment}
                  onChange={e => { setEditDepartment(e.target.value); setHeaderDirty(true) }}
                  placeholder="Department..."
                  className="w-full mt-1 h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                />
              ) : (
                <p className="text-sm text-pp-fg mt-1">{requisition.department || '-'}</p>
              )}
            </div>
          </div>
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-4 space-y-3">
          <h3 className="text-sm font-medium text-pp-fg">Timeline</h3>
          <div className="space-y-2">
            <div>
              <label className="text-xs text-pp-fg-muted">Required By Date</label>
              {isDraft ? (
                <Input
                  type="date"
                  value={editRequiredBy}
                  onChange={e => { setEditRequiredBy(e.target.value); setHeaderDirty(true) }}
                  className="w-full mt-1 h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                />
              ) : (
                <p className="text-sm text-pp-fg mt-1">{requisition.requiredByDate ? formatDate(requisition.requiredByDate) : '-'}</p>
              )}
            </div>
            <div>
              <label className="text-xs text-pp-fg-muted">Notes</label>
              {isDraft ? (
                <textarea
                  value={editNotes}
                  onChange={e => { setEditNotes(e.target.value); setHeaderDirty(true) }}
                  rows={2}
                  placeholder="Additional notes..."
                  className="w-full mt-1 px-3 py-2 border border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted resize-none"
                />
              ) : (
                <p className="text-sm text-pp-fg mt-1">{requisition.notes || '-'}</p>
              )}
            </div>
            {requisition.costCenterName && (
              <div>
                <label className="text-xs text-pp-fg-muted">Cost Center</label>
                <p className="text-sm text-pp-fg mt-1">{requisition.costCenterName}</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Items */}
      <div className="bg-pp-surface rounded border border-pp-border">
        <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-pp-border">
          <h3 className="text-sm font-medium text-pp-fg">
            Items ({requisition.items.length})
          </h3>
          {isDraft && canCreate && (
            <Button
              type="button"
              size="sm"
              onClick={() => setShowAddItem(!showAddItem)}
              className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              <Plus className="h-3.5 w-3.5" /> Add Item
            </Button>
          )}
        </div>

        {/* Add item form */}
        {showAddItem && (
          <div className="p-4 bg-pp-surface-2 border-b border-pp-border space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <label className="text-xs text-pp-fg-muted">Item</label>
                <AsyncCreatableSelect
                  fetchOptions={searchItems}
                  cacheKey="purchase-requisition-items"
                  value=""
                  onChange={(value, option) => {
                    if (option) {
                      setNewItemName(option.label)
                      if (option.data?.costPrice) {
                        setNewItemPrice(String(option.data.costPrice))
                      }
                    }
                  }}
                  onCreateNew={(name) => setNewItemName(name)}
                  placeholder="Search items..."
                  createLabel="Use custom name"
                />
                {newItemName && (
                  <p className="text-xs text-pp-fg-muted mt-1">Selected: {newItemName}</p>
                )}
              </div>
              <div>
                <label className="text-xs text-pp-fg-muted">Quantity</label>
                <Input
                  type="number"
                  value={newItemQty}
                  onChange={e => setNewItemQty(e.target.value)}
                  min="0.001"
                  step="any"
                  className="w-full mt-1 h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                />
              </div>
              <div>
                <label className="text-xs text-pp-fg-muted">Est. Unit Price</label>
                <Input
                  type="number"
                  value={newItemPrice}
                  onChange={e => setNewItemPrice(e.target.value)}
                  min="0"
                  step={moneyInputStep(currency)}
                  className="w-full mt-1 h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                />
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowAddItem(false)}
                className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-fg dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleAddItem}
                disabled={!newItemName.trim() || addingItem}
                className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
              >
                {addingItem && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Add
              </Button>
            </div>
          </div>
        )}

        <div className="overflow-auto max-h-[70dvh]">
          <table className="w-full text-xs md:text-sm">
            <thead className="sticky top-0 z-10 bg-pp-surface-2">
              <tr className="border-b border-pp-border bg-pp-surface-2">
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted">Item</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">Quantity</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">Ordered</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">Unit Price</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">Total</th>
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted">Supplier</th>
              </tr>
            </thead>
            <tbody>
              {requisition.items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-pp-fg-muted">
                    No items added yet
                  </td>
                </tr>
              ) : (
                requisition.items.map(item => (
                  <tr key={item.id} className="border-b border-pp-border">
                    <td className="px-4 py-3 font-medium text-pp-fg">{formatItemLabel({ name: item.itemName, barcode: item.itemBarcode, sku: item.itemSku, oemPartNumber: item.itemOemPartNumber, pluCode: item.itemPluCode }, businessType)}</td>
                    <td className="px-4 py-3 text-end">{parseFloat(item.quantity)}</td>
                    <td className="px-4 py-3 text-end">
                      {parseFloat(item.orderedQuantity) > 0 ? (
                        <span className={parseFloat(item.orderedQuantity) >= parseFloat(item.quantity) ? 'text-pp-success' : 'text-pp-primary'}>
                          {parseFloat(item.orderedQuantity)}
                        </span>
                      ) : '-'}
                    </td>
                    <td className="px-4 py-3 text-end">{displayMoney(parseFloat(item.estimatedUnitPrice), currency, { symbol: true })}</td>
                    <td className="px-4 py-3 text-end font-medium">{displayMoney(parseFloat(item.estimatedTotal), currency, { symbol: true })}</td>
                    <td className="px-4 py-3 text-pp-fg-muted">{item.preferredSupplierName || '-'}</td>
                  </tr>
                ))
              )}
            </tbody>
            {requisition.items.length > 0 && (
              <tfoot>
                <tr className="bg-pp-surface-2">
                  <td colSpan={4} className="px-4 py-3 text-end font-medium text-pp-fg">Estimated Total</td>
                  <td className="px-4 py-3 text-end font-bold text-pp-fg">{displayMoney(parseFloat(requisition.estimatedTotal), currency, { symbol: true })}</td>
                  <td></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Approval info */}
      {requisition.approvedAt && (
        <div className="bg-pp-success-soft border border-pp-success rounded p-4">
          <p className="text-sm font-medium text-pp-success">
            Approved on {formatDate(requisition.approvedAt)}
          </p>
          {requisition.approvalNotes && (
            <p className="text-sm text-pp-success mt-1">{requisition.approvalNotes}</p>
          )}
        </div>
      )}

      {/* Reject Modal */}
      <Modal
        isOpen={showRejectModal}
        onClose={() => { if (!processing) setShowRejectModal(false) }}
        title="Reject Requisition"
        size="sm"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={processing}
              onClick={() => { if (!processing) { setShowRejectModal(false); setRejectReason('') } }}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => { if (showRejectModal) handleReject() }}
              disabled={!rejectReason.trim() || processing || !showRejectModal}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-danger text-pp-primary-fg hover:bg-pp-danger active:bg-pp-danger"
            >
              {processing ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Reject'}
            </Button>
          </div>
        }
      >
        <textarea
          value={rejectReason}
          onChange={e => setRejectReason(e.target.value)}
          placeholder="Reason for rejection..."
          rows={3}
          className="w-full px-3 py-2 border border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted resize-none"
        />
      </Modal>

      {/* Convert to PO Modal */}
      <Modal
        isOpen={showConvertModal}
        onClose={() => { if (!processing) setShowConvertModal(false) }}
        title="Create Purchase Order"
        size="sm"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={processing}
              onClick={() => setShowConvertModal(false)}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => { if (showConvertModal) handleConvertToPO() }}
              disabled={!convertSupplierId || !convertWarehouseId || processing || !showConvertModal}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {processing && <Loader2 className="h-4 w-4 animate-spin" />}
              Create PO
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="text-xs text-pp-fg-muted">Supplier *</label>
            <select
              value={convertSupplierId}
              onChange={e => setConvertSupplierId(e.target.value)}
              className="w-full mt-1 px-3 py-2 min-h-[44px] xl:min-h-0 border border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg"
            >
              <option value="">Select supplier...</option>
              {suppliers.map(s => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs text-pp-fg-muted">Warehouse *</label>
            <select
              value={convertWarehouseId}
              onChange={e => setConvertWarehouseId(e.target.value)}
              className="w-full mt-1 px-3 py-2 min-h-[44px] xl:min-h-0 border border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg"
            >
              <option value="">Select warehouse...</option>
              {warehouses.map(w => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
        </div>
      </Modal>

      <DetailPageActions actions={(() => {
        const a: ActionConfig[] = []
        if (isDraft && canCreate) {
          a.push({
            key: 'delete',
            label: 'Delete',
            icon: <Trash2 className="h-4 w-4" />,
            variant: 'danger',
            position: 'left',
            onClick: handleDelete,
            confirmation: {
              title: 'Delete Requisition',
              message: `Delete draft requisition ${requisition.requisitionNo}? This cannot be undone.`,
              variant: 'danger',
              confirmText: 'Delete',
            },
          })
          if (headerDirty) {
            a.push({
              key: 'save',
              label: 'Save',
              icon: <Save className="h-4 w-4" />,
              variant: 'outline',
              onClick: saveHeader,
            })
          }
          a.push({
            key: 'submit',
            label: 'Submit',
            icon: <Send className="h-4 w-4" />,
            variant: 'primary',
            onClick: handleSubmit,
            confirmation: {
              title: 'Submit Requisition',
              message: `Submit ${requisition.requisitionNo} for approval?`,
              variant: 'success',
              confirmText: 'Submit',
            },
          })
        }
        if (isPending && canApprove) {
          a.push({
            key: 'reject',
            label: 'Reject',
            icon: <XCircle className="h-4 w-4" />,
            variant: 'danger',
            position: 'left',
            onClick: () => setShowRejectModal(true),
          })
          a.push({
            key: 'approve',
            label: 'Approve',
            icon: <CheckCircle className="h-4 w-4" />,
            variant: 'success',
            onClick: handleApprove,
            confirmation: {
              title: 'Approve Requisition',
              message: `Approve ${requisition.requisitionNo}?`,
              variant: 'success',
              confirmText: 'Approve',
            },
          })
        }
        if (isApproved && canManagePurchases) {
          a.push({
            key: 'convert',
            label: 'Create Purchase Order',
            icon: <ShoppingCart className="h-4 w-4" />,
            variant: 'primary',
            onClick: () => setShowConvertModal(true),
          })
        }
        return a
      })()} />

      {/* Cancellation Modal */}
      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        onConfirm={handleCancel}
        title="Cancel Requisition"
        itemName={requisition.requisitionNo}
        processing={processing}
      />
    </div>
  )
}

'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useEffect, useCallback, use } from 'react'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { useTranslations } from 'next-intl'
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

function PurchaseRequisitionDetailPageInner({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const moneyLocale = useMoneyLocale()
  const { id, slug: _slug } = use(params)
  const t = useTranslations('purchasing')
  const tUi = useTranslations('ui')
  const tCommon = useTranslations('common')
  const router = useRouter()
  const { tenantSlug, businessType, currency } = useCompany()
  const canApprove = usePermission('approveRequisitions')
  const canCreate = usePermission('createRequisitions')
  const canManagePurchases = usePermission('managePurchases')

  const statusConfig: Record<string, { label: string; color: string; bg: string }> = {
    draft: { label: tUi('status.draft'), color: 'text-pp-fg-soft', bg: 'bg-pp-surface-2' },
    pending_approval: { label: t('requisitions.statuses.pendingApproval'), color: 'text-pp-warning', bg: 'bg-pp-warning-soft' },
    approved: { label: tUi('status.approved'), color: 'text-pp-success', bg: 'bg-pp-success-soft' },
    partially_ordered: { label: t('requisitions.statuses.partiallyOrdered'), color: 'text-pp-info', bg: 'bg-pp-info-soft' },
    ordered: { label: t('requisitions.statuses.ordered'), color: 'text-pp-accent-soft-fg', bg: 'bg-pp-accent-soft' },
    rejected: { label: t('common.statuses.rejected'), color: 'text-pp-danger', bg: 'bg-pp-danger-soft' },
    cancelled: { label: tUi('status.cancelled'), color: 'text-pp-fg-muted', bg: 'bg-pp-surface-3' },
  }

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
      toast.error(t('requisitions.detail.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [id, t])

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
      if (!res.ok) throw new Error(t('requisitions.detail.saveFailed'))
      toast.success(t('requisitions.detail.saved'))
      setHeaderDirty(false)
      fetchData()
    } catch {
      toast.error(t('requisitions.detail.saveFailed'))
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
        throw new Error(err.error || t('requisitions.detail.failed'))
      }
      toast.success(t('requisitions.detail.submitted'))
      fetchData()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('requisitions.detail.submitFailed'))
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
      toast.success(t('requisitions.detail.approved'))
      fetchData()
    } catch {
      toast.error(t('requisitions.detail.approveFailed'))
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
      toast.success(t('requisitions.detail.rejected'))
      setShowRejectModal(false)
      setRejectReason('')
      fetchData()
    } catch {
      toast.error(t('requisitions.detail.rejectFailed'))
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
      toast.success(t('requisitions.detail.cancelled'))
      setShowCancelModal(false)
      fetchData()
    } catch {
      toast.error(t('requisitions.detail.cancelFailed'))
    } finally {
      setProcessing(false)
    }
  }

  async function handleDelete() {
    const res = await fetch(`/api/purchase-requisitions/${id}`, { method: 'DELETE' })
    if (res.ok) {
      toast.success(t('requisitions.detail.deleted'))
      router.push(`/c/${tenantSlug}/purchase-requisitions`)
    } else {
      toast.error(t('requisitions.detail.deleteFailed'))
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
      toast.success(t('requisitions.detail.itemAdded'))
      setNewItemName('')
      setNewItemQty('1')
      setNewItemPrice('0')
      setNewItemSupplierId('')
      setShowAddItem(false)
      fetchData()
    } catch {
      toast.error(t('requisitions.detail.addItemFailed'))
    } finally {
      setAddingItem(false)
    }
  }

  async function handleConvertToPO() {
    if (!convertSupplierId || !convertWarehouseId) {
      toast.error(t('requisitions.detail.supplierWarehouseRequired'))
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
        throw new Error(err.error || t('requisitions.detail.failed'))
      }
      const data = await res.json()
      toast.success(t('requisitions.detail.poCreated', { orderNo: data.orderNo }))
      setShowConvertModal(false)
      router.push(`/c/${tenantSlug}/purchase-orders/${data.purchaseOrderId}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('requisitions.detail.convertFailed'))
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
        <p>{t('requisitions.detail.notFound')}</p>
        <Link
          href={`/c/${tenantSlug}/purchase-requisitions`}
          className="text-pp-primary hover:underline mt-2 inline-flex items-center min-h-[44px] xl:min-h-0"
        >
          {tUi('pageHeader.backToList')}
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
          aria-label={t('common.dashboard')}
          className="hover:text-pp-fg inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"
        >
          <Home className="h-4 w-4" />
        </Link>
        <ChevronRight className="h-3 w-3 rtl:-scale-x-100" />
        <Link
          href={`/c/${tenantSlug}/purchase-requisitions`}
          className="hover:text-pp-fg inline-flex items-center min-h-[44px] xl:min-h-0"
        >
          {t('requisitions.detail.breadcrumb')}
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
            aria-label={t('requisitions.detail.backAria')}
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
                <span className="text-sm text-pp-fg-muted">{t('requisitions.detail.requestedBy', { name: requisition.requestedByName })}</span>
              )}
              <span className="text-sm text-pp-fg-muted">{formatDate(requisition.createdAt)}</span>
            </div>
          </div>
        </div>

      </div>

      {/* Rejection info */}
      {requisition.status === 'rejected' && requisition.rejectionReason && (
        <div className="bg-pp-danger-soft border border-pp-danger rounded p-4">
          <p className="text-sm font-medium text-pp-danger">{t('requisitions.detail.rejected')}</p>
          <p className="text-sm text-pp-danger mt-1">{requisition.rejectionReason}</p>
        </div>
      )}

      {/* Cancellation info */}
      {requisition.status === 'cancelled' && requisition.cancellationReason && (
        <div className="bg-pp-surface-2 border border-pp-border rounded p-4">
          <p className="text-sm font-medium text-pp-fg">{t('requisitions.detail.cancelled')}</p>
          <p className="text-sm text-pp-fg-muted mt-1">{requisition.cancellationReason}</p>
        </div>
      )}

      {/* Details Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-pp-surface rounded border border-pp-border p-4 space-y-3">
          <h3 className="text-sm font-medium text-pp-fg">{t('requisitions.detail.details')}</h3>
          <div className="space-y-2">
            <div>
              <label className="text-xs text-pp-fg-muted">{t('requisitions.detail.purpose')}</label>
              {isDraft ? (
                <Input
                  value={editPurpose}
                  onChange={e => { setEditPurpose(e.target.value); setHeaderDirty(true) }}
                  placeholder={t('requisitions.detail.purposePlaceholder')}
                  className="w-full mt-1 h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                />
              ) : (
                <p className="text-sm text-pp-fg mt-1">{requisition.purpose || '-'}</p>
              )}
            </div>
            <div>
              <label className="text-xs text-pp-fg-muted">{t('requisitions.detail.department')}</label>
              {isDraft ? (
                <Input
                  value={editDepartment}
                  onChange={e => { setEditDepartment(e.target.value); setHeaderDirty(true) }}
                  placeholder={t('requisitions.detail.departmentPlaceholder')}
                  className="w-full mt-1 h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                />
              ) : (
                <p className="text-sm text-pp-fg mt-1">{requisition.department || '-'}</p>
              )}
            </div>
          </div>
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-4 space-y-3">
          <h3 className="text-sm font-medium text-pp-fg">{t('requisitions.detail.timeline')}</h3>
          <div className="space-y-2">
            <div>
              <label className="text-xs text-pp-fg-muted">{t('common.requiredByDate')}</label>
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
              <label className="text-xs text-pp-fg-muted">{t('common.notes')}</label>
              {isDraft ? (
                <textarea
                  value={editNotes}
                  onChange={e => { setEditNotes(e.target.value); setHeaderDirty(true) }}
                  rows={2}
                  placeholder={t('requisitions.detail.notesPlaceholder')}
                  className="w-full mt-1 px-3 py-2 border border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted resize-none"
                />
              ) : (
                <p className="text-sm text-pp-fg mt-1">{requisition.notes || '-'}</p>
              )}
            </div>
            {requisition.costCenterName && (
              <div>
                <label className="text-xs text-pp-fg-muted">{t('common.costCenter')}</label>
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
            {t('requisitions.detail.itemsTitle', { count: requisition.items.length, countText: String(requisition.items.length) })}
          </h3>
          {isDraft && canCreate && (
            <Button
              type="button"
              size="sm"
              onClick={() => setShowAddItem(!showAddItem)}
              className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              <Plus className="h-3.5 w-3.5" /> {t('requisitions.detail.addItem')}
            </Button>
          )}
        </div>

        {/* Add item form */}
        {showAddItem && (
          <div className="p-4 bg-pp-surface-2 border-b border-pp-border space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <label className="text-xs text-pp-fg-muted">{t('requisitions.detail.item')}</label>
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
                  placeholder={t('requisitions.detail.searchItems')}
                  createLabel={t('requisitions.detail.useCustomName')}
                />
                {newItemName && (
                  <p className="text-xs text-pp-fg-muted mt-1">{t('requisitions.detail.selected', { name: newItemName })}</p>
                )}
              </div>
              <div>
                <label className="text-xs text-pp-fg-muted">{t('requisitions.detail.quantity')}</label>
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
                <label className="text-xs text-pp-fg-muted">{t('requisitions.detail.estUnitPrice')}</label>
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
                {tCommon('cancel')}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleAddItem}
                disabled={!newItemName.trim() || addingItem}
                className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
              >
                {addingItem && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {t('requisitions.detail.add')}
              </Button>
            </div>
          </div>
        )}

        <div className="overflow-auto max-h-[70dvh]">
          <table className="w-full text-[12px] md:text-sm">
            <thead className="sticky top-0 z-10 bg-pp-surface-2">
              <tr className="border-b border-pp-border bg-pp-surface-2">
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('requisitions.detail.columnItem')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('requisitions.detail.columnQuantity')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('requisitions.detail.columnOrdered')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('requisitions.detail.columnUnitPrice')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('requisitions.detail.columnTotal')}</th>
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('requisitions.detail.columnSupplier')}</th>
              </tr>
            </thead>
            <tbody>
              {requisition.items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-pp-fg-muted">
                    {t('requisitions.detail.noItems')}
                  </td>
                </tr>
              ) : (
                requisition.items.map(item => (
                  <tr key={item.id} className="border-b border-pp-border">
                    <td className="px-4 py-3 font-medium text-pp-fg text-[12px] md:text-sm whitespace-nowrap">{formatItemLabel({ name: item.itemName, barcode: item.itemBarcode, sku: item.itemSku, oemPartNumber: item.itemOemPartNumber, pluCode: item.itemPluCode }, businessType)}</td>
                    <td className="px-4 py-3 text-end text-[12px] md:text-sm whitespace-nowrap">{parseFloat(item.quantity)}</td>
                    <td className="px-4 py-3 text-end text-[12px] md:text-sm whitespace-nowrap">
                      {parseFloat(item.orderedQuantity) > 0 ? (
                        <span className={parseFloat(item.orderedQuantity) >= parseFloat(item.quantity) ? 'text-pp-success' : 'text-pp-primary'}>
                          {parseFloat(item.orderedQuantity)}
                        </span>
                      ) : '-'}
                    </td>
                    <td className="px-4 py-3 text-end text-[12px] md:text-sm whitespace-nowrap">{displayMoney(parseFloat(item.estimatedUnitPrice), currency, { symbol: true, locale: moneyLocale })}</td>
                    <td className="px-4 py-3 text-end font-medium text-[12px] md:text-sm whitespace-nowrap">{displayMoney(parseFloat(item.estimatedTotal), currency, { symbol: true, locale: moneyLocale })}</td>
                    <td className="px-4 py-3 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{item.preferredSupplierName || '-'}</td>
                  </tr>
                ))
              )}
            </tbody>
            {requisition.items.length > 0 && (
              <tfoot>
                <tr className="bg-pp-surface-2">
                  <td colSpan={4} className="px-4 py-3 text-end font-medium text-pp-fg text-[12px] md:text-sm whitespace-nowrap">{t('requisitions.detail.estimatedTotal')}</td>
                  <td className="px-4 py-3 text-end font-bold text-pp-fg text-[12px] md:text-sm whitespace-nowrap">{displayMoney(parseFloat(requisition.estimatedTotal), currency, { symbol: true, locale: moneyLocale })}</td>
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
            {t('requisitions.detail.approvedOn', { date: formatDate(requisition.approvedAt) })}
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
        title={t('requisitions.detail.rejectTitle')}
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
              {tCommon('cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => { if (showRejectModal) handleReject() }}
              disabled={!rejectReason.trim() || processing || !showRejectModal}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-danger text-pp-primary-fg hover:bg-pp-danger active:bg-pp-danger"
            >
              {processing ? <Loader2 className="h-4 w-4 animate-spin" /> : t('requisitions.detail.actionReject')}
            </Button>
          </div>
        }
      >
        <textarea
          value={rejectReason}
          onChange={e => setRejectReason(e.target.value)}
          placeholder={t('requisitions.detail.rejectPlaceholder')}
          rows={3}
          className="w-full px-3 py-2 border border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted resize-none"
        />
      </Modal>

      {/* Convert to PO Modal */}
      <Modal
        isOpen={showConvertModal}
        onClose={() => { if (!processing) setShowConvertModal(false) }}
        title={t('requisitions.detail.createPoTitle')}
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
              {tCommon('cancel')}
            </Button>
            <Button
              type="button"
              onClick={() => { if (showConvertModal) handleConvertToPO() }}
              disabled={!convertSupplierId || !convertWarehouseId || processing || !showConvertModal}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {processing && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('requisitions.detail.createPoButton')}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="text-xs text-pp-fg-muted">{t('requisitions.detail.supplierRequired')}</label>
            <select
              value={convertSupplierId}
              onChange={e => setConvertSupplierId(e.target.value)}
              className="w-full mt-1 px-3 py-2 min-h-[44px] xl:min-h-0 border border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg"
            >
              <option value="">{t('requisitions.detail.selectSupplier')}</option>
              {suppliers.map(s => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs text-pp-fg-muted">{t('requisitions.detail.warehouseRequired')}</label>
            <select
              value={convertWarehouseId}
              onChange={e => setConvertWarehouseId(e.target.value)}
              className="w-full mt-1 px-3 py-2 min-h-[44px] xl:min-h-0 border border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg"
            >
              <option value="">{t('requisitions.detail.selectWarehouse')}</option>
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
            label: tCommon('delete'),
            icon: <Trash2 className="h-4 w-4" />,
            variant: 'danger',
            position: 'left',
            onClick: handleDelete,
            confirmation: {
              title: t('requisitions.detail.confirmDeleteTitle'),
              message: t('requisitions.detail.confirmDeleteMessage', { requisitionNo: requisition.requisitionNo }),
              variant: 'danger',
              confirmText: tCommon('delete'),
            },
          })
          if (headerDirty) {
            a.push({
              key: 'save',
              label: tCommon('save'),
              icon: <Save className="h-4 w-4" />,
              variant: 'outline',
              onClick: saveHeader,
            })
          }
          a.push({
            key: 'submit',
            label: t('requisitions.detail.actionSubmit'),
            icon: <Send className="h-4 w-4" />,
            variant: 'primary',
            onClick: handleSubmit,
            confirmation: {
              title: t('requisitions.detail.confirmSubmitTitle'),
              message: t('requisitions.detail.confirmSubmitMessage', { requisitionNo: requisition.requisitionNo }),
              variant: 'success',
              confirmText: t('requisitions.detail.actionSubmit'),
            },
          })
        }
        if (isPending && canApprove) {
          a.push({
            key: 'reject',
            label: t('requisitions.detail.actionReject'),
            icon: <XCircle className="h-4 w-4" />,
            variant: 'danger',
            position: 'left',
            onClick: () => setShowRejectModal(true),
          })
          a.push({
            key: 'approve',
            label: t('requisitions.detail.actionApprove'),
            icon: <CheckCircle className="h-4 w-4" />,
            variant: 'success',
            onClick: handleApprove,
            confirmation: {
              title: t('requisitions.detail.confirmApproveTitle'),
              message: t('requisitions.detail.confirmApproveMessage', { requisitionNo: requisition.requisitionNo }),
              variant: 'success',
              confirmText: t('requisitions.detail.actionApprove'),
            },
          })
        }
        if (isApproved && canManagePurchases) {
          a.push({
            key: 'convert',
            label: t('requisitions.detail.actionCreatePo'),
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
        title={t('requisitions.detail.cancelTitle')}
        itemName={requisition.requisitionNo}
        processing={processing}
      />
    </div>
  )
}

export default function PurchaseRequisitionDetailPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  return (
    <CompanyScopeGuard>
      <PurchaseRequisitionDetailPageInner params={params} />
    </CompanyScopeGuard>
  )
}

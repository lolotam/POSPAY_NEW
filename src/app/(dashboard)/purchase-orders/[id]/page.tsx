'use client'
import { useFormatting } from '@/hooks/useFormatting'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { useRouter, useParams } from 'next/navigation'
import {
  ChevronDown, ChevronRight, Heart, RotateCw, MoreHorizontal,
  Printer, Trash2, Plus, Building2, Warehouse, Calendar,
  User, Package, ChevronUp, Paperclip, Tag, X,
  PackageCheck, TruckIcon, FileIcon
} from 'lucide-react'
import { useRealtimeData } from '@/hooks'
import { attachmentUrlOf } from '@/lib/files/attachment-url'
import { CancellationReasonModal, ItemModal, SupplierModal, ReceiveItemsModal, ReceiveItemData, CreatePurchaseInvoiceModal } from '@/components/modals'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatDate } from '@/lib/utils/date-format'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { LinkField, LinkFieldOption } from '@/components/ui/link-field'
import { formatItemLabel, buildItemSearchOption } from '@/lib/utils/item-display'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { PrintPreview, PurchaseOrderTemplate } from '@/components/print'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'

interface OrderItem {
  id: string
  itemId: string | null
  itemName: string
  itemSku: string | null
  itemBarcode: string | null
  itemOemPartNumber: string | null
  itemPluCode: string | null
  quantity: string
  receivedQuantity: string
  unitPrice: string
  tax: string
  total: string
}

interface PurchaseOrder {
  branchTimeZone?: string | null
  currencyCode?: string
  id: string
  orderNo: string
  supplierId: string
  supplierName: string | null
  warehouseId: string
  warehouseName: string | null
  expectedDeliveryDate: string | null
  subtotal: string
  taxAmount: string
  total: string
  status: 'draft' | 'submitted' | 'confirmed' | 'partially_received' | 'fully_received' | 'invoice_created' | 'cancelled'
  notes: string | null
  createdBy: string | null
  createdByName: string | null
  approvedBy: string | null
  approvedAt: string | null
  cancellationReason: string | null
  cancelledAt: string | null
  createdAt: string
  updatedAt: string
  items: OrderItem[]
  linkedInvoices: LinkedInvoice[]
}

interface LinkedInvoice {
  id: string
  purchaseNo: string
  status: string
  total: string
}

interface Item {
  id: string
  name: string
  sku: string | null
  barcode?: string | null
  oemPartNumber?: string | null
  pluCode?: string | null
  costPrice: string
  sellingPrice: string
}

interface Warehouse {
  id: string
  name: string
}

interface Category {
  id: string
  name: string
}

interface Supplier {
  id: string
  name: string
}

interface EditableItem {
  id: string
  itemId: string
  itemName: string
  itemSku: string | null
  itemBarcode: string | null
  itemPartNumber: string | null
  quantity: number
  unitPrice: number
  total: number
  isNew?: boolean
}

interface ReceiptRecord {
  id: string
  receiptNo: string
  receiptDate: string
  status: 'draft' | 'completed' | 'cancelled'
  supplierInvoiceNo: string | null
  receivedByName: string | null
  notes: string | null
  cancellationReason: string | null
  createdAt: string
  totalItems: number
  totalQtyReceived: number
  items: {
    id: string
    itemName: string
    itemSku: string | null
    itemBarcode: string | null
    itemOemPartNumber: string | null
    itemPluCode: string | null
    quantityReceived: string
    quantityAccepted: string
    quantityRejected: string
  }[]
}

export default function PurchaseOrderDetailPage() {
  const params = useParams()
  const t = useTranslations('purchasing')
  const formatting = useFormatting()
  const tUi = useTranslations('ui')
  const tCommon = useTranslations('common')
  const id = params.id as string
  const router = useRouter()
  const { tenantSlug, businessType, tenantName, currency } = useCompany()
  const isCreateMode = id === 'new'

  const statusConfig: Record<string, { label: string; color: string; bgColor: string; dotColor: string }> = {
    draft: { label: tUi('status.draft'), color: 'text-pp-fg-soft', bgColor: 'bg-pp-surface-2 border-pp-border', dotColor: 'bg-pp-fg-soft' },
    submitted: { label: tUi('status.submitted'), color: 'text-pp-info', bgColor: 'bg-pp-info-soft border-pp-info', dotColor: 'bg-pp-info' },
    confirmed: { label: t('purchaseOrders.statuses.toReceive'), color: 'text-pp-warning', bgColor: 'bg-pp-warning-soft border-pp-warning', dotColor: 'bg-pp-warning' },
    partially_received: { label: t('purchaseOrders.statuses.partiallyReceived'), color: 'text-pp-accent-soft-fg', bgColor: 'bg-pp-accent-soft border-pp-accent', dotColor: 'bg-pp-accent' },
    fully_received: { label: t('purchaseOrders.statuses.fullyReceived'), color: 'text-pp-primary', bgColor: 'bg-pp-surface-2 border-pp-primary', dotColor: 'bg-pp-primary' },
    invoice_created: { label: tUi('status.completed'), color: 'text-pp-success', bgColor: 'bg-pp-success-soft border-pp-success', dotColor: 'bg-pp-success' },
    cancelled: { label: tUi('status.cancelled'), color: 'text-pp-fg-muted', bgColor: 'bg-pp-surface-3 border-pp-border-strong', dotColor: 'bg-pp-fg-muted' },
  }

  const [order, setOrder] = useState<PurchaseOrder | null>(null)
  const [loading, setLoading] = useState(!isCreateMode)
  const [saving, setSaving] = useState(false)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)

  // Data
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [costCenters, setCostCenters] = useState<{ id: string; name: string }[]>([])

  // UI State
  const [liked, setLiked] = useState(false)
  const [showMenuDropdown, setShowMenuDropdown] = useState(false)
  const [showMoreDropdown, setShowMoreDropdown] = useState(false)

  // Receiving history
  const [receipts, setReceipts] = useState<ReceiptRecord[]>([])
  const [receiptsLoading, setReceiptsLoading] = useState(false)

  // Collapsible sections
  const [sectionsOpen, setSectionsOpen] = useState({
    supplier: true,
    items: true,
    totals: true,
    receivingHistory: false,
    moreInfo: true,
  })

  // Create mode state
  const [createFormData, setCreateFormData] = useState({
    supplierId: '',
    supplierName: '',
    warehouseId: '',
    expectedDeliveryDate: '',
    notes: '',
  })
  const [showCreateSupplierModal, setShowCreateSupplierModal] = useState(false)
  const [pendingSupplierName, setPendingSupplierName] = useState('')

  // Edit mode state
  const [editingItems, setEditingItems] = useState<EditableItem[]>([])
  const [deletedItemNames, setDeletedItemNames] = useState<string[]>([])
  const [headerForm, setHeaderForm] = useState({
    warehouseId: '',
    expectedDeliveryDate: '',
    notes: '',
  })

  // Modals
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false)
  const [showConfirmConfirm, setShowConfirmConfirm] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [showItemModal, setShowItemModal] = useState(false)
  const [showReceiveModal, setShowReceiveModal] = useState(false)
  const [showCreateInvoiceModal, setShowCreateInvoiceModal] = useState(false)
  const [showPrintPreview, setShowPrintPreview] = useState(false)
  const [itemInitialName, setItemInitialName] = useState('')
  const [pendingItemRowIndex, setPendingItemRowIndex] = useState<number | null>(null)

  // Attachments
  const [attachments, setAttachments] = useState<Array<{
    id: string; fileName: string; fileType: string; fileSize: number;
    contentUrl?: string | null; filePath?: string | null; createdAt: string; uploadedByUser?: { fullName: string } | null
  }>>([])
  const [uploadingAttachment, setUploadingAttachment] = useState(false)

  // Tags
  const [tags, setTags] = useState<string[]>([])
  const [newTag, setNewTag] = useState('')
  const [showTagInput, setShowTagInput] = useState(false)

  const fetchOrder = useCallback(async () => {
    try {
      const res = await fetch(`/api/purchase-orders/${id}`)
      if (res.ok) {
        const data = await res.json()
        setOrder(data)
        setHeaderForm({
          warehouseId: data.warehouseId || '',
          expectedDeliveryDate: data.expectedDeliveryDate || '',
          notes: data.notes || '',
        })
        setEditingItems(data.items.map((item: OrderItem) => ({
          id: item.id,
          itemId: item.itemId || '',
          itemName: item.itemName,
          itemSku: item.itemSku,
          itemBarcode: item.itemBarcode || null,
          itemPartNumber: item.itemOemPartNumber || item.itemPluCode || null,
          quantity: parseFloat(item.quantity) || 0,
          unitPrice: parseFloat(item.unitPrice) || 0,
          total: parseFloat(item.total) || 0,
        })))
        setHasUnsavedChanges(false)
        try { setTags(data.tags ? JSON.parse(data.tags) : []) } catch { setTags([]) }
      } else {
        toast.error(t('purchaseOrders.detail.loadFailed'))
        router.push(tenantSlug ? `/c/${tenantSlug}/purchase-orders` : '/purchase-orders')
      }
    } catch (error) {
      console.error('Error fetching order:', error)
      toast.error(t('purchaseOrders.detail.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [id, router, tenantSlug, t])

  useEffect(() => {
    async function fetchData() {
      const [warehousesRes, categoriesRes, costCentersRes] = await Promise.all([
        fetch('/api/warehouses?all=true'),
        fetch('/api/categories?all=true'),
        fetch('/api/accounting/cost-centers?all=true'),
      ])
      if (warehousesRes.ok) setWarehouses(await warehousesRes.json())
      if (categoriesRes.ok) setCategories(await categoriesRes.json())
      if (costCentersRes.ok) {
        const data = await costCentersRes.json()
        setCostCenters(Array.isArray(data) ? data.filter((cc: { isGroup: boolean; isActive: boolean }) => !cc.isGroup && cc.isActive) : [])
      }
    }
    fetchData()
    if (!isCreateMode) fetchAttachments()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useRealtimeData(fetchOrder, { entityType: ['purchase-order', 'purchase-receipt'], enabled: !isCreateMode })

  // Fetch receipts when receiving history section opens
  const fetchReceipts = useCallback(async () => {
    if (isCreateMode) return
    setReceiptsLoading(true)
    try {
      const res = await fetch(`/api/purchase-orders/${id}/receipts`)
      if (res.ok) {
        const data = await res.json()
        setReceipts(data)
      }
    } catch {
      // silent
    } finally {
      setReceiptsLoading(false)
    }
  }, [id, isCreateMode])

  useEffect(() => {
    if (sectionsOpen.receivingHistory && receipts.length === 0 && !receiptsLoading) {
      fetchReceipts()
    }
  }, [sectionsOpen.receivingHistory, receipts.length, receiptsLoading, fetchReceipts])

  // Supplier search
  const searchSuppliers = useCallback(async (searchTerm: string): Promise<LinkFieldOption[]> => {
    const params = new URLSearchParams({ pageSize: '15' })
    if (searchTerm) params.set('search', searchTerm)
    const res = await fetch(`/api/suppliers?${params}`)
    if (!res.ok) {
      console.error('Failed to fetch suppliers:', res.status)
      return []
    }
    const result = await res.json()
    const data = Array.isArray(result) ? result : (result.data || [])
    return data.map((s: Supplier) => ({ value: s.id, label: s.name }))
  }, [])

  // Item search
  const searchItems = useCallback(async (searchTerm: string): Promise<LinkFieldOption[]> => {
    try {
      const params = new URLSearchParams({ pageSize: '15' })
      if (searchTerm) params.set('search', searchTerm)
      const res = await fetch(`/api/items?${params}`)
      if (!res.ok) {
        const errorText = await res.text()
        console.error('Failed to fetch items:', res.status, errorText)
        return []
      }
      const result = await res.json()
      const data = Array.isArray(result) ? result : (result.data || [])
      return data.map((item: Item) => buildItemSearchOption(item, businessType, { useCostPrice: true }))
    } catch (err) {
      console.error('searchItems error:', err)
      return []
    }
  }, [businessType])

  // Create order
  async function handleCreate() {
    if (!createFormData.supplierId) {
      toast.error(t('purchaseOrders.detail.selectSupplierError'))
      return
    }
    if (!createFormData.warehouseId) {
      toast.error(t('purchaseOrders.detail.selectWarehouseError'))
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/purchase-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierId: createFormData.supplierId,
          warehouseId: createFormData.warehouseId,
          expectedDeliveryDate: createFormData.expectedDeliveryDate || null,
          notes: createFormData.notes || null,
          items: [],
        }),
      })

      if (res.ok) {
        const savedOrder = await res.json()
        toast.success(t('purchaseOrders.detail.created', { orderNo: savedOrder.orderNo }))
        router.replace(tenantSlug ? `/c/${tenantSlug}/purchase-orders/${savedOrder.id}` : `/purchase-orders/${savedOrder.id}`)
      } else {
        const data = await res.json()
        toast.error(data.error || t('purchaseOrders.detail.createFailed'))
      }
    } catch (err) {
      console.error('Error creating:', err)
      toast.error(t('purchaseOrders.detail.createFailed'))
    } finally {
      setSaving(false)
    }
  }

  // Save changes
  async function handleSave() {
    if (!order) return
    setSaving(true)

    try {
      // Build item changes summary
      const itemChanges: string[] = []
      const originalItems = order.items || []
      if (deletedItemNames.length > 0) {
        itemChanges.push(`removed ${deletedItemNames.join(', ')}`)
      }
      const newItems = editingItems.filter(i => i.isNew && i.itemId)
      if (newItems.length > 0) {
        itemChanges.push(`added ${newItems.map(i => i.itemName).join(', ')}`)
      }
      for (const item of editingItems) {
        if (item.isNew) continue
        const orig = originalItems.find((o: OrderItem) => o.id === item.id)
        if (orig) {
          const qtyChanged = item.quantity !== (parseFloat(orig.quantity) || 0)
          const priceChanged = item.unitPrice !== (parseFloat(orig.unitPrice) || 0)
          if (qtyChanged || priceChanged) {
            const parts: string[] = []
            if (qtyChanged) parts.push(`qty ${parseFloat(orig.quantity)} → ${item.quantity}`)
            if (priceChanged) parts.push(`price ${parseFloat(orig.unitPrice)} → ${item.unitPrice}`)
            itemChanges.push(`${item.itemName} (${parts.join(', ')})`)
          }
        }
      }
      const changesSummary = itemChanges.length > 0 ? itemChanges.join('; ') : undefined

      const headerRes = await fetch(`/api/purchase-orders/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          warehouseId: headerForm.warehouseId || undefined,
          expectedDeliveryDate: headerForm.expectedDeliveryDate || null,
          notes: headerForm.notes || null,
          expectedUpdatedAt: order.updatedAt,
          changesSummary,
        }),
      })

      if (!headerRes.ok) {
        const data = await headerRes.json()
        if (data.code === 'CONFLICT') {
          toast.error(t('purchaseOrders.detail.conflict'))
          fetchOrder()
          return
        }
        toast.error(data.error || t('purchaseOrders.detail.saveFailed'))
        return
      }

      let itemError = false
      for (const item of editingItems) {
        if (item.isNew) {
          if (!item.itemId) continue
          const res = await fetch(`/api/purchase-orders/${id}/items`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              itemId: item.itemId,
              itemName: item.itemName,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              tax: 0,
            }),
          })
          if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            toast.error(data.error || t('purchaseOrders.detail.saveItemFailed'))
            itemError = true
            break
          }
        } else {
          const res = await fetch(`/api/purchase-orders/${id}/items/${item.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              tax: 0,
            }),
          })
          if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            toast.error(data.error || t('purchaseOrders.detail.updateItemFailed'))
            itemError = true
            break
          }
        }
      }

      if (!itemError) {
        toast.success(t('purchaseOrders.detail.saved'))
      }
      setHasUnsavedChanges(false)
      setDeletedItemNames([])
      fetchOrder()
    } catch (error) {
      console.error('Error saving:', error)
      toast.error(t('purchaseOrders.detail.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  // Status change
  async function handleDelete() {
    if (!order) return
    setSaving(true)
    try {
      const res = await fetch(`/api/purchase-orders/${id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(t('purchaseOrders.detail.deleted'))
        router.push(tenantSlug ? `/c/${tenantSlug}/purchase-orders` : '/purchase-orders')
      } else {
        const data = await res.json()
        toast.error(data.error || t('purchaseOrders.detail.deleteFailed'))
      }
    } catch {
      toast.error(t('purchaseOrders.detail.deleteFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function fetchAttachments() {
    try {
      const res = await fetch(`/api/purchase-orders/${id}/attachments`)
      if (res.ok) {
        const data = await res.json()
        setAttachments(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching attachments:', error)
    }
  }

  async function handleAttachmentUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const uploadFiles = e.target.files
    if (!uploadFiles?.length) return
    setUploadingAttachment(true)
    try {
      for (const file of Array.from(uploadFiles)) {
        const formData = new FormData()
        formData.append('file', file)
        const res = await fetch(`/api/purchase-orders/${id}/attachments`, {
          method: 'POST',
          body: formData,
        })
        if (!res.ok) {
          const data = await res.json()
          toast.error(data.error || t('purchaseOrders.detail.uploadFailed', { fileName: file.name }))
        }
      }
      toast.success(t('purchaseOrders.detail.filesUploaded'))
      await fetchAttachments()
    } catch (error) {
      console.error('Error uploading attachments:', error)
      toast.error(t('purchaseOrders.detail.uploadFileFailed'))
    } finally {
      setUploadingAttachment(false)
      e.target.value = ''
    }
  }

  async function handleDeleteAttachment(attachmentId: string) {
    try {
      const res = await fetch(`/api/purchase-orders/${id}/attachments?attachmentId=${attachmentId}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        setAttachments(attachments.filter(a => a.id !== attachmentId))
        toast.success(t('purchaseOrders.detail.attachmentDeleted'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('purchaseOrders.detail.deleteAttachmentFailed'))
      }
    } catch (error) {
      console.error('Error deleting attachment:', error)
      toast.error(t('purchaseOrders.detail.deleteAttachmentFailed'))
    }
  }

  async function handleStatusChange(newStatus: string, reason?: string) {
    if (!order) return
    setSaving(true)

    try {
      const res = await fetch(`/api/purchase-orders/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: newStatus,
          cancellationReason: reason,
          expectedUpdatedAt: order.updatedAt,
        }),
      })

      if (res.ok) {
        toast.success(newStatus === 'cancelled' ? t('purchaseOrders.detail.orderCancelled') : t('purchaseOrders.detail.statusUpdated'))
        fetchOrder()
      } else {
        const data = await res.json()
        toast.error(data.error || t('purchaseOrders.detail.updateStatusFailed'))
      }
    } catch (error) {
      console.error('Error:', error)
      toast.error(t('purchaseOrders.detail.updateFailed'))
    } finally {
      setSaving(false)
      setShowCancelModal(false)
    }
  }

  // Receive items and create invoice
  async function handleReceiveItems(data: {
    items: { itemId: string; receivedQuantity: number; notes?: string }[]
    updateStock: boolean
    notes: string
    supplierInvoiceNo: string
    supplierBillDate: string
  }) {
    if (!order) return
    setSaving(true)

    try {
      // Step 1: Receive items (creates GRN record)
      const receiveRes = await fetch(`/api/purchase-orders/${id}/receive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: data.items,
          updateStock: data.updateStock,
          notes: data.notes,
          supplierInvoiceNo: data.supplierInvoiceNo,
          supplierBillDate: data.supplierBillDate,
        }),
      })

      if (!receiveRes.ok) {
        const err = await receiveRes.json()
        toast.error(err.error || t('purchaseOrders.detail.receiveFailed'))
        return
      }

      toast.success(t('purchaseOrders.detail.receivedSuccess'))
      fetchReceipts() // Refresh receiving history

      // Step 2: Create purchase invoice using received quantities (not full ordered qty)
      // Build a map of received quantities from the receive modal
      const receivedMap = new Map(data.items.map(ri => [ri.itemId, ri.receivedQuantity]))

      const invoiceItems = order.items
        .map(item => {
          const receivedQty = receivedMap.get(item.id) || 0
          if (receivedQty <= 0) return null
          const orderedQty = parseFloat(item.quantity)
          const itemTax = orderedQty > 0 ? parseFloat(item.tax || '0') * (receivedQty / orderedQty) : 0
          return {
            itemId: item.itemId,
            itemName: item.itemName,
            quantity: receivedQty,
            unitPrice: parseFloat(item.unitPrice),
            tax: Math.round(itemTax * 100) / 100,
          }
        })
        .filter(Boolean)

      const invoiceRes = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierId: order.supplierId,
          warehouseId: order.warehouseId,
          purchaseOrderId: order.id,
          supplierInvoiceNo: data.supplierInvoiceNo,
          supplierBillDate: data.supplierBillDate,
          notes: data.notes || `Created from PO ${order.orderNo}`,
          items: invoiceItems,
        }),
      })

      if (invoiceRes.ok) {
        const invoice = await invoiceRes.json()
        toast.success(t('purchaseOrders.detail.invoiceCreated'))
        setShowReceiveModal(false)
        // Navigate to the created invoice
        router.push(tenantSlug ? `/c/${tenantSlug}/purchases/${invoice.id}` : `/purchases/${invoice.id}`)
      } else {
        const err = await invoiceRes.json()
        toast.error(err.error || t('purchaseOrders.detail.createInvoiceFailed'))
        setShowReceiveModal(false)
        fetchOrder()
      }
    } catch (error) {
      console.error('Error receiving items:', error)
      toast.error(t('purchaseOrders.detail.receiveFailed'))
    } finally {
      setSaving(false)
    }
  }

  // Create invoice from PO (without receiving first — marks all items as received)
  async function handleCreateInvoice(data: {
    supplierInvoiceNo: string
    supplierBillDate: string
    costCenterId?: string
  }) {
    if (!order) return
    setSaving(true)

    try {
      // Build receivedQuantities: full remaining qty for each item
      const receivedQuantities: Record<string, string> = {}
      for (const item of order.items) {
        const ordered = parseFloat(item.quantity)
        const alreadyReceived = parseFloat(item.receivedQuantity || '0')
        const remaining = ordered - alreadyReceived
        if (remaining > 0) {
          receivedQuantities[item.id] = remaining.toString()
        }
      }

      // Use the dedicated create-invoice endpoint which handles:
      // - Creating the invoice
      // - Updating PO item receivedQuantity
      // - Updating PO status to invoice_created
      // - Updating supplier balance
      const invoiceRes = await fetch(`/api/purchase-orders/${id}/create-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierInvoiceNo: data.supplierInvoiceNo,
          supplierBillDate: data.supplierBillDate,
          costCenterId: data.costCenterId || null,
          notes: `Created from PO ${order.orderNo}`,
          receivedQuantities,
        }),
      })

      if (invoiceRes.ok) {
        const result = await invoiceRes.json()
        toast.success(t('purchaseOrders.detail.invoiceCreated'))
        setShowCreateInvoiceModal(false)
        router.push(tenantSlug ? `/c/${tenantSlug}/purchases/${result.purchase.id}` : `/purchases/${result.purchase.id}`)
      } else {
        const err = await invoiceRes.json()
        toast.error(err.error || t('purchaseOrders.detail.createInvoiceFailed'))
      }
    } catch (error) {
      console.error('Error creating invoice:', error)
      toast.error(t('purchaseOrders.detail.createInvoiceFailed'))
    } finally {
      setSaving(false)
    }
  }

  // Item handlers
  function handleAddRow() {
    setEditingItems([...editingItems, {
      id: `new-${Date.now()}`,
      itemId: '',
      itemName: '',
      itemSku: null,
      itemBarcode: null,
      itemPartNumber: null,
      quantity: 1,
      unitPrice: 0,
      total: 0,
      isNew: true,
    }])
    setHasUnsavedChanges(true)
  }

  function handleItemChange(index: number, field: string, value: unknown, option?: LinkFieldOption) {
    const newItems = [...editingItems]
    if (field === 'itemId' && option) {
      const costPrice = parseFloat(option.data?.costPrice as string || '0')
      newItems[index] = {
        ...newItems[index],
        itemId: String(value),
        itemName: option.data?.name as string || option.label,
        itemSku: option.data?.sku as string || option.sublabel || null,
        itemBarcode: option.data?.barcode as string || null,
        itemPartNumber: (option.data?.oemPartNumber || option.data?.sku || option.data?.pluCode) as string || null,
        unitPrice: costPrice,
        total: newItems[index].quantity * costPrice,
      }
    } else if (field === 'quantity') {
      const qty = parseFloat(String(value)) || 0
      newItems[index] = { ...newItems[index], quantity: qty, total: qty * newItems[index].unitPrice }
    } else if (field === 'unitPrice') {
      const price = parseFloat(String(value)) || 0
      newItems[index] = { ...newItems[index], unitPrice: price, total: newItems[index].quantity * price }
    }
    setEditingItems(newItems)
    setHasUnsavedChanges(true)
  }

  async function handleDeleteRow(index: number) {
    const item = editingItems[index]
    if (!item.isNew && item.id && !item.id.startsWith('new-')) {
      try {
        const res = await fetch(`/api/purchase-orders/${id}/items/${item.id}`, { method: 'DELETE' })
        if (!res.ok) {
          toast.error(t('purchaseOrders.detail.deleteRowFailed'))
          return
        }
        if (item.itemName) {
          setDeletedItemNames(prev => [...prev, item.itemName])
        }
      } catch (err) {
        console.error('Error deleting:', err)
        toast.error(t('purchaseOrders.detail.deleteRowFailed'))
        return
      }
    }
    setEditingItems(editingItems.filter((_, i) => i !== index))
    setHasUnsavedChanges(true)
  }

  function handleItemCreated(item: { id: string; name: string; sku?: string; barcode?: string; oemPartNumber?: string; pluCode?: string; costPrice?: string; sellingPrice: string }) {
    if (pendingItemRowIndex !== null) {
      const costPrice = parseFloat(item.costPrice || item.sellingPrice || '0')
      const newItems = [...editingItems]
      newItems[pendingItemRowIndex] = {
        ...newItems[pendingItemRowIndex],
        itemId: item.id,
        itemName: item.name,
        itemSku: item.sku || null,
        itemBarcode: item.barcode || null,
        itemPartNumber: item.oemPartNumber || item.pluCode || null,
        unitPrice: costPrice,
        total: newItems[pendingItemRowIndex].quantity * costPrice,
      }
      setEditingItems(newItems)
      setHasUnsavedChanges(true)
    }
    setShowItemModal(false)
    setPendingItemRowIndex(null)
    toast.success(t('purchaseOrders.detail.itemCreated', { name: item.name }))
  }

  function handleSupplierCreated(supplier: Supplier) {
    setCreateFormData({ ...createFormData, supplierId: supplier.id, supplierName: supplier.name })
    setShowCreateSupplierModal(false)
  }

  function toggleSection(section: keyof typeof sectionsOpen) {
    setSectionsOpen({ ...sectionsOpen, [section]: !sectionsOpen[section] })
  }

  function handleAddTag() {
    if (newTag.trim() && !tags.includes(newTag.trim())) {
      const updatedTags = [...tags, newTag.trim()]
      setTags(updatedTags)
      setNewTag('')
      setShowTagInput(false)
      fetch(`/api/purchase-orders/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: updatedTags }),
      })
    }
  }

  function handleRemoveTag(tag: string) {
    const updatedTags = tags.filter(t => t !== tag)
    setTags(updatedTags)
    fetch(`/api/purchase-orders/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tags: updatedTags }),
    })
  }

  // Computed
  const totalQty = editingItems.reduce((sum, item) => sum + item.quantity, 0)
  const totalAmount = editingItems.reduce((sum, item) => sum + item.total, 0)

  if (loading) {
    return <PageLoading text={t('purchaseOrders.detail.loading')} />
  }

  // ==================== CREATE MODE ====================
  if (isCreateMode) {
    return (
      <div className="min-h-dvh bg-pp-surface-2 -m-5">
        {/* Breadcrumb */}
        <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border text-sm">
          <div className="flex flex-wrap items-center gap-2 text-pp-fg-muted">
            <Link
              href={tenantSlug ? `/c/${tenantSlug}/dashboard` : '/dashboard'}
              aria-label={t('common.dashboard')}
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-primary"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" /></svg>
            </Link>
            <ChevronRight size={14} className="rtl:-scale-x-100" />
            <span className="text-pp-fg-muted">{t('common.buying')}</span>
            <ChevronRight size={14} className="rtl:-scale-x-100" />
            <Link href={tenantSlug ? `/c/${tenantSlug}/purchase-orders` : '/purchase-orders'} className="hover:text-pp-primary">
              {t('purchaseOrders.list.breadcrumb')}
            </Link>
            <ChevronRight size={14} className="rtl:-scale-x-100" />
            <span className="text-pp-fg font-medium">{t('purchaseOrders.detail.new')}</span>
          </div>
        </div>

        {/* Header */}
        <div className="bg-pp-surface border-b border-pp-border px-4 md:px-6 py-4">
          <h1 className="text-xl font-semibold text-pp-fg">{t('purchaseOrders.detail.title')}</h1>
        </div>

        {/* Form */}
        <div className="p-4 md:p-6 max-w-4xl">
          {/* Supplier Section */}
          <div className="bg-pp-surface rounded border border-pp-border mb-4">
            <div className="px-4 py-3 font-medium text-pp-fg border-b border-pp-border">
              {t('purchaseOrders.detail.supplierAndWarehouse')}
            </div>
            <div className="px-4 py-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('purchaseOrders.detail.supplier')} <span className="text-pp-danger">*</span>
                </label>
                <LinkField
                  fetchOptions={searchSuppliers}
                  value={createFormData.supplierId}
                  onChange={(value, option) => setCreateFormData({ ...createFormData, supplierId: value, supplierName: option?.label || '' })}
                  onCreateNew={(name) => { setPendingSupplierName(name); setShowCreateSupplierModal(true) }}
                  placeholder={t('purchaseOrders.detail.selectSupplier')}
                  createLabel={t('purchaseOrders.detail.createNewSupplier')}
                  displayValue={createFormData.supplierName}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('purchaseOrders.detail.targetWarehouse')} <span className="text-pp-danger">*</span>
                </label>
                <select
                  value={createFormData.warehouseId}
                  onChange={(e) => setCreateFormData({ ...createFormData, warehouseId: e.target.value })}
                  className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded-md focus:outline-none focus:ring-2 focus:ring-pp-ring text-[16px] md:text-sm"
                >
                  <option value="">{t('purchaseOrders.detail.selectWarehouse')}</option>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('purchaseOrders.detail.requiredByDate')}
                </label>
                <Input
                  type="date"
                  value={createFormData.expectedDeliveryDate}
                  onChange={(e) => setCreateFormData({ ...createFormData, expectedDeliveryDate: e.target.value })}
                  className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 w-full px-3 py-2 rounded-md text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                />
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={handleCreate}
              disabled={saving}
              className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {saving ? t('purchaseOrders.detail.creating') : t('purchaseOrders.detail.create')}
            </Button>
            <Link
              href={tenantSlug ? `/c/${tenantSlug}/purchase-orders` : '/purchase-orders'}
              className="inline-flex items-center justify-center min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border text-pp-fg-soft text-sm font-medium rounded hover:bg-pp-surface-2 transition-colors"
            >
              {tCommon('cancel')}
            </Link>
          </div>
        </div>

        {/* Modals */}
        <SupplierModal
          isOpen={showCreateSupplierModal}
          onClose={() => setShowCreateSupplierModal(false)}
          onCreated={handleSupplierCreated}
          initialName={pendingSupplierName}
        />
      </div>
    )
  }

  // ==================== VIEW/EDIT MODE ====================
  if (!order) {
    return <div className="text-center py-8 text-pp-fg-muted">{t('purchaseOrders.detail.notFound')}</div>
  }

  const isDraft = order.status === 'draft'
  const isSubmitted = order.status === 'submitted'
  const isConfirmed = order.status === 'confirmed'
  const isCancelled = order.status === 'cancelled'
  const status = statusConfig[order.status] || statusConfig.draft

  return (
    <div className="min-h-dvh bg-pp-surface-2 -m-5">
      {/* ===== BREADCRUMB ===== */}
      <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border text-sm">
        <div className="flex flex-wrap items-center gap-2 text-pp-fg-muted">
          <Link
            href={tenantSlug ? `/c/${tenantSlug}/dashboard` : '/dashboard'}
            aria-label={t('common.dashboard')}
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-primary"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" /></svg>
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" />
          <span className="text-pp-fg-muted">{t('common.buying')}</span>
          <ChevronRight size={14} className="rtl:-scale-x-100" />
          <Link href={tenantSlug ? `/c/${tenantSlug}/purchase-orders` : '/purchase-orders'} className="hover:text-pp-primary">
            {t('purchaseOrders.list.breadcrumb')}
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" />
          <span className="text-pp-fg font-medium"><bdi dir="ltr">{order.orderNo}</bdi></span>
        </div>
      </div>

      {/* ===== HEADER ===== */}
      <div className="bg-pp-surface border-b border-pp-border px-4 md:px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 md:gap-4">
            <h1 className="text-xl font-semibold text-pp-fg"><bdi dir="ltr">{order.orderNo}</bdi></h1>
            <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border ${status.bgColor} ${status.color}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${status.dotColor}`} />
              {status.label}
            </span>
            {hasUnsavedChanges && (
              <span className="text-xs text-pp-warning font-medium">{t('purchaseOrders.detail.notSaved')}</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setLiked(!liked)}
              aria-label={liked ? t('purchaseOrders.detail.unlikeAria') : t('purchaseOrders.detail.likeAria')}
              className={`h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 hover:bg-pp-surface-2 dark:hover:bg-pp-surface-2 ${liked ? 'text-pp-danger hover:text-pp-danger dark:hover:text-pp-danger' : 'text-pp-fg-muted hover:text-pp-fg-soft dark:hover:text-pp-fg-soft'}`}
            >
              <Heart size={16} fill={liked ? 'currentColor' : 'none'} />
            </Button>

            <div className="relative">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setShowMenuDropdown(!showMenuDropdown)}
                className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-1.5 text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg active:bg-pp-surface-3 dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
              >
                {t('purchaseOrders.detail.menu')} <ChevronDown size={14} />
              </Button>
              {showMenuDropdown && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowMenuDropdown(false)} />
                  <div className="absolute end-0 top-full mt-1 w-48 bg-pp-surface rounded shadow-pp-lg border border-pp-border py-1 z-50">
                    <button
                      type="button"
                      onClick={() => { setShowMenuDropdown(false); setShowPrintPreview(true) }}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 text-start text-sm text-pp-fg-soft hover:bg-pp-surface-2 flex items-center gap-2"
                    >
                      <Printer size={14} /> {t('purchaseOrders.detail.print')}
                    </button>
                  </div>
                </>
              )}
            </div>

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => fetchOrder()}
              aria-label={t('purchaseOrders.detail.refreshAria')}
              className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-fg dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
            >
              <RotateCw size={16} />
            </Button>

            <div className="relative">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setShowMoreDropdown(!showMoreDropdown)}
                aria-label={t('purchaseOrders.detail.moreOptionsAria')}
                className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-fg dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
              >
                <MoreHorizontal size={16} />
              </Button>
              {showMoreDropdown && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowMoreDropdown(false)} />
                  <div className="absolute end-0 top-full mt-1 w-48 bg-pp-surface rounded shadow-pp-lg border border-pp-border py-1 z-50">
                    {isDraft && (
                      <button
                        type="button"
                        onClick={() => { setShowMoreDropdown(false); setShowDeleteConfirm(true) }}
                        className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 text-start text-sm text-pp-danger hover:bg-pp-danger-soft flex items-center gap-2"
                      >
                        <Trash2 size={14} /> {t('purchaseOrders.detail.delete')}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 mt-4">
          {isDraft && (
            <>
              {hasUnsavedChanges ? (
                <Button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                >
                  {saving ? t('purchaseOrders.detail.saving') : t('purchaseOrders.detail.save')}
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    onClick={() => setShowSubmitConfirm(true)}
                    disabled={saving || editingItems.length === 0}
                    className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                  >
                    {t('purchaseOrders.detail.submit')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowCancelModal(true)}
                    disabled={saving}
                    className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                  >
                    {tCommon('cancel')}
                  </Button>
                </>
              )}
            </>
          )}

          {isSubmitted && (
            <>
              <Button
                type="button"
                onClick={() => setShowConfirmConfirm(true)}
                disabled={saving}
                className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
              >
                {t('purchaseOrders.detail.confirm')}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowCancelModal(true)}
                disabled={saving}
                className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
              >
                {tCommon('cancel')}
              </Button>
            </>
          )}

          {(isConfirmed || order?.status === 'partially_received') && (
            <>
              <Button
                type="button"
                variant="success"
                onClick={() => setShowReceiveModal(true)}
                disabled={saving}
                className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-success text-pp-primary-fg hover:bg-pp-success active:bg-pp-success"
              >
                <TruckIcon size={14} />
                {t('purchaseOrders.detail.receiveItems')}
              </Button>
              {isConfirmed && (
                <Button
                  type="button"
                  onClick={() => setShowCreateInvoiceModal(true)}
                  disabled={saving}
                  className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                >
                  {t('purchaseOrders.detail.createInvoice')}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowCancelModal(true)}
                disabled={saving}
                className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
              >
                {tCommon('cancel')}
              </Button>
            </>
          )}

          {order?.status === 'fully_received' && (
            <>
              <Button
                type="button"
                onClick={() => setShowCreateInvoiceModal(true)}
                disabled={saving}
                className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
              >
                <PackageCheck size={14} />
                {t('purchaseOrders.detail.createInvoice')}
              </Button>
            </>
          )}

          {isCancelled && (
            <Button
              type="button"
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {t('purchaseOrders.detail.amend')}
            </Button>
          )}
        </div>
      </div>

      {/* ===== CANCELLED BANNER ===== */}
      {isCancelled && (
        <div className="bg-pp-danger-soft border-b border-pp-danger px-4 md:px-6 py-3">
          <div className="flex items-center gap-2 text-pp-danger">
            <X size={16} />
            <span className="font-medium">{t('purchaseOrders.detail.documentCancelled')}</span>
            {order.cancellationReason && <span>{t('purchaseOrders.detail.reason', { reason: order.cancellationReason })}</span>}
          </div>
        </div>
      )}

      {/* ===== MAIN LAYOUT WITH SIDEBAR ===== */}
      <div className="flex flex-col lg:flex-row">
        {/* LEFT SIDEBAR */}
        <div className="w-full lg:w-64 flex-shrink-0 bg-pp-surface border-b lg:border-b-0 lg:border-e border-pp-border p-4 space-y-6 lg:min-h-[calc(100dvh-128px)]">
          {/* Document Info */}
          <div>
            <h3 className="text-xs font-semibold text-pp-fg-muted uppercase tracking-wider mb-3">{t('purchaseOrders.detail.documentInfo')}</h3>
            <div className="space-y-3">
              <div>
                <div className="text-xs text-pp-fg-muted">{t('purchaseOrders.detail.id')}</div>
                <div className="text-sm font-medium text-pp-fg"><bdi dir="ltr">{order.orderNo}</bdi></div>
              </div>
              <div>
                <div className="text-xs text-pp-fg-muted">{t('purchaseOrders.detail.owner')}</div>
                <div className="flex items-center gap-2 mt-1">
                  <div className="w-6 h-6 bg-pp-info-soft rounded-full flex items-center justify-center">
                    <User size={12} className="text-pp-primary" />
                  </div>
                  <span className="text-sm text-pp-fg">{order.createdByName || t('purchaseOrders.detail.unknown')}</span>
                </div>
              </div>
              <div>
                <div className="text-xs text-pp-fg-muted">{t('common.created')}</div>
                <div className="text-sm text-pp-fg">{formatDate(order.createdAt)}</div>
              </div>
              <div>
                <div className="text-xs text-pp-fg-muted">{t('common.modified')}</div>
                <div className="text-sm text-pp-fg">{formatDate(order.updatedAt)}</div>
              </div>
            </div>
          </div>

          {/* Tags */}
          <div>
            <h3 className="text-xs font-semibold text-pp-fg-muted uppercase tracking-wider mb-3">{t('common.tags')}</h3>
            <div className="flex flex-wrap gap-2">
              {tags.map(tag => (
                <span key={tag} className="inline-flex items-center gap-1 px-2 py-1 bg-pp-surface-2 text-xs text-pp-fg-soft rounded">
                  {tag}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => handleRemoveTag(tag)}
                    aria-label={t('purchaseOrders.detail.removeTagAria', { tag })}
                    className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-5 xl:w-5 xl:min-h-0 xl:min-w-0 p-0 text-pp-fg-soft hover:bg-pp-surface-3 hover:text-pp-danger dark:hover:bg-pp-surface-3 dark:hover:text-pp-danger"
                  >
                    <X size={12} />
                  </Button>
                </span>
              ))}
              {showTagInput ? (
                <div className="flex items-center gap-1">
                  <Input
                    type="text"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddTag()}
                    className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 w-24 px-2 py-1 text-[16px] sm:text-[16px] md:text-xs bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                    placeholder={t('purchaseOrders.detail.tagPlaceholder')}
                    autoFocus
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={handleAddTag}
                    aria-label={t('purchaseOrders.detail.saveTagAria')}
                    className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-7 xl:w-7 xl:min-h-0 xl:min-w-0 p-0 text-pp-primary hover:bg-pp-surface-2 hover:text-pp-primary dark:hover:bg-pp-surface-2 dark:hover:text-pp-primary"
                  >
                    <Plus size={14} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => { setShowTagInput(false); setNewTag('') }}
                    aria-label={t('purchaseOrders.detail.cancelTagAria')}
                    className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-7 xl:w-7 xl:min-h-0 xl:min-w-0 p-0 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-fg-soft dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg-soft"
                  >
                    <X size={14} />
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setShowTagInput(true)}
                  className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 px-2 py-1 text-xs text-pp-primary hover:bg-pp-info-soft hover:text-pp-primary dark:hover:bg-pp-info-soft dark:hover:text-pp-primary"
                >
                  <Tag size={12} /> {t('purchaseOrders.detail.addTag')}
                </Button>
              )}
            </div>
          </div>

          {/* Attachments */}
          <div>
            <h3 className="text-xs font-semibold text-pp-fg-muted uppercase tracking-wider mb-3">{t('common.attachments')}</h3>
            <div className="space-y-2">
              {attachments.map((attachment) => (
                <div key={attachment.id} className="flex items-center justify-between text-sm group">
                  <a
                    href={attachmentUrlOf(attachment) ?? undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 text-pp-primary hover:underline truncate min-h-[44px] xl:min-h-0"
                  >
                    <FileIcon size={14} />
                    <span className="truncate">{attachment.fileName}</span>
                  </a>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => handleDeleteAttachment(attachment.id)}
                    aria-label={t('purchaseOrders.detail.deleteAttachmentAria', { fileName: attachment.fileName })}
                    className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-7 xl:w-7 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-danger dark:hover:bg-pp-surface-2 dark:hover:text-pp-danger opacity-100 pointer-fine:xl:opacity-0 pointer-fine:xl:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity p-1"
                  >
                    <Trash2 size={12} />
                  </Button>
                </div>
              ))}
            </div>
            <label className={`inline-flex items-center gap-1 min-h-[44px] xl:min-h-0 px-2 py-1 text-xs text-pp-primary hover:bg-pp-info-soft rounded cursor-pointer mt-2 ${uploadingAttachment ? 'opacity-50 cursor-not-allowed' : ''}`}>
              <input type="file" multiple className="hidden" onChange={handleAttachmentUpload} disabled={uploadingAttachment} />
              <Paperclip size={12} /> {uploadingAttachment ? t('purchaseOrders.detail.uploading') : t('purchaseOrders.detail.attachFile')}
            </label>
          </div>

          {/* Linked Documents */}
          <div>
            <h3 className="text-xs font-semibold text-pp-fg-muted uppercase tracking-wider mb-3">{t('common.linkedDocuments')}</h3>
            <div className="space-y-2 text-sm">
              {order.linkedInvoices && order.linkedInvoices.length > 0 ? (
                order.linkedInvoices.map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between">
                    <Link
                      href={tenantSlug ? `/c/${tenantSlug}/purchases/${inv.id}` : `/purchases/${inv.id}`}
                      className="text-pp-primary hover:underline"
                    >
                      <bdi dir="ltr">{inv.purchaseNo}</bdi>
                    </Link>
                    <span className={`text-xs px-1.5 py-0.5 rounded ${
                      inv.status === 'cancelled' ? 'bg-pp-surface-3 text-pp-fg-muted' :
                      inv.status === 'paid' ? 'bg-pp-success-soft text-pp-success' :
                      inv.status === 'draft' ? 'bg-pp-surface-2 text-pp-fg-soft' :
                      inv.status === 'pending' ? 'bg-pp-danger-soft text-pp-danger' :
                      'bg-pp-warning-soft text-pp-warning'
                    }`}>
                      {inv.status}
                    </span>
                  </div>
                ))
              ) : (
                <div className="flex items-center justify-between">
                  <span className="text-pp-fg-soft">{t('purchaseOrders.detail.purchaseInvoice')}</span>
                  <span className="text-pp-fg">0</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* MAIN CONTENT */}
        <div className="flex-1 min-w-0 p-4 md:p-6 overflow-auto">
          {/* Supplier & Warehouse */}
          <div className="bg-pp-surface rounded border border-pp-border mb-4">
            <button
              type="button"
              onClick={() => toggleSection('supplier')}
              className="w-full min-h-[44px] xl:min-h-0 px-4 py-3 flex items-center justify-between text-start hover:bg-pp-surface-2 transition-colors"
            >
              <span className="font-medium text-pp-fg">{t('purchaseOrders.detail.supplierAndWarehouse')}</span>
              {sectionsOpen.supplier ? <ChevronUp size={18} className="text-pp-fg-muted" /> : <ChevronDown size={18} className="text-pp-fg-muted" />}
            </button>
            {sectionsOpen.supplier && (
              <div className="px-4 pb-4 grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-pp-border pt-4">
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">{t('purchaseOrders.detail.supplier')}</label>
                  <div className="flex items-center gap-2 px-3 py-2 bg-pp-surface-2 rounded">
                    <Building2 size={14} className="text-pp-fg-muted" />
                    <Link href="#" className="text-sm text-pp-primary hover:underline">{order.supplierName || t('purchaseOrders.detail.notSet')}</Link>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">{t('purchaseOrders.detail.targetWarehouse')}</label>
                  {isDraft ? (
                    <select
                      value={headerForm.warehouseId}
                      onChange={(e) => { setHeaderForm({ ...headerForm, warehouseId: e.target.value }); setHasUnsavedChanges(true) }}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded text-[16px] md:text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring"
                    >
                      <option value="">{t('purchaseOrders.detail.selectWarehouse')}</option>
                      {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select>
                  ) : (
                    <div className="flex items-center gap-2 px-3 py-2 bg-pp-surface-2 rounded">
                      <Warehouse size={14} className="text-pp-fg-muted" />
                      <Link href="#" className="text-sm text-pp-primary hover:underline">{order.warehouseName || t('purchaseOrders.detail.notSet')}</Link>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Items */}
          <div className="bg-pp-surface rounded border border-pp-border mb-4">
            <button
              type="button"
              onClick={() => toggleSection('items')}
              className="w-full min-h-[44px] xl:min-h-0 px-4 py-3 flex items-center justify-between text-start hover:bg-pp-surface-2 transition-colors"
            >
              <span className="font-medium text-pp-fg">{t('purchaseOrders.detail.items')}</span>
              {sectionsOpen.items ? <ChevronUp size={18} className="text-pp-fg-muted" /> : <ChevronDown size={18} className="text-pp-fg-muted" />}
            </button>
            {sectionsOpen.items && (
              <div className="border-t border-pp-border">
                {/* Receiving Progress Indicator */}
                {(order.status === 'confirmed' || order.status === 'partially_received' || order.status === 'fully_received') && order.items.length > 0 && (
                  <div className="px-4 py-3 bg-pp-surface-2 border-b border-pp-border">
                    {(() => {
                      const totalOrdered = order.items.reduce((sum, item) => sum + parseFloat(item.quantity), 0)
                      const totalReceived = order.items.reduce((sum, item) => sum + parseFloat(item.receivedQuantity || '0'), 0)
                      const percentComplete = totalOrdered > 0 ? Math.round((totalReceived / totalOrdered) * 100) : 0

                      return (
                        <div>
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-sm font-medium text-pp-fg-soft">{t('purchaseOrders.detail.receivingProgress')}</span>
                            <span className="text-sm text-pp-fg-soft">
                              {t('purchaseOrders.detail.progressItems', { received: totalReceived, ordered: totalOrdered, percent: percentComplete })}
                            </span>
                          </div>
                          <div className="w-full bg-pp-surface-3 rounded-full h-2">
                            <div
                              className={`h-2 rounded-full transition-all duration-300 ${
                                percentComplete === 100 ? 'bg-pp-success' : percentComplete > 0 ? 'bg-pp-warning' : 'bg-pp-surface-3'
                              }`}
                              style={{ width: `${Math.min(percentComplete, 100)}%` }}
                            />
                          </div>
                        </div>
                      )
                    })()}
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px] md:text-sm">
                    <thead className="bg-pp-surface-2">
                      <tr>
                        <th className="px-3 py-2 text-start font-medium text-pp-fg-muted uppercase w-10 text-[11px] md:text-xs whitespace-nowrap">{t('common.rowNo')}</th>
                        <th className="px-3 py-2 text-start font-medium text-pp-fg-muted uppercase text-[11px] md:text-xs whitespace-nowrap">{t('common.item')}</th>
                        <th className="px-3 py-2 text-end font-medium text-pp-fg-muted uppercase w-20 text-[11px] md:text-xs whitespace-nowrap">{t('purchaseOrders.detail.ordered')}</th>
                        {!isDraft && (
                          <th className="px-3 py-2 text-end font-medium text-pp-fg-muted uppercase w-20 text-[11px] md:text-xs whitespace-nowrap">{t('purchaseOrders.detail.received')}</th>
                        )}
                        <th className="px-3 py-2 text-end font-medium text-pp-fg-muted uppercase w-28 text-[11px] md:text-xs whitespace-nowrap">{t('common.rate')}</th>
                        <th className="px-3 py-2 text-end font-medium text-pp-fg-muted uppercase w-28 text-[11px] md:text-xs whitespace-nowrap">{t('common.amount')}</th>
                        {isDraft && <th className="px-3 py-2 w-10 text-[11px] md:text-xs whitespace-nowrap"></th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-pp-border">
                      {editingItems.length === 0 ? (
                        <tr>
                          <td colSpan={isDraft ? 6 : 6} className="px-3 py-8 text-center text-pp-fg-muted">
                            <Package size={24} className="mx-auto mb-2 text-pp-fg-muted" />
                            <p className="text-xs md:text-sm">{t('purchaseOrders.detail.noItems')}</p>
                          </td>
                        </tr>
                      ) : (
                        editingItems.map((item, index) => {
                          const orderItem = order.items[index]
                          const receivedQty = parseFloat(orderItem?.receivedQuantity || '0')
                          const orderedQty = parseFloat(orderItem?.quantity || String(item.quantity))
                          const isFullyReceived = receivedQty >= orderedQty && orderedQty > 0

                          return (
                            <tr key={item.id} className={`hover:bg-pp-surface-2 ${isFullyReceived ? 'bg-pp-success-soft/50' : ''}`}>
                              <td className="px-3 py-2 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{index + 1}</td>
                              <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                                {isDraft ? (
                                  <LinkField
                                    fetchOptions={searchItems}
                                    value={item.itemId}
                                    onChange={(value, option) => handleItemChange(index, 'itemId', value, option)}
                                    onCreateNew={(name) => { setItemInitialName(name); setPendingItemRowIndex(index); setShowItemModal(true) }}
                                    placeholder={t('purchaseOrders.detail.selectItem')}
                                    createLabel={t('purchaseOrders.detail.createItem')}
                                    displayValue={formatItemLabel({ name: item.itemName, barcode: item.itemBarcode, sku: item.itemSku, oemPartNumber: item.itemPartNumber }, businessType)}
                                  />
                                ) : (
                                  <div className="flex items-center gap-2">
                                    <div>
                                      <div className="text-xs md:text-sm font-medium text-pp-fg">
                                        {formatItemLabel({ name: item.itemName, barcode: item.itemBarcode, sku: item.itemSku, oemPartNumber: item.itemPartNumber }, businessType)}
                                      </div>
                                    </div>
                                    {isFullyReceived && (
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-pp-success-soft text-pp-success">
                                        <PackageCheck size={12} className="me-0.5" />
                                        {t('purchaseOrders.detail.received')}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2 text-end text-[12px] md:text-sm whitespace-nowrap">
                                {isDraft ? (
                                  <Input
                                    type="number"
                                    value={item.quantity}
                                    onChange={(e) => handleItemChange(index, 'quantity', e.target.value)}
                                    className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-16 px-2 py-1 text-end text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                                  />
                                ) : (
                                  <span className="text-xs md:text-sm">{item.quantity}</span>
                                )}
                              </td>
                              {!isDraft && (
                                <td className="px-3 py-2 text-end text-[12px] md:text-sm whitespace-nowrap">
                                  <span className={`text-xs md:text-sm font-medium ${
                                    isFullyReceived ? 'text-pp-success' : receivedQty > 0 ? 'text-pp-warning' : 'text-pp-fg-muted'
                                  }`}>
                                    {receivedQty}
                                  </span>
                                </td>
                              )}
                              <td className="px-3 py-2 text-end text-[12px] md:text-sm whitespace-nowrap">
                                {isDraft ? (
                                  <Input
                                    type="number"
                                    value={item.unitPrice}
                                    onChange={(e) => handleItemChange(index, 'unitPrice', e.target.value)}
                                    className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-24 px-2 py-1 text-end text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                                  />
                                ) : (
                                  <span className="text-xs md:text-sm"><bdi>{displayMoney(item.unitPrice, currency)}</bdi></span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-end text-[12px] md:text-sm whitespace-nowrap">
                                <span className="text-xs md:text-sm font-medium"><bdi>{displayMoney(item.total, currency)}</bdi></span>
                              </td>
                              {isDraft && (
                                <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    onClick={() => handleDeleteRow(index)}
                                    aria-label={t('purchaseOrders.detail.removeRowAria')}
                                    className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-danger dark:hover:bg-pp-surface-2 dark:hover:text-pp-danger"
                                  >
                                    <Trash2 size={14} />
                                  </Button>
                                </td>
                              )}
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                {isDraft && (
                  <div className="px-3 py-2 border-t border-pp-border">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={handleAddRow}
                      className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 text-sm text-pp-primary hover:bg-pp-surface-2 hover:text-pp-primary dark:hover:bg-pp-surface-2 dark:hover:text-pp-primary"
                    >
                      <Plus size={14} /> {tUi('grid.addRow')}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Totals */}
          <div className="bg-pp-surface rounded border border-pp-border mb-4">
            <button
              type="button"
              onClick={() => toggleSection('totals')}
              className="w-full min-h-[44px] xl:min-h-0 px-4 py-3 flex items-center justify-between text-start hover:bg-pp-surface-2 transition-colors"
            >
              <span className="font-medium text-pp-fg">{t('common.totals')}</span>
              {sectionsOpen.totals ? <ChevronUp size={18} className="text-pp-fg-muted" /> : <ChevronDown size={18} className="text-pp-fg-muted" />}
            </button>
            {sectionsOpen.totals && (
              <div className="px-4 pb-4 border-t border-pp-border pt-4">
                <div className="max-w-xs ms-auto space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-pp-fg-muted">{t('common.totalQuantity')}</span>
                    <span className="font-medium">{totalQty}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-pp-fg-muted">{t('purchaseOrders.detail.totalAmount')}</span>
                    <span className="font-medium"><bdi>{displayMoney(totalAmount, currency)}</bdi></span>
                  </div>
                  <hr className="border-pp-border" />
                  <div className="flex justify-between">
                    <span className="font-semibold">{t('common.grandTotal')}</span>
                    <span className="font-bold text-lg"><bdi>{displayMoney(totalAmount, currency)}</bdi></span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Receiving History */}
          {!isCreateMode && order && order.status !== 'draft' && (
            <div className="bg-pp-surface rounded border border-pp-border mb-4">
              <button
                type="button"
                onClick={() => {
                  toggleSection('receivingHistory')
                  if (!sectionsOpen.receivingHistory) fetchReceipts()
                }}
                className="w-full min-h-[44px] xl:min-h-0 px-4 py-3 flex items-center justify-between text-start hover:bg-pp-surface-2 transition-colors"
              >
                <div className="flex items-center gap-2">
                  <PackageCheck size={16} className="text-pp-info" />
                  <span className="font-medium text-pp-fg">{t('purchaseOrders.detail.receivingHistory')}</span>
                  {receipts.length > 0 && (
                    <span className="text-xs bg-pp-info-soft text-pp-info px-2 py-0.5 rounded-full">
                      {t('purchaseOrders.detail.receiptsCount', { count: receipts.filter(r => r.status === 'completed').length, countText: formatting.formatCount(receipts.filter(r => r.status === 'completed').length) })}
                    </span>
                  )}
                </div>
                {sectionsOpen.receivingHistory ? <ChevronUp size={18} className="text-pp-fg-muted" /> : <ChevronDown size={18} className="text-pp-fg-muted" />}
              </button>
              {sectionsOpen.receivingHistory && (
                <div className="border-t border-pp-border">
                  {receiptsLoading ? (
                    <div className="px-4 py-6 text-center text-sm text-pp-fg-muted">{t('purchaseOrders.detail.loadingReceipts')}</div>
                  ) : receipts.length === 0 ? (
                    <div className="px-4 py-6 text-center text-sm text-pp-fg-muted">
                      {t('purchaseOrders.detail.noItemsReceived')}
                    </div>
                  ) : (
                    <div className="divide-y divide-pp-border">
                      {receipts.map((receipt) => (
                        <div key={receipt.id} className="px-4 py-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                            <div className="flex items-center gap-3">
                              <span className="text-sm font-medium text-pp-primary"><bdi dir="ltr">{receipt.receiptNo}</bdi></span>
                              <span className={`text-xs px-2 py-0.5 rounded-full ${
                                receipt.status === 'completed'
                                  ? 'bg-pp-success-soft text-pp-success'
                                  : receipt.status === 'cancelled'
                                  ? 'bg-pp-danger-soft text-pp-danger line-through'
                                  : 'bg-pp-surface-2 text-pp-fg-soft'
                              }`}>
                                {receipt.status === 'completed' ? tUi('status.completed') : receipt.status === 'cancelled' ? tUi('status.cancelled') : tUi('status.draft')}
                              </span>
                            </div>
                            <span className="text-xs text-pp-fg-muted">{formatting.formatCivilDate(receipt.receiptDate)}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-4 text-xs text-pp-fg-muted">
                            <span>{t('purchaseOrders.detail.receiptItems', { count: receipt.totalItems, countText: formatting.formatCount(receipt.totalItems) })}</span>
                            <span>{t('purchaseOrders.detail.receiptQty', { qty: formatting.formatQuantity(receipt.totalQtyReceived) })}</span>
                            {receipt.receivedByName && <span>{t('purchaseOrders.detail.receiptBy', { name: receipt.receivedByName })}</span>}
                            {receipt.supplierInvoiceNo && <span>{t('purchaseOrders.detail.receiptInvoicePrefix')} <bdi dir="ltr">{receipt.supplierInvoiceNo}</bdi></span>}
                          </div>
                          {receipt.status === 'cancelled' && receipt.cancellationReason && (
                            <div className="mt-1 text-xs text-pp-danger">{t('purchaseOrders.detail.receiptReason', { reason: receipt.cancellationReason })}</div>
                          )}
                          {receipt.items.length > 0 && (
                            <div className="mt-2 space-y-1">
                              {receipt.items.map((item) => (
                                <div key={item.id} className="flex items-center justify-between text-xs text-pp-fg-soft ps-2 border-s-2 border-pp-border">
                                  <span>{formatItemLabel({ name: item.itemName, barcode: item.itemBarcode, sku: item.itemSku, oemPartNumber: item.itemOemPartNumber, pluCode: item.itemPluCode }, businessType)}</span>
                                  <span className="font-medium">
                                    {t('purchaseOrders.detail.receiptReceived', { countText: formatting.formatQuantity(item.quantityReceived) })}
                                    {parseFloat(item.quantityRejected) > 0 && (
                                      <span className="text-pp-danger ms-1">{t('purchaseOrders.detail.receiptRejected', { countText: formatting.formatQuantity(item.quantityRejected) })}</span>
                                    )}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* More Information */}
          <div className="bg-pp-surface rounded border border-pp-border mb-4">
            <button
              type="button"
              onClick={() => toggleSection('moreInfo')}
              className="w-full min-h-[44px] xl:min-h-0 px-4 py-3 flex items-center justify-between text-start hover:bg-pp-surface-2 transition-colors"
            >
              <span className="font-medium text-pp-fg">{t('common.moreInformation')}</span>
              {sectionsOpen.moreInfo ? <ChevronUp size={18} className="text-pp-fg-muted" /> : <ChevronDown size={18} className="text-pp-fg-muted" />}
            </button>
            {sectionsOpen.moreInfo && (
              <div className="px-4 pb-4 border-t border-pp-border pt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">{t('purchaseOrders.detail.requiredByDateLabel')}</label>
                  {isDraft ? (
                    <Input
                      type="date"
                      value={headerForm.expectedDeliveryDate}
                      onChange={(e) => { setHeaderForm({ ...headerForm, expectedDeliveryDate: e.target.value }); setHasUnsavedChanges(true) }}
                      className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 w-full px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                    />
                  ) : (
                    <div className="flex items-center gap-2 px-3 py-2 bg-pp-surface-2 rounded">
                      <Calendar size={14} className="text-pp-fg-muted" />
                      <span className="text-sm">{order.expectedDeliveryDate ? formatDate(order.expectedDeliveryDate) : t('purchaseOrders.detail.notSet')}</span>
                    </div>
                  )}
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">{t('purchaseOrders.detail.termsConditions')}</label>
                  {isDraft ? (
                    <textarea
                      value={headerForm.notes}
                      onChange={(e) => { setHeaderForm({ ...headerForm, notes: e.target.value }); setHasUnsavedChanges(true) }}
                      rows={3}
                      className="w-full px-3 py-2 border border-pp-border rounded text-[16px] md:text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring resize-none"
                      placeholder={t('purchaseOrders.detail.termsPlaceholder')}
                    />
                  ) : (
                    <div className="px-3 py-2 bg-pp-surface-2 rounded min-h-[60px] text-sm">
                      {order.notes || t('purchaseOrders.detail.noNotes')}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Activity + Comments */}
          <DocumentCommentsAndActivity
            documentType="purchase_order"
            documentId={id}
            entityType="purchase-order"
          />
        </div>
      </div>

      {/* Modals */}
      <ConfirmModal
        isOpen={showSubmitConfirm}
        onClose={() => setShowSubmitConfirm(false)}
        onConfirm={() => { setShowSubmitConfirm(false); handleStatusChange('submitted') }}
        title={t('purchaseOrders.detail.confirmSubmitTitle')}
        message={t('purchaseOrders.detail.confirmSubmitMessage', { orderNo: order.orderNo })}
        confirmText={t('purchaseOrders.detail.confirmSubmitAction')}
        variant="info"
        processing={saving}
      />

      <ConfirmModal
        isOpen={showConfirmConfirm}
        onClose={() => setShowConfirmConfirm(false)}
        onConfirm={() => { setShowConfirmConfirm(false); handleStatusChange('confirmed') }}
        title={t('purchaseOrders.detail.confirmConfirmTitle')}
        message={t('purchaseOrders.detail.confirmConfirmMessage', { orderNo: order.orderNo })}
        confirmText={t('purchaseOrders.detail.confirmConfirmAction')}
        variant="info"
        processing={saving}
      />

      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        onConfirm={(reason) => handleStatusChange('cancelled', reason)}
        title={t('purchaseOrders.detail.cancelTitle')}
        itemName={t('purchaseOrders.detail.cancelItemName', { orderNo: order.orderNo })}
        processing={saving}
        documentType="purchase_order"
      />

      <ItemModal
        isOpen={showItemModal}
        onClose={() => { setShowItemModal(false); setPendingItemRowIndex(null) }}
        onCreated={handleItemCreated}
        initialName={itemInitialName}
        categories={categories}
      />

      <ReceiveItemsModal
        isOpen={showReceiveModal}
        onClose={() => setShowReceiveModal(false)}
        onConfirm={handleReceiveItems}
        items={order.items.map((item): ReceiveItemData => ({
          id: item.id,
          itemId: item.itemId,
          itemName: item.itemName,
          itemSku: item.itemSku,
          displayName: formatItemLabel({ name: item.itemName, barcode: item.itemBarcode, sku: item.itemSku, oemPartNumber: item.itemOemPartNumber, pluCode: item.itemPluCode }, businessType),
          orderedQty: parseFloat(item.quantity),
          receivedQty: parseFloat(item.receivedQuantity || '0'),
        }))}
        processing={saving}
        orderNo={order.orderNo}
      />

      <CreatePurchaseInvoiceModal
        isOpen={showCreateInvoiceModal}
        onClose={() => setShowCreateInvoiceModal(false)}
        onConfirm={handleCreateInvoice}
        processing={saving}
        orderNo={order.orderNo}
        costCenters={costCenters}
      />

      <ConfirmModal
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={() => { setShowDeleteConfirm(false); handleDelete() }}
        title={t('purchaseOrders.detail.confirmDeleteTitle')}
        message={t('purchaseOrders.detail.confirmDeleteMessage', { orderNo: order.orderNo })}
        confirmText={t('purchaseOrders.detail.confirmDeleteAction')}
        variant="danger"
        processing={saving}
      />

      {/* Print Preview */}
      <PrintPreview
        isOpen={showPrintPreview}
        onClose={() => setShowPrintPreview(false)}
        documentType="purchase_order"
        branchTimeZone={order.branchTimeZone}
        currencyCode={order.currencyCode}
        title={t('purchaseOrders.detail.printTitle', { orderNo: order.orderNo })}
      >
        <PurchaseOrderTemplate
          purchaseOrder={{
            orderNo: order.orderNo,
            status: order.status,
            supplierName: order.supplierName,
            warehouseName: order.warehouseName,
            expectedDeliveryDate: order.expectedDeliveryDate,
            subtotal: order.subtotal,
            taxAmount: order.taxAmount,
            total: order.total,
            notes: order.notes,
            createdByName: order.createdByName,
            approvedAt: order.approvedAt,
            cancellationReason: order.cancellationReason,
            createdAt: order.createdAt,
            items: order.items.map(item => ({
              id: item.id,
              itemId: item.itemId,
              itemName: item.itemName,
              itemSku: item.itemSku,
              quantity: item.quantity,
              receivedQuantity: item.receivedQuantity,
              unitPrice: item.unitPrice,
              tax: item.tax,
              total: item.total,
            })),
          }}
          settings={DEFAULT_PRINT_SETTINGS.purchase_order}
          businessName={tenantName}
        />
      </PrintPreview>
    </div>
  )
}

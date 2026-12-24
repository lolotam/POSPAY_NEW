'use client'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { moneyText } from '@/lib/utils/money-values'
import Link from 'next/link'
import { useRouter, useParams } from 'next/navigation'
import {
  ChevronDown, ChevronRight, Heart, RotateCw, RotateCcw, MoreHorizontal,
  Printer, Trash2, Plus, Building2, Warehouse, Calendar,
  User, Package, ChevronUp, Paperclip, Tag, X,
  CreditCard, CheckCircle, FileIcon
} from 'lucide-react'
import { useRealtimeData, useSmartWarnings } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import { useResolvedPermission } from '@/hooks/usePermission'
import { DocumentReturnModal } from '@/components/uom/DocumentReturnModal'
import { addMoney, compareMoney, sumMoney } from '@/lib/money'
import { purchasePaymentState } from '@/lib/purchases/balance'
import { parseConversionFactor } from '@/lib/uom/decimal'
import { convertToBaseExact, formatBaseQuantity, parseQuantity, requireInventoryQuantity } from '@/lib/uom/quantity'
import { attachmentUrlOf } from '@/lib/files/attachment-url'
import { CancellationReasonModal, ItemModal, SupplierModal } from '@/components/modals'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { SmartWarningBanner } from '@/components/ai/SmartWarningBanner'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { LinkField, LinkFieldOption } from '@/components/ui/link-field'
import { formatItemLabel, buildItemSearchOption } from '@/lib/utils/item-display'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { PrintPreview, PurchaseInvoiceTemplate } from '@/components/print'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'

interface PurchaseItem {
  id: string
  itemId: string | null
  itemName: string
  catalogItemName?: string | null
  itemSku: string | null
  itemBarcode: string | null
  itemOemPartNumber: string | null
  itemPluCode: string | null
  quantity: string
  unitPrice: string
  tax: string
  total: string
  purchaseReceiptItemId?: string | null
  purchaseOrderItemId?: string | null
  baseQuantity?: string | null
  conversionFactor?: string | null
  unitCode?: string | null
}

interface Payment {
  id: string
  amount: string
  paymentMethod: string
  paymentReference: string | null
  notes: string | null
  paidAt: string
  createdByName: string | null
}

interface Purchase {
  branchTimeZone?: string | null
  currencyCode?: string
  id: string
  purchaseNo: string
  purchaseOrderId: string | null
  purchaseOrderNo: string | null
  supplierId: string
  supplierName: string | null
  warehouseId: string
  warehouseName: string | null
  costCenterId: string | null
  supplierInvoiceNo: string | null
  supplierBillDate: string | null
  paymentTerm: string | null
  subtotal: string
  taxAmount: string
  total: string
  paidAmount: string
  status: 'draft' | 'pending' | 'partial' | 'paid' | 'cancelled'
  notes: string | null
  isReturn: boolean
  createdBy: string | null
  createdByName: string | null
  cancellationReason: string | null
  cancelledAt: string | null
  createdAt: string
  updatedAt: string
  items: PurchaseItem[]
  payments: Payment[]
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

interface CostCenter {
  id: string
  name: string
  isGroup: boolean
  isActive: boolean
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
  catalogItemName?: string | null
  itemSku: string | null
  itemBarcode: string | null
  itemPartNumber: string | null
  quantity: number
  unitPrice: number
  total: number
  purchaseReceiptItemId?: string | null
  purchaseOrderItemId?: string | null
  baseQuantity?: string | null
  conversionFactor?: string | null
  unitCode?: string | null
  isNew?: boolean
}

function purchaseItemLabel(item: EditableItem, businessType: string | null | undefined): string {
  const storedName = item.itemName.trim()
  const name = storedName === item.itemId || !storedName ? item.catalogItemName ?? '' : storedName
  return formatItemLabel({
    name,
    barcode: item.itemBarcode,
    sku: item.itemSku,
    oemPartNumber: item.itemPartNumber,
  }, businessType)
}

export default function PurchaseDetailPage() {
  const t = useTranslations('purchasing')
  const tUi = useTranslations('ui')
  const tCommon = useTranslations('common')
  const tSales = useTranslations('sales')
  const tReturn = useTranslations('pos.returnUnitSelector')
  const canManagePurchases = useResolvedPermission('managePurchases')
  const params = useParams()
  const id = params.id as string
  const router = useRouter()
  const { tenantSlug, businessType, tenantName, currency } = useCompany()
  // Station 2.7e (T047, T052): the money and the dates of the screen are read
  // through the shared formatting layer, and every amount the screen computes
  // is computed by the money module of the server, at the decimals of the
  // currency of the tenant.
  const formatting = useFormatting()
  const isCreateMode = id === 'new'

  const statusConfig: Record<string, { label: string; color: string; bgColor: string; dotColor: string }> = {
    draft: { label: tUi('status.draft'), color: 'text-pp-fg-soft', bgColor: 'bg-pp-surface-2 border-pp-border', dotColor: 'bg-pp-fg-soft' },
    pending: { label: tUi('status.unpaid'), color: 'text-pp-danger', bgColor: 'bg-pp-danger-soft border-pp-danger', dotColor: 'bg-pp-danger' },
    partial: { label: t('purchases.statuses.partlyPaid'), color: 'text-pp-warning', bgColor: 'bg-pp-warning-soft border-pp-warning', dotColor: 'bg-pp-warning' },
    paid: { label: tUi('status.paid'), color: 'text-pp-success', bgColor: 'bg-pp-success-soft border-pp-success', dotColor: 'bg-pp-success' },
    cancelled: { label: tUi('status.cancelled'), color: 'text-pp-fg-muted', bgColor: 'bg-pp-surface-3 border-pp-border-strong', dotColor: 'bg-pp-fg-muted' },
  }

  const paymentMethodLabels: Record<string, string> = {
    cash: tSales('paymentMethods.cash'),
    card: tSales('paymentMethods.card'),
    bank_transfer: tSales('paymentMethods.bankTransfer'),
    credit: tSales('paymentMethods.credit'),
    gift_card: tSales('paymentMethods.giftCard'),
  }

  const [purchase, setPurchase] = useState<Purchase | null>(null)
  const [loading, setLoading] = useState(!isCreateMode)
  const [saving, setSaving] = useState(false)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const purchaseWarnings = useSmartWarnings('purchase')
  const [purchaseWarningBypassed, setPurchaseWarningBypassed] = useState(false)

  // Data
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [costCenters, setCostCenters] = useState<CostCenter[]>([])

  // UI State
  const [liked, setLiked] = useState(false)
  const [showMenuDropdown, setShowMenuDropdown] = useState(false)
  const [showMoreDropdown, setShowMoreDropdown] = useState(false)

  // Collapsible sections
  const [sectionsOpen, setSectionsOpen] = useState({
    supplier: true,
    items: true,
    totals: true,
    payments: true,
    moreInfo: true,
  })

  // Create mode state
  const [createFormData, setCreateFormData] = useState({
    supplierId: '',
    supplierName: '',
    warehouseId: '',
    costCenterId: '',
    supplierInvoiceNo: '',
    supplierBillDate: '',
    paymentTerm: 'cash',
    notes: '',
  })
  const [showCreateSupplierModal, setShowCreateSupplierModal] = useState(false)
  const [pendingSupplierName, setPendingSupplierName] = useState('')

  // Edit mode state
  const [editingItems, setEditingItems] = useState<EditableItem[]>([])
  const [deletedItemNames, setDeletedItemNames] = useState<string[]>([])
  const [headerForm, setHeaderForm] = useState({
    warehouseId: '',
    costCenterId: '',
    supplierInvoiceNo: '',
    supplierBillDate: '',
    notes: '',
  })

  // Modals
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [showPrintPreview, setShowPrintPreview] = useState(false)
  const [showReturnSelector, setShowReturnSelector] = useState(false)
  const [showItemModal, setShowItemModal] = useState(false)
  const [itemInitialName, setItemInitialName] = useState('')
  const [pendingItemRowIndex, setPendingItemRowIndex] = useState<number | null>(null)

  // Attachments
  const [attachments, setAttachments] = useState<Array<{
    id: string; fileName: string; fileType: string; fileSize: number;
    contentUrl?: string | null; filePath?: string | null; createdAt: string; uploadedByUser?: { fullName: string } | null
  }>>([])
  const [uploadingAttachment, setUploadingAttachment] = useState(false)

  // Payment entries from accounting module
  const [paymentEntriesData, setPaymentEntriesData] = useState<{
    id: string
    paymentEntryId: string
    entryNumber: string
    postingDate: string
    allocatedAmount: string
    // Station 1.9c.ii (R-B7): the total of the voucher is answered to a
    // company person only; a scoped person never receives it.
    paidAmount?: string | null
    status: string
  }[]>([])

  // Station 1.9c.ii: the answer of the server says that the person does not
  // see the money of the whole company.
  const [scopePartial, setScopePartial] = useState(false)
  // Journal entry allocations from payment reconciliation
  const [jeAllocationsData, setJeAllocationsData] = useState<{
    id: string
    sourceJeItemId: string
    entryNumber: string
    postingDate: string
    allocatedAmount: string
  }[]>([])

  // Tags
  const [tags, setTags] = useState<string[]>([])
  const [newTag, setNewTag] = useState('')
  const [showTagInput, setShowTagInput] = useState(false)

  const fetchPurchase = useCallback(async () => {
    try {
      const res = await fetch(`/api/purchases/${id}`)
      if (res.ok) {
        const data = await res.json()
        setPurchase(data)
        setHeaderForm({
          warehouseId: data.warehouseId || '',
          costCenterId: data.costCenterId || '',
          supplierInvoiceNo: data.supplierInvoiceNo || '',
          supplierBillDate: data.supplierBillDate || '',
          notes: data.notes || '',
        })
        setEditingItems(data.items.map((item: PurchaseItem) => ({
          id: item.id,
          itemId: item.itemId || '',
          itemName: item.itemName,
          catalogItemName: item.catalogItemName,
          itemSku: item.itemSku,
          itemBarcode: item.itemBarcode || null,
          itemPartNumber: item.itemOemPartNumber || item.itemPluCode || null,
          quantity: parseFloat(item.quantity) || 0,
          unitPrice: parseFloat(item.unitPrice) || 0,
          total: parseFloat(item.total) || 0,
          purchaseReceiptItemId: item.purchaseReceiptItemId ?? null,
          purchaseOrderItemId: item.purchaseOrderItemId ?? null,
          baseQuantity: item.baseQuantity ?? null,
          conversionFactor: item.conversionFactor ?? null,
          unitCode: item.unitCode ?? null,
        })))
        setHasUnsavedChanges(false)
        try { setTags(data.tags ? JSON.parse(data.tags) : []) } catch { setTags([]) }
      } else {
        toast.error(t('purchases.detail.loadFailed'))
        router.push(tenantSlug ? `/c/${tenantSlug}/purchases` : '/purchases')
      }
    } catch (error) {
      console.error('Error fetching purchase:', error)
      toast.error(t('purchases.detail.loadFailed'))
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
        setCostCenters(Array.isArray(data) ? data.filter((cc: CostCenter) => !cc.isGroup && cc.isActive) : [])
      }
    }
    fetchData()
    if (!isCreateMode) fetchAttachments()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useRealtimeData(fetchPurchase, { entityType: 'purchase', enabled: !isCreateMode })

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

  // Create purchase
  async function handleCreate() {
    if (!createFormData.supplierId) {
      toast.error(t('purchases.detail.selectSupplierError'))
      return
    }
    if (!createFormData.warehouseId) {
      toast.error(t('purchases.detail.selectWarehouseError'))
      return
    }
    if (costCenters.length > 0 && !createFormData.costCenterId) {
      toast.error(t('purchases.detail.selectCostCenterError'))
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierId: createFormData.supplierId,
          warehouseId: createFormData.warehouseId,
          costCenterId: createFormData.costCenterId || null,
          supplierInvoiceNo: createFormData.supplierInvoiceNo || null,
          supplierBillDate: createFormData.supplierBillDate || null,
          paymentTerm: createFormData.paymentTerm,
          notes: createFormData.notes || null,
          items: [],
        }),
      })

      if (res.ok) {
        const savedPurchase = await res.json()
        toast.success(t('purchases.detail.created', { purchaseNo: savedPurchase.purchaseNo }))
        router.replace(tenantSlug ? `/c/${tenantSlug}/purchases/${savedPurchase.id}` : `/purchases/${savedPurchase.id}`)
      } else {
        const data = await res.json()
        toast.error(data.error || t('purchases.detail.createFailed'))
      }
    } catch (err) {
      console.error('Error creating:', err)
      toast.error(t('purchases.detail.createFailed'))
    } finally {
      setSaving(false)
    }
  }

  // Save changes
  async function handleSave() {
    if (!purchase) return

    if (costCenters.length > 0 && !headerForm.costCenterId) {
      toast.error(t('purchases.detail.selectCostCenterError'))
      return
    }

    // AI Smart Warnings for purchase items
    if (!purchaseWarningBypassed) {
      const itemsWithData = editingItems.filter(i => i.itemId && i.unitPrice > 0)
      if (itemsWithData.length > 0) {
        const purchaseTotal = editingItems.reduce((sum, i) => sum + i.total, 0)
        const w = await purchaseWarnings.checkWarnings({
          items: itemsWithData.map(i => ({
            itemId: i.itemId,
            itemName: i.itemName,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
          })),
          total: purchaseTotal,
        })
        if (w.length > 0) return
      }
    }
    setPurchaseWarningBypassed(false)

    setSaving(true)

    try {
      // Build item changes summary
      const itemChanges: string[] = []
      const originalItems = purchase.items || []
      if (deletedItemNames.length > 0) {
        itemChanges.push(`removed ${deletedItemNames.join(', ')}`)
      }
      const newItems = editingItems.filter(i => i.isNew && i.itemId)
      if (newItems.length > 0) {
        itemChanges.push(`added ${newItems.map(i => i.itemName).join(', ')}`)
      }
      for (const item of editingItems) {
        if (item.isNew) continue
        const orig = originalItems.find((o: PurchaseItem) => o.id === item.id)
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

      const headerRes = await fetch(`/api/purchases/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          warehouseId: headerForm.warehouseId || undefined,
          costCenterId: headerForm.costCenterId || null,
          supplierInvoiceNo: headerForm.supplierInvoiceNo || null,
          supplierBillDate: headerForm.supplierBillDate || null,
          notes: headerForm.notes || null,
          expectedUpdatedAt: purchase.updatedAt,
          changesSummary,
        }),
      })

      if (!headerRes.ok) {
        const data = await headerRes.json()
        if (data.code === 'CONFLICT') {
          toast.error(t('purchases.detail.conflict'))
          fetchPurchase()
          return
        }
        toast.error(data.error || t('purchases.detail.saveFailed'))
        return
      }

      let itemError = false
      const isPoLinked = Boolean(purchase.purchaseOrderId)
      for (const item of editingItems) {
        if (item.isNew) {
          if (!item.itemId) continue
          const res = await fetch(`/api/purchases/${id}/items`, {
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
            toast.error(data.error || t('purchases.detail.saveItemFailed'))
            itemError = true
            break
          }
        } else {
          const orig = originalItems.find((o: PurchaseItem) => o.id === item.id)
          const qtyChanged = !orig || item.quantity !== (parseFloat(orig.quantity) || 0)
          const priceChanged = !orig || item.unitPrice !== (parseFloat(orig.unitPrice) || 0)
          if (isPoLinked) {
            // A PO-linked line carries a receipt allocation, so it is updated
            // through the base-quantity claim of its saved receipt share;
            // unchanged lines stay untouched so a header-only save works
            // without redundant item writes.
            if (!qtyChanged && !priceChanged) continue
            if (item.purchaseReceiptItemId) {
              let baseQuantity: string
              try {
                baseQuantity = formatBaseQuantity(requireInventoryQuantity(convertToBaseExact(
                  parseQuantity(item.quantity),
                  parseConversionFactor(item.conversionFactor ?? '1'))).mills)
              } catch {
                toast.error(t('purchases.detail.updateItemFailed'))
                itemError = true
                break
              }
              const res = await fetch(`/api/purchases/${id}/items/${item.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  uomContractVersion: 1,
                  purchaseReceiptItemId: item.purchaseReceiptItemId,
                  baseQuantity,
                  ...(priceChanged ? { unitPrice: String(item.unitPrice) } : {}),
                }),
              })
              if (!res.ok) {
                const data = await res.json().catch(() => ({}))
                toast.error(data.error || t('purchases.detail.updateItemFailed'))
                itemError = true
                break
              }
            } else {
              const res = await fetch(`/api/purchases/${id}/items/${item.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  quantity: item.quantity,
                  unitPrice: item.unitPrice,
                }),
              })
              if (!res.ok) {
                const data = await res.json().catch(() => ({}))
                toast.error(data.error || t('purchases.detail.updateItemFailed'))
                itemError = true
                break
              }
            }
          } else {
            const res = await fetch(`/api/purchases/${id}/items/${item.id}`, {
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
              toast.error(data.error || t('purchases.detail.updateItemFailed'))
              itemError = true
              break
            }
          }
        }
      }

      if (!itemError) {
        toast.success(t('purchases.detail.saved'))
      }
      setHasUnsavedChanges(false)
      setDeletedItemNames([])
      fetchPurchase()
    } catch (error) {
      console.error('Error saving:', error)
      toast.error(t('purchases.detail.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  // Submit purchase (draft → pending)
  async function handleDelete() {
    if (!purchase) return
    setSaving(true)
    try {
      const res = await fetch(`/api/purchases/${id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(t('purchases.detail.deleted'))
        router.push(tenantSlug ? `/c/${tenantSlug}/purchases` : '/purchases')
      } else {
        const data = await res.json()
        toast.error(data.error || t('purchases.detail.deleteFailed'))
      }
    } catch {
      toast.error(t('purchases.detail.deleteFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function fetchAttachments() {
    try {
      const res = await fetch(`/api/purchases/${id}/attachments`)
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
        const res = await fetch(`/api/purchases/${id}/attachments`, {
          method: 'POST',
          body: formData,
        })
        if (!res.ok) {
          const data = await res.json()
          toast.error(data.error || t('purchases.detail.uploadFailed', { fileName: file.name }))
        }
      }
      toast.success(t('purchases.detail.filesUploaded'))
      await fetchAttachments()
    } catch (error) {
      console.error('Error uploading attachments:', error)
      toast.error(t('purchases.detail.uploadFileFailed'))
    } finally {
      setUploadingAttachment(false)
      e.target.value = ''
    }
  }

  async function handleDeleteAttachment(attachmentId: string) {
    try {
      const res = await fetch(`/api/purchases/${id}/attachments?attachmentId=${attachmentId}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        setAttachments(attachments.filter(a => a.id !== attachmentId))
        toast.success(t('purchases.detail.attachmentDeleted'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('purchases.detail.deleteAttachmentFailed'))
      }
    } catch (error) {
      console.error('Error deleting attachment:', error)
      toast.error(t('purchases.detail.deleteAttachmentFailed'))
    }
  }

  async function handleSubmit() {
    if (!purchase) return
    if (editingItems.length === 0) {
      toast.error(t('purchases.detail.noItemsError'))
      return
    }
    const hasEmptyItems = editingItems.some(item => !item.itemId)
    if (hasEmptyItems) {
      toast.error(t('purchases.detail.emptyItemsError'))
      return
    }
    if (costCenters.length > 0 && !headerForm.costCenterId) {
      toast.error(t('purchases.detail.costCenterBeforeSubmit'))
      return
    }

    setSaving(true)
    try {
      const res = await fetch(`/api/purchases/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'pending',
          expectedUpdatedAt: purchase.updatedAt,
        }),
      })

      if (res.ok) {
        toast.success(t('purchases.detail.submitted'))
        fetchPurchase()
      } else {
        const data = await res.json()
        if (data.code === 'CONFLICT') {
          toast.error(t('purchases.detail.conflict'))
          fetchPurchase()
          return
        }
        toast.error(data.error || t('purchases.detail.submitFailed'))
      }
    } catch (error) {
      console.error('Error submitting:', error)
      toast.error(t('purchases.detail.submitFailed'))
    } finally {
      setSaving(false)
    }
  }

  // Cancel purchase
  async function handleCancel(reason: string) {
    if (!purchase) return
    setSaving(true)

    try {
      const res = await fetch(`/api/purchases/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'cancelled',
          cancellationReason: reason,
          expectedUpdatedAt: purchase.updatedAt,
        }),
      })

      if (res.ok) {
        toast.success(t('purchases.detail.cancelled'))
        fetchPurchase()
      } else {
        const data = await res.json()
        toast.error(data.error || t('purchases.detail.cancelFailed'))
      }
    } catch (error) {
      console.error('Error:', error)
      toast.error(t('purchases.detail.cancelFailed'))
    } finally {
      setSaving(false)
      setShowCancelModal(false)
    }
  }

  // Fetch payment entries for this purchase
  const fetchPaymentEntries = useCallback(async () => {
    if (isCreateMode || !id) return
    try {
      const res = await fetch(`/api/purchases/${id}/payments`)
      if (res.ok) {
        const data = await res.json()
        setPaymentEntriesData(data.paymentEntries || [])
        setJeAllocationsData(data.journalEntryAllocations || [])
        setScopePartial(data?.scope?.partial === true)
      }
    } catch {
      // ignore
    }
  }, [id, isCreateMode])

  useEffect(() => {
    if (!isCreateMode) fetchPaymentEntries()
  }, [fetchPaymentEntries, isCreateMode])

  // Build payment entry URL for navigation
  function getPaymentEntryUrl() {
    if (!purchase) return ''
    const params = new URLSearchParams({
      paymentType: 'pay',
      partyType: 'supplier',
      partyId: purchase.supplierId,
      partyName: purchase.supplierName || '',
      referenceType: 'purchase',
      referenceId: purchase.id,
      amount: balance,
      returnUrl: `/c/${tenantSlug}/purchases/${purchase.id}`,
    })
    return `/c/${tenantSlug}/accounting/payment-entries/new?${params}`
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
      const globalCostPrice = parseFloat(option.data?.costPrice as string || '0')
      const itemId = String(value)
      newItems[index] = {
        ...newItems[index],
        itemId,
        // R33: the label of an option can be the id of the item; never send that as the name.
        itemName: (option.data?.name as string) || (option.label !== itemId ? option.label : ''),
        catalogItemName: null,
        itemSku: option.data?.sku as string || option.sublabel || null,
        itemBarcode: option.data?.barcode as string || null,
        itemPartNumber: (option.data?.oemPartNumber || option.data?.sku || option.data?.pluCode) as string || null,
        unitPrice: globalCostPrice,
        total: newItems[index].quantity * globalCostPrice,
      }
      setEditingItems([...newItems])
      setHasUnsavedChanges(true)

      // Fetch supplier-specific cost and update if available
      const supplierId = purchase?.supplierId
      if (supplierId && itemId) {
        fetch(`/api/items/${itemId}/supplier-costs?supplierId=${supplierId}`)
          .then(res => res.ok ? res.json() : null)
          .then(costs => {
            if (costs && costs.length > 0) {
              const supplierCost = parseFloat(costs[0].lastCostPrice)
              if (supplierCost > 0) {
                setEditingItems(prev => {
                  const updated = [...prev]
                  if (updated[index]?.itemId === itemId) {
                    updated[index] = { ...updated[index], unitPrice: supplierCost, total: updated[index].quantity * supplierCost }
                  }
                  return updated
                })
              }
            }
          })
          .catch(() => {})
      }
      return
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
        const res = await fetch(`/api/purchases/${id}/items/${item.id}`, { method: 'DELETE' })
        if (!res.ok) {
          toast.error(t('purchases.detail.deleteRowFailed'))
          return
        }
        if (item.itemName) {
          setDeletedItemNames(prev => [...prev, item.itemName])
        }
      } catch (err) {
        console.error('Error deleting:', err)
        toast.error(t('purchases.detail.deleteRowFailed'))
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
    toast.success(t('purchases.detail.itemCreated', { name: item.name }))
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
      fetch(`/api/purchases/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: updatedTags }),
      })
    }
  }

  function handleRemoveTag(tag: string) {
    const updatedTags = tags.filter(t => t !== tag)
    setTags(updatedTags)
    fetch(`/api/purchases/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tags: updatedTags }),
    })
  }

  // Computed
  const totalQty = editingItems.reduce((sum, item) => sum + item.quantity, 0)
  // The money of a line is the total the line carries (the saved total keeps
  // the tax of the line, and an edit updates it), at the decimals of the
  // currency; the document is the sum of the lines.
  const lineTotalOf = (item: { total: number }): string => moneyText(item.total, currency)
  const totalAmount = sumMoney(editingItems.map(lineTotalOf), currency)

  if (loading) {
    return <PageLoading text={t('purchases.detail.loading')} />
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
            <Link href={tenantSlug ? `/c/${tenantSlug}/purchases` : '/purchases'} className="hover:text-pp-primary">
              {t('purchases.list.breadcrumb')}
            </Link>
            <ChevronRight size={14} className="rtl:-scale-x-100" />
            <span className="text-pp-fg font-medium">{t('purchases.detail.new')}</span>
          </div>
        </div>

        {/* Header */}
        <div className="bg-pp-surface border-b border-pp-border px-4 md:px-6 py-4">
          <h1 className="text-xl font-semibold text-pp-fg">{t('purchases.detail.title')}</h1>
        </div>

        {/* Form */}
        <div className="p-4 md:p-6 max-w-4xl">
          {/* Supplier Section */}
          <div className="bg-pp-surface rounded border border-pp-border mb-4">
            <div className="px-4 py-3 font-medium text-pp-fg border-b border-pp-border">
              {t('purchases.detail.supplierAndWarehouse')}
            </div>
            <div className="px-4 py-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('purchases.detail.supplier')} <span className="text-pp-danger">*</span>
                </label>
                <LinkField
                  fetchOptions={searchSuppliers}
                  value={createFormData.supplierId}
                  onChange={(value, option) => setCreateFormData({ ...createFormData, supplierId: value, supplierName: option?.label || '' })}
                  onCreateNew={(name) => { setPendingSupplierName(name); setShowCreateSupplierModal(true) }}
                  placeholder={t('purchases.detail.selectSupplier')}
                  createLabel={t('purchases.detail.createNewSupplier')}
                  displayValue={createFormData.supplierName}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('purchases.detail.targetWarehouse')} <span className="text-pp-danger">*</span>
                </label>
                <select
                  value={createFormData.warehouseId}
                  onChange={(e) => setCreateFormData({ ...createFormData, warehouseId: e.target.value })}
                  className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded-md focus:outline-none focus:ring-2 focus:ring-pp-ring text-[16px] md:text-sm"
                >
                  <option value="">{t('purchases.detail.selectWarehouse')}</option>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              {costCenters.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('purchases.detail.costCenter')} <span className="text-pp-danger">*</span>
                </label>
                <select
                  value={createFormData.costCenterId}
                  onChange={(e) => setCreateFormData({ ...createFormData, costCenterId: e.target.value })}
                  className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded-md focus:outline-none focus:ring-2 focus:ring-pp-ring text-[16px] md:text-sm"
                >
                  <option value="">{t('purchases.detail.selectCostCenter')}</option>
                  {costCenters.map((cc) => <option key={cc.id} value={cc.id}>{cc.name}</option>)}
                </select>
              </div>
              )}
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('purchases.detail.supplierInvoiceNo')}
                </label>
                <Input
                  type="text"
                  value={createFormData.supplierInvoiceNo}
                  onChange={(e) => setCreateFormData({ ...createFormData, supplierInvoiceNo: e.target.value })}
                  placeholder={t('purchases.detail.supplierInvoicePlaceholder')}
                  className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 w-full px-3 py-2 rounded-md text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('purchases.detail.billDate')}
                </label>
                <Input
                  type="date"
                  value={createFormData.supplierBillDate}
                  onChange={(e) => setCreateFormData({ ...createFormData, supplierBillDate: e.target.value })}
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
              {saving ? t('purchases.detail.creating') : t('purchases.detail.create')}
            </Button>
            <Link
              href={tenantSlug ? `/c/${tenantSlug}/purchases` : '/purchases'}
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
  if (!purchase) {
    return <div className="text-center py-8 text-pp-fg-muted">{t('purchases.detail.notFound')}</div>
  }

  // Read both amounts from the invoice even while its payment history is loading.
  const { outstanding: balance, status: paymentStatus } = purchasePaymentState(purchase, currency)
  // When the person sees only some branches (scopePartial), the paid total
  // shown under "Total Paid in your branches" is the sum of the payments
  // visible to those branches: direct payments, payment entry allocations and
  // journal entry allocations — not the invoice-wide paidAmount.
  const scopedTotalPaid = addMoney(
    addMoney(
      sumMoney((purchase.payments || []).map((payment) => payment.amount), currency),
      sumMoney(paymentEntriesData.map((entry) => entry.allocatedAmount), currency),
      currency,
    ),
    sumMoney(jeAllocationsData.map((allocation) => allocation.allocatedAmount), currency),
    currency,
  )
  const isDraft = purchase.status === 'draft'
  const isPending = purchase.status === 'pending'
  const isPartial = paymentStatus === 'partial'
  const isPaid = paymentStatus === 'paid'
  const isCancelled = purchase.status === 'cancelled'
  const canEdit = isDraft
  // A PO-linked draft edits its lines only through receipt claims: no add
  // row, no row delete, and no repricing of a receipt-backed line.
  const isPoLinkedDraft = Boolean(purchase.purchaseOrderId)
  const canSubmit = isDraft && !hasUnsavedChanges && editingItems.length > 0
  const canCancel = (isDraft || isPending || purchase.status === 'partial') && !isCancelled

  const status = statusConfig[paymentStatus] || statusConfig.draft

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
          <Link href={tenantSlug ? `/c/${tenantSlug}/purchases` : '/purchases'} className="hover:text-pp-primary">
            {t('purchases.list.breadcrumb')}
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" />
          <span className="text-pp-fg font-medium"><bdi dir="ltr">{purchase.purchaseNo}</bdi></span>
        </div>
      </div>

      {/* ===== HEADER ===== */}
      <div className="bg-pp-surface border-b border-pp-border px-4 md:px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 md:gap-4">
            <h1 className="text-xl font-semibold text-pp-fg"><bdi dir="ltr">{purchase.purchaseNo}</bdi></h1>
            <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border ${status.bgColor} ${status.color}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${status.dotColor}`} />
              {status.label}
            </span>
            {hasUnsavedChanges && (
              <span className="text-xs text-pp-warning font-medium">{t('purchases.detail.notSaved')}</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setLiked(!liked)}
              aria-label={liked ? t('purchases.detail.unlikeAria') : t('purchases.detail.likeAria')}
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
                {t('purchases.detail.menu')} <ChevronDown size={14} />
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
                      <Printer size={14} /> {t('purchases.detail.print')}
                    </button>
                  </div>
                </>
              )}
            </div>

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => fetchPurchase()}
              aria-label={t('purchases.detail.refreshAria')}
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
                aria-label={t('purchases.detail.moreOptionsAria')}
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
                        <Trash2 size={14} /> {t('purchases.detail.delete')}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* AI Smart Warnings */}
        {(purchaseWarnings.warnings.length > 0 || purchaseWarnings.loading) && (
          <div className="mt-4">
            <SmartWarningBanner
              warnings={purchaseWarnings.warnings}
              loading={purchaseWarnings.loading}
              onProceed={() => {
                setPurchaseWarningBypassed(true)
                purchaseWarnings.clearWarnings()
                handleSave()
              }}
              onCancel={() => purchaseWarnings.clearWarnings()}
              processing={saving}
              proceedText={t('purchases.detail.saveAnyway')}
            />
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 mt-4">
          {/* Draft: Save (if unsaved changes) or Submit + Cancel */}
          {isDraft && (
            <>
              {hasUnsavedChanges ? (
                <Button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                >
                  {saving ? t('purchases.detail.saving') : t('purchases.detail.save')}
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    onClick={() => setShowSubmitConfirm(true)}
                    disabled={saving || !canSubmit}
                    className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                  >
                    <CheckCircle size={14} />
                    {saving ? t('purchases.detail.submitting') : t('purchases.detail.submit')}
                  </Button>
                </>
              )}
              {canCancel && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowCancelModal(true)}
                  disabled={saving}
                  className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                >
                  {tCommon('cancel')}
                </Button>
              )}
            </>
          )}

          {/* Pending (submitted): Record Payment + Cancel */}
          {isPending && (
            <>
              <Button
                type="button"
                variant="success"
                onClick={() => router.push(getPaymentEntryUrl())}
                disabled={saving || purchase.isReturn || compareMoney(balance, '0', currency) <= 0}
                className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-success text-pp-primary-fg hover:bg-pp-success active:bg-pp-success"
              >
                <CreditCard size={14} />
                {t('purchases.detail.recordPayment')}
              </Button>
              {canCancel && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowCancelModal(true)}
                  disabled={saving}
                  className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                >
                  {tCommon('cancel')}
                </Button>
              )}
            </>
          )}

          {/* Partial: Record Payment + Cancel */}
          {isPartial && (
            <>
              <Button
                type="button"
                variant="success"
                onClick={() => router.push(getPaymentEntryUrl())}
                disabled={saving || purchase.isReturn || compareMoney(balance, '0', currency) <= 0}
                className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-success text-pp-primary-fg hover:bg-pp-success active:bg-pp-success"
              >
                <CreditCard size={14} />
                {t('purchases.detail.recordPayment')}
              </Button>
              {canCancel && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowCancelModal(true)}
                  disabled={saving}
                  className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                >
                  {tCommon('cancel')}
                </Button>
              )}
            </>
          )}

          {/* Paid: Print */}
          {isPaid && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowPrintPreview(true)}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
            >
              <Printer size={14} />
              {t('purchases.detail.print')}
            </Button>
          )}

          {/* Cancelled: Amend */}
          {isCancelled && (
            <Button
              type="button"
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {t('purchases.detail.amend')}
            </Button>
          )}
          {!isDraft && !isCancelled && !purchase.isReturn && canManagePurchases && (
            <Button
              type="button"
              variant="outline"
              data-testid="purchase-open-return-selector"
              onClick={() => setShowReturnSelector(true)}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-1.5 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3"
            >
              <RotateCcw size={14} aria-hidden="true" />
              {tReturn('openPurchaseReturn')}
            </Button>
          )}
        </div>
      </div>

      {/* ===== CANCELLED BANNER ===== */}
      {isCancelled && (
        <div className="bg-pp-danger-soft border-b border-pp-danger px-4 md:px-6 py-3">
          <div className="flex items-center gap-2 text-pp-danger">
            <X size={16} />
            <span className="font-medium">{t('purchases.detail.documentCancelled')}</span>
            {purchase.cancellationReason && <span>{t('purchases.detail.reason', { reason: purchase.cancellationReason })}</span>}
          </div>
        </div>
      )}

      {/* ===== MAIN LAYOUT WITH SIDEBAR ===== */}
      <div className="flex flex-col lg:flex-row">
        {/* LEFT SIDEBAR */}
        <div className="w-full lg:w-64 flex-shrink-0 bg-pp-surface border-b lg:border-b-0 lg:border-e border-pp-border p-4 space-y-6 lg:min-h-[calc(100dvh-128px)]">
          {/* Document Info */}
          <div>
            <h3 className="text-xs font-semibold text-pp-fg-muted uppercase tracking-wider mb-3">{t('purchases.detail.documentInfo')}</h3>
            <div className="space-y-3">
              <div>
                <div className="text-xs text-pp-fg-muted">{t('purchases.detail.id')}</div>
                <div className="text-sm font-medium text-pp-fg"><bdi dir="ltr">{purchase.purchaseNo}</bdi></div>
              </div>
              <div>
                <div className="text-xs text-pp-fg-muted">{t('purchases.detail.owner')}</div>
                <div className="flex items-center gap-2 mt-1">
                  <div className="w-6 h-6 bg-pp-info-soft rounded-full flex items-center justify-center">
                    <User size={12} className="text-pp-primary" />
                  </div>
                  <span className="text-sm text-pp-fg">{purchase.createdByName || t('purchases.detail.unknown')}</span>
                </div>
              </div>
              <div>
                <div className="text-xs text-pp-fg-muted">{t('common.created')}</div>
                <div className="text-sm text-pp-fg">{formatting.formatCivilDate(purchase.createdAt)}</div>
              </div>
              <div>
                <div className="text-xs text-pp-fg-muted">{t('common.modified')}</div>
                <div className="text-sm text-pp-fg">{formatting.formatCivilDate(purchase.updatedAt)}</div>
              </div>
              <div>
                <div className="text-xs text-pp-fg-muted">{t('common.outstanding')}</div>
                <div className={`text-sm font-bold ${compareMoney(balance, '0', currency) > 0 ? 'text-pp-danger' : 'text-pp-success'}`}>
                  <bdi>{formatting.formatMoney(balance, { symbol: false })}</bdi>
                </div>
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
                    aria-label={t('purchases.detail.removeTagAria', { tag })}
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
                    placeholder={t('purchases.detail.tagPlaceholder')}
                    autoFocus
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={handleAddTag}
                    aria-label={t('purchases.detail.saveTagAria')}
                    className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-7 xl:w-7 xl:min-h-0 xl:min-w-0 p-0 text-pp-primary hover:bg-pp-surface-2 hover:text-pp-primary dark:hover:bg-pp-surface-2 dark:hover:text-pp-primary"
                  >
                    <Plus size={14} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => { setShowTagInput(false); setNewTag('') }}
                    aria-label={t('purchases.detail.cancelTagAria')}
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
                  <Tag size={12} /> {t('purchases.detail.addTag')}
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
                    aria-label={t('purchases.detail.deleteAttachmentAria', { fileName: attachment.fileName })}
                    className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-7 xl:w-7 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-danger dark:hover:bg-pp-surface-2 dark:hover:text-pp-danger opacity-100 pointer-fine:xl:opacity-0 pointer-fine:xl:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity p-1"
                  >
                    <Trash2 size={12} />
                  </Button>
                </div>
              ))}
            </div>
            <label className={`inline-flex items-center gap-1 min-h-[44px] xl:min-h-0 px-2 py-1 text-xs text-pp-primary hover:bg-pp-info-soft rounded cursor-pointer mt-2 ${uploadingAttachment ? 'opacity-50 cursor-not-allowed' : ''}`}>
              <input type="file" multiple className="hidden" onChange={handleAttachmentUpload} disabled={uploadingAttachment} />
              <Paperclip size={12} /> {uploadingAttachment ? t('purchases.detail.uploading') : t('purchases.detail.attachFile')}
            </label>
          </div>

          {/* Linked Documents */}
          <div>
            <h3 className="text-xs font-semibold text-pp-fg-muted uppercase tracking-wider mb-3">{t('common.linkedDocuments')}</h3>
            <div className="space-y-2 text-sm">
              {purchase.purchaseOrderId ? (
                <div>
                  <span className="text-pp-fg-soft">{t('common.purchaseOrder')}</span>
                  <div className="mt-1">
                    <Link
                      href={tenantSlug ? `/c/${tenantSlug}/purchase-orders/${purchase.purchaseOrderId}` : `/purchase-orders/${purchase.purchaseOrderId}`}
                      className="text-pp-primary hover:underline"
                    >
                      <bdi dir="ltr">{purchase.purchaseOrderNo}</bdi>
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between">
                  <span className="text-pp-fg-soft">{t('common.purchaseOrder')}</span>
                  <span className="text-pp-fg-muted">{t('common.none')}</span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-pp-fg-soft">{t('common.payments')}</span>
                <span className="text-pp-fg">{(purchase.payments?.length || 0) + paymentEntriesData.length + jeAllocationsData.length}</span>
              </div>
              {(paymentEntriesData.length > 0 || jeAllocationsData.length > 0) && (
                <div className="mt-2 space-y-1">
                  {paymentEntriesData.map((pe) => (
                    <Link
                      key={pe.id}
                      href={`/c/${tenantSlug}/accounting/payment-entries/${pe.paymentEntryId}`}
                      className="flex items-center gap-1.5 text-xs text-pp-primary hover:underline"
                    >
                      <CreditCard size={12} />
                      <bdi dir="ltr">{pe.entryNumber}</bdi>
                    </Link>
                  ))}
                  {jeAllocationsData.map((je) => (
                    <div
                      key={je.id}
                      className="flex items-center gap-1.5 text-xs text-pp-accent"
                    >
                      <CreditCard size={12} />
                      <bdi dir="ltr">{je.entryNumber}</bdi> {t('purchaseDetailPage.journalEntryMarker')}
                    </div>
                  ))}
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
              <span className="font-medium text-pp-fg">{t('purchases.detail.supplierAndWarehouse')}</span>
              {sectionsOpen.supplier ? <ChevronUp size={18} className="text-pp-fg-muted" /> : <ChevronDown size={18} className="text-pp-fg-muted" />}
            </button>
            {sectionsOpen.supplier && (
              <div className="px-4 pb-4 grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-pp-border pt-4">
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">{t('purchases.detail.supplier')}</label>
                  <div className="flex items-center gap-2 px-3 py-2 bg-pp-surface-2 rounded">
                    <Building2 size={14} className="text-pp-fg-muted" />
                    <Link href="#" className="text-sm text-pp-primary hover:underline">{purchase.supplierName || t('purchases.detail.notSet')}</Link>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">{t('purchases.detail.targetWarehouse')}</label>
                  {canEdit ? (
                    <select
                      value={headerForm.warehouseId}
                      onChange={(e) => { setHeaderForm({ ...headerForm, warehouseId: e.target.value }); setHasUnsavedChanges(true) }}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded text-[16px] md:text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring"
                    >
                      <option value="">{t('purchases.detail.selectWarehouse')}</option>
                      {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select>
                  ) : (
                    <div className="flex items-center gap-2 px-3 py-2 bg-pp-surface-2 rounded">
                      <Warehouse size={14} className="text-pp-fg-muted" />
                      <Link href="#" className="text-sm text-pp-primary hover:underline">{purchase.warehouseName || t('purchases.detail.notSet')}</Link>
                    </div>
                  )}
                </div>
                {costCenters.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">{t('purchases.detail.costCenter')} {canEdit && <span className="text-pp-danger">*</span>}</label>
                  {canEdit ? (
                    <select
                      value={headerForm.costCenterId}
                      onChange={(e) => { setHeaderForm({ ...headerForm, costCenterId: e.target.value }); setHasUnsavedChanges(true) }}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded text-[16px] md:text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring"
                    >
                      <option value="">{t('purchases.detail.selectCostCenter')}</option>
                      {costCenters.map((cc) => <option key={cc.id} value={cc.id}>{cc.name}</option>)}
                    </select>
                  ) : (
                    <div className="px-3 py-2 bg-pp-surface-2 rounded text-sm">
                      {costCenters.find(cc => cc.id === purchase.costCenterId)?.name || '-'}
                    </div>
                  )}
                </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">{t('purchases.detail.supplierInvoiceNo')}</label>
                  {canEdit ? (
                    <Input
                      type="text"
                      value={headerForm.supplierInvoiceNo}
                      onChange={(e) => { setHeaderForm({ ...headerForm, supplierInvoiceNo: e.target.value }); setHasUnsavedChanges(true) }}
                      className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 w-full px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                    />
                  ) : (
                    <div className="px-3 py-2 bg-pp-surface-2 rounded text-sm">
                      {purchase.supplierInvoiceNo ? <bdi dir="ltr">{purchase.supplierInvoiceNo}</bdi> : '-'}
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">{t('purchases.detail.billDate')}</label>
                  {canEdit ? (
                    <Input
                      type="date"
                      value={headerForm.supplierBillDate}
                      onChange={(e) => { setHeaderForm({ ...headerForm, supplierBillDate: e.target.value }); setHasUnsavedChanges(true) }}
                      className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 w-full px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                    />
                  ) : (
                    <div className="flex items-center gap-2 px-3 py-2 bg-pp-surface-2 rounded">
                      <Calendar size={14} className="text-pp-fg-muted" />
                      <span className="text-sm">{purchase.supplierBillDate ? formatting.formatCivilDate(purchase.supplierBillDate) : t('purchases.detail.notSet')}</span>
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
              <span className="font-medium text-pp-fg">{t('common.items')}</span>
              {sectionsOpen.items ? <ChevronUp size={18} className="text-pp-fg-muted" /> : <ChevronDown size={18} className="text-pp-fg-muted" />}
            </button>
            {sectionsOpen.items && (
              <div className="border-t border-pp-border">
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px] md:text-sm">
                    <thead className="bg-pp-surface-2">
                      <tr>
                        <th className="px-3 py-2 text-start font-medium text-pp-fg-muted uppercase w-10 text-[11px] md:text-xs whitespace-nowrap">{t('common.rowNo')}</th>
                        <th className="px-3 py-2 text-start font-medium text-pp-fg-muted uppercase text-[11px] md:text-xs whitespace-nowrap">{t('common.item')}</th>
                        <th className="px-3 py-2 text-end font-medium text-pp-fg-muted uppercase w-20 text-[11px] md:text-xs whitespace-nowrap">{t('common.qty')}</th>
                        <th className="px-3 py-2 text-end font-medium text-pp-fg-muted uppercase w-28 text-[11px] md:text-xs whitespace-nowrap">{t('common.rate')}</th>
                        <th className="px-3 py-2 text-end font-medium text-pp-fg-muted uppercase w-28 text-[11px] md:text-xs whitespace-nowrap">{t('common.amount')}</th>
                        {canEdit && !isPoLinkedDraft && <th className="px-3 py-2 w-10 text-[11px] md:text-xs whitespace-nowrap"></th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-pp-border">
                      {editingItems.length === 0 ? (
                        <tr>
                          <td colSpan={canEdit && !isPoLinkedDraft ? 6 : 5} className="px-3 py-8 text-center text-pp-fg-muted">
                            <Package size={24} className="mx-auto mb-2 text-pp-fg-muted" />
                            <p className="text-xs md:text-sm">{t('purchases.detail.noItems')}</p>
                          </td>
                        </tr>
                      ) : (
                        editingItems.map((item, index) => (
                          <tr key={item.id} className="hover:bg-pp-surface-2">
                            <td className="px-3 py-2 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{formatting.formatCount(index + 1)}</td>
                            <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                              {canEdit && !(isPoLinkedDraft && item.purchaseReceiptItemId) ? (
                                <LinkField
                                  fetchOptions={searchItems}
                                  value={item.itemId}
                                  onChange={(value, option) => handleItemChange(index, 'itemId', value, option)}
                                  onCreateNew={(name) => { setItemInitialName(name); setPendingItemRowIndex(index); setShowItemModal(true) }}
                                  placeholder={t('purchases.detail.selectItem')}
                                  createLabel={t('purchases.detail.createItem')}
                                  displayValue={purchaseItemLabel(item, businessType) || (item.itemId ? t('purchases.detail.selectItem') : '')}
                                />
                              ) : (
                                <div>
                                  <div className="text-xs md:text-sm font-medium text-pp-fg">
                                    {purchaseItemLabel(item, businessType) || '-'}
                                    {isPoLinkedDraft && item.purchaseReceiptItemId && item.unitCode && (
                                      <span className="text-xs text-pp-fg-muted ms-1"><bdi>{item.unitCode}</bdi></span>
                                    )}
                                  </div>
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-end text-[12px] md:text-sm whitespace-nowrap">
                              {canEdit ? (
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
                            <td className="px-3 py-2 text-end text-[12px] md:text-sm whitespace-nowrap">
                              {canEdit && !(isPoLinkedDraft && item.purchaseReceiptItemId) ? (
                                <Input
                                  type="number"
                                  value={item.unitPrice}
                                  onChange={(e) => handleItemChange(index, 'unitPrice', e.target.value)}
                                  className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-24 px-2 py-1 text-end text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                                />
                              ) : (
                                <span className="text-xs md:text-sm"><bdi>{formatting.formatMoney(item.unitPrice, { symbol: false })}</bdi></span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-end text-[12px] md:text-sm whitespace-nowrap">
                              <span className="text-xs md:text-sm font-medium"><bdi>{formatting.formatMoney(lineTotalOf(item), { symbol: false })}</bdi></span>
                            </td>
                            {canEdit && !isPoLinkedDraft && (
                              <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => handleDeleteRow(index)}
                                  aria-label={t('purchases.detail.removeRowAria')}
                                  className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-danger dark:hover:bg-pp-surface-2 dark:hover:text-pp-danger"
                                >
                                  <Trash2 size={14} />
                                </Button>
                              </td>
                            )}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                {canEdit && !isPoLinkedDraft && (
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
                    <span className="text-pp-fg-muted">{t('common.subtotal')}</span>
                    <span className="font-medium"><bdi>{formatting.formatMoney(totalAmount, { symbol: false })}</bdi></span>
                  </div>
                  <hr className="border-pp-border" />
                  <div className="flex justify-between">
                    <span className="font-semibold">{t('common.grandTotal')}</span>
                    <span className="font-bold text-lg"><bdi>{formatting.formatMoney(purchase.total, { symbol: false })}</bdi></span>
                  </div>
                  <hr className="border-pp-border" />
                  <div className="flex justify-between text-sm">
                    <span className="text-pp-fg-muted">{scopePartial ? t('common.totalPaidInYourBranches') : t('common.totalPaid')}</span>
                    <span className="font-medium text-pp-success"><bdi>{formatting.formatMoney(scopePartial ? scopedTotalPaid : purchase.paidAmount, { symbol: false })}</bdi></span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-semibold">{t('common.outstanding')}</span>
                    <span className={`font-bold text-lg ${compareMoney(balance, '0', currency) > 0 ? 'text-pp-danger' : 'text-pp-success'}`}>
                      <bdi>{formatting.formatMoney(balance, { symbol: false })}</bdi>
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Payments History */}
          {((purchase.payments && purchase.payments.length > 0) || paymentEntriesData.length > 0 || jeAllocationsData.length > 0) && (
            <div className="bg-pp-surface rounded border border-pp-border mb-4">
              <button
                type="button"
                onClick={() => toggleSection('payments')}
                className="w-full min-h-[44px] xl:min-h-0 px-4 py-3 flex items-center justify-between text-start hover:bg-pp-surface-2 transition-colors"
              >
                <span className="font-medium text-pp-fg">{t('common.paymentHistory')}</span>
                {sectionsOpen.payments ? <ChevronUp size={18} className="text-pp-fg-muted" /> : <ChevronDown size={18} className="text-pp-fg-muted" />}
              </button>
              {sectionsOpen.payments && (
                <div className="border-t border-pp-border">
                  <div className="overflow-x-auto">
                    <table className="w-full text-[12px] md:text-sm">
                      <thead className="bg-pp-surface-2">
                        <tr>
                          <th className="px-3 py-2 text-start font-medium text-pp-fg-muted uppercase text-[11px] md:text-xs whitespace-nowrap">{t('common.date')}</th>
                          <th className="px-3 py-2 text-start font-medium text-pp-fg-muted uppercase text-[11px] md:text-xs whitespace-nowrap">{t('common.method')}</th>
                          <th className="px-3 py-2 text-start font-medium text-pp-fg-muted uppercase text-[11px] md:text-xs whitespace-nowrap">{t('common.reference')}</th>
                          <th className="px-3 py-2 text-end font-medium text-pp-fg-muted uppercase text-[11px] md:text-xs whitespace-nowrap">{t('common.amount')}</th>
                          <th className="px-3 py-2 text-start font-medium text-pp-fg-muted uppercase text-[11px] md:text-xs whitespace-nowrap">{t('common.by')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-pp-border">
                        {purchase.payments?.map((payment) => (
                          <tr key={payment.id} className="hover:bg-pp-surface-2">
                            <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">{formatting.formatDateTime(payment.paidAt)}</td>
                            <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">{paymentMethodLabels[payment.paymentMethod] || payment.paymentMethod}</td>
                            <td className="px-3 py-2 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">
                              {payment.paymentReference ? <bdi dir="ltr">{payment.paymentReference}</bdi> : '-'}
                            </td>
                            <td className="px-3 py-2 text-end font-medium text-pp-success text-[12px] md:text-sm whitespace-nowrap"><bdi>{formatting.formatMoney(payment.amount, { symbol: false })}</bdi></td>
                            <td className="px-3 py-2 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{payment.createdByName || '-'}</td>
                          </tr>
                        ))}
                        {paymentEntriesData.map((pe) => (
                          <tr key={pe.id} className="hover:bg-pp-surface-2">
                            <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">{formatting.formatCivilDate(pe.postingDate)}</td>
                            <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                              <span className="px-2 py-0.5 rounded text-xs font-medium bg-pp-info-soft text-pp-primary">
                                {t('common.paymentEntry')}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                              <Link
                                href={`/c/${tenantSlug}/accounting/payment-entries/${pe.paymentEntryId}`}
                                className="text-pp-primary hover:underline"
                              >
                                <bdi dir="ltr">{pe.entryNumber}</bdi>
                              </Link>
                            </td>
                            <td className="px-3 py-2 text-end font-medium text-pp-success text-[12px] md:text-sm whitespace-nowrap">
                              <bdi>{formatting.formatMoney(pe.allocatedAmount, { symbol: false })}</bdi>
                              {!scopePartial && pe.paidAmount != null && (
                                <div className="text-xs font-normal text-pp-fg-muted">
                                  {tSales('salesInvoice.voucherTotal')}: <bdi>{formatting.formatMoney(pe.paidAmount, { symbol: false })}</bdi>
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">-</td>
                          </tr>
                        ))}
                        {jeAllocationsData.map((je) => (
                          <tr key={je.id} className="hover:bg-pp-surface-2">
                            <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">{formatting.formatCivilDate(je.postingDate)}</td>
                            <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                              <span className="px-2 py-0.5 rounded text-xs font-medium bg-pp-accent-soft text-pp-accent-soft-fg">
                                {t('common.journalEntry')}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-pp-accent text-[12px] md:text-sm whitespace-nowrap">
                              <bdi dir="ltr">{je.entryNumber}</bdi>
                            </td>
                            <td className="px-3 py-2 text-end font-medium text-pp-success text-[12px] md:text-sm whitespace-nowrap"><bdi>{formatting.formatMoney(je.allocatedAmount, { symbol: false })}</bdi></td>
                            <td className="px-3 py-2 text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">-</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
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
              <div className="px-4 pb-4 border-t border-pp-border pt-4">
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">{t('common.notes')}</label>
                  {canEdit ? (
                    <textarea
                      value={headerForm.notes}
                      onChange={(e) => { setHeaderForm({ ...headerForm, notes: e.target.value }); setHasUnsavedChanges(true) }}
                      rows={3}
                      className="w-full px-3 py-2 border border-pp-border rounded text-[16px] md:text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring resize-none"
                      placeholder={t('purchases.detail.notesPlaceholder')}
                    />
                  ) : (
                    <div className="px-3 py-2 bg-pp-surface-2 rounded min-h-[60px] text-sm">
                      {purchase.notes || t('purchases.detail.noNotes')}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Activity + Comments */}
          <DocumentCommentsAndActivity
            documentType="purchase"
            documentId={id}
            entityType="purchase"
          />
        </div>
      </div>

      {/* Modals */}
      <ConfirmModal
        isOpen={showSubmitConfirm}
        onClose={() => setShowSubmitConfirm(false)}
        onConfirm={() => { setShowSubmitConfirm(false); handleSubmit() }}
        title={t('purchases.detail.confirmSubmitTitle')}
        message={t('purchases.detail.confirmSubmitMessage', { purchaseNo: purchase.purchaseNo })}
        confirmText={t('purchases.detail.confirmSubmitAction')}
        variant="info"
        processing={saving}
      />

      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        onConfirm={handleCancel}
        title={t('purchases.detail.cancelTitle')}
        itemName={t('purchases.detail.cancelItemName', { purchaseNo: purchase.purchaseNo })}
        processing={saving}
        documentType="purchase_invoice"
      />

      <ItemModal
        isOpen={showItemModal}
        onClose={() => { setShowItemModal(false); setPendingItemRowIndex(null) }}
        onCreated={handleItemCreated}
        initialName={itemInitialName}
        categories={categories}
      />

      <ConfirmModal
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={() => { setShowDeleteConfirm(false); handleDelete() }}
        title={t('purchases.detail.confirmDeleteTitle')}
        message={t('purchases.detail.confirmDeleteMessage', { purchaseNo: purchase.purchaseNo })}
        confirmText={t('purchases.detail.confirmDeleteAction')}
        variant="danger"
        processing={saving}
      />

      {/* Print Preview */}
      <PrintPreview
        isOpen={showPrintPreview}
        onClose={() => setShowPrintPreview(false)}
        documentType="purchase_invoice"
        branchTimeZone={purchase.branchTimeZone}
        currencyCode={purchase.currencyCode}
        title={t('purchases.detail.printTitle', { purchaseNo: purchase.purchaseNo })}
      >
        <PurchaseInvoiceTemplate
          purchase={{
            purchaseNo: purchase.purchaseNo,
            purchaseOrderNo: purchase.purchaseOrderNo,
            status: paymentStatus,
            supplierName: purchase.supplierName,
            warehouseName: purchase.warehouseName,
            supplierInvoiceNo: purchase.supplierInvoiceNo,
            supplierBillDate: purchase.supplierBillDate,
            paymentTerm: purchase.paymentTerm || 'net_30',
            subtotal: purchase.subtotal,
            taxAmount: purchase.taxAmount,
            total: purchase.total,
            paidAmount: purchase.paidAmount,
            notes: purchase.notes,
            isReturn: purchase.isReturn,
            createdByName: purchase.createdByName,
            cancellationReason: purchase.cancellationReason,
            createdAt: purchase.createdAt,
            items: purchase.items.map(item => ({
              id: item.id,
              itemId: item.itemId,
              itemName: item.itemName,
              itemSku: item.itemSku,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              tax: item.tax,
              total: item.total,
            })),
            payments: purchase.payments.map(p => ({
              id: p.id,
              amount: p.amount,
              paymentMethod: p.paymentMethod,
              paymentReference: p.paymentReference || null,
              notes: p.notes || null,
              paidAt: p.paidAt,
              createdByName: p.createdByName || null,
            })),
          }}
          settings={DEFAULT_PRINT_SETTINGS.purchase_invoice}
          businessName={tenantName}
        />
      </PrintPreview>

      <DocumentReturnModal
        kind="purchase"
        documentId={purchase.id}
        documentNo={purchase.purchaseNo}
        currency={currency}
        isOpen={showReturnSelector}
        onClose={() => setShowReturnSelector(false)}
        onReturnCreated={(res) => {
          toast.success(tReturn('purchaseReturnCreated', { purchaseNo: res.purchaseNo ?? res.id }))
        }}
        onDocumentRefreshed={fetchPurchase}
      />
    </div>
  )
}

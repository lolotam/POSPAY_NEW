'use client'

import { useState, useEffect, useCallback } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { addMoney, moneyInputStep, mulMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { amountTextOf, displayMoney, moneyNumber } from '@/lib/utils/money-values'
import Link from 'next/link'
import { useRouter, useParams } from 'next/navigation'
import {
  ChevronDown, ChevronRight, Heart, RotateCw, MoreHorizontal,
  Printer, Trash2, Plus, Warehouse, Calendar,
  User, Package, ChevronUp, X, FileText
} from 'lucide-react'
import { useRealtimeData } from '@/hooks'
import { CancellationReasonModal, ItemModal, CreateSalesInvoiceModal, CustomerFormModal } from '@/components/modals'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'

import { useCompany } from '@/components/providers/CompanyContextProvider'
import { LinkField, LinkFieldOption } from '@/components/ui/link-field'
import { formatItemLabel, buildItemSearchOption } from '@/lib/utils/item-display'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { PrintPreview, SalesOrderTemplate } from '@/components/print'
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
  fulfilledQuantity: string
  unitPrice: string
  discount: string
  discountType: string | null
  tax: string
  taxAmount: string
  taxRate: string
  total: string
}

interface LinkedInvoice {
  id: string
  invoiceNo: string
  total: string
  status: string
  createdAt: string
  voidReason: string | null
}

interface SalesOrder {
  branchTimeZone?: string | null
  currencyCode?: string
  id: string
  orderNo: string
  customerId: string | null
  customerName: string | null
  vehicleId: string | null
  vehiclePlate: string | null
  vehicleDescription: string | null
  warehouseId: string
  warehouseName: string | null
  expectedDeliveryDate: string | null
  deliveryAddress: string | null
  subtotal: string
  discountAmount: string
  discountType: string | null
  taxAmount: string
  total: string
  status: 'draft' | 'confirmed' | 'partially_fulfilled' | 'fulfilled' | 'cancelled'
  notes: string | null
  createdBy: string | null
  createdByName: string | null
  confirmedBy: string | null
  confirmedAt: string | null
  cancellationReason: string | null
  cancelledAt: string | null
  createdAt: string
  updatedAt: string
  items: OrderItem[]
  linkedInvoices: LinkedInvoice[]
}

/**
 * The total of a line, the way the route of the order computes it: the subtotal
 * of the line is rounded at the decimals of the currency, the discount is taken
 * off and the tax is added (`src/app/api/sales-orders/[id]/route.ts`).
 */
function lineTotalOf(
  item: { quantity: number; unitPrice: number; discount: number; taxAmount: number },
  currency: string,
): number {
  const subtotal = mulMoney(amountTextOf(item.unitPrice), amountTextOf(item.quantity), currency)
  const discount = roundMoney(amountTextOf(Math.max(0, item.discount || 0)), currency)
  const tax = roundMoney(amountTextOf(Math.max(0, item.taxAmount || 0)), currency)
  return moneyNumber(addMoney(subMoney(subtotal, discount, currency), tax, currency), currency)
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
  trackStock?: boolean
  availableStock?: string
}

interface WarehouseData {
  id: string
  name: string
}

interface Customer {
  id: string
  name: string
  addressLine1?: string | null
  addressLine2?: string | null
  city?: string | null
  state?: string | null
  postalCode?: string | null
  country?: string | null
  useSameBillingAddress?: boolean | null
  billingAddressLine1?: string | null
  billingAddressLine2?: string | null
  billingCity?: string | null
  billingState?: string | null
  billingPostalCode?: string | null
  billingCountry?: string | null
}

interface CustomerAddress {
  label: string
  formatted: string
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
  discount: number
  taxAmount: number
  taxRate: number
  total: number
  isNew?: boolean
}

export default function SalesOrderDetailPage() {
  const t = useTranslations('sales')
  // Station 2.7d: the dates of the order are read through the shared
  // formatting layer.
  const formatting = useFormatting()
  const locale = useLocale()
  const params = useParams()
  const id = params.id as string
  const router = useRouter()
  const { tenantSlug, businessType, tenantName, currency } = useCompany()
  const isCreateMode = id === 'new'
  const statusConfig: Record<string, { label: string; color: string; bgColor: string; dotColor: string }> = {
    draft: { label: t('statuses.draft'), color: 'text-pp-danger', bgColor: 'bg-pp-danger-soft border-pp-danger', dotColor: 'bg-pp-danger' },
    confirmed: { label: t('statuses.confirmed'), color: 'text-pp-primary', bgColor: 'bg-pp-info-soft border-pp-primary', dotColor: 'bg-pp-primary' },
    partially_fulfilled: { label: t('statuses.partiallyFulfilled'), color: 'text-pp-warning', bgColor: 'bg-pp-warning-soft border-pp-warning', dotColor: 'bg-pp-warning' },
    fulfilled: { label: t('statuses.fulfilled'), color: 'text-pp-success', bgColor: 'bg-pp-success-soft border-pp-success', dotColor: 'bg-pp-success' },
    cancelled: { label: t('statuses.cancelled'), color: 'text-pp-fg-soft', bgColor: 'bg-pp-surface-2 border-pp-border', dotColor: 'bg-pp-border-strong' },
  }

  const [order, setOrder] = useState<SalesOrder | null>(null)
  const [loading, setLoading] = useState(!isCreateMode)
  const [saving, setSaving] = useState(false)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)

  // Data
  const [warehouses, setWarehouses] = useState<WarehouseData[]>([])
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([])
  const [costCenters, setCostCenters] = useState<{ id: string; name: string }[]>([])

  // UI State
  const [liked, setLiked] = useState(false)
  const [showMenuDropdown, setShowMenuDropdown] = useState(false)
  const [showMoreDropdown, setShowMoreDropdown] = useState(false)
  const [showPrintPreview, setShowPrintPreview] = useState(false)

  // Collapsible sections
  const [sectionsOpen, setSectionsOpen] = useState({
    customer: true,
    items: true,
    totals: true,
    invoices: true,
    moreInfo: true,
  })

  // Create mode state
  const [createFormData, setCreateFormData] = useState({
    customerId: '',
    customerName: '',
    warehouseId: '',
    expectedDeliveryDate: '',
    deliveryAddress: '',
    notes: '',
  })

  // Edit mode state
  const [editingItems, setEditingItems] = useState<EditableItem[]>([])
  const [headerForm, setHeaderForm] = useState({
    customerId: '',
    customerName: '',
    warehouseId: '',
    expectedDeliveryDate: '',
    deliveryAddress: '',
    notes: '',
  })

  // Customer addresses for delivery address shortcuts
  const [customerAddresses, setCustomerAddresses] = useState<CustomerAddress[]>([])

  // Track deleted items for activity log change summaries
  const [deletedItemNames, setDeletedItemNames] = useState<string[]>([])

  // Modals
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [showConfirmConfirm, setShowConfirmConfirm] = useState(false)
  const [showItemModal, setShowItemModal] = useState(false)
  const [showCreateInvoiceModal, setShowCreateInvoiceModal] = useState(false)
  const [showCustomerModal, setShowCustomerModal] = useState(false)
  const [pendingCustomerName, setPendingCustomerName] = useState('')
  const [itemInitialName, setItemInitialName] = useState('')
  const [pendingItemRowIndex, setPendingItemRowIndex] = useState<number | null>(null)

  const fetchOrder = useCallback(async () => {
    try {
      const res = await fetch(`/api/sales-orders/${id}`)
      if (res.ok) {
        const data = await res.json()
        setOrder(data)
        setHeaderForm({
          customerId: data.customerId || '',
          customerName: data.customerName || '',
          warehouseId: data.warehouseId || '',
          expectedDeliveryDate: data.expectedDeliveryDate || '',
          deliveryAddress: data.deliveryAddress || '',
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
          discount: parseFloat(item.discount) || 0,
          taxAmount: parseFloat(item.taxAmount) || 0,
          taxRate: parseFloat(item.taxRate) || 0,
          total: parseFloat(item.total) || 0,
        })))
        setHasUnsavedChanges(false)
      } else {
        toast.error(t('salesOrderDetail.failedToLoad'))
        router.push(tenantSlug ? `/c/${tenantSlug}/sales-orders` : '/sales-orders')
      }
    } catch (error) {
      console.error('Error fetching order:', error)
      toast.error(t('salesOrderDetail.failedToLoad'))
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
  }, [])

  useRealtimeData(fetchOrder, { entityType: 'sales-order', enabled: !isCreateMode })

  // Fetch customer addresses for delivery address shortcuts
  const fetchCustomerAddresses = useCallback(async (custId: string) => {
    if (!custId) {
      setCustomerAddresses([])
      return
    }
    try {
      const res = await fetch(`/api/customers/${custId}`)
      if (!res.ok) return
      const cust: Customer = await res.json()
      const addresses: CustomerAddress[] = []

      // Format primary address
      const primaryParts = [cust.addressLine1, cust.addressLine2, cust.city, cust.state, cust.postalCode, cust.country].filter(Boolean)
      if (primaryParts.length > 0) {
        addresses.push({ label: t('salesOrderDetail.primaryAddress'), formatted: primaryParts.join(', ') })
      }

      // Format billing address (only if different)
      if (!cust.useSameBillingAddress) {
        const billingParts = [cust.billingAddressLine1, cust.billingAddressLine2, cust.billingCity, cust.billingState, cust.billingPostalCode, cust.billingCountry].filter(Boolean)
        if (billingParts.length > 0) {
          const billingFormatted = billingParts.join(', ')
          // Only show if different from primary
          if (primaryParts.length === 0 || billingFormatted !== primaryParts.join(', ')) {
            addresses.push({ label: t('salesOrderDetail.billingAddress'), formatted: billingFormatted })
          }
        }
      }

      setCustomerAddresses(addresses)
    } catch {
      setCustomerAddresses([])
    }
  }, [t])

  // Fetch addresses when order loads with a customer
  useEffect(() => {
    const custId = isCreateMode ? createFormData.customerId : headerForm.customerId
    if (custId) fetchCustomerAddresses(custId)
  }, [isCreateMode, createFormData.customerId, headerForm.customerId, fetchCustomerAddresses])

  // Customer search
  const searchCustomers = useCallback(async (searchTerm: string): Promise<LinkFieldOption[]> => {
    const params = new URLSearchParams({ pageSize: '15' })
    if (searchTerm) params.set('search', searchTerm)
    const res = await fetch(`/api/customers?${params}`)
    if (!res.ok) return []
    const result = await res.json()
    const data = Array.isArray(result) ? result : (result.data || [])
    return data.map((c: Customer) => ({ value: c.id, label: c.name }))
  }, [])

  // Item search
  const searchItems = useCallback(async (searchTerm: string): Promise<LinkFieldOption[]> => {
    try {
      const params = new URLSearchParams({ pageSize: '15' })
      if (searchTerm) params.set('search', searchTerm)
      const whId = createFormData.warehouseId || headerForm.warehouseId
      if (whId) params.set('warehouseId', whId)
      const res = await fetch(`/api/items?${params}`)
      if (!res.ok) return []
      const result = await res.json()
      const data: Item[] = Array.isArray(result) ? result : (result.data || [])
      return data.map((item) => buildItemSearchOption(item, businessType, {
        showStock: true,
        formatStock: formatting.formatQuantity,
        stockLabel: () => t('itemSearch.available'),
      }))
    } catch (err) {
      console.error('searchItems error:', err)
      return []
    }
  }, [businessType, createFormData.warehouseId, headerForm.warehouseId, t, formatting])

  // Create order
  async function handleCreate() {
    if (!createFormData.customerId) {
      toast.error(t('salesInvoice.selectCustomerError'))
      return
    }
    if (!createFormData.warehouseId) {
      toast.error(t('salesInvoice.selectWarehouseError'))
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/sales-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: createFormData.customerId || null,
          customerName: createFormData.customerName || null,
          warehouseId: createFormData.warehouseId,
          expectedDeliveryDate: createFormData.expectedDeliveryDate || null,
          deliveryAddress: createFormData.deliveryAddress || null,
          notes: createFormData.notes || null,
          items: [],
        }),
      })

      if (res.ok) {
        const savedOrder = await res.json()
        toast.success(t('salesOrderDetail.orderCreated', { orderNo: savedOrder.orderNo }))
        router.replace(tenantSlug ? `/c/${tenantSlug}/sales-orders/${savedOrder.id}` : `/sales-orders/${savedOrder.id}`)
      } else {
        const data = await res.json()
        toast.error(data.error || t('salesOrderDetail.failedToCreateOrder'))
      }
    } catch (err) {
      console.error('Error creating:', err)
      toast.error(t('salesOrderDetail.failedToCreateOrder'))
    } finally {
      setSaving(false)
    }
  }

  // Save changes (items + header fields)
  async function handleSave() {
    if (!order) return
    setSaving(true)

    try {
      // Build item changes summary for activity log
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
        const orig = originalItems.find(o => o.id === item.id)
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

      const res = await fetch(`/api/sales-orders/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: headerForm.customerId || null,
          customerName: headerForm.customerName || null,
          warehouseId: headerForm.warehouseId || undefined,
          expectedDeliveryDate: headerForm.expectedDeliveryDate || null,
          deliveryAddress: headerForm.deliveryAddress || null,
          notes: headerForm.notes || null,
          expectedUpdatedAt: order.updatedAt,
          changesSummary,
          items: editingItems.map(item => ({
            id: item.isNew ? undefined : item.id,
            itemId: item.itemId || undefined,
            itemName: item.itemName,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            discount: item.discount,
            taxAmount: item.taxAmount,
            taxRate: item.taxRate,
          })),
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        if (data.code === 'CONFLICT') {
          toast.error(t('salesOrderDetail.modifiedByAnother'))
          fetchOrder()
          return
        }
        toast.error(data.error || t('salesOrderDetail.failedToSave'))
        return
      }

      toast.success(t('salesOrderDetail.saved'))
      setHasUnsavedChanges(false)
      setDeletedItemNames([])
      fetchOrder()
    } catch (error) {
      console.error('Error saving:', error)
      toast.error(t('salesOrderDetail.failedToSave'))
    } finally {
      setSaving(false)
    }
  }

  // Status change
  async function handleStatusChange(newStatus: string, reason?: string) {
    if (!order) return
    setSaving(true)

    try {
      const res = await fetch(`/api/sales-orders/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: newStatus,
          cancellationReason: reason,
          expectedUpdatedAt: order.updatedAt,
        }),
      })

      if (res.ok) {
        toast.success(newStatus === 'cancelled' ? t('salesOrderDetail.orderCancelled') : t('salesOrderDetail.statusUpdated'))
        fetchOrder()
      } else {
        const data = await res.json()
        toast.error(data.error || t('salesOrderDetail.failedToUpdateStatus'))
      }
    } catch (error) {
      console.error('Error:', error)
      toast.error(t('salesOrderDetail.failedToUpdate'))
    } finally {
      setSaving(false)
      setShowCancelModal(false)
    }
  }

  // Create invoice
  async function handleCreateInvoice(data: {
    fulfilledQuantities: Record<string, number>
    notes: string
    costCenterId?: string
  }) {
    if (!order) return
    setSaving(true)

    try {
      const res = await fetch(`/api/sales-orders/${id}/create-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fulfilledQuantities: data.fulfilledQuantities,
          notes: data.notes,
          costCenterId: data.costCenterId || null,
        }),
      })

      if (res.ok) {
        const result = await res.json()
        toast.success(result.message || t('salesOrderDetail.invoiceCreated'))
        setShowCreateInvoiceModal(false)
        fetchOrder()
      } else {
        const err = await res.json()
        toast.error(err.error || t('salesOrderDetail.failedToCreateInvoice'))
      }
    } catch (error) {
      console.error('Error creating invoice:', error)
      toast.error(t('salesOrderDetail.failedToCreateInvoice'))
    } finally {
      setSaving(false)
    }
  }

  // Delete order
  async function handleDelete() {
    if (!order || order.status !== 'draft') return
    if (!confirm(t('salesOrderDetail.deleteDraftQuestion'))) return

    setSaving(true)
    try {
      const res = await fetch(`/api/sales-orders/${id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(t('salesOrderDetail.orderDeleted'))
        router.push(tenantSlug ? `/c/${tenantSlug}/sales-orders` : '/sales-orders')
      } else {
        const data = await res.json()
        toast.error(data.error || t('salesOrderDetail.failedToDelete'))
      }
    } catch (error) {
      console.error('Error:', error)
      toast.error(t('salesOrderDetail.failedToDelete'))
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
      discount: 0,
      taxAmount: 0,
      taxRate: 0,
      total: 0,
      isNew: true,
    }])
    setHasUnsavedChanges(true)
  }

  function handleItemChange(index: number, field: string, value: unknown, option?: LinkFieldOption) {
    const newItems = [...editingItems]
    if (field === 'itemId' && option) {
      const sellingPrice = parseFloat(option.data?.sellingPrice as string || '0')
      newItems[index] = {
        ...newItems[index],
        itemId: String(value),
        itemName: option.data?.name as string || option.label,
        itemSku: option.data?.sku as string || option.sublabel || null,
        itemBarcode: option.data?.barcode as string || null,
        itemPartNumber: (option.data?.oemPartNumber || option.data?.sku || option.data?.pluCode) as string || null,
        unitPrice: sellingPrice,
      }
      newItems[index].total = lineTotalOf(newItems[index], currency)
    } else if (field === 'quantity') {
      const qty = parseFloat(String(value)) || 0
      newItems[index] = { ...newItems[index], quantity: qty }
      newItems[index].total = lineTotalOf(newItems[index], currency)
    } else if (field === 'unitPrice') {
      const price = parseFloat(String(value)) || 0
      newItems[index] = { ...newItems[index], unitPrice: price }
      newItems[index].total = lineTotalOf(newItems[index], currency)
    } else if (field === 'discount') {
      const disc = parseFloat(String(value)) || 0
      newItems[index] = { ...newItems[index], discount: disc }
      newItems[index].total = lineTotalOf(newItems[index], currency)
    }
    setEditingItems(newItems)
    setHasUnsavedChanges(true)
  }

  function handleDeleteRow(index: number) {
    const item = editingItems[index]
    if (item && !item.isNew && item.itemName) {
      setDeletedItemNames(prev => [...prev, item.itemName])
    }
    setEditingItems(editingItems.filter((_, i) => i !== index))
    setHasUnsavedChanges(true)
  }

  function handleItemCreated(item: { id: string; name: string; sku?: string; barcode?: string; oemPartNumber?: string; pluCode?: string; sellingPrice: string }) {
    if (pendingItemRowIndex !== null) {
      const sellingPrice = parseFloat(item.sellingPrice || '0')
      const newItems = [...editingItems]
      newItems[pendingItemRowIndex] = {
        ...newItems[pendingItemRowIndex],
        itemId: item.id,
        itemName: item.name,
        itemSku: item.sku || null,
        itemBarcode: item.barcode || null,
        itemPartNumber: item.oemPartNumber || item.pluCode || null,
        unitPrice: sellingPrice,
      }
      newItems[pendingItemRowIndex].total = lineTotalOf(newItems[pendingItemRowIndex], currency)
      setEditingItems(newItems)
      setHasUnsavedChanges(true)
    }
    setShowItemModal(false)
    setPendingItemRowIndex(null)
    toast.success(t('salesOrderDetail.itemCreated', { name: item.name }))
  }

  function toggleSection(section: keyof typeof sectionsOpen) {
    setSectionsOpen({ ...sectionsOpen, [section]: !sectionsOpen[section] })
  }

  // Computed
  const totalQty = editingItems.reduce((sum, item) => sum + item.quantity, 0)
  // The route adds the rounded lines, so the screen adds them the same way: a
  // total of floats is a total the order never carries.
  const totalAmount = sumMoney(editingItems.map(item => amountTextOf(item.total)), currency)

  if (loading) {
    return <PageLoading text={t('salesOrderDetail.loading')} />
  }

  // ==================== CREATE MODE ====================
  if (isCreateMode) {
    return (
      <div className="min-h-dvh bg-pp-surface-2 -m-5 overflow-x-clip">
        {/* Breadcrumb */}
        <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border text-sm">
          <div className="flex flex-wrap items-center gap-2 text-pp-fg-muted">
            <Link href={tenantSlug ? `/c/${tenantSlug}/dashboard` : '/dashboard'} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-primary">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" /></svg>
            </Link>
            <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
            <span className="text-pp-fg-muted">{t('salesOrderDetail.breadcrumbSelling')}</span>
            <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
            <Link href={tenantSlug ? `/c/${tenantSlug}/sales-orders` : '/sales-orders'} className="hover:text-pp-primary">
              {t('salesOrderDetail.breadcrumbOrder')}
            </Link>
            <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
            <span className="text-pp-fg font-medium">{t('salesOrderDetail.breadcrumbNew')}</span>
          </div>
        </div>

        {/* Header */}
        <div className="bg-pp-surface border-b border-pp-border px-6 py-4">
          <h1 className="text-xl font-semibold text-pp-fg">{t('salesOrderDetail.newTitle')}</h1>
        </div>

        {/* Form */}
        <div className="p-6 max-w-4xl">
          <div className="bg-pp-surface rounded border border-pp-border mb-4">
            <div className="px-4 py-3 font-medium text-pp-fg border-b border-pp-border">
              {t('salesOrderDetail.customerAndWarehouse')}
            </div>
            <div className="px-4 py-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('salesOrderDetail.customerRequired')} <span className="text-pp-danger">*</span>
                </label>
                <LinkField
                  fetchOptions={searchCustomers}
                  value={createFormData.customerId}
                  onChange={(value, option) => {
                    setCreateFormData({ ...createFormData, customerId: value, customerName: option?.label || '' })
                    fetchCustomerAddresses(value)
                  }}
                  onCreateNew={(name) => { setPendingCustomerName(name); setShowCustomerModal(true) }}
                  placeholder={t('salesOrderDetail.selectCustomer')}
                  createLabel={t('salesOrderDetail.createNewCustomer')}
                  displayValue={createFormData.customerName}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('salesOrderDetail.warehouseRequired')} <span className="text-pp-danger">*</span>
                </label>
                <select
                  value={createFormData.warehouseId}
                  onChange={(e) => setCreateFormData({ ...createFormData, warehouseId: e.target.value })}
                  className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded-md focus:outline-none focus:ring-2 focus:ring-pp-ring text-sm"
                >
                  <option value="">{t('salesOrderDetail.selectWarehouse')}</option>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('salesOrderDetail.expectedDeliveryDate')}
                </label>
                <input
                  type="date"
                  value={createFormData.expectedDeliveryDate}
                  onChange={(e) => setCreateFormData({ ...createFormData, expectedDeliveryDate: e.target.value })}
                  className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded-md focus:outline-none focus:ring-2 focus:ring-pp-ring text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('salesOrderDetail.deliveryAddress')}
                </label>
                <input
                  type="text"
                  value={createFormData.deliveryAddress}
                  onChange={(e) => setCreateFormData({ ...createFormData, deliveryAddress: e.target.value })}
                  className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded-md focus:outline-none focus:ring-2 focus:ring-pp-ring text-sm"
                  placeholder={t('salesOrderDetail.deliveryAddressPlaceholder')}
                />
                {customerAddresses.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-1">
                    {customerAddresses.map((addr) => (
                      <button
                        key={addr.label}
                        type="button"
                        onClick={() => setCreateFormData({ ...createFormData, deliveryAddress: addr.formatted })}
                        className="inline-flex items-center min-h-[44px] xl:min-h-0 text-xs text-pp-primary hover:text-pp-info hover:underline"
                      >
                        {t('salesOrderDetail.useAddress', { label: addr.label })}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-3">
            <button
              onClick={handleCreate}
              disabled={saving}
              className="min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors"
            >
              {saving ? t('salesOrderDetail.creating') : t('salesOrderDetail.create')}
            </button>
            <Link
              href={tenantSlug ? `/c/${tenantSlug}/sales-orders` : '/sales-orders'}
              className="min-h-[44px] xl:min-h-0 inline-flex items-center px-4 py-2 border border-pp-border text-pp-fg-soft text-sm font-medium rounded hover:bg-pp-surface-2 transition-colors"
            >
              {t('salesOrderDetail.cancel')}
            </Link>
          </div>
        </div>
      </div>
    )
  }

  // ==================== VIEW/EDIT MODE ====================
  if (!order) {
    return <div className="text-center py-8 text-pp-fg-muted">{t('salesOrderDetail.notFound')}</div>
  }

  const isDraft = order.status === 'draft'
  const isConfirmed = order.status === 'confirmed'
  const isPartiallyFulfilled = order.status === 'partially_fulfilled'
  const isCancelled = order.status === 'cancelled'
  const isFulfilled = order.status === 'fulfilled'
  const status = statusConfig[order.status] || statusConfig.draft
  const canCreateInvoice = isConfirmed || isPartiallyFulfilled
  // The English contract keeps the raw status text; Arabic shows the caption.
  const readOnlyStatus = locale === 'ar'
    ? (order.status === 'fulfilled'
        ? t('statuses.fulfilled')
        : order.status === 'cancelled'
          ? t('statuses.cancelled')
          : order.status === 'partially_fulfilled'
            ? t('statuses.partiallyFulfilled')
            : t('statuses.draft'))
    : order.status.replace('_', ' ')

  return (
    <div className="min-h-dvh bg-pp-surface-2 -m-5 overflow-x-clip">
      {/* ===== BREADCRUMB ===== */}
      <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border text-sm">
        <div className="flex flex-wrap items-center gap-2 text-pp-fg-muted">
          <Link href={tenantSlug ? `/c/${tenantSlug}/dashboard` : '/dashboard'} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-primary">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" /></svg>
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
          <span className="text-pp-fg-muted">{t('salesOrderDetail.breadcrumbSelling')}</span>
          <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
          <Link href={tenantSlug ? `/c/${tenantSlug}/sales-orders` : '/sales-orders'} className="hover:text-pp-primary">
            {t('salesOrderDetail.breadcrumbOrder')}
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
          <span className="text-pp-fg font-medium">{order.orderNo}</span>
        </div>
      </div>

      {/* ===== HEADER ===== */}
      <div className="bg-pp-surface border-b border-pp-border px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-4 min-w-0">
            <h1 className="text-xl font-semibold text-pp-fg"><bdi dir="ltr">{order.orderNo}</bdi></h1>
            <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border ${status.bgColor} ${status.color}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${status.dotColor}`} />
              {status.label}
            </span>
            {hasUnsavedChanges && (
              <span className="text-xs text-pp-warning font-medium">{t('salesOrderDetail.notSaved')}</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setLiked(!liked)}
              aria-label={liked ? t('salesOrderDetail.unlike') : t('salesOrderDetail.like')}
              className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 rounded transition-colors ${liked ? 'text-pp-danger' : 'text-pp-fg-muted hover:text-pp-fg-soft'}`}
            >
              <Heart size={16} fill={liked ? 'currentColor' : 'none'} />
            </button>

            <div className="relative">
              <button
                onClick={() => setShowMenuDropdown(!showMenuDropdown)}
                className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-3 py-1.5 text-sm text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
              >
                {t('salesOrderDetail.menu')} <ChevronDown size={14} />
              </button>
              {showMenuDropdown && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowMenuDropdown(false)} />
                  <div className="absolute end-0 top-full mt-1 w-48 bg-pp-surface rounded shadow-pp-lg border border-pp-border py-1 z-50">
                    <button
                      onClick={() => { setShowMenuDropdown(false); setShowPrintPreview(true) }}
                      className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-start text-sm text-pp-fg-soft hover:bg-pp-surface-2 flex items-center gap-2"
                    >
                      <Printer size={14} /> {t('salesOrderDetail.print')}
                    </button>
                  </div>
                </>
              )}
            </div>

            <button onClick={() => fetchOrder()} aria-label={t('salesOrderDetail.refresh')} className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:bg-pp-surface-2 rounded transition-colors">
              <RotateCw size={16} />
            </button>

            <div className="relative">
              <button
                onClick={() => setShowMoreDropdown(!showMoreDropdown)}
                aria-label={t('salesOrderDetail.moreActions')}
                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:bg-pp-surface-2 rounded transition-colors"
              >
                <MoreHorizontal size={16} />
              </button>
              {showMoreDropdown && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowMoreDropdown(false)} />
                  <div className="absolute end-0 top-full mt-1 w-48 bg-pp-surface rounded shadow-pp-lg border border-pp-border py-1 z-50">
                    {isDraft && (
                      <button
                        onClick={() => { setShowMoreDropdown(false); handleDelete() }}
                        className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-start text-sm text-pp-danger hover:bg-pp-danger-soft flex items-center gap-2"
                      >
                        <Trash2 size={14} /> {t('salesOrderDetail.delete')}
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
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="min-h-[44px] xl:min-h-0 px-4 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors"
                >
                  {saving ? t('salesOrderDetail.saving') : t('salesOrderDetail.save')}
                </button>
              ) : (
                <button
                  onClick={() => setShowConfirmConfirm(true)}
                  disabled={saving || editingItems.length === 0}
                  className="min-h-[44px] xl:min-h-0 px-4 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {t('salesOrderDetail.confirm')}
                </button>
              )}
              <button
                onClick={() => setShowCancelModal(true)}
                disabled={saving}
                className="min-h-[44px] xl:min-h-0 px-4 py-1.5 border border-pp-danger text-pp-danger text-sm font-medium rounded hover:bg-pp-danger-soft disabled:opacity-50 transition-colors"
              >
                {t('salesOrderDetail.cancel')}
              </button>
            </>
          )}

          {canCreateInvoice && (
            <>
              <button
                onClick={() => setShowCreateInvoiceModal(true)}
                disabled={saving}
                className="min-h-[44px] xl:min-h-0 px-4 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors flex items-center gap-1.5"
              >
                <FileText size={14} />
                {t('salesOrderDetail.createInvoice')}
              </button>
              <button
                onClick={() => setShowCancelModal(true)}
                disabled={saving}
                className="min-h-[44px] xl:min-h-0 px-4 py-1.5 border border-pp-danger text-pp-danger text-sm font-medium rounded hover:bg-pp-danger-soft disabled:opacity-50 transition-colors"
              >
                {t('salesOrderDetail.cancelOrder')}
              </button>
            </>
          )}

          {(isFulfilled || isCancelled) && (
            <span className="text-sm text-pp-fg-muted">{t('salesOrderDetail.readOnlyOrder', { status: readOnlyStatus })}</span>
          )}
        </div>
      </div>

      {/* ===== MAIN CONTENT ===== */}
      <div className="flex flex-col lg:flex-row gap-6 p-4 md:p-6">
        {/* Left Column - Main Info */}
        <div className="flex-1 min-w-0 space-y-4">
          {/* Customer & Warehouse Section */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <button
              onClick={() => toggleSection('customer')}
              className="min-h-[44px] xl:min-h-0 w-full px-4 py-3 flex items-center justify-between font-medium text-pp-fg border-b border-pp-border"
            >
              <span className="flex items-center gap-2"><User size={16} /> {t('salesOrderDetail.customerAndWarehouseSection')}</span>
              {sectionsOpen.customer ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
            {sectionsOpen.customer && (
              <div className="px-4 py-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                    {t('salesOrderDetail.customerRequired')} {isDraft && <span className="text-pp-danger">*</span>}
                  </label>
                  {isDraft ? (
                    <LinkField
                      fetchOptions={searchCustomers}
                      value={headerForm.customerId}
                      onChange={(value, option) => {
                        setHeaderForm({ ...headerForm, customerId: value, customerName: option?.label || '' })
                        setHasUnsavedChanges(true)
                        fetchCustomerAddresses(value)
                      }}
                      onCreateNew={(name) => { setPendingCustomerName(name); setShowCustomerModal(true) }}
                      placeholder={t('salesOrderDetail.selectCustomer')}
                      createLabel={t('salesOrderDetail.createNewCustomer')}
                      displayValue={headerForm.customerName}
                    />
                  ) : (
                    <div className="px-3 py-2 text-sm text-pp-fg bg-pp-surface-2 rounded">
                      {order.customerName || t('common.walkIn')}
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                    {t('salesOrderDetail.warehouseRequired')} <span className="text-pp-danger">*</span>
                  </label>
                  {isDraft ? (
                    <select
                      value={headerForm.warehouseId}
                      onChange={(e) => { setHeaderForm({ ...headerForm, warehouseId: e.target.value }); setHasUnsavedChanges(true) }}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded-md focus:outline-none focus:ring-2 focus:ring-pp-ring text-sm"
                    >
                      <option value="">{t('salesOrderDetail.selectPlain')}</option>
                      {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select>
                  ) : (
                    <div className="px-3 py-2 text-sm text-pp-fg bg-pp-surface-2 rounded flex items-center gap-2">
                      <Warehouse size={14} className="text-pp-fg-muted" />
                      {order.warehouseName}
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">{t('salesOrderDetail.expectedDelivery')}</label>
                  {isDraft ? (
                    <input
                      type="date"
                      value={headerForm.expectedDeliveryDate}
                      onChange={(e) => { setHeaderForm({ ...headerForm, expectedDeliveryDate: e.target.value }); setHasUnsavedChanges(true) }}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded-md focus:outline-none focus:ring-2 focus:ring-pp-ring text-sm"
                    />
                  ) : (
                    <div className="px-3 py-2 text-sm text-pp-fg bg-pp-surface-2 rounded flex items-center gap-2">
                      <Calendar size={14} className="text-pp-fg-muted" />
                      {order.expectedDeliveryDate ? formatting.formatDateTime(order.expectedDeliveryDate) : t('salesOrderDetail.notSet')}
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">{t('salesOrderDetail.deliveryAddress')}</label>
                  {isDraft ? (
                    <>
                      <input
                        type="text"
                        value={headerForm.deliveryAddress}
                        onChange={(e) => { setHeaderForm({ ...headerForm, deliveryAddress: e.target.value }); setHasUnsavedChanges(true) }}
                        className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded-md focus:outline-none focus:ring-2 focus:ring-pp-ring text-sm"
                        placeholder={t('salesOrderDetail.deliveryAddressPlaceholder')}
                      />
                      {customerAddresses.length > 0 && (
                        <div className="flex flex-wrap gap-2 mt-1">
                          {customerAddresses.map((addr) => (
                            <button
                              key={addr.label}
                              type="button"
                              onClick={() => {
                                setHeaderForm({ ...headerForm, deliveryAddress: addr.formatted })
                                setHasUnsavedChanges(true)
                              }}
                              className="inline-flex items-center min-h-[44px] xl:min-h-0 text-xs text-pp-primary hover:text-pp-info hover:underline"
                            >
                              {t('salesOrderDetailPage.useAddress', { address: addr.label })}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="px-3 py-2 text-sm text-pp-fg bg-pp-surface-2 rounded">
                      {order.deliveryAddress || t('salesOrderDetail.notSet')}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Items Section */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <button
              onClick={() => toggleSection('items')}
              className="min-h-[44px] xl:min-h-0 w-full px-4 py-3 flex items-center justify-between font-medium text-pp-fg border-b border-pp-border"
            >
              <span className="flex items-center gap-2"><Package size={16} /> {t('salesOrderDetail.itemsTitle', { countText: String(editingItems.length) })}</span>
              {sectionsOpen.items ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
            {sectionsOpen.items && (
              <div className="overflow-x-auto">
                <table className="w-full text-[12px] md:text-sm">
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th className="text-start px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-8">#</th>
                      <th className="text-start px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('common.item')}</th>
                      <th className="text-end px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-24">{t('common.qty')}</th>
                      {!isDraft && <th className="text-end px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-24">{t('salesOrderDetail.fulfilledColumn')}</th>}
                      <th className="text-end px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-28">{t('common.rate')}</th>
                      <th className="text-end px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-28">{t('common.amount')}</th>
                      {isDraft && <th className="w-10"></th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {editingItems.map((item, index) => (
                      <tr key={item.id} className="hover:bg-pp-surface-2">
                        <td className="px-4 py-2 text-pp-fg-muted">{index + 1}</td>
                        <td className="px-4 py-2">
                          {isDraft ? (
                            <LinkField
                              fetchOptions={searchItems}
                              value={item.itemId}
                              onChange={(value, option) => handleItemChange(index, 'itemId', value, option)}
                              onCreateNew={(name) => { setItemInitialName(name); setPendingItemRowIndex(index); setShowItemModal(true) }}
                              placeholder={t('salesOrderDetail.searchItems')}
                              createLabel={t('salesOrderDetail.createNewItem')}
                              displayValue={formatItemLabel({ name: item.itemName, barcode: item.itemBarcode, sku: item.itemSku, oemPartNumber: item.itemPartNumber }, businessType)}
                            />
                          ) : (
                            <div>
                              <span className="font-medium text-pp-fg">
                                {formatItemLabel({ name: item.itemName, barcode: item.itemBarcode, sku: item.itemSku, oemPartNumber: item.itemPartNumber }, businessType)}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2 text-end">
                          {isDraft ? (
                            <input
                              type="number"
                              value={item.quantity}
                              onChange={(e) => handleItemChange(index, 'quantity', e.target.value)}
                              className="w-20 px-2 py-1 text-end border border-pp-border rounded text-sm focus:outline-none focus:ring-1 focus:ring-pp-ring"
                              min="0"
                              step="any"
                            />
                          ) : (
                            <span>{item.quantity}</span>
                          )}
                        </td>
                        {!isDraft && (
                          <td className="px-4 py-2 text-end">
                            <span className={parseFloat(String(order.items[index]?.fulfilledQuantity || '0')) >= item.quantity ? 'text-pp-success' : 'text-pp-warning'}>
                              {order.items[index]?.fulfilledQuantity || '0'}
                            </span>
                          </td>
                        )}
                        <td className="px-4 py-2 text-end">
                          {isDraft ? (
                            <input
                              type="number"
                              value={item.unitPrice}
                              onChange={(e) => handleItemChange(index, 'unitPrice', e.target.value)}
                              className="w-24 px-2 py-1 text-end border border-pp-border rounded text-sm focus:outline-none focus:ring-1 focus:ring-pp-ring"
                              min="0"
                              step={moneyInputStep(currency)}
                            />
                          ) : (
                            <span>{displayMoney(item.unitPrice, currency)}</span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-end font-medium">
                          {displayMoney(item.total, currency)}
                        </td>
                        {isDraft && (
                          <td className="px-4 py-2 text-center">
                            <button
                              onClick={() => handleDeleteRow(index)}
                              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:text-pp-danger transition-colors"
                            >
                              <X size={16} />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>

                {isDraft && (
                  <div className="px-4 py-3 border-t border-pp-border">
                    <button
                      onClick={handleAddRow}
                      className="flex items-center gap-1.5 min-h-[44px] xl:min-h-0 text-sm text-pp-primary hover:text-pp-primary"
                    >
                      <Plus size={14} />
                      {t('salesOrderDetail.addRow')}
                    </button>
                  </div>
                )}

                {/* Totals in table */}
                <div className="px-4 py-3 border-t border-pp-border bg-pp-surface-2">
                  <div className="flex justify-end">
                    <div className="w-64 space-y-1">
                      <div className="flex justify-between text-sm">
                        <span className="text-pp-fg-muted">{t('salesOrderDetail.totalQty')}</span>
                        <span className="font-medium">{totalQty}</span>
                      </div>
                      <div className="flex justify-between text-sm font-semibold text-pp-fg border-t pt-1">
                        <span>{t('salesOrderDetail.grandTotal')}</span>
                        <span>{displayMoney(totalAmount, currency)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Linked Invoices Section */}
          {order.linkedInvoices && order.linkedInvoices.length > 0 && (
            <div className="bg-pp-surface rounded border border-pp-border">
              <button
                onClick={() => toggleSection('invoices')}
                className="min-h-[44px] xl:min-h-0 w-full px-4 py-3 flex items-center justify-between font-medium text-pp-fg border-b border-pp-border"
              >
                <span className="flex items-center gap-2"><FileText size={16} /> {t('salesOrderDetail.linkedInvoicesTitle', { countText: String(order.linkedInvoices.length) })}</span>
                {sectionsOpen.invoices ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
              {sectionsOpen.invoices && (
                <div className="divide-y divide-pp-border">
                  {order.linkedInvoices.map((invoice) => (
                    <div key={invoice.id} className="px-4 py-3 hover:bg-pp-surface-2 transition-colors">
                      <div className="flex items-center justify-between">
                        <Link
                          href={tenantSlug ? `/c/${tenantSlug}/sales/${invoice.id}` : `/sales/${invoice.id}`}
                          className="flex-1"
                        >
                          <span className="text-sm font-medium text-pp-primary">{invoice.invoiceNo}</span>
                          <span className="text-xs text-pp-fg-muted ms-2">{formatting.formatDateTime(invoice.createdAt)}</span>
                        </Link>
                        <div className="flex items-center gap-3">
                          <span className={`text-xs px-2 py-0.5 rounded ${
                            invoice.status === 'completed' ? 'bg-pp-success-soft text-pp-success' :
                            invoice.status === 'void' ? 'bg-pp-surface-2 text-pp-fg-soft' :
                            'bg-pp-warning-soft text-pp-warning'
                          }`}>{invoice.status}</span>
                          <span className="text-sm font-medium">{displayMoney(parseFloat(invoice.total), currency)}</span>
                          {invoice.status === 'pending' && (
                            <Link
                              href={tenantSlug ? `/c/${tenantSlug}/sales/${invoice.id}` : `/sales/${invoice.id}`}
                              className="px-2 py-1 text-xs bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover transition-colors"
                            >
                              {t('salesOrderDetail.pay')}
                            </Link>
                          )}
                        </div>
                      </div>
                      {invoice.status === 'void' && invoice.voidReason && (
                        <p className="text-xs text-pp-fg-muted mt-1">{t('salesOrderDetail.voidReasonPrefix', { reason: invoice.voidReason })}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Notes Section */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <button
              onClick={() => toggleSection('moreInfo')}
              className="min-h-[44px] xl:min-h-0 w-full px-4 py-3 flex items-center justify-between font-medium text-pp-fg border-b border-pp-border"
            >
              <span>{t('salesOrderDetail.notesSection')}</span>
              {sectionsOpen.moreInfo ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
            {sectionsOpen.moreInfo && (
              <div className="px-4 py-4">
                <textarea
                  value={isDraft ? headerForm.notes : (order.notes || '')}
                  onChange={(e) => { setHeaderForm({ ...headerForm, notes: e.target.value }); setHasUnsavedChanges(true) }}
                  readOnly={!isDraft}
                  className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded-md focus:outline-none focus:ring-2 focus:ring-pp-ring text-sm"
                  rows={3}
                  placeholder={t('salesOrderDetail.notesPlaceholder')}
                />
              </div>
            )}
          </div>

          {/* Cancellation Info */}
          {isCancelled && order.cancellationReason && (
            <div className="bg-pp-danger-soft rounded border border-pp-danger px-4 py-3">
              <p className="text-sm font-medium text-pp-danger">{t('salesOrderDetail.cancellationReason')}</p>
              <p className="text-sm text-pp-danger mt-1">{order.cancellationReason}</p>
              {order.cancelledAt && <p className="text-xs text-pp-danger mt-1">{t('salesOrderDetail.cancelledOn', { date: formatting.formatDateTime(order.cancelledAt) })}</p>}
            </div>
          )}
        </div>

        {/* Right Column - Sidebar Info */}
        <div className="w-full lg:w-72 space-y-4 flex-shrink-0">
          {/* Summary Card */}
          <div className="bg-pp-surface rounded border border-pp-border p-4 space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-pp-fg-muted">{t('salesOrderDetail.summaryCreatedBy')}</span>
              <span className="text-pp-fg">{order.createdByName || t('salesOrderDetail.unknown')}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-pp-fg-muted">{t('salesOrderDetail.summaryCreatedOn')}</span>
              <span className="text-pp-fg">{formatting.formatDateTime(order.createdAt)}</span>
            </div>
            {order.confirmedAt && (
              <div className="flex justify-between text-sm">
                <span className="text-pp-fg-muted">{t('salesOrderDetail.summaryConfirmedOn')}</span>
                <span className="text-pp-fg">{formatting.formatDateTime(order.confirmedAt)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm">
              <span className="text-pp-fg-muted">{t('salesOrderDetail.summaryWarehouse')}</span>
              <span className="text-pp-fg">{order.warehouseName}</span>
            </div>
            {order.expectedDeliveryDate && (
              <div className="flex justify-between text-sm">
                <span className="text-pp-fg-muted">{t('salesOrderDetail.summaryExpectedDelivery')}</span>
                <span className="text-pp-fg">{formatting.formatDateTime(order.expectedDeliveryDate)}</span>
              </div>
            )}
            <hr className="border-pp-border" />
            <div className="flex justify-between text-sm font-semibold">
              <span className="text-pp-fg">{t('salesOrderDetail.summaryTotal')}</span>
              <span className="text-pp-fg">{displayMoney(order.total, currency)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Comments & Activity */}
      <DocumentCommentsAndActivity
        documentType="sales_order"
        documentId={id}
        entityType="sales-order"
      />

      {/* Modals */}
      <ConfirmModal
        isOpen={showConfirmConfirm}
        onClose={() => setShowConfirmConfirm(false)}
        onConfirm={() => { setShowConfirmConfirm(false); handleStatusChange('confirmed') }}
        title={t('salesOrderDetail.confirmOrderTitle')}
        message={t('salesOrderDetail.confirmOrderMessage', { orderNo: order.orderNo })}
        confirmText={t('salesOrderDetail.confirmOrderText')}
        variant="info"
        processing={saving}
      />

      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        onConfirm={(reason) => handleStatusChange('cancelled', reason)}
        title={t('salesOrderDetail.cancelOrderTitle')}
        itemName={t('salesOrderDetail.cancelOrderItem', { orderNo: order.orderNo })}
        processing={saving}
        documentType="sales_order"
        restaurantCaptions
      />

      <ItemModal
        isOpen={showItemModal}
        onClose={() => { setShowItemModal(false); setPendingItemRowIndex(null) }}
        onCreated={handleItemCreated}
        initialName={itemInitialName}
        categories={categories}
      />

      <CustomerFormModal
        isOpen={showCustomerModal}
        onClose={() => { setShowCustomerModal(false); setPendingCustomerName('') }}
        onSaved={(customer) => {
          if (isCreateMode) {
            setCreateFormData(prev => ({ ...prev, customerId: customer.id, customerName: customer.name }))
          } else {
            setHeaderForm(prev => ({ ...prev, customerId: customer.id, customerName: customer.name }))
            setHasUnsavedChanges(true)
          }
          fetchCustomerAddresses(customer.id)
          setShowCustomerModal(false)
          setPendingCustomerName('')
        }}
        initialName={pendingCustomerName}
      />

      {showCreateInvoiceModal && order && (
        <CreateSalesInvoiceModal
          isOpen={showCreateInvoiceModal}
          onClose={() => setShowCreateInvoiceModal(false)}
          onConfirm={handleCreateInvoice}
          processing={saving}
          orderNo={order.orderNo}
          items={order.items.map(item => ({
            id: item.id,
            itemName: item.itemName,
            displayName: formatItemLabel({ name: item.itemName, barcode: item.itemBarcode, sku: item.itemSku, oemPartNumber: item.itemOemPartNumber, pluCode: item.itemPluCode }, businessType),
            quantity: parseFloat(item.quantity),
            fulfilledQuantity: parseFloat(item.fulfilledQuantity),
          }))}
          costCenters={costCenters}
        />
      )}

      {/* Print Preview */}
      {order && (
        <PrintPreview
          isOpen={showPrintPreview}
          onClose={() => setShowPrintPreview(false)}
          documentType="sales_order"
          branchTimeZone={order.branchTimeZone}
          currencyCode={order.currencyCode}
          title={t('salesOrderDetail.printTitle', { orderNo: order.orderNo })}
        >
          <SalesOrderTemplate
            salesOrder={{
              orderNo: order.orderNo,
              status: order.status,
              customerName: order.customerName,
              warehouseName: order.warehouseName,
              deliveryDate: order.expectedDeliveryDate,
              subtotal: order.subtotal,
              taxAmount: order.taxAmount,
              discountAmount: order.discountAmount,
              total: order.total,
              notes: order.notes,
              createdByName: order.createdByName,
              cancellationReason: order.cancellationReason,
              createdAt: order.createdAt,
              items: order.items.map(item => ({
                id: item.id,
                itemId: item.itemId,
                itemName: item.itemName,
                itemSku: item.itemSku,
                quantity: item.quantity,
                fulfilledQuantity: item.fulfilledQuantity,
                unitPrice: item.unitPrice,
                discount: item.discount,
                tax: item.tax,
                total: item.total,
              })),
            }}
            settings={DEFAULT_PRINT_SETTINGS.sales_order}
            businessName={tenantName}
          />
        </PrintPreview>
      )}
    </div>
  )
}

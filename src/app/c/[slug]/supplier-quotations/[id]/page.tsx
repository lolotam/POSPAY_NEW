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
  ShoppingCart, Plus, Award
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
import { buildItemSearchOption } from '@/lib/utils/item-display'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'

interface QuotationItem {
  id: string
  itemId: string | null
  itemName: string
  quantity: string
  unitPrice: string
  tax: string
  total: string
  deliveryDays: number | null
  notes: string | null
}

interface QuotationDetail {
  id: string
  quotationNo: string
  supplierId: string
  supplierName: string | null
  requisitionId: string | null
  requisitionNo: string | null
  status: string
  validUntil: string | null
  deliveryDays: number | null
  paymentTerms: string | null
  subtotal: string
  taxAmount: string
  total: string
  supplierReference: string | null
  notes: string | null
  convertedToPOId: string | null
  cancellationReason: string | null
  createdByName: string | null
  createdAt: string
  updatedAt: string
  items: QuotationItem[]
}

interface Warehouse {
  id: string
  name: string
}

function SupplierQuotationDetailPageInner({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const moneyLocale = useMoneyLocale()
  const { id } = use(params)
  const t = useTranslations('purchasing')
  const tUi = useTranslations('ui')
  const tCommon = useTranslations('common')
  const router = useRouter()
  const { tenantSlug, businessType, currency } = useCompany()
  const canManage = usePermission('managePurchases')

  const statusConfig: Record<string, { label: string; color: string; bg: string }> = {
    draft: { label: tUi('status.draft'), color: 'text-pp-fg-soft', bg: 'bg-pp-surface-2' },
    submitted: { label: tUi('status.submitted'), color: 'text-pp-info', bg: 'bg-pp-info-soft' },
    received: { label: t('common.statuses.received'), color: 'text-pp-success', bg: 'bg-pp-success-soft' },
    awarded: { label: t('quotations.statuses.awarded'), color: 'text-pp-accent-soft-fg', bg: 'bg-pp-accent-soft' },
    rejected: { label: t('common.statuses.rejected'), color: 'text-pp-danger', bg: 'bg-pp-danger-soft' },
    expired: { label: t('quotations.statuses.expired'), color: 'text-pp-warning', bg: 'bg-pp-warning-soft' },
    cancelled: { label: tUi('status.cancelled'), color: 'text-pp-fg-muted', bg: 'bg-pp-surface-3' },
  }

  const [quotation, setQuotation] = useState<QuotationDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])

  // Add item state
  const [showAddItem, setShowAddItem] = useState(false)
  const [newItemName, setNewItemName] = useState('')
  const [newItemQty, setNewItemQty] = useState('1')
  const [newItemPrice, setNewItemPrice] = useState('0')
  const [newItemTax, setNewItemTax] = useState('0')
  const [addingItem, setAddingItem] = useState(false)

  // Convert to PO
  const [showConvertModal, setShowConvertModal] = useState(false)
  const [convertWarehouseId, setConvertWarehouseId] = useState('')

  // Cancel
  const [showCancelModal, setShowCancelModal] = useState(false)

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch(`/api/supplier-quotations/${id}`)
      if (!res.ok) throw new Error('Not found')
      const data = await res.json()
      setQuotation(data)
    } catch {
      toast.error(t('quotations.detail.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [id, t])

  useRealtimeData(fetchData, { entityType: 'supplier-quotation' })

  useEffect(() => {
    fetch('/api/warehouses?all=true').then(r => r.json()).then(data => {
      setWarehouses(Array.isArray(data) ? data : data.data || [])
    }).catch(() => {})
  }, [])

  async function updateStatus(newStatus: string, extra?: Record<string, string>) {
    setProcessing(true)
    try {
      const res = await fetch(`/api/supplier-quotations/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus, ...extra }),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || t('quotations.detail.failed'))
      }
      toast.success(t('quotations.detail.statusUpdated', { status: statusConfig[newStatus]?.label || newStatus }))
      fetchData()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('quotations.detail.updateFailed'))
    } finally {
      setProcessing(false)
    }
  }

  async function handleAddItem() {
    if (!newItemName.trim()) return
    setAddingItem(true)
    try {
      const res = await fetch(`/api/supplier-quotations/${id}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemName: newItemName,
          quantity: parseFloat(newItemQty) || 1,
          unitPrice: parseFloat(newItemPrice) || 0,
          tax: parseFloat(newItemTax) || 0,
        }),
      })
      if (!res.ok) throw new Error('Failed')
      toast.success(t('quotations.detail.itemAdded'))
      setNewItemName('')
      setNewItemQty('1')
      setNewItemPrice('0')
      setNewItemTax('0')
      setShowAddItem(false)
      fetchData()
    } catch {
      toast.error(t('quotations.detail.addItemFailed'))
    } finally {
      setAddingItem(false)
    }
  }

  async function handleConvertToPO() {
    if (!convertWarehouseId) return
    setProcessing(true)
    try {
      const res = await fetch(`/api/supplier-quotations/${id}/convert-to-po`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ warehouseId: convertWarehouseId }),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || t('quotations.detail.failed'))
      }
      const data = await res.json()
      toast.success(t('quotations.detail.poCreated', { orderNo: data.orderNo }))
      setShowConvertModal(false)
      router.push(`/c/${tenantSlug}/purchase-orders/${data.purchaseOrderId}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('quotations.detail.failed'))
    } finally {
      setProcessing(false)
    }
  }

  async function handleDelete() {
    const res = await fetch(`/api/supplier-quotations/${id}`, { method: 'DELETE' })
    if (res.ok) {
      toast.success(t('quotations.detail.deleted'))
      router.push(`/c/${tenantSlug}/supplier-quotations`)
    } else {
      toast.error(t('quotations.detail.deleteFailed'))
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

  if (!quotation) {
    return (
      <div className="text-center py-20 text-pp-fg-muted">
        <p>{t('quotations.detail.notFound')}</p>
        <Link
          href={`/c/${tenantSlug}/supplier-quotations`}
          className="text-pp-primary hover:underline mt-2 inline-flex items-center min-h-[44px] xl:min-h-0"
        >
          {tUi('pageHeader.backToList')}
        </Link>
      </div>
    )
  }

  const status = statusConfig[quotation.status] || statusConfig.draft
  const isDraft = quotation.status === 'draft'
  const isSubmitted = quotation.status === 'submitted'
  const isReceived = quotation.status === 'received'
  const canAddItems = isDraft || isReceived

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
          href={`/c/${tenantSlug}/supplier-quotations`}
          className="hover:text-pp-fg inline-flex items-center min-h-[44px] xl:min-h-0"
        >
          {t('quotations.detail.breadcrumb')}
        </Link>
        <ChevronRight className="h-3 w-3 rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium"><bdi dir="ltr">{quotation.quotationNo}</bdi></span>
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => router.push(`/c/${tenantSlug}/supplier-quotations`)}
            aria-label={t('quotations.detail.backAria')}
            className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
          >
            <ArrowLeft className="h-4 w-4 rtl:-scale-x-100" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold text-pp-fg"><bdi dir="ltr">{quotation.quotationNo}</bdi></h1>
            <div className="flex flex-wrap items-center gap-3 mt-1">
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded text-xs font-medium ${status.color} ${status.bg}`}>
                {status.label}
              </span>
              <span className="text-sm text-pp-fg-muted">{quotation.supplierName}</span>
              <span className="text-sm text-pp-fg-muted">{formatDate(quotation.createdAt)}</span>
            </div>
          </div>
        </div>

      </div>

      {/* Details */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <h3 className="text-xs text-pp-fg-muted mb-1">{t('common.supplier')}</h3>
          <p className="text-sm font-medium text-pp-fg">{quotation.supplierName}</p>
          {quotation.supplierReference && (
            <p className="text-xs text-pp-fg-muted mt-1">{t('quotations.detail.refPrefix')} <bdi dir="ltr">{quotation.supplierReference}</bdi></p>
          )}
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <h3 className="text-xs text-pp-fg-muted mb-1">{t('quotations.detail.validUntil')}</h3>
          <p className="text-sm font-medium text-pp-fg">{quotation.validUntil ? formatDate(quotation.validUntil) : '-'}</p>
          {quotation.deliveryDays && (
            <p className="text-xs text-pp-fg-muted mt-1">{t('quotations.detail.delivery', { count: quotation.deliveryDays, countText: String(quotation.deliveryDays) })}</p>
          )}
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <h3 className="text-xs text-pp-fg-muted mb-1">{t('quotations.detail.total')}</h3>
          <p className="text-lg font-bold text-pp-fg">{displayMoney(parseFloat(quotation.total), currency, { symbol: true, locale: moneyLocale })}</p>
          {quotation.paymentTerms && (
            <p className="text-xs text-pp-fg-muted mt-1">{quotation.paymentTerms}</p>
          )}
        </div>
      </div>

      {/* Items */}
      <div className="bg-pp-surface rounded border border-pp-border">
        <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-pp-border">
          <h3 className="text-sm font-medium text-pp-fg">{t('quotations.detail.itemsTitle', { count: quotation.items.length, countText: String(quotation.items.length) })}</h3>
          {canAddItems && canManage && (
            <Button
              type="button"
              size="sm"
              onClick={() => setShowAddItem(!showAddItem)}
              className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              <Plus className="h-3.5 w-3.5" /> {t('quotations.detail.addItem')}
            </Button>
          )}
        </div>

        {showAddItem && (
          <div className="p-4 bg-pp-surface-2 border-b border-pp-border space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              <div className="md:col-span-2">
                <label className="text-xs text-pp-fg-muted">{t('quotations.detail.item')}</label>
                <AsyncCreatableSelect
                  fetchOptions={searchItems}
                  cacheKey="supplier-quotation-items"
                  value=""
                  onChange={(value, option) => {
                    if (option) {
                      setNewItemName(option.label)
                      if (option.data?.costPrice) setNewItemPrice(String(option.data.costPrice))
                    }
                  }}
                  onCreateNew={(name) => setNewItemName(name)}
                  placeholder={t('quotations.detail.searchItems')}
                  createLabel={t('quotations.detail.useCustomName')}
                />
                {newItemName && <p className="text-xs text-pp-fg-muted mt-1">{t('quotations.detail.selected', { name: newItemName })}</p>}
              </div>
              <div>
                <label className="text-xs text-pp-fg-muted">{t('quotations.detail.quantity')}</label>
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
                <label className="text-xs text-pp-fg-muted">{t('quotations.detail.unitPrice')}</label>
                <Input
                  type="number"
                  value={newItemPrice}
                  onChange={e => setNewItemPrice(e.target.value)}
                  min="0"
                  step={moneyInputStep(currency)}
                  className="w-full mt-1 h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                />
              </div>
              <div>
                <label className="text-xs text-pp-fg-muted">{t('quotations.detail.tax')}</label>
                <Input
                  type="number"
                  value={newItemTax}
                  onChange={e => setNewItemTax(e.target.value)}
                  min="0"
                  step="0.01"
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
                {addingItem && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {t('quotations.detail.add')}
              </Button>
            </div>
          </div>
        )}

        <div className="overflow-auto max-h-[70dvh]">
          <table className="w-full text-[12px] md:text-sm">
            <thead className="sticky top-0 z-10 bg-pp-surface-2">
              <tr className="border-b border-pp-border bg-pp-surface-2">
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('quotations.detail.columnItem')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('quotations.detail.columnQty')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('quotations.detail.columnUnitPrice')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('quotations.detail.columnTax')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted text-[11px] md:text-xs whitespace-nowrap">{t('quotations.detail.columnTotal')}</th>
              </tr>
            </thead>
            <tbody>
              {quotation.items.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-pp-fg-muted">{t('quotations.detail.noItems')}</td></tr>
              ) : (
                quotation.items.map(item => (
                  <tr key={item.id} className="border-b border-pp-border">
                    <td className="px-4 py-3 font-medium text-pp-fg text-[12px] md:text-sm whitespace-nowrap">{item.itemName}</td>
                    <td className="px-4 py-3 text-end text-[12px] md:text-sm whitespace-nowrap">{parseFloat(item.quantity)}</td>
                    <td className="px-4 py-3 text-end text-[12px] md:text-sm whitespace-nowrap">{displayMoney(parseFloat(item.unitPrice), currency, { symbol: true, locale: moneyLocale })}</td>
                    <td className="px-4 py-3 text-end text-[12px] md:text-sm whitespace-nowrap">{displayMoney(parseFloat(item.tax), currency, { symbol: true, locale: moneyLocale })}</td>
                    <td className="px-4 py-3 text-end font-medium text-[12px] md:text-sm whitespace-nowrap">{displayMoney(parseFloat(item.total), currency, { symbol: true, locale: moneyLocale })}</td>
                  </tr>
                ))
              )}
            </tbody>
            {quotation.items.length > 0 && (
              <tfoot>
                <tr className="bg-pp-surface-2">
                  <td colSpan={3}></td>
                  <td className="px-4 py-2 text-end text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{t('quotations.detail.subtotal')}</td>
                  <td className="px-4 py-2 text-end font-medium text-[12px] md:text-sm whitespace-nowrap">{displayMoney(parseFloat(quotation.subtotal), currency, { symbol: true, locale: moneyLocale })}</td>
                </tr>
                <tr className="bg-pp-surface-2">
                  <td colSpan={3}></td>
                  <td className="px-4 py-2 text-end text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">{t('quotations.detail.taxTotal')}</td>
                  <td className="px-4 py-2 text-end font-medium text-[12px] md:text-sm whitespace-nowrap">{displayMoney(parseFloat(quotation.taxAmount), currency, { symbol: true, locale: moneyLocale })}</td>
                </tr>
                <tr className="bg-pp-surface-2">
                  <td colSpan={3}></td>
                  <td className="px-4 py-2 text-end font-medium text-pp-fg text-[12px] md:text-sm whitespace-nowrap">{t('quotations.detail.totalTotal')}</td>
                  <td className="px-4 py-2 text-end font-bold text-pp-fg text-[12px] md:text-sm whitespace-nowrap">{displayMoney(parseFloat(quotation.total), currency, { symbol: true, locale: moneyLocale })}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {quotation.notes && (
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <h3 className="text-xs text-pp-fg-muted mb-1">{t('quotations.detail.notes')}</h3>
          <p className="text-sm text-pp-fg">{quotation.notes}</p>
        </div>
      )}

      {/* Convert to PO Modal */}
      <Modal
        isOpen={showConvertModal}
        onClose={() => { if (!processing) setShowConvertModal(false) }}
        title={t('quotations.detail.awardTitle')}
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
              disabled={!convertWarehouseId || processing || !showConvertModal}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {processing && <Loader2 className="h-4 w-4 animate-spin" />} {t('quotations.detail.createPoButton')}
            </Button>
          </div>
        }
      >
        <div>
          <label className="text-xs text-pp-fg-muted">{t('quotations.detail.warehouseRequired')}</label>
          <select
            value={convertWarehouseId}
            onChange={e => setConvertWarehouseId(e.target.value)}
            className="w-full mt-1 px-3 py-2 min-h-[44px] xl:min-h-0 border border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg"
          >
            <option value="">{t('quotations.detail.selectWarehouse')}</option>
            {warehouses.map(w => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </select>
        </div>
      </Modal>

      <DetailPageActions actions={(() => {
        const a: ActionConfig[] = []
        const canCancel = (isDraft || isSubmitted || isReceived) && canManage
        if (canCancel) {
          a.push({
            key: 'cancel',
            label: t('quotations.detail.actionCancel'),
            variant: 'danger',
            position: 'left',
            onClick: () => setShowCancelModal(true),
          })
        }
        if (isDraft && canManage) {
          a.push({
            key: 'delete',
            label: t('quotations.detail.actionDelete'),
            icon: <Trash2 className="h-4 w-4" />,
            variant: 'danger',
            position: 'left',
            onClick: handleDelete,
            confirmation: {
              title: t('quotations.detail.confirmDeleteTitle'),
              message: t('quotations.detail.confirmDeleteMessage', { quotationNo: quotation.quotationNo }),
              variant: 'danger',
              confirmText: t('quotations.detail.actionDelete'),
            },
          })
          a.push({
            key: 'submit',
            label: t('quotations.detail.actionSubmit'),
            icon: <Send className="h-4 w-4" />,
            variant: 'primary',
            onClick: () => updateStatus('submitted'),
            confirmation: {
              title: t('quotations.detail.confirmSubmitTitle'),
              message: t('quotations.detail.confirmSubmitMessage', { quotationNo: quotation.quotationNo }),
              variant: 'default',
              confirmText: t('quotations.detail.actionSubmit'),
            },
          })
        }
        if (isSubmitted && canManage) {
          a.push({
            key: 'received',
            label: t('quotations.detail.actionMarkReceived'),
            icon: <Award className="h-4 w-4" />,
            variant: 'success',
            onClick: () => updateStatus('received'),
            confirmation: {
              title: t('quotations.detail.confirmReceivedTitle'),
              message: t('quotations.detail.confirmReceivedMessage', { quotationNo: quotation.quotationNo }),
              variant: 'success',
              confirmText: t('quotations.detail.actionMarkReceived'),
            },
          })
        }
        if (isReceived && canManage) {
          a.push({
            key: 'reject',
            label: t('quotations.detail.actionReject'),
            variant: 'outline',
            position: 'left',
            onClick: () => updateStatus('rejected'),
            confirmation: {
              title: t('quotations.detail.confirmRejectTitle'),
              message: t('quotations.detail.confirmRejectMessage', { quotationNo: quotation.quotationNo }),
              variant: 'danger',
              confirmText: t('quotations.detail.actionReject'),
            },
          })
          a.push({
            key: 'award',
            label: t('quotations.detail.actionAward'),
            icon: <ShoppingCart className="h-4 w-4" />,
            variant: 'primary',
            onClick: () => setShowConvertModal(true),
          })
        }
        return a
      })()} />

      <DocumentCommentsAndActivity
        documentType="supplier_quotation"
        documentId={id}
        entityType="supplier-quotation"
      />

      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        onConfirm={(reason) => {
          updateStatus('cancelled', { cancellationReason: reason })
          setShowCancelModal(false)
        }}
        title={t('quotations.detail.cancelTitle')}
        itemName={quotation.quotationNo}
        processing={processing}
      />
    </div>
  )
}

export default function SupplierQuotationDetailPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  return (
    <CompanyScopeGuard>
      <SupplierQuotationDetailPageInner params={params} />
    </CompanyScopeGuard>
  )
}

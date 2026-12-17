'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { useSearchParams, useRouter } from 'next/navigation'
import { Plus, Trash2, Eye, RefreshCw, Warehouse, Download, Upload, X, Barcode, ChevronDown, Check } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { ServiceBufferEditor } from '@/components/appointments/ServiceBufferEditor'
import { invalidateServiceAppointmentNavigation } from '@/components/appointments/navigation'
import { useMyScope } from '@/hooks/useMyScope'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { ItemFormModal } from '@/components/modals'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { ImportWizard } from '@/components/import-export/ImportWizard'
import { useExport } from '@/hooks/useExport'
import { useImport } from '@/hooks/useImport'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useCompany, useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { Modal } from '@/components/ui/modal'
import { toast } from '@/components/ui/toast'
import { useRealtimeData, usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { Button } from '@/components/ui/button'
import { WarehouseSelector } from '@/components/ui/warehouse-selector'
import { PrintLabelsModal } from '@/components/labels/PrintLabelsModal'

interface Category {
  id: string
  name: string
}

interface Supplier {
  id: string
  name: string
}

interface Item {
  id: string
  name: string
  sku: string | null
  barcode: string | null
  categoryId: string | null
  costPrice: string
  sellingPrice: string
  currentStock: string
  reservedStock: string
  availableStock: string
  minStock: string
  unit: string
  isActive: boolean
  trackStock: boolean
  trackBatches: boolean
  trackSerialNumbers: boolean
  // Salon station 4.2: a product is a good the company keeps, a service is
  // something the company performs and lasts a number of minutes.
  kind?: 'product' | 'service'
  durationMinutes?: number | null
  category: Category | null
  // Auto parts fields
  oemPartNumber: string | null
  alternatePartNumbers: string[] | null
  brand: string | null
  condition: 'new' | 'refurbished' | 'used' | null
  reorderQty: string | null
  binLocation: string | null
  supplierId: string | null
  supplierPartNumber: string | null
  leadTimeDays: number | null
  weight: string | null
  dimensions: string | null
  warrantyMonths: number | null
  imageUrl: string | null
  supersededBy: string | null
  supplier: Supplier | null
  // Restaurant fields
  preparationTime: number | null
  allergens: string[] | null
  calories: number | null
  isVegetarian: boolean
  isVegan: boolean
  isGlutenFree: boolean
  spiceLevel: string | null
  availableFrom: string | null
  availableTo: string | null
  // Supermarket fields
  pluCode: string | null
  shelfLifeDays: number | null
  storageTemp: string | null
  expiryDate: string | null
  isGiftCard: boolean
  taxTemplateId: string | null
  hasStockHistory?: boolean
}

const BUSINESS_TYPES = ['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership', 'salon'] as const

type BusinessType = (typeof BUSINESS_TYPES)[number]

/** The terminology map falls back to retail, so the terms do the same. */
function resolveBusinessType(value: string | null | undefined): BusinessType {
  return (BUSINESS_TYPES as readonly string[]).includes(value ?? '')
    ? (value as BusinessType)
    : 'retail'
}

interface Reservation {
  id: string
  type: 'work_order' | 'held_sale' | 'estimate'
  quantity: number
  referenceId: string
  referenceNo: string
  customer: string
  vehicle: string | null
  createdAt: string | null
}

interface ReservationDetails {
  item: { id: string; name: string; currentStock: string }
  totalReserved: number
  availableStock: number
  reservations: Reservation[]
}

interface WarehouseStockDetail {
  warehouseId: string
  warehouseName: string
  warehouseCode: string | null
  isDefault: boolean
  currentStock: string
  minStock: string
  binLocation: string | null
  lastUpdated: string | null
}

interface WarehouseStockDetails {
  item: { id: string; name: string; sku: string | null; unit: string; trackStock: boolean }
  totalStock: string
  warehouses: WarehouseStockDetail[]
}

export default function ItemsPage() {
  const formatting = useFormatting()
  const t = useTranslations('inventory')
  const tCommon = useTranslations('common')
  const tUi = useTranslations('ui')
  const tc = useTranslations('catalog')
  const { showExportDialog, openExport, closeExport } = useExport()
  const { showImportWizard, openImport, closeImport } = useImport()
  const searchParams = useSearchParams()
  const router = useRouter()
  const urlFilter = searchParams.get('filter')
  const isLowStockFilter = urlFilter === 'low-stock'

  const [warehouseFilter, setWarehouseFilter] = useState<string | null>(null)
  const [expiringFilter, setExpiringFilter] = useState(false)
  const [inStockOnly, setInStockOnly] = useState(false)
  // Salon station 4.2: the kind filter of the catalog.
  const [kindFilter, setKindFilter] = useState<'all' | 'product' | 'service'>('all')

  // Multi-select for label printing
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(new Set())
  const [showPrintLabels, setShowPrintLabels] = useState(false)

  // Modal states
  const [showFormModal, setShowFormModal] = useState(false)
  const [editingItem, setEditingItem] = useState<Item | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Paginated data for normal view
  const {
    data: paginatedItems,
    pagination,
    loading: paginatedLoading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh: refreshPaginated,
  } = usePaginatedData<Item>({
    endpoint: '/api/items',
    entityType: ['item', 'warehouse-stock'],
    storageKey: 'items-page-size',
    realtimeEnabled: !isLowStockFilter,
    additionalParams: {
      includeInactive: 'true',
      ...(warehouseFilter && { warehouseId: warehouseFilter }),
      ...(expiringFilter && { expiringBefore: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0] }),
      ...(inStockOnly && { inStockOnly: 'true' }),
      ...(kindFilter !== 'all' && { kind: kindFilter }),
    },
  })

  // All items for low-stock filter (needs full dataset for available stock calculation)
  const [allItems, setAllItems] = useState<Item[]>([])
  const [allItemsLoading, setAllItemsLoading] = useState(false)
  const [localSearch, setLocalSearch] = useState('')

  // Reservation modal states
  const [showReservations, setShowReservations] = useState(false)
  const [reservationDetails, setReservationDetails] = useState<ReservationDetails | null>(null)
  const [loadingReservations, setLoadingReservations] = useState(false)

  // Warehouse stock modal states
  const [showWarehouseStock, setShowWarehouseStock] = useState(false)
  const [warehouseStockDetails, setWarehouseStockDetails] = useState<WarehouseStockDetails | null>(null)
  const [loadingWarehouseStock, setLoadingWarehouseStock] = useState(false)

  // Fetch all items for low-stock filter
  const fetchAllItems = useCallback(async () => {
    if (!isLowStockFilter) return
    setAllItemsLoading(true)
    try {
      const params = new URLSearchParams({ all: 'true', includeInactive: 'true' })
      if (warehouseFilter) params.set('warehouseId', warehouseFilter)
      if (kindFilter !== 'all') params.set('kind', kindFilter)
      const res = await fetch(`/api/items?${params}`)
      if (res.ok) {
        const data = await res.json()
        setAllItems(data)
      }
    } catch (error) {
      console.error('Error fetching items:', error)
    } finally {
      setAllItemsLoading(false)
    }
  }, [isLowStockFilter, warehouseFilter, kindFilter])

  // Track currently viewed item for reservation auto-refresh
  const currentReservationItemId = useRef<string | null>(null)

  useEffect(() => {
    if (isLowStockFilter) {
      fetchAllItems()
    }
  }, [isLowStockFilter, fetchAllItems])

  // Real-time updates for low-stock view
  useRealtimeData(fetchAllItems, { entityType: ['item', 'warehouse-stock'], enabled: isLowStockFilter, refreshOnMount: false })

  // Choose which items to use based on filter
  const items = isLowStockFilter ? allItems : paginatedItems
  const loading = isLowStockFilter ? allItemsLoading : paginatedLoading

  // Auto-refresh reservations when modal is open
  const fetchCurrentReservations = useCallback(async () => {
    if (currentReservationItemId.current && showReservations) {
      try {
        const res = await fetch(`/api/items/${currentReservationItemId.current}/reservations`)
        if (res.ok) {
          const data = await res.json()
          setReservationDetails(data)
        }
      } catch (error) {
        console.error('Error refreshing reservations:', error)
      }
    }
  }, [showReservations])

  useRealtimeData(fetchCurrentReservations, { entityType: ['item', 'warehouse-stock'], enabled: showReservations, refreshOnMount: false })

  async function viewReservations(itemId: string) {
    currentReservationItemId.current = itemId
    setLoadingReservations(true)
    setShowReservations(true)
    try {
      const res = await fetch(`/api/items/${itemId}/reservations`)
      if (res.ok) {
        const data = await res.json()
        setReservationDetails(data)
      }
    } catch (error) {
      console.error('Error fetching reservations:', error)
    } finally {
      setLoadingReservations(false)
    }
  }

  async function viewWarehouseStock(itemId: string) {
    setLoadingWarehouseStock(true)
    setShowWarehouseStock(true)
    try {
      const res = await fetch(`/api/items/${itemId}/warehouse-stock`)
      if (res.ok) {
        const data = await res.json()
        setWarehouseStockDetails(data)
      }
    } catch (error) {
      console.error('Error fetching warehouse stock:', error)
    } finally {
      setLoadingWarehouseStock(false)
    }
  }

  async function handleDelete() {
    if (!deleteId) return
    setDeleting(true)

    try {
      const res = await fetch(`/api/items/${deleteId}`, { method: 'DELETE' })
      if (res.ok) {
        invalidateServiceAppointmentNavigation()
        if (isLowStockFilter) {
          setAllItems(allItems.filter(i => i.id !== deleteId))
        } else {
          refreshPaginated()
        }
        toast.success(t('items.deletedSuccess'))
      } else {
        const data = await res.json().catch(() => null)
        if (data?.suggestion === 'deactivate') {
          toast.error(data.error, 8000)
        } else {
          toast.error(data?.error || t('items.deleteFailed'))
        }
      }
    } catch (error) {
      console.error('Error deleting item:', error)
      toast.error(t('items.deleteError'))
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  function handleEdit(item: Item) {
    setEditingItem(item)
    setShowFormModal(true)
  }

  function handleAdd() {
    setEditingItem(null)
    setShowFormModal(true)
  }

  function handleModalSaved() {
    if (isLowStockFilter) {
      fetchAllItems()
    } else {
      refreshPaginated()
    }
  }

  const filteredItems = useMemo(() => {
    // For paginated view (normal), items are already filtered by server-side search
    if (!isLowStockFilter) {
      return items
    }

    // For low-stock view, filter client-side
    const searchLower = localSearch.toLowerCase()
    return items.filter(item => {
      // Search filter
      const matchesSearch = !localSearch ||
        item.name.toLowerCase().includes(searchLower) ||
        item.sku?.toLowerCase().includes(searchLower) ||
        item.barcode?.toLowerCase().includes(searchLower)

      // Low-stock filter - only show items with stock movement history
      const isLowStock = item.trackStock &&
        item.hasStockHistory &&
        parseFloat(item.availableStock) <= parseFloat(item.minStock)

      return matchesSearch && isLowStock
    })
  }, [items, localSearch, isLowStockFilter])

  // Salon station 4.2: the three kinds the catalog filter offers.
  const kindFilterOptions = useMemo(() => ([
    { value: 'all' as const, label: tc('filter.all') },
    { value: 'product' as const, label: tc('filter.product') },
    { value: 'service' as const, label: tc('filter.service') },
  ]), [tc])
  const kindFilterLabel = (value: 'all' | 'product' | 'service') =>
    kindFilterOptions.find((option) => option.value === value)?.label ?? tc('filter.all')

  const { tenantSlug, currency } = useCompany()
  const company = useCompanyOptional()
  const { scope } = useMyScope(company ?? undefined)
  const { hasPermission, loading: loadingPermissions, stale: stalePermissions } = useEffectivePermissions()
  const canEditBuffer = scope?.mode === 'company' && !loadingPermissions && !stalePermissions && hasPermission('manageItems')
  const isSupermarket = company?.businessType === 'supermarket'
  const businessType = resolveBusinessType(company?.businessType)
  const itemTerm = t(`business.${businessType}.item`)
  const itemsTerm = t(`business.${businessType}.items`)
  const addItemTerm = t(`business.${businessType}.addItem`)
  const categoryTerm = t(`business.${businessType}.category`)
  const stockModuleTerm = t(`business.${businessType}.stockModule`)

  /** The storage temperature code is data; its caption is translated, unknown codes keep the raw value. */
  function storageTempLabel(code: string): string {
    const known: Record<string, string> = {
      frozen: t('items.storageTemperatures.frozen'),
      chilled: t('items.storageTemperatures.chilled'),
      ambient: t('items.storageTemperatures.ambient'),
    }
    return known[code] ?? code.charAt(0).toUpperCase() + code.slice(1)
  }


  const hasFilters = !!warehouseFilter || isLowStockFilter || expiringFilter || inStockOnly || kindFilter !== 'all'

  function clearFilters() {
    setWarehouseFilter(null)
    setExpiringFilter(false)
    setInStockOnly(false)
    setKindFilter('all')
    if (isLowStockFilter) {
      router.push(`/c/${tenantSlug}/items`)
    }
  }

  if (loading && items.length === 0) {
    return <PageLoading text={t('items.loadingItems', { items: itemsTerm.toLowerCase() })} />
  }

  return (
    <ListPageLayout
      module={stockModuleTerm}
      moduleHref="/stock"
      title={itemTerm}
      actionContent={
        <div className="flex flex-wrap items-center gap-2">
          {selectedItemIds.size > 0 && (
            <>
              <span className="text-sm text-pp-fg-muted">{t('items.selectedCount', { count: selectedItemIds.size, countText: String(selectedItemIds.size) })}</span>
              <Button
                type="button"
                variant="success"
                onClick={() => setShowPrintLabels(true)}
                className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm text-pp-primary-fg bg-pp-success hover:bg-pp-success active:bg-pp-success font-medium"
              >
                <Barcode size={16} />
                {t('common.printLabels')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setSelectedItemIds(new Set())}
                aria-label={t('items.clearSelection')}
                className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-sm text-pp-fg-muted hover:text-pp-fg-soft hover:bg-pp-surface-2 dark:hover:bg-pp-surface-2 px-1 dark:hover:text-pp-fg-soft"
              >
                <X size={14} />
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={openImport}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            <Upload size={16} />
            {t('items.importAction')}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={openExport}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            <Download size={16} />
            {t('items.exportAction')}
          </Button>
          <Button
            type="button"
            onClick={handleAdd}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            <Plus size={16} />
            {addItemTerm}
          </Button>
        </div>
      }
      search={isLowStockFilter ? localSearch : search}
      setSearch={isLowStockFilter ? setLocalSearch : setSearch}
      onRefresh={isLowStockFilter ? fetchAllItems : refreshPaginated}
      searchPlaceholder={t('items.searchPlaceholder')}
      filterContent={
        <>
          <WarehouseSelector
            value={warehouseFilter}
            onChange={(id) => {
              setWarehouseFilter(id)
              setPage(1)
            }}
            placeholder={t('common.allWarehouses')}
            size="sm"
          />
          {/* Salon station 4.2: the kind filter of the catalog. */}
          <Select<string>
            value={kindFilter}
            onValueChange={(value) => {
              setKindFilter(value === 'service' ? 'service' : value === 'product' ? 'product' : 'all')
              setPage(1)
            }}
            itemToLabel={(value) => kindFilterOptions.find((option) => option.value === value)?.label ?? tc('filter.all')}
          >
            <SelectTrigger
              aria-label={tc('filter.label')}
              className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border rounded bg-pp-surface text-pp-fg flex items-center justify-between gap-2"
            >
              <SelectValue className="truncate">
                {() => <span className="truncate">{kindFilterLabel(kindFilter)}</span>}
              </SelectValue>
              <ChevronDown size={16} className="text-pp-fg-muted flex-shrink-0" aria-hidden="true" />
            </SelectTrigger>
            <SelectContent
              side="bottom"
              align="start"
              sideOffset={4}
              className="z-50 min-w-[var(--anchor-width)] max-w-[calc(100dvw-1rem)] [--list-h:var(--available-height)] max-h-[min(var(--list-h,15rem),15rem)] overflow-y-auto bg-pp-surface border border-pp-border rounded-pp-lg shadow-pp-md text-pp-fg"
            >
              {kindFilterOptions.map((option) => (
                <SelectItem
                  key={option.value}
                  value={option.value}
                  label={option.label}
                  className="w-full px-3 py-2 min-h-[44px] xl:min-h-0 text-start flex items-center gap-2 cursor-pointer outline-none transition-colors data-highlighted:bg-pp-surface-2"
                >
                  <span className="w-4 flex-shrink-0">
                    <SelectItemIndicator className="text-pp-accent">
                      <Check size={16} aria-hidden="true" />
                    </SelectItemIndicator>
                  </span>
                  <span className="flex-1 truncate">{option.label}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <select
            value={isLowStockFilter ? 'low-stock' : inStockOnly ? 'in-stock' : expiringFilter ? 'expiring' : ''}
            onChange={(e) => {
              const val = e.target.value
              if (val === 'low-stock') {
                setExpiringFilter(false)
                setInStockOnly(false)
                router.push(`/c/${tenantSlug}/items?filter=low-stock`)
              } else if (val === 'in-stock') {
                if (isLowStockFilter) router.push(`/c/${tenantSlug}/items`)
                setExpiringFilter(false)
                setInStockOnly(true)
              } else if (val === 'expiring') {
                if (isLowStockFilter) router.push(`/c/${tenantSlug}/items`)
                setInStockOnly(false)
                setExpiringFilter(true)
              } else {
                if (isLowStockFilter) router.push(`/c/${tenantSlug}/items`)
                setExpiringFilter(false)
                setInStockOnly(false)
              }
            }}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('common.allItems')}</option>
            <option value="in-stock">{t('items.filterInStock')}</option>
            <option value="low-stock">{t('items.filterLowStock')}</option>
            {isSupermarket && <option value="expiring">{t('items.filterExpiringSoon')}</option>}
          </select>
          {hasFilters && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={clearFilters}
              aria-label={t('items.clearFilters')}
              className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-xs text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft px-2 py-1.5 dark:hover:bg-pp-danger-soft dark:hover:text-pp-danger"
            >
              <X size={14} />
            </Button>
          )}
        </>
      }
    >
      <div className="bg-pp-surface rounded border list-container-xl overflow-x-auto">
        <div>
        <table className="w-full text-xs md:text-sm">
          <caption className="sr-only">{t('items.tableCaption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-2 py-3 w-10" onClick={(e) => e.stopPropagation()}>
                <label className="relative inline-flex items-center justify-center min-w-[44px] min-h-[44px] xl:min-w-0 xl:min-h-0">
                  <input
                    type="checkbox"
                    checked={filteredItems.length > 0 && filteredItems.every(i => selectedItemIds.has(i.id))}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedItemIds(new Set(filteredItems.map(i => i.id)))
                      } else {
                        setSelectedItemIds(new Set())
                      }
                    }}
                    className="peer absolute inset-0 m-0 h-[44px] w-[44px] cursor-pointer opacity-0"
                    aria-label={t('items.selectAllItems')}
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none h-3.5 w-3.5 rounded border border-pp-border-strong bg-pp-surface peer-checked:border-pp-primary peer-checked:bg-pp-primary peer-focus-visible:ring-2 peer-focus-visible:ring-pp-ring peer-focus-visible:ring-offset-2"
                  />
                </label>
              </th>
              <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnName')}</th>
              <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnSku')}</th>
              <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnOemPart')}</th>
              <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{categoryTerm}</th>
              <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnCost')}</th>
              <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.price')}</th>
              <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{tc('column.kind')}</th>
              <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{tc('column.duration')}</th>
              <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.stock')}</th>
              <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.reserved')}</th>
              <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.available')}</th>
              {isSupermarket && <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnPlu')}</th>}
              {isSupermarket && <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnExpiry')}</th>}
              {isSupermarket && <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnStorage')}</th>}
              <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnActions')}</th>
            </tr>
          </thead>
          <tbody>
            {filteredItems.length === 0 ? (
              <tr>
                <td colSpan={isSupermarket ? 16 : 13} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search ? t('items.emptySearch') : t('items.emptyNone')}
                </td>
              </tr>
            ) : (
              filteredItems.map((item) => (
                <tr key={item.id} className={`border-t hover:bg-pp-surface-2 cursor-pointer ${selectedItemIds.has(item.id) ? 'bg-pp-info-soft' : ''}`} onClick={() => handleEdit(item)}>
                  <td className="px-2 py-3" onClick={(e) => e.stopPropagation()}>
                    <label className="relative inline-flex items-center justify-center min-w-[44px] min-h-[44px] xl:min-w-0 xl:min-h-0">
                      <input
                        type="checkbox"
                        checked={selectedItemIds.has(item.id)}
                        onChange={(e) => {
                          const next = new Set(selectedItemIds)
                          if (e.target.checked) next.add(item.id)
                          else next.delete(item.id)
                          setSelectedItemIds(next)
                        }}
                        className="peer absolute inset-0 m-0 h-[44px] w-[44px] cursor-pointer opacity-0"
                        aria-label={t('items.selectItem', { name: item.name })}
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none h-3.5 w-3.5 rounded border border-pp-border-strong bg-pp-surface peer-checked:border-pp-primary peer-checked:bg-pp-primary peer-focus-visible:ring-2 peer-focus-visible:ring-pp-ring peer-focus-visible:ring-offset-2"
                      />
                    </label>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{item.name}</div>
                    {(item.isVegetarian || item.isVegan || item.isGlutenFree || (item.allergens && item.allergens.length > 0)) && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {item.isVegan && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-pp-success-soft text-pp-success">{t('items.badgeVegan')}</span>
                        )}
                        {item.isVegetarian && !item.isVegan && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-pp-success-soft text-pp-success">{t('items.badgeVegetarian')}</span>
                        )}
                        {item.isGlutenFree && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-pp-warning-soft text-pp-warning">{t('items.badgeGlutenFree')}</span>
                        )}
                        {item.allergens && item.allergens.length > 0 && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-pp-danger-soft text-pp-danger" title={item.allergens.join(', ')}>
                            {item.allergens.join(', ')}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft">{item.sku ? <bdi dir="ltr">{item.sku}</bdi> : '-'}</td>
                  <td className="px-4 py-3 text-pp-fg-soft">{item.oemPartNumber ? <bdi dir="ltr">{item.oemPartNumber}</bdi> : '-'}</td>
                  <td className="px-4 py-3 text-pp-fg-soft">{item.category?.name || '-'}</td>
                  <td className="px-4 py-3 text-end">{displayMoney(parseFloat(item.costPrice), currency)}</td>
                  <td className="px-4 py-3 text-end font-medium">{displayMoney(parseFloat(item.sellingPrice), currency)}</td>
                  <td className="px-4 py-3 text-pp-fg-soft">
                    {item.kind === 'service' ? tc('kind.service') : tc('kind.product')}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft">
                    {item.kind === 'service' && item.durationMinutes ? (
                      tc('durationLabel', { count: item.durationMinutes })
                    ) : (
                      <span className="text-pp-fg-muted">-</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-end">
                    {item.trackStock ? (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); viewWarehouseStock(item.id) }}
                        aria-label={t('items.viewWarehouseStock', { name: item.name })}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-primary font-medium hover:underline flex items-center gap-1 ms-auto"
                      >
                        {formatting.formatQuantity(item.currentStock)}
                        <Warehouse size={14} />
                      </button>
                    ) : (
                      <span className="text-pp-fg-muted">-</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-end">
                    {!item.trackStock ? (
                      <span className="text-pp-fg-muted">-</span>
                    ) : parseFloat(item.reservedStock) > 0 ? (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); viewReservations(item.id) }}
                        aria-label={t('items.viewReservations', { name: item.name })}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-warning font-medium hover:underline flex items-center gap-1 ms-auto"
                      >
                        {formatting.formatQuantity(item.reservedStock)}
                        <Eye size={14} />
                      </button>
                    ) : (
                      <span className="text-pp-fg-muted">0</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-end">
                    {!item.trackStock ? (
                      <span className="text-pp-fg-muted">-</span>
                    ) : (
                      <span className={parseFloat(item.availableStock) <= parseFloat(item.minStock) ? 'text-pp-danger font-medium' : 'text-pp-success font-medium'}>
                        {formatting.formatQuantity(item.availableStock)}
                      </span>
                    )}
                  </td>
                  {isSupermarket && (
                    <td className="px-4 py-3 text-pp-fg-soft">{item.pluCode ? <bdi dir="ltr">{item.pluCode}</bdi> : '-'}</td>
                  )}
                  {isSupermarket && (
                    <td className="px-4 py-3">
                      {item.expiryDate ? (() => {
                        const daysUntil = Math.ceil((new Date(item.expiryDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
                        return (
                          <span className={
                            daysUntil < 0 ? 'text-pp-danger font-semibold' :
                            daysUntil <= 7 ? 'text-pp-danger font-medium' :
                            daysUntil <= 30 ? 'text-pp-warning font-medium' :
                            'text-pp-fg-soft'
                          }>
                            {formatting.formatCivilDate(item.expiryDate)}
                            {daysUntil < 0 && t('items.expiredSuffix')}
                            {daysUntil >= 0 && daysUntil <= 7 && ` ${t('items.daysSuffix', { count: daysUntil, countText: String(daysUntil) })}`}
                          </span>
                        )
                      })() : <span className="text-pp-fg-muted">-</span>}
                    </td>
                  )}
                  {isSupermarket && (
                    <td className="px-4 py-3">
                      {item.storageTemp ? (
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          item.storageTemp === 'frozen' ? 'bg-pp-info-soft text-pp-info' :
                          item.storageTemp === 'chilled' ? 'bg-pp-info-soft text-pp-info' :
                          'bg-pp-surface-2 text-pp-fg-soft'
                        }`}>
                          {storageTempLabel(item.storageTemp)}
                        </span>
                      ) : <span className="text-pp-fg-muted">-</span>}
                    </td>
                  )}
                  <td className="px-4 py-3 text-end" onClick={(e) => e.stopPropagation()}>
                    {canEditBuffer && item.kind === 'service' && item.isActive && <ServiceBufferEditor itemId={item.id} />}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setDeleteId(item.id)}
                      aria-label={t('items.deleteItem', { name: item.name })}
                      className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-danger hover:bg-pp-danger-soft dark:hover:bg-pp-danger-soft hover:text-pp-danger dark:hover:text-pp-danger"
                    >
                      <Trash2 size={18} />
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>

        {/* Pagination - only for normal view */}
        {!isLowStockFilter && (
          <Pagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            totalPages={pagination.totalPages}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            className="border-t px-4 pagination-sticky"
          />
        )}
      </div>

      {/* Item Form Modal */}
      <ItemFormModal
        isOpen={showFormModal}
        onClose={() => {
          setShowFormModal(false)
          setEditingItem(null)
        }}
        onSaved={handleModalSaved}
        editItem={editingItem}
      />

      <ConfirmModal
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title={t('items.deleteTitle', { item: itemTerm })}
        message={t('items.deleteConfirmMessage')}
        confirmText={tCommon('delete')}
        variant="danger"
        processing={deleting}
      />

      {/* Reservations Modal */}
      <Modal
        isOpen={showReservations}
        onClose={() => {
          setShowReservations(false)
          setReservationDetails(null)
          currentReservationItemId.current = null
        }}
        title={`${t('items.stockReservations')}${reservationDetails?.item ? ` - ${reservationDetails.item.name}` : ''}`}
        size="lg"
      >
        <div className="overflow-y-auto max-h-[60dvh]">
          {loadingReservations ? (
            <div className="flex items-center justify-center py-8">
              <RefreshCw size={24} className="animate-spin text-pp-primary" />
            </div>
          ) : reservationDetails ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
                <div className="bg-pp-surface-2 p-3 rounded text-center">
                  <div className="text-2xl font-bold">{formatting.formatQuantity(reservationDetails.item.currentStock)}</div>
                  <div className="text-sm text-pp-fg-muted">{t('items.currentStock')}</div>
                </div>
                <div className="bg-pp-warning-soft p-3 rounded text-center">
                  <div className="text-2xl font-bold text-pp-warning">{formatting.formatQuantity(reservationDetails.totalReserved)}</div>
                  <div className="text-sm text-pp-fg-muted">{t('common.reserved')}</div>
                </div>
                <div className="bg-pp-success-soft p-3 rounded text-center">
                  <div className={`text-2xl font-bold ${reservationDetails.availableStock < 0 ? 'text-pp-danger' : 'text-pp-success'}`}>
                    {formatting.formatQuantity(reservationDetails.availableStock)}
                  </div>
                  <div className="text-sm text-pp-fg-muted">{t('common.available')}</div>
                </div>
              </div>

              {reservationDetails.reservations.length === 0 ? (
                <p className="text-center text-pp-fg-muted py-4">{t('items.noReservations')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs md:text-sm">
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.reservationType')}</th>
                      <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.reservationReference')}</th>
                      <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.reservationCustomer')}</th>
                      <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.reservationVehicle')}</th>
                      <th className="px-3 py-2 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.reservationQty')}</th>
                    </tr>
                  </thead>
                  <tbody className="">
                    {reservationDetails.reservations.map((r) => (
                      <tr key={r.id} className="border-t">
                        <td className="px-3 py-2">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                            r.type === 'work_order' ? 'bg-pp-info-soft text-pp-primary' :
                            r.type === 'held_sale' ? 'bg-pp-accent-soft text-pp-accent' :
                            'bg-pp-warning-soft text-pp-warning'
                          }`}>
                            {r.type === 'work_order' ? t('items.reservationTypes.work_order') :
                             r.type === 'held_sale' ? t('items.reservationTypes.held_sale') : t('items.reservationTypes.estimate')}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          {r.type === 'work_order' ? (
                            <Link
                              href={`/c/${tenantSlug}/work-orders/${r.referenceId}`}
                              className="text-pp-primary hover:underline font-medium"
                              onClick={() => setShowReservations(false)}
                            >
                              <bdi dir="ltr">{r.referenceNo}</bdi>
                            </Link>
                          ) : r.type === 'estimate' ? (
                            <Link
                              href={`/c/${tenantSlug}/insurance-estimates/${r.referenceId}`}
                              className="text-pp-primary hover:underline font-medium"
                              onClick={() => setShowReservations(false)}
                            >
                              <bdi dir="ltr">{r.referenceNo}</bdi>
                            </Link>
                          ) : (
                            <span className="font-medium text-pp-fg-soft"><bdi dir="ltr">{r.referenceNo}</bdi></span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-pp-fg-soft">{r.customer}</td>
                        <td className="px-3 py-2 text-pp-fg-soft">{r.vehicle || '-'}</td>
                        <td className="px-3 py-2 text-end font-medium text-pp-warning">
                          {formatting.formatQuantity(r.quantity)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              )}
            </>
          ) : null}
        </div>

        <div className="pt-4 mt-4 border-t">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setShowReservations(false)
              setReservationDetails(null)
              currentReservationItemId.current = null
            }}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface-3 border-pp-border text-pp-fg hover:bg-pp-surface-2 dark:bg-pp-surface-3 dark:text-pp-fg dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            {tCommon('close')}
          </Button>
        </div>
      </Modal>

      {/* Warehouse Stock Modal */}
      <Modal
        isOpen={showWarehouseStock}
        onClose={() => {
          setShowWarehouseStock(false)
          setWarehouseStockDetails(null)
        }}
        title={
          <span className="flex items-center gap-2">
            <Warehouse size={20} className="text-pp-primary" />
            {t('items.stockByWarehouse')}{warehouseStockDetails?.item ? ` - ${warehouseStockDetails.item.name}` : ''}
          </span>
        }
        size="lg"
      >
        <div className="overflow-y-auto max-h-[60dvh]">
          {loadingWarehouseStock ? (
            <div className="flex items-center justify-center py-8">
              <RefreshCw size={24} className="animate-spin text-pp-primary" />
            </div>
          ) : warehouseStockDetails ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
                <div className="bg-pp-info-soft p-3 rounded">
                  <div className="text-2xl font-bold text-pp-primary">
                    {formatting.formatQuantity(warehouseStockDetails.totalStock)}
                  </div>
                  <div className="text-sm text-pp-fg-muted">{t('items.totalStock')}</div>
                </div>
                <div className="bg-pp-surface-2 p-3 rounded">
                  <div className="text-2xl font-bold">
                    {warehouseStockDetails.warehouses.filter(w => parseFloat(w.currentStock) > 0).length}
                  </div>
                  <div className="text-sm text-pp-fg-muted">{t('items.warehousesWithStock')}</div>
                </div>
              </div>

              {warehouseStockDetails.item.sku && (
                <div className="mb-4 text-sm text-pp-fg-muted">
                  {t('common.skuLabel')} <span className="font-medium text-pp-fg-soft"><bdi dir="ltr">{warehouseStockDetails.item.sku}</bdi></span>
                  <span className="mx-2">|</span>
                  {t('common.unitLabel')} <span className="font-medium text-pp-fg-soft">{warehouseStockDetails.item.unit}</span>
                </div>
              )}

              {warehouseStockDetails.warehouses.length === 0 ? (
                <p className="text-center text-pp-fg-muted py-4">{t('items.noWarehouses')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs md:text-sm">
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.warehouse')}</th>
                      <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.binLocation')}</th>
                      <th className="px-3 py-2 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.stock')}</th>
                      <th className="px-3 py-2 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.minStock')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {warehouseStockDetails.warehouses.map((ws) => (
                      <tr key={ws.warehouseId} className="border-t">
                        <td className="px-3 py-2">
                          <span className="font-medium">{ws.warehouseName}</span>
                          {ws.warehouseCode && (
                            <span className="ms-2 text-xs text-pp-fg-muted">(<bdi dir="ltr">{ws.warehouseCode}</bdi>)</span>
                          )}
                          {ws.isDefault && (
                            <span className="ms-2 px-1.5 py-0.5 text-xs bg-pp-info-soft text-pp-primary rounded">
                              {tUi('warehouse.default')}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-pp-fg-soft">
                          {ws.binLocation || '-'}
                        </td>
                        <td className="px-3 py-2 text-end">
                          <span className={parseFloat(ws.currentStock) <= parseFloat(ws.minStock) && parseFloat(ws.minStock) > 0
                            ? 'text-pp-danger font-medium'
                            : parseFloat(ws.currentStock) > 0
                              ? 'text-pp-success font-medium'
                              : 'text-pp-fg-muted'
                          }>
                            {formatting.formatQuantity(ws.currentStock)}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-end text-pp-fg-muted">
                          {parseFloat(ws.minStock) > 0 ? formatting.formatQuantity(ws.minStock) : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-pp-surface-2 font-medium">
                    <tr>
                      <td colSpan={2} className="px-3 py-2 text-end">{t('common.total')}</td>
                      <td className="px-3 py-2 text-end text-pp-primary">
                        {formatting.formatQuantity(warehouseStockDetails.totalStock)}
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
                </div>
              )}
            </>
          ) : null}
        </div>

        <div className="pt-4 mt-4 border-t">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setShowWarehouseStock(false)
              setWarehouseStockDetails(null)
            }}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface-3 border-pp-border text-pp-fg hover:bg-pp-surface-2 dark:bg-pp-surface-3 dark:text-pp-fg dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            {tCommon('close')}
          </Button>
        </div>
      </Modal>

      {/* Export Dialog */}
      <ExportDialog
        isOpen={showExportDialog}
        onClose={closeExport}
        entity="items"
        currentFilters={{ search: isLowStockFilter ? localSearch : search, warehouseId: warehouseFilter || '' }}
      />

      {/* Import Wizard */}
      <ImportWizard
        isOpen={showImportWizard}
        onClose={closeImport}
        defaultEntity="items"
        onComplete={() => isLowStockFilter ? fetchAllItems() : refreshPaginated()}
      />

      {/* Print Labels Modal */}
      <PrintLabelsModal
        isOpen={showPrintLabels}
        onClose={() => setShowPrintLabels(false)}
        selectedItemIds={Array.from(selectedItemIds)}
      />
    </ListPageLayout>
  )
}

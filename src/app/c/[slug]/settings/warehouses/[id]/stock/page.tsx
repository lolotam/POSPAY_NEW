'use client'
import { useFormatting } from '@/hooks/useFormatting'

import { useState, useEffect, useCallback, use } from 'react'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { usePaginatedData, useRealtimeData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Pagination } from '@/components/ui/pagination'
import {
  Warehouse,
  ChevronLeft,
  Search,
  Plus,
  Minus,
  Edit2,
  Package,
  AlertTriangle,
  Loader2,
  RefreshCw
} from 'lucide-react'

interface WarehouseData {
  id: string
  name: string
  code: string
  isDefault: boolean
}

interface StockItem {
  id: string
  warehouseId: string
  itemId: string
  currentStock: string
  minStock: string
  reorderQty: string | null
  binLocation: string | null
  updatedAt: string
  item: {
    id: string
    name: string
    sku: string | null
    barcode: string | null
    unit: string
    sellingPrice: string
    trackStock: boolean
  }
}

interface PageProps {
  params: Promise<{ id: string; slug: string }>
}

export default function WarehouseStockPage({ params }: PageProps) {
  const t = useTranslations('inventory')
  const formatting = useFormatting()
  const tUi = useTranslations('ui')
  const tCommon = useTranslations('common')
  const resolvedParams = use(params)
  const warehouseId = resolvedParams.id
  const companySlug = resolvedParams.slug
  const router = useRouter()

  const [warehouse, setWarehouse] = useState<WarehouseData | null>(null)
  const [loadingWarehouse, setLoadingWarehouse] = useState(true)

  // Stock adjustment modal
  const [showAdjustModal, setShowAdjustModal] = useState(false)
  const [selectedItem, setSelectedItem] = useState<StockItem | null>(null)
  const [adjustmentType, setAdjustmentType] = useState<'add' | 'subtract' | 'set'>('add')
  const [adjustmentQty, setAdjustmentQty] = useState('')
  const [adjustmentNotes, setAdjustmentNotes] = useState('')
  const [adjusting, setAdjusting] = useState(false)

  // Add item modal
  const [showAddItemModal, setShowAddItemModal] = useState(false)
  const [itemSearch, setItemSearch] = useState('')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [searchResults, setSearchResults] = useState<any[]>([])
  const [searchingItems, setSearchingItems] = useState(false)
  const [newItemStock, setNewItemStock] = useState('')
  const [newItemMinStock, setNewItemMinStock] = useState('')
  const [newItemBinLocation, setNewItemBinLocation] = useState('')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [selectedNewItem, setSelectedNewItem] = useState<any | null>(null)
  const [addingItem, setAddingItem] = useState(false)

  // Paginated stock data
  const {
    data: stockItems,
    pagination,
    loading: stockLoading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh: refreshStock,
  } = usePaginatedData<StockItem>({
    endpoint: `/api/warehouses/${warehouseId}/stock`,
    entityType: 'warehouse-stock',
    storageKey: 'warehouse-stock-page-size',
  })

  // Fetch warehouse details
  const fetchWarehouse = useCallback(async () => {
    try {
      const res = await fetch(`/api/warehouses/${warehouseId}`)
      if (res.ok) {
        const data = await res.json()
        setWarehouse(data)
      } else if (res.status === 404) {
        toast.error(t('warehouseStock.warehouseNotFound'))
        router.push(`/c/${companySlug}/settings/warehouses`)
      }
    } catch (err) {
      console.error('Error fetching warehouse:', err)
      toast.error(t('warehouseStock.loadFailed'))
    } finally {
      setLoadingWarehouse(false)
    }
  }, [warehouseId, router, companySlug, t])

  useEffect(() => {
    fetchWarehouse()
  }, [fetchWarehouse])

  useRealtimeData(refreshStock, { entityType: 'warehouse-stock', refreshOnMount: false })

  // Search items to add
  async function searchItems(query: string) {
    if (!query.trim()) {
      setSearchResults([])
      return
    }
    setSearchingItems(true)
    try {
      const res = await fetch(`/api/items?search=${encodeURIComponent(query)}&pageSize=10&all=true`)
      if (res.ok) {
        const data = await res.json()
        // Filter out items that already have stock in this warehouse
        const existingItemIds = new Set(stockItems.map(s => s.itemId))
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const filtered = data.filter((item: any) =>
          item.trackStock && !existingItemIds.has(item.id)
        )
        setSearchResults(filtered)
      }
    } catch (err) {
      console.error('Error searching items:', err)
    } finally {
      setSearchingItems(false)
    }
  }

  // Add item to warehouse
  async function handleAddItem() {
    if (!selectedNewItem) {
      toast.error(t('warehouseStock.selectItem'))
      return
    }
    if (!newItemStock || parseFloat(newItemStock) < 0) {
      toast.error(t('warehouseStock.invalidStockQty'))
      return
    }

    setAddingItem(true)
    try {
      const res = await fetch(`/api/warehouses/${warehouseId}/stock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemId: selectedNewItem.id,
          quantity: parseFloat(newItemStock),
          type: 'set',
          minStock: newItemMinStock ? parseFloat(newItemMinStock) : 0,
          binLocation: newItemBinLocation || null,
          notes: t('warehouseStock.initialStockNote'),
        }),
      })

      if (res.ok) {
        toast.success(t('warehouseStock.itemAdded'))
        setShowAddItemModal(false)
        setSelectedNewItem(null)
        setNewItemStock('')
        setNewItemMinStock('')
        setNewItemBinLocation('')
        setItemSearch('')
        setSearchResults([])
        refreshStock()
      } else {
        const data = await res.json()
        toast.error(data.error || t('warehouseStock.addFailed'))
      }
    } catch (err) {
      console.error('Error adding item:', err)
      toast.error(t('warehouseStock.addFailed'))
    } finally {
      setAddingItem(false)
    }
  }

  // Adjust stock
  async function handleAdjustStock() {
    if (!selectedItem) return
    if (!adjustmentQty || parseFloat(adjustmentQty) < 0) {
      toast.error(t('warehouseStock.invalidQty'))
      return
    }

    setAdjusting(true)
    try {
      const res = await fetch(`/api/warehouses/${warehouseId}/stock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemId: selectedItem.itemId,
          quantity: parseFloat(adjustmentQty),
          type: adjustmentType,
          notes: adjustmentNotes || (
            adjustmentType === 'add' ? t('warehouseStock.noteAdd')
              : adjustmentType === 'subtract' ? t('warehouseStock.noteSubtract')
              : t('warehouseStock.noteSet')
          ),
        }),
      })

      if (res.ok) {
        toast.success(t('warehouseStock.stockUpdated'))
        setShowAdjustModal(false)
        setSelectedItem(null)
        setAdjustmentQty('')
        setAdjustmentNotes('')
        refreshStock()
      } else {
        const data = await res.json()
        toast.error(data.error || t('warehouseStock.updateFailed'))
      }
    } catch (err) {
      console.error('Error adjusting stock:', err)
      toast.error(t('warehouseStock.updateFailed'))
    } finally {
      setAdjusting(false)
    }
  }

  // Open adjustment modal
  function openAdjustModal(item: StockItem, type: 'add' | 'subtract' | 'set') {
    setSelectedItem(item)
    setAdjustmentType(type)
    setAdjustmentQty('')
    setAdjustmentNotes('')
    setShowAdjustModal(true)
  }

  if (loadingWarehouse) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="w-8 h-8 animate-spin text-pp-accent" />
      </div>
    )
  }

  if (!warehouse) {
    return null
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <Link
            href={`/c/${companySlug}/settings/warehouses`}
            aria-label={t('warehouseStock.backLabel')}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 hover:bg-pp-surface-2 rounded transition text-pp-fg-soft"
          >
            <ChevronLeft size={20} className="rtl:-scale-x-100" />
          </Link>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-pp-fg flex items-center gap-2 flex-wrap">
              <Warehouse className="text-pp-accent shrink-0" size={28} />
              <span className="truncate">{warehouse.name}</span>
              {warehouse.isDefault && (
                <span className="px-2 py-0.5 text-xs bg-pp-accent-soft text-pp-accent-soft-fg rounded">
                  {tUi('warehouse.default')}
                </span>
              )}
            </h1>
            <p className="text-pp-fg-muted text-sm mt-1">
              {t('warehouseStock.subtitle')}
            </p>
          </div>
        </div>
        <Button
          type="button"
          onClick={() => setShowAddItemModal(true)}
          className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover flex items-center gap-2 self-start sm:self-auto"
        >
          <Plus size={20} />
          {t('warehouseStock.addItem')}
        </Button>
      </div>

      {/* Search and filters */}
      <div className="flex gap-4">
        <div className="relative flex-1 max-w-md">
          <Search size={18} className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted" />
          <Input
            type="text"
            placeholder={t('warehouseStock.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-auto min-h-[44px] xl:min-h-0 w-full ps-10 pe-4 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
          />
        </div>
      </div>

      {/* Stock table */}
      <div className="bg-pp-surface rounded border border-pp-border overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full text-xs sm:text-sm">
          <thead className="bg-pp-surface-2 border-b border-pp-border">
            <tr>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted">{t('common.item')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted">{t('common.sku')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted">{t('common.binLocation')}</th>
              <th className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-muted">{t('warehouseStock.columnCurrentStock')}</th>
              <th className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-muted">{t('common.minStock')}</th>
              <th className="px-4 py-3 text-center text-[11px] md:text-xs font-medium text-pp-fg-muted">{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {stockLoading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center">
                  <RefreshCw className="w-6 h-6 animate-spin mx-auto text-pp-fg-muted" />
                </td>
              </tr>
            ) : stockItems.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-pp-fg-muted">
                  <Package size={32} className="mx-auto mb-2 text-pp-fg-muted" />
                  {t('warehouseStock.empty')}
                </td>
              </tr>
            ) : (
              stockItems.map((stock) => {
                const isLowStock = parseFloat(stock.currentStock) <= parseFloat(stock.minStock) &&
                  parseFloat(stock.minStock) > 0
                return (
                  <tr key={stock.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                      <span className="font-medium text-pp-fg">{stock.item.name}</span>
                      <span className="text-pp-fg-muted text-xs sm:text-sm ms-2">({stock.item.unit})</span>
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-pp-fg-soft">
                      {stock.item.sku ? <bdi dir="ltr">{stock.item.sku}</bdi> : '-'}
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-pp-fg-soft">{stock.binLocation || '-'}</td>
                    <td className="px-4 py-3 text-end text-[12px] md:text-sm whitespace-nowrap">
                      <span className={`font-medium ${isLowStock ? 'text-pp-danger' : 'text-pp-fg'}`}>
                        {formatting.formatQuantity(stock.currentStock)}
                      </span>
                      {isLowStock && (
                        <AlertTriangle size={14} className="inline ms-1 text-pp-danger" />
                      )}
                    </td>
                    <td className="px-4 py-3 text-end text-[12px] md:text-sm whitespace-nowrap text-pp-fg-soft">
                      {parseFloat(stock.minStock) > 0 ? formatting.formatQuantity(stock.minStock) : '-'}
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => openAdjustModal(stock, 'add')}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-success hover:bg-pp-success-soft rounded"
                          title={t('warehouseStock.addStockButton')}
                          aria-label={t('warehouseStock.addStockButton')}
                        >
                          <Plus size={18} />
                        </button>
                        <button
                          type="button"
                          onClick={() => openAdjustModal(stock, 'subtract')}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-warning hover:bg-pp-warning-soft rounded"
                          title={t('warehouseStock.removeStockButton')}
                          aria-label={t('warehouseStock.removeStockButton')}
                        >
                          <Minus size={18} />
                        </button>
                        <button
                          type="button"
                          onClick={() => openAdjustModal(stock, 'set')}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-accent hover:bg-pp-accent-soft rounded"
                          title={t('warehouseStock.setStockButton')}
                          aria-label={t('warehouseStock.setStockButton')}
                        >
                          <Edit2 size={18} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
        </div>
        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t border-pp-border px-4"
        />
      </div>

      {/* Stock Adjustment Modal */}
      <Modal
        isOpen={showAdjustModal && !!selectedItem}
        onClose={() => { if (!adjusting) setShowAdjustModal(false) }}
        title={
          adjustmentType === 'add' ? t('warehouseStock.addStock') :
            adjustmentType === 'subtract' ? t('warehouseStock.removeStock') : t('warehouseStock.setStock')
        }
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowAdjustModal(false)}
              disabled={adjusting}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2 rounded"
            >
              {tCommon('cancel')}
            </Button>
            <Button
              type="button"
              onClick={handleAdjustStock}
              disabled={adjusting || !adjustmentQty}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {adjusting && <Loader2 size={16} className="animate-spin" />}
              {adjustmentType === 'add' ? t('common.add') : adjustmentType === 'subtract' ? t('warehouseStock.removeAction') : t('warehouseStock.setAction')}
            </Button>
          </div>
        }
      >
        {selectedItem && (
          <div className="space-y-4">
            <div className="bg-pp-surface-2 p-3 rounded">
              <div className="font-medium text-pp-fg">{selectedItem.item.name}</div>
              <div className="text-sm text-pp-fg-muted">
                {t('warehouseStock.currentStockLabel', { qty: formatting.formatQuantity(selectedItem.currentStock), unit: selectedItem.item.unit })}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                {adjustmentType === 'set' ? t('warehouseStock.newStockLevel') : t('common.quantity')}
              </label>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={adjustmentQty}
                onChange={(e) => setAdjustmentQty(e.target.value)}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                placeholder={adjustmentType === 'set' ? t('warehouseStock.enterNewLevel') : t('warehouseStock.enterQuantity')}
                autoFocus
              />
              {adjustmentType !== 'set' && adjustmentQty && (
                <p className="text-sm text-pp-fg-muted mt-1">
                  {t('warehouseStock.newStockWillBe')}{' '}
                  <span className="font-medium text-pp-fg">
                    {adjustmentType === 'add'
                      ? formatting.formatQuantity(parseFloat(selectedItem.currentStock) + parseFloat(adjustmentQty || '0'), { maximumFractionDigits: 3 })
                      : formatting.formatQuantity(parseFloat(selectedItem.currentStock) - parseFloat(adjustmentQty || '0'), { maximumFractionDigits: 3 })
                    }
                  </span>
                </p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('warehouseStock.notesOptional')}</label>
              <Input
                type="text"
                value={adjustmentNotes}
                onChange={(e) => setAdjustmentNotes(e.target.value)}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                placeholder={t('warehouseStock.reasonPlaceholder')}
              />
            </div>
          </div>
        )}
      </Modal>

      {/* Add Item Modal */}
      <Modal
        isOpen={showAddItemModal}
        onClose={() => {
          if (addingItem) return
          setShowAddItemModal(false)
          setSelectedNewItem(null)
          setItemSearch('')
          setSearchResults([])
        }}
        title={t('warehouseStock.addItemTitle')}
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setShowAddItemModal(false)
                setSelectedNewItem(null)
                setItemSearch('')
                setSearchResults([])
              }}
              disabled={addingItem}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2 rounded"
            >
              {tCommon('cancel')}
            </Button>
            {selectedNewItem && (
              <Button
                type="button"
                onClick={handleAddItem}
                disabled={addingItem || !newItemStock}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
              >
                {addingItem && <Loader2 size={16} className="animate-spin" />}
                {t('warehouseStock.addItem')}
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-4">
          {!selectedNewItem ? (
            <>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('warehouseStock.searchItem')}</label>
                <div className="relative">
                  <Search size={18} className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted" />
                  <Input
                    type="text"
                    value={itemSearch}
                    onChange={(e) => {
                      setItemSearch(e.target.value)
                      searchItems(e.target.value)
                    }}
                    className="h-auto min-h-[44px] xl:min-h-0 w-full ps-10 pe-4 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                    placeholder={t('warehouseStock.searchItemPlaceholder')}
                    autoFocus
                  />
                </div>
              </div>
              <div className="max-h-60 overflow-y-auto border border-pp-border rounded">
                {searchingItems ? (
                  <div className="p-4 text-center">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto text-pp-fg-muted" />
                  </div>
                ) : searchResults.length === 0 ? (
                  <div className="p-4 text-center text-pp-fg-muted text-sm">
                    {itemSearch ? t('warehouseStock.noItemsFound') : t('warehouseStock.startTyping')}
                  </div>
                ) : (
                  searchResults.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      onClick={() => setSelectedNewItem(item)}
                      className="min-h-[44px] w-full px-4 py-3 text-start hover:bg-pp-surface-2 border-b border-pp-border last:border-b-0"
                    >
                      <div className="font-medium text-pp-fg">{item.name}</div>
                      <div className="text-sm text-pp-fg-muted">
                        {item.sku && <span>{t('common.skuLabel')} <bdi dir="ltr">{item.sku}</bdi></span>}
                        {item.sku && item.unit && <span> | </span>}
                        <span>{t('common.unitLabel')} {item.unit}</span>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </>
          ) : (
            <>
              <div className="bg-pp-accent-soft p-3 rounded flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-pp-accent-soft-fg">{selectedNewItem.name}</div>
                  <div className="text-sm text-pp-accent-soft-fg">
                    {selectedNewItem.sku && <>{t('common.skuLabel')} <bdi dir="ltr">{selectedNewItem.sku}</bdi> | </>}
                    {t('common.unitLabel')} {selectedNewItem.unit}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedNewItem(null)}
                  className="min-h-[44px] xl:min-h-0 text-pp-accent hover:text-pp-accent-hover shrink-0"
                >
                  {t('warehouseStock.change')}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('warehouseStock.initialStock')}</label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={newItemStock}
                    onChange={(e) => setNewItemStock(e.target.value)}
                    className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                    placeholder="0"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('common.minStock')}</label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={newItemMinStock}
                    onChange={(e) => setNewItemMinStock(e.target.value)}
                    className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                    placeholder="0"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('common.binLocation')}</label>
                <Input
                  type="text"
                  value={newItemBinLocation}
                  onChange={(e) => setNewItemBinLocation(e.target.value)}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                  placeholder={t('warehouseStock.binLocationPlaceholder')}

                />
              </div>
            </>
          )}
        </div>
      </Modal>
    </div>
  )
}

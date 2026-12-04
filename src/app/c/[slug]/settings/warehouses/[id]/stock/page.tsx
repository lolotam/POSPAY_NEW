'use client'

import { useState, useEffect, useCallback, use } from 'react'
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
        toast.error('Warehouse not found')
        router.push(`/c/${companySlug}/settings/warehouses`)
      }
    } catch (err) {
      console.error('Error fetching warehouse:', err)
      toast.error('Failed to load warehouse')
    } finally {
      setLoadingWarehouse(false)
    }
  }, [warehouseId, router, companySlug])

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
      toast.error('Please select an item')
      return
    }
    if (!newItemStock || parseFloat(newItemStock) < 0) {
      toast.error('Please enter a valid stock quantity')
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
          notes: 'Initial stock setup',
        }),
      })

      if (res.ok) {
        toast.success('Item added to warehouse')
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
        toast.error(data.error || 'Failed to add item')
      }
    } catch (err) {
      console.error('Error adding item:', err)
      toast.error('Failed to add item')
    } finally {
      setAddingItem(false)
    }
  }

  // Adjust stock
  async function handleAdjustStock() {
    if (!selectedItem) return
    if (!adjustmentQty || parseFloat(adjustmentQty) < 0) {
      toast.error('Please enter a valid quantity')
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
          notes: adjustmentNotes || `Stock ${adjustmentType}`,
        }),
      })

      if (res.ok) {
        toast.success('Stock updated')
        setShowAdjustModal(false)
        setSelectedItem(null)
        setAdjustmentQty('')
        setAdjustmentNotes('')
        refreshStock()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to update stock')
      }
    } catch (err) {
      console.error('Error adjusting stock:', err)
      toast.error('Failed to update stock')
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
            aria-label="Back to Warehouses"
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
                  Default
                </span>
              )}
            </h1>
            <p className="text-pp-fg-muted text-sm mt-1">
              Manage stock levels for this warehouse
            </p>
          </div>
        </div>
        <Button
          type="button"
          onClick={() => setShowAddItemModal(true)}
          className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover flex items-center gap-2 self-start sm:self-auto"
        >
          <Plus size={20} />
          Add Item
        </Button>
      </div>

      {/* Search and filters */}
      <div className="flex gap-4">
        <div className="relative flex-1 max-w-md">
          <Search size={18} className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted" />
          <Input
            type="text"
            placeholder="Search items..."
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
              <th className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Item</th>
              <th className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">SKU</th>
              <th className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Bin Location</th>
              <th className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Current Stock</th>
              <th className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Min Stock</th>
              <th className="px-4 py-3 text-center text-xs sm:text-sm font-medium text-pp-fg-muted">Actions</th>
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
                  No items in this warehouse yet. Add items to start tracking stock.
                </td>
              </tr>
            ) : (
              stockItems.map((stock) => {
                const isLowStock = parseFloat(stock.currentStock) <= parseFloat(stock.minStock) &&
                  parseFloat(stock.minStock) > 0
                return (
                  <tr key={stock.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                    <td className="px-4 py-3">
                      <span className="font-medium text-pp-fg">{stock.item.name}</span>
                      <span className="text-pp-fg-muted text-xs sm:text-sm ms-2">({stock.item.unit})</span>
                    </td>
                    <td className="px-4 py-3 text-pp-fg-soft">
                      {stock.item.sku ? <bdi dir="ltr">{stock.item.sku}</bdi> : '-'}
                    </td>
                    <td className="px-4 py-3 text-pp-fg-soft">{stock.binLocation || '-'}</td>
                    <td className="px-4 py-3 text-end">
                      <span className={`font-medium ${isLowStock ? 'text-pp-danger' : 'text-pp-fg'}`}>
                        {parseFloat(stock.currentStock).toFixed(0)}
                      </span>
                      {isLowStock && (
                        <AlertTriangle size={14} className="inline ms-1 text-pp-danger" />
                      )}
                    </td>
                    <td className="px-4 py-3 text-end text-pp-fg-soft">
                      {parseFloat(stock.minStock) > 0 ? parseFloat(stock.minStock).toFixed(0) : '-'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => openAdjustModal(stock, 'add')}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-success hover:bg-pp-success-soft rounded"
                          title="Add stock"
                          aria-label="Add stock"
                        >
                          <Plus size={18} />
                        </button>
                        <button
                          type="button"
                          onClick={() => openAdjustModal(stock, 'subtract')}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-warning hover:bg-pp-warning-soft rounded"
                          title="Remove stock"
                          aria-label="Remove stock"
                        >
                          <Minus size={18} />
                        </button>
                        <button
                          type="button"
                          onClick={() => openAdjustModal(stock, 'set')}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-accent hover:bg-pp-accent-soft rounded"
                          title="Set stock"
                          aria-label="Set stock"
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
          adjustmentType === 'add' ? 'Add Stock' :
            adjustmentType === 'subtract' ? 'Remove Stock' : 'Set Stock'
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
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleAdjustStock}
              disabled={adjusting || !adjustmentQty}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {adjusting && <Loader2 size={16} className="animate-spin" />}
              {adjustmentType === 'add' ? 'Add' : adjustmentType === 'subtract' ? 'Remove' : 'Set'}
            </Button>
          </div>
        }
      >
        {selectedItem && (
          <div className="space-y-4">
            <div className="bg-pp-surface-2 p-3 rounded">
              <div className="font-medium text-pp-fg">{selectedItem.item.name}</div>
              <div className="text-sm text-pp-fg-muted">
                Current stock: {parseFloat(selectedItem.currentStock).toFixed(0)} {selectedItem.item.unit}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                {adjustmentType === 'set' ? 'New Stock Level' : 'Quantity'}
              </label>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={adjustmentQty}
                onChange={(e) => setAdjustmentQty(e.target.value)}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                placeholder={adjustmentType === 'set' ? 'Enter new stock level' : 'Enter quantity'}
                autoFocus
              />
              {adjustmentType !== 'set' && adjustmentQty && (
                <p className="text-sm text-pp-fg-muted mt-1">
                  New stock will be:{' '}
                  <span className="font-medium text-pp-fg">
                    {adjustmentType === 'add'
                      ? (parseFloat(selectedItem.currentStock) + parseFloat(adjustmentQty || '0')).toFixed(0)
                      : (parseFloat(selectedItem.currentStock) - parseFloat(adjustmentQty || '0')).toFixed(0)
                    }
                  </span>
                </p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">Notes (optional)</label>
              <Input
                type="text"
                value={adjustmentNotes}
                onChange={(e) => setAdjustmentNotes(e.target.value)}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                placeholder="Reason for adjustment"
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
        title="Add Item to Warehouse"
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
              Cancel
            </Button>
            {selectedNewItem && (
              <Button
                type="button"
                onClick={handleAddItem}
                disabled={addingItem || !newItemStock}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
              >
                {addingItem && <Loader2 size={16} className="animate-spin" />}
                Add Item
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-4">
          {!selectedNewItem ? (
            <>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">Search Item</label>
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
                    placeholder="Search by name, SKU, or barcode..."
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
                    {itemSearch ? 'No items found' : 'Start typing to search items'}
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
                        {item.sku && <span>SKU: <bdi dir="ltr">{item.sku}</bdi></span>}
                        {item.sku && item.unit && <span> | </span>}
                        <span>Unit: {item.unit}</span>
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
                    {selectedNewItem.sku && <>SKU: <bdi dir="ltr">{selectedNewItem.sku}</bdi> | </>}
                    Unit: {selectedNewItem.unit}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedNewItem(null)}
                  className="min-h-[44px] xl:min-h-0 text-pp-accent hover:text-pp-accent-hover shrink-0"
                >
                  Change
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">Initial Stock *</label>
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
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">Min Stock</label>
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
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">Bin Location</label>
                <Input
                  type="text"
                  value={newItemBinLocation}
                  onChange={(e) => setNewItemBinLocation(e.target.value)}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                  placeholder="e.g., Shelf A-3, Rack B-2"
                />
              </div>
            </>
          )}
        </div>
      </Modal>
    </div>
  )
}

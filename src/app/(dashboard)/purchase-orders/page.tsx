'use client'

import { useState, useEffect, useCallback } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Plus, Search, RefreshCw, ChevronDown, ChevronRight,
  Printer, Download, Trash2, X, Heart,
  Home, ArrowUp, ArrowDown, ArrowUpDown,
  Send, CheckCircle, Ban, Loader2
} from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { useExport } from '@/hooks/useExport'
import { CancellationReasonModal } from '@/components/modals'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatDate } from '@/lib/utils/date-format'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'

interface PurchaseOrder {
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
  status: 'draft' | 'submitted' | 'confirmed' | 'invoice_created' | 'cancelled'
  notes: string | null
  createdByName: string | null
  createdAt: string
  updatedAt: string
}

interface Supplier {
  id: string
  name: string
}

interface Warehouse {
  id: string
  name: string
}

// ERPNext-style status configuration
const statusConfig: Record<string, { label: string; color: string; bgColor: string; borderColor: string }> = {
  draft: {
    label: 'Draft',
    color: 'text-pp-fg-soft',
    bgColor: 'bg-pp-surface-2',
    borderColor: 'border-s-pp-border',
  },
  submitted: {
    label: 'To Receive and Bill',
    color: 'text-pp-info',
    bgColor: 'bg-pp-info-soft',
    borderColor: 'border-s-pp-info',
  },
  confirmed: {
    label: 'To Receive',
    color: 'text-pp-warning',
    bgColor: 'bg-pp-warning-soft',
    borderColor: 'border-s-pp-warning',
  },
  invoice_created: {
    label: 'Completed',
    color: 'text-pp-success',
    bgColor: 'bg-pp-success-soft',
    borderColor: 'border-s-pp-success',
  },
  cancelled: {
    label: 'Cancelled',
    color: 'text-pp-fg-muted',
    bgColor: 'bg-pp-surface-3',
    borderColor: 'border-s-pp-border-strong',
  },
}

function SortIcon({ field, sortField, sortOrder }: { field: string; sortField: string; sortOrder: string }) {
  if (sortField !== field) {
    return <ArrowUpDown size={14} className="text-pp-fg-muted" />
  }
  return sortOrder === 'asc'
    ? <ArrowUp size={14} className="text-pp-primary" />
    : <ArrowDown size={14} className="text-pp-primary" />
}

export default function PurchaseOrdersPage() {
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()
  const { showExportDialog, openExport, closeExport } = useExport()

  // Filters state
  const [statusFilter, setStatusFilter] = useState('')
  const [supplierFilter, setSupplierFilter] = useState('')
  const [warehouseFilter, setWarehouseFilter] = useState('')
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])

  // Sort state
  const [sortField, setSortField] = useState<string>('createdAt')
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc')

  // Selection state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set())

  // Dropdown states
  const [showActionsMenu, setShowActionsMenu] = useState(false)
  const [bulkProcessing, setBulkProcessing] = useState(false)
  const [showCancelModal, setShowCancelModal] = useState(false)

  // Paginated purchase orders with server-side search
  const {
    data: orders,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    setAdditionalParams,
    refresh,
  } = usePaginatedData<PurchaseOrder>({
    endpoint: '/api/purchase-orders',
    entityType: 'purchase-order',
    storageKey: 'purchase-orders-page-size',
  })

  // Fetch suppliers and warehouses for filters
  useEffect(() => {
    async function fetchData() {
      try {
        const [suppliersRes, warehousesRes] = await Promise.all([
          fetch('/api/suppliers?all=true'),
          fetch('/api/warehouses?all=true'),
        ])
        if (suppliersRes.ok) {
          const data = await suppliersRes.json()
          setSuppliers(data)
        }
        if (warehousesRes.ok) {
          const data = await warehousesRes.json()
          setWarehouses(data)
        }
      } catch (error) {
        console.error('Error fetching filter data:', error)
      }
    }
    fetchData()
  }, [])

  // Apply filters and sort
  const applyFilters = useCallback(() => {
    const params: Record<string, string> = {}
    if (statusFilter) params.status = statusFilter
    if (supplierFilter) params.supplierId = supplierFilter
    if (warehouseFilter) params.warehouseId = warehouseFilter
    if (sortField) params.sortBy = sortField
    if (sortOrder) params.sortOrder = sortOrder
    setAdditionalParams(params)
  }, [statusFilter, supplierFilter, warehouseFilter, sortField, sortOrder, setAdditionalParams])

  useEffect(() => {
    applyFilters()
  }, [applyFilters])

  // Handle column sort
  function handleSort(field: string) {
    if (sortField === field) {
      // Toggle sort order
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')
    } else {
      // New field, default to desc
      setSortField(field)
      setSortOrder('desc')
    }
  }

  function handleRowClick(orderId: string) {
    router.push(tenantSlug ? `/c/${tenantSlug}/purchase-orders/${orderId}` : `/purchase-orders/${orderId}`)
  }

  function clearFilters() {
    setStatusFilter('')
    setSupplierFilter('')
    setWarehouseFilter('')
    setSortField('createdAt')
    setSortOrder('desc')
  }

  function toggleSelect(id: string) {
    const newSelected = new Set(selectedIds)
    if (newSelected.has(id)) {
      newSelected.delete(id)
    } else {
      newSelected.add(id)
    }
    setSelectedIds(newSelected)
  }

  function toggleSelectAll() {
    if (selectedIds.size === orders.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(orders.map(o => o.id)))
    }
  }

  function toggleLike(id: string, e: React.MouseEvent) {
    e.stopPropagation()
    const newLiked = new Set(likedIds)
    if (newLiked.has(id)) {
      newLiked.delete(id)
    } else {
      newLiked.add(id)
    }
    setLikedIds(newLiked)
  }

  function clearSelection() {
    setSelectedIds(new Set())
  }

  async function handleBulkAction(action: 'submit' | 'confirm' | 'cancel' | 'delete', cancellationReason?: string) {
    if (selectedIds.size === 0) return
    if (action === 'delete' && !confirm(`Delete ${selectedIds.size} purchase order(s)? This cannot be undone.`)) return
    setBulkProcessing(true)
    setShowActionsMenu(false)
    try {
      const res = await fetch('/api/purchase-orders/bulk-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          orderIds: Array.from(selectedIds),
          cancellationReason,
        }),
      })
      if (!res.ok) {
        const err = await res.json()
        toast.error(err.error || 'Bulk action failed')
        return
      }
      const data = await res.json()
      const label = action === 'submit' ? 'Submitted' : action === 'confirm' ? 'Confirmed' : action === 'cancel' ? 'Cancelled' : 'Deleted'
      toast.success(`${label} ${data.processed} of ${data.total} order(s)`)
      if (data.errors?.length > 0) {
        data.errors.forEach((err: string) => toast.error(err))
      }
      if (data.skipped?.length > 0) {
        data.skipped.forEach((msg: string) => toast.info(msg))
      }
      clearSelection()
      refresh()
    } catch {
      toast.error('Bulk action failed')
    } finally {
      setBulkProcessing(false)
    }
  }

  const hasFilters = statusFilter || supplierFilter || warehouseFilter
  const hasSelection = selectedIds.size > 0

  if (loading && orders.length === 0) {
    return <PageLoading text="Loading purchase orders..." />
  }

  return (
    <div className="h-full flex flex-col -m-5">
      {/* Breadcrumb */}
      <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border text-sm">
        <div className="flex items-center gap-2 text-pp-fg-muted">
          <Link
            href={tenantSlug ? `/c/${tenantSlug}/dashboard` : '/dashboard'}
            aria-label="Dashboard"
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-primary"
          >
            <Home size={14} />
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" />
          <span className="text-pp-fg-muted">Buying</span>
          <ChevronRight size={14} className="rtl:-scale-x-100" />
          <span className="text-pp-fg font-medium">Purchase Order</span>
        </div>
      </div>

      {/* Title Bar */}
      <div className="px-4 py-3 bg-pp-surface border-b border-pp-border">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-semibold text-pp-fg">Purchase Order</h1>
          <Button
            type="button"
            onClick={() => router.push(tenantSlug ? `/c/${tenantSlug}/purchase-orders/new` : '/purchase-orders/new')}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            <Plus size={16} />
            Add Purchase Order
          </Button>
        </div>
      </div>

      {/* Bulk Action Bar (when items selected) */}
      {hasSelection && (
        <div className="px-4 py-2 bg-pp-primary text-pp-primary-fg flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-4">
            {bulkProcessing && <Loader2 size={16} className="animate-spin" />}
            <span className="font-medium">{selectedIds.size} item{selectedIds.size > 1 ? 's' : ''} selected</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowActionsMenu(!showActionsMenu)}
                disabled={bulkProcessing}
                className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
              >
                Actions
                <ChevronDown size={14} />
              </Button>
              {showActionsMenu && (
                <div className="absolute end-0 top-full mt-1 w-48 bg-pp-surface rounded shadow-pp-lg border border-pp-border py-1 z-50">
                  <button
                    type="button"
                    onClick={() => handleBulkAction('submit')}
                    className="w-full min-h-[44px] xl:min-h-0 px-4 py-2 text-start text-sm text-pp-fg-soft hover:bg-pp-surface-2 flex items-center gap-2"
                  >
                    <Send size={14} />
                    Submit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkAction('confirm')}
                    className="w-full min-h-[44px] xl:min-h-0 px-4 py-2 text-start text-sm text-pp-fg-soft hover:bg-pp-surface-2 flex items-center gap-2"
                  >
                    <CheckCircle size={14} />
                    Confirm
                  </button>
                  <button type="button" className="w-full min-h-[44px] xl:min-h-0 px-4 py-2 text-start text-sm text-pp-fg-soft hover:bg-pp-surface-2 flex items-center gap-2">
                    <Printer size={14} />
                    Print
                  </button>
                  <button type="button" className="w-full min-h-[44px] xl:min-h-0 px-4 py-2 text-start text-sm text-pp-fg-soft hover:bg-pp-surface-2 flex items-center gap-2">
                    <Download size={14} />
                    Export
                  </button>
                  <hr className="my-1 border-pp-border" />
                  <button
                    type="button"
                    onClick={() => { setShowActionsMenu(false); setShowCancelModal(true) }}
                    className="w-full min-h-[44px] xl:min-h-0 px-4 py-2 text-start text-sm text-pp-warning hover:bg-pp-warning-soft flex items-center gap-2"
                  >
                    <Ban size={14} />
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkAction('delete')}
                    className="w-full min-h-[44px] xl:min-h-0 px-4 py-2 text-start text-sm text-pp-danger hover:bg-pp-danger-soft flex items-center gap-2"
                  >
                    <Trash2 size={14} />
                    Delete
                  </button>
                </div>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={clearSelection}
              aria-label="Clear selection"
              className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-primary-fg hover:bg-pp-primary-hover hover:text-pp-primary-fg dark:hover:bg-pp-primary-hover dark:hover:text-pp-primary-fg"
            >
              <X size={18} />
            </Button>
          </div>
        </div>
      )}

      {/* Toolbar */}
      {!hasSelection && (
        <div className="px-4 py-2 bg-pp-surface border-b border-pp-border flex flex-wrap items-center justify-between gap-2 md:gap-4">
          {/* Refresh & Export */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => refresh()}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg active:bg-pp-surface-3 dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
            >
              <RefreshCw size={14} />
              Refresh
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={openExport}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg active:bg-pp-surface-3 dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
            >
              <Download size={14} />
              Export
            </Button>
          </div>

          {/* Search */}
          <div className="relative w-full sm:w-auto sm:flex-1 sm:max-w-md">
            <Search className="absolute start-3 top-1/2 transform -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={16} />
            <Input
              type="text"
              placeholder="Order No, Supplier..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-full ps-9 pe-4 py-1.5 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
            />
          </div>
        </div>
      )}

      {/* Inline Filters */}
      {!hasSelection && (
        <div className="px-4 py-2 bg-pp-surface border-b border-pp-border flex flex-wrap items-center gap-3">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full sm:w-auto max-w-full min-h-[44px] xl:min-h-0 px-3 py-1.5 text-[16px] md:text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">All Statuses</option>
            {Object.entries(statusConfig).map(([status, config]) => (
              <option key={status} value={status}>{config.label}</option>
            ))}
          </select>
          <select
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            className="w-full sm:w-auto max-w-full min-h-[44px] xl:min-h-0 px-3 py-1.5 text-[16px] md:text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">All Suppliers</option>
            {suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
            ))}
          </select>
          <select
            value={warehouseFilter}
            onChange={(e) => setWarehouseFilter(e.target.value)}
            className="w-full sm:w-auto max-w-full min-h-[44px] xl:min-h-0 px-3 py-1.5 text-[16px] md:text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">All Warehouses</option>
            {warehouses.map((warehouse) => (
              <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
            ))}
          </select>
          {hasFilters && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={clearFilters}
              aria-label="Clear filters"
              className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-danger active:bg-pp-surface-3 dark:hover:bg-pp-surface-2 dark:hover:text-pp-danger"
            >
              <X size={14} />
            </Button>
          )}
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-hidden flex flex-col bg-pp-surface-2">
        <div className="flex-1 overflow-x-auto flex flex-col">
          <div className="min-w-[640px] flex-1 flex flex-col overflow-hidden">
          {/* Table Header */}
          <div className="bg-pp-surface border-b border-pp-border">
            <div className="flex items-center text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
              <div className="w-12 min-w-[44px] xl:min-w-0 px-0 py-0 xl:px-4 xl:py-3 flex items-center justify-center">
                <label className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] xl:min-w-0 xl:min-h-0">
                  <input
                    type="checkbox"
                    aria-label="Select all purchase orders"
                    checked={orders.length > 0 && selectedIds.size === orders.length}
                    onChange={toggleSelectAll}
                    className="w-4 h-4 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={() => handleSort('orderNo')}
                className="flex-1 min-h-[44px] xl:min-h-0 px-4 py-3 flex items-center gap-1 hover:bg-pp-surface-2 transition-colors text-start"
              >
                Name
                <SortIcon field="orderNo" sortField={sortField} sortOrder={sortOrder} />
              </button>
              <button
                type="button"
                onClick={() => handleSort('status')}
                className="w-40 min-h-[44px] xl:min-h-0 px-4 py-3 flex items-center gap-1 hover:bg-pp-surface-2 transition-colors text-start"
              >
                Status
                <SortIcon field="status" sortField={sortField} sortOrder={sortOrder} />
              </button>
              <button
                type="button"
                onClick={() => handleSort('supplierName')}
                className="w-48 min-h-[44px] xl:min-h-0 px-4 py-3 flex items-center gap-1 hover:bg-pp-surface-2 transition-colors text-start"
              >
                Supplier
                <SortIcon field="supplierName" sortField={sortField} sortOrder={sortOrder} />
              </button>
              <button
                type="button"
                onClick={() => handleSort('total')}
                className="w-32 min-h-[44px] xl:min-h-0 px-4 py-3 flex items-center gap-1 justify-end hover:bg-pp-surface-2 transition-colors text-end"
              >
                Grand Total
                <SortIcon field="total" sortField={sortField} sortOrder={sortOrder} />
              </button>
            </div>
          </div>

          {/* Table Body */}
          <div className="flex-1 overflow-y-auto">
            {orders.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 px-4">
                <div className="w-24 h-24 bg-pp-surface-2 rounded-full flex items-center justify-center mb-4">
                  <svg className="w-12 h-12 text-pp-fg-muted" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </div>
                <h3 className="text-lg font-medium text-pp-fg mb-1">No Purchase Orders</h3>
                <p className="text-sm text-pp-fg-muted mb-4">
                  {search || hasFilters ? 'No orders match your search criteria' : 'Get started by creating your first purchase order'}
                </p>
                {!search && !hasFilters && (
                  <Button
                    type="button"
                    onClick={() => router.push(tenantSlug ? `/c/${tenantSlug}/purchase-orders/new` : '/purchase-orders/new')}
                    className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                  >
                    <Plus size={18} />
                    Create Purchase Order
                  </Button>
                )}
              </div>
            ) : (
              orders.map((order) => {
                // Receiving statuses have no filter entry or label; colour them like the detail page.
                const status = statusConfig[order.status] || {
                  label: order.status || 'Unknown',
                  ...((order.status as string) === 'partially_received'
                    ? { color: 'text-pp-accent-soft-fg', bgColor: 'bg-pp-accent-soft', borderColor: 'border-s-pp-accent' }
                    : (order.status as string) === 'fully_received'
                      ? { color: 'text-pp-primary', bgColor: 'bg-pp-surface-2', borderColor: 'border-s-pp-primary' }
                      : { color: 'text-pp-fg-soft', bgColor: 'bg-pp-surface-2', borderColor: 'border-s-pp-border-strong' }),
                }
                const isSelected = selectedIds.has(order.id)
                const isLiked = likedIds.has(order.id)

                return (
                  <div
                    key={order.id}
                    onClick={() => handleRowClick(order.id)}
                    className={`flex items-center bg-pp-surface border-b border-pp-border border-s-4 ${status.borderColor} hover:bg-pp-surface-2 cursor-pointer transition-colors ${
                      isSelected ? 'bg-pp-info-soft' : ''
                    }`}
                  >
                    <div className="w-12 min-w-[44px] xl:min-w-0 px-0 py-0 xl:px-4 xl:py-3 flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
                      <label className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] xl:min-w-0 xl:min-h-0">
                        <input
                          type="checkbox"
                          aria-label={`Select ${order.orderNo}`}
                          checked={isSelected}
                          onChange={() => toggleSelect(order.id)}
                          className="w-4 h-4 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                        />
                      </label>
                    </div>
                    <div className="flex-1 px-4 py-3">
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={(e) => toggleLike(order.id, e)}
                          aria-label={isLiked ? `Unlike ${order.orderNo}` : `Like ${order.orderNo}`}
                          className={`h-auto w-auto min-h-[44px] min-w-[44px] xl:h-6 xl:w-6 xl:min-h-0 xl:min-w-0 p-0 flex-shrink-0 hover:bg-pp-surface-2 hover:text-pp-danger dark:hover:bg-pp-surface-2 dark:hover:text-pp-danger ${
                            isLiked ? 'text-pp-danger' : 'text-pp-fg-muted'
                          }`}
                        >
                          <Heart size={14} fill={isLiked ? 'currentColor' : 'none'} />
                        </Button>
                        <div>
                          <span className="text-xs md:text-sm font-medium text-pp-primary hover:underline">
                            <bdi dir="ltr">{order.orderNo}</bdi>
                          </span>
                          <div className="text-xs text-pp-fg-muted">
                            {formatDate(order.createdAt)}
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="w-40 px-4 py-3">
                      <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${status.color}`}>
                        <span className={`w-2 h-2 rounded-full ${
                          order.status === 'draft' ? 'bg-pp-fg-soft' :
                          order.status === 'submitted' ? 'bg-pp-info' :
                          order.status === 'confirmed' ? 'bg-pp-warning' :
                          order.status === 'invoice_created' ? 'bg-pp-success' :
                          order.status === 'cancelled' ? 'bg-pp-fg-muted' :
                          'bg-pp-border-strong'
                        }`} />
                        {status.label}
                      </span>
                    </div>
                    <div className="w-48 px-4 py-3">
                      <span className="text-xs md:text-sm text-pp-fg truncate block">
                        {order.supplierName || 'Unknown'}
                      </span>
                    </div>
                    <div className="w-32 px-4 py-3 text-end">
                      <span className="text-xs md:text-sm font-medium text-pp-fg">
                        <bdi>{displayMoney(parseFloat(order.total), currency)}</bdi>
                      </span>
                    </div>
                  </div>
                )
              })
            )}
          </div>
          </div>
        </div>

          {/* Footer / Pagination */}
          {orders.length > 0 && (
            <div className="bg-pp-surface border-t border-pp-border px-4 py-2 flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm text-pp-fg-muted">
                Showing {((pagination.page - 1) * pagination.pageSize) + 1} - {Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total}
              </div>
              <div className="flex flex-wrap items-center gap-3 md:gap-4">
                <select
                  value={pagination.pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  aria-label="Items per page"
                  className="min-h-[44px] xl:min-h-0 px-2 py-1 text-[16px] md:text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
                >
                  <option value="20">20</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                </select>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setPage(pagination.page - 1)}
                    disabled={pagination.page <= 1}
                    aria-label="Previous page"
                    className="h-auto min-h-[44px] min-w-[44px] xl:h-8 xl:min-h-0 xl:min-w-0 px-3 py-1 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                  >
                    <span className="inline-block rtl:-scale-x-100">←</span>
                  </Button>
                  {Array.from({ length: Math.min(pagination.totalPages, 5) }, (_, i) => {
                    const pageNum = i + 1
                    const isCurrent = pagination.page === pageNum
                    return (
                      <Button
                        key={pageNum}
                        type="button"
                        variant={isCurrent ? 'default' : 'outline'}
                        onClick={() => setPage(pageNum)}
                        className={`h-auto min-h-[44px] min-w-[44px] xl:h-8 xl:min-h-0 xl:min-w-0 px-3 py-1 ${
                          isCurrent
                            ? 'bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover'
                            : 'bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3'
                        }`}
                      >
                        {pageNum}
                      </Button>
                    )
                  })}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setPage(pagination.page + 1)}
                    disabled={pagination.page >= pagination.totalPages}
                    aria-label="Next page"
                    className="h-auto min-h-[44px] min-w-[44px] xl:h-8 xl:min-h-0 xl:min-w-0 px-3 py-1 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                  >
                    <span className="inline-block rtl:-scale-x-100">→</span>
                  </Button>
                </div>
              </div>
            </div>
          )}
      </div>

      {/* Click outside to close dropdowns */}
      {showActionsMenu && (
        <div
          className="fixed inset-0 z-40"
          onClick={() => setShowActionsMenu(false)}
        />
      )}

      <ExportDialog
        isOpen={showExportDialog}
        onClose={closeExport}
        entity="purchase-orders"
        currentFilters={{ search, status: statusFilter }}
      />

      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        onConfirm={(reason) => {
          setShowCancelModal(false)
          handleBulkAction('cancel', reason)
        }}
        title="Cancel Purchase Orders"
        itemName={`${selectedIds.size} selected purchase order(s)`}
        processing={bulkProcessing}
      />
    </div>
  )
}

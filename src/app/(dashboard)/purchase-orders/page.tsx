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
    color: 'text-pp-danger',
    bgColor: 'bg-pp-danger-soft',
    borderColor: 'border-l-pp-danger',
  },
  submitted: {
    label: 'To Receive and Bill',
    color: 'text-pp-warning',
    bgColor: 'bg-pp-warning-soft',
    borderColor: 'border-l-pp-warning',
  },
  confirmed: {
    label: 'To Receive',
    color: 'text-pp-primary',
    bgColor: 'bg-pp-info-soft',
    borderColor: 'border-l-pp-primary',
  },
  invoice_created: {
    label: 'Completed',
    color: 'text-pp-success',
    bgColor: 'bg-pp-success-soft',
    borderColor: 'border-l-pp-success',
  },
  cancelled: {
    label: 'Cancelled',
    color: 'text-pp-fg-soft',
    bgColor: 'bg-pp-surface-2',
    borderColor: 'border-l-pp-border-strong',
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
          <Link href={tenantSlug ? `/c/${tenantSlug}/dashboard` : '/dashboard'} className="hover:text-pp-primary">
            <Home size={14} />
          </Link>
          <ChevronRight size={14} />
          <span className="text-pp-fg-muted">Buying</span>
          <ChevronRight size={14} />
          <span className="text-pp-fg font-medium">Purchase Order</span>
        </div>
      </div>

      {/* Title Bar */}
      <div className="px-4 py-3 bg-pp-surface border-b border-pp-border">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold text-pp-fg">Purchase Order</h1>
          <button
            onClick={() => router.push(tenantSlug ? `/c/${tenantSlug}/purchase-orders/new` : '/purchase-orders/new')}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            Add Purchase Order
          </button>
        </div>
      </div>

      {/* Bulk Action Bar (when items selected) */}
      {hasSelection && (
        <div className="px-4 py-2 bg-pp-primary text-pp-primary-fg flex items-center justify-between">
          <div className="flex items-center gap-4">
            {bulkProcessing && <Loader2 size={16} className="animate-spin" />}
            <span className="font-medium">{selectedIds.size} item{selectedIds.size > 1 ? 's' : ''} selected</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <button
                onClick={() => setShowActionsMenu(!showActionsMenu)}
                disabled={bulkProcessing}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-pp-surface hover:bg-pp-surface rounded text-sm transition-colors disabled:opacity-50"
              >
                Actions
                <ChevronDown size={14} />
              </button>
              {showActionsMenu && (
                <div className="absolute end-0 top-full mt-1 w-48 bg-pp-surface rounded shadow-pp-lg border border-pp-border py-1 z-50">
                  <button
                    onClick={() => handleBulkAction('submit')}
                    className="w-full px-4 py-2 text-start text-sm text-pp-fg-soft hover:bg-pp-surface-2 flex items-center gap-2"
                  >
                    <Send size={14} />
                    Submit
                  </button>
                  <button
                    onClick={() => handleBulkAction('confirm')}
                    className="w-full px-4 py-2 text-start text-sm text-pp-fg-soft hover:bg-pp-surface-2 flex items-center gap-2"
                  >
                    <CheckCircle size={14} />
                    Confirm
                  </button>
                  <button className="w-full px-4 py-2 text-start text-sm text-pp-fg-soft hover:bg-pp-surface-2 flex items-center gap-2">
                    <Printer size={14} />
                    Print
                  </button>
                  <button className="w-full px-4 py-2 text-start text-sm text-pp-fg-soft hover:bg-pp-surface-2 flex items-center gap-2">
                    <Download size={14} />
                    Export
                  </button>
                  <hr className="my-1 border-pp-border" />
                  <button
                    onClick={() => { setShowActionsMenu(false); setShowCancelModal(true) }}
                    className="w-full px-4 py-2 text-start text-sm text-pp-warning hover:bg-pp-warning-soft flex items-center gap-2"
                  >
                    <Ban size={14} />
                    Cancel
                  </button>
                  <button
                    onClick={() => handleBulkAction('delete')}
                    className="w-full px-4 py-2 text-start text-sm text-pp-danger hover:bg-pp-danger-soft flex items-center gap-2"
                  >
                    <Trash2 size={14} />
                    Delete
                  </button>
                </div>
              )}
            </div>
            <button
              onClick={clearSelection}
              className="p-1.5 hover:bg-pp-surface rounded transition-colors"
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}

      {/* Toolbar */}
      {!hasSelection && (
        <div className="px-4 py-2 bg-pp-surface border-b border-pp-border flex items-center justify-between gap-4">
          {/* Refresh & Export */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => refresh()}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
            >
              <RefreshCw size={14} />
              Refresh
            </button>
            <button
              onClick={openExport}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
            >
              <Download size={14} />
              Export
            </button>
          </div>

          {/* Search */}
          <div className="relative flex-1 max-w-md">
            <Search className="absolute start-3 top-1/2 transform -translate-y-1/2 text-pp-fg-muted" size={16} />
            <input
              type="text"
              placeholder="Order No, Supplier..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full ps-9 pe-4 py-1.5 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary"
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
            className="px-3 py-1.5 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">All Statuses</option>
            {Object.entries(statusConfig).map(([status, config]) => (
              <option key={status} value={status}>{config.label}</option>
            ))}
          </select>
          <select
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            className="px-3 py-1.5 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">All Suppliers</option>
            {suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
            ))}
          </select>
          <select
            value={warehouseFilter}
            onChange={(e) => setWarehouseFilter(e.target.value)}
            className="px-3 py-1.5 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">All Warehouses</option>
            {warehouses.map((warehouse) => (
              <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
            ))}
          </select>
          {hasFilters && (
            <button onClick={clearFilters} className="text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5">
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-hidden flex flex-col bg-pp-surface-2">
          {/* Table Header */}
          <div className="bg-pp-surface border-b border-pp-border">
            <div className="flex items-center text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
              <div className="w-12 px-4 py-3 flex items-center justify-center">
                <input
                  type="checkbox"
                  checked={orders.length > 0 && selectedIds.size === orders.length}
                  onChange={toggleSelectAll}
                  className="w-4 h-4 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                />
              </div>
              <button
                onClick={() => handleSort('orderNo')}
                className="flex-1 px-4 py-3 flex items-center gap-1 hover:bg-pp-surface-2 transition-colors text-start"
              >
                Name
                <SortIcon field="orderNo" sortField={sortField} sortOrder={sortOrder} />
              </button>
              <button
                onClick={() => handleSort('status')}
                className="w-40 px-4 py-3 flex items-center gap-1 hover:bg-pp-surface-2 transition-colors text-start"
              >
                Status
                <SortIcon field="status" sortField={sortField} sortOrder={sortOrder} />
              </button>
              <button
                onClick={() => handleSort('supplierName')}
                className="w-48 px-4 py-3 flex items-center gap-1 hover:bg-pp-surface-2 transition-colors text-start"
              >
                Supplier
                <SortIcon field="supplierName" sortField={sortField} sortOrder={sortOrder} />
              </button>
              <button
                onClick={() => handleSort('total')}
                className="w-32 px-4 py-3 flex items-center gap-1 justify-end hover:bg-pp-surface-2 transition-colors text-end"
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
                  <button
                    onClick={() => router.push(tenantSlug ? `/c/${tenantSlug}/purchase-orders/new` : '/purchase-orders/new')}
                    className="flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover transition-colors"
                  >
                    <Plus size={18} />
                    Create Purchase Order
                  </button>
                )}
              </div>
            ) : (
              orders.map((order) => {
                const status = statusConfig[order.status] || {
                  label: order.status || 'Unknown',
                  color: 'text-pp-fg-soft',
                  bgColor: 'bg-pp-surface-2',
                  borderColor: 'border-l-pp-border-strong',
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
                    <div className="w-12 px-4 py-3 flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelect(order.id)}
                        className="w-4 h-4 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                      />
                    </div>
                    <div className="flex-1 px-4 py-3">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={(e) => toggleLike(order.id, e)}
                          className={`flex-shrink-0 transition-colors ${
                            isLiked ? 'text-pp-danger' : 'text-pp-fg-muted hover:text-pp-danger'
                          }`}
                        >
                          <Heart size={14} fill={isLiked ? 'currentColor' : 'none'} />
                        </button>
                        <div>
                          <span className="text-sm font-medium text-pp-primary hover:underline">
                            {order.orderNo}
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
                          order.status === 'draft' ? 'bg-pp-danger' :
                          order.status === 'submitted' ? 'bg-pp-warning' :
                          order.status === 'confirmed' ? 'bg-pp-primary' :
                          order.status === 'invoice_created' ? 'bg-pp-success' :
                          order.status === 'cancelled' ? 'bg-pp-border-strong' :
                          'bg-pp-border-strong'
                        }`} />
                        {status.label}
                      </span>
                    </div>
                    <div className="w-48 px-4 py-3">
                      <span className="text-sm text-pp-fg truncate block">
                        {order.supplierName || 'Unknown'}
                      </span>
                    </div>
                    <div className="w-32 px-4 py-3 text-end">
                      <span className="text-sm font-medium text-pp-fg">
                        {displayMoney(parseFloat(order.total), currency)}
                      </span>
                    </div>
                  </div>
                )
              })
            )}
          </div>

          {/* Footer / Pagination */}
          {orders.length > 0 && (
            <div className="bg-pp-surface border-t border-pp-border px-4 py-2 flex items-center justify-between">
              <div className="text-sm text-pp-fg-muted">
                Showing {((pagination.page - 1) * pagination.pageSize) + 1} - {Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total}
              </div>
              <div className="flex items-center gap-4">
                <select
                  value={pagination.pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="px-2 py-1 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
                >
                  <option value="20">20</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                </select>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setPage(pagination.page - 1)}
                    disabled={pagination.page <= 1}
                    className="px-3 py-1 text-sm border border-pp-border rounded hover:bg-pp-surface-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    ←
                  </button>
                  {Array.from({ length: Math.min(pagination.totalPages, 5) }, (_, i) => {
                    const pageNum = i + 1
                    return (
                      <button
                        key={pageNum}
                        onClick={() => setPage(pageNum)}
                        className={`px-3 py-1 text-sm rounded transition-colors ${
                          pagination.page === pageNum
                            ? 'bg-pp-primary text-pp-primary-fg'
                            : 'border border-pp-border hover:bg-pp-surface-2'
                        }`}
                      >
                        {pageNum}
                      </button>
                    )
                  })}
                  <button
                    onClick={() => setPage(pagination.page + 1)}
                    disabled={pagination.page >= pagination.totalPages}
                    className="px-3 py-1 text-sm border border-pp-border rounded hover:bg-pp-surface-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    →
                  </button>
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

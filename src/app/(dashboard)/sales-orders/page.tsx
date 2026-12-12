'use client'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { displayMoney } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Plus, Search, RefreshCw, ChevronDown, ChevronRight,
  Printer, Download, Trash2, X, Heart,
  Home, Edit3, ArrowUp, ArrowDown, ArrowUpDown
} from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { useExport } from '@/hooks/useExport'
import { PageLoading } from '@/components/ui/loading-spinner'

import { useCompany } from '@/components/providers/CompanyContextProvider'

interface SalesOrder {
  id: string
  orderNo: string
  customerId: string | null
  customerName: string | null
  warehouseId: string
  warehouseName: string | null
  expectedDeliveryDate: string | null
  subtotal: string
  discountAmount: string
  taxAmount: string
  total: string
  status: 'draft' | 'confirmed' | 'partially_fulfilled' | 'fulfilled' | 'cancelled'
  notes: string | null
  createdByName: string | null
  createdAt: string
  updatedAt: string
}

interface Warehouse {
  id: string
  name: string
}

function SortIcon({ field, sortField, sortOrder }: { field: string; sortField: string; sortOrder: string }) {
  if (sortField !== field) {
    return <ArrowUpDown size={14} className="text-pp-fg-muted" />
  }
  return sortOrder === 'asc'
    ? <ArrowUp size={14} className="text-pp-primary" />
    : <ArrowDown size={14} className="text-pp-primary" />
}

export default function SalesOrdersPage() {
  const t = useTranslations('sales')
  // Station 2.7d: the dates of the order are read through the shared
  // formatting layer.
  const formatting = useFormatting()
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()
  const { showExportDialog, openExport, closeExport } = useExport()

  // ERPNext-style status configuration
  const statusConfig: Record<string, { label: string; color: string; bgColor: string; borderColor: string }> = {
    draft: {
      label: t('statuses.draft'),
      color: 'text-pp-danger',
      bgColor: 'bg-pp-danger-soft',
      borderColor: 'border-s-pp-danger',
    },
    confirmed: {
      label: t('statuses.confirmed'),
      color: 'text-pp-primary',
      bgColor: 'bg-pp-info-soft',
      borderColor: 'border-s-pp-primary',
    },
    partially_fulfilled: {
      label: t('statuses.partiallyFulfilled'),
      color: 'text-pp-warning',
      bgColor: 'bg-pp-warning-soft',
      borderColor: 'border-s-pp-warning',
    },
    fulfilled: {
      label: t('statuses.fulfilled'),
      color: 'text-pp-success',
      bgColor: 'bg-pp-success-soft',
      borderColor: 'border-s-pp-success',
    },
    cancelled: {
      label: t('statuses.cancelled'),
      color: 'text-pp-fg-soft',
      bgColor: 'bg-pp-surface-2',
      borderColor: 'border-s-pp-border-strong',
    },
  }

  // Filters state
  const [statusFilter, setStatusFilter] = useState('')
  const [warehouseFilter, setWarehouseFilter] = useState('')
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])

  // Sort state
  const [sortField, setSortField] = useState<string>('createdAt')
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc')

  // Selection state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set())

  // Dropdown states
  const [showActionsMenu, setShowActionsMenu] = useState(false)

  // Paginated sales orders with server-side search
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
  } = usePaginatedData<SalesOrder>({
    endpoint: '/api/sales-orders',
    entityType: 'sales-order',
    storageKey: 'sales-orders-page-size',
  })

  // Fetch warehouses for filters
  useEffect(() => {
    async function fetchData() {
      try {
        const warehousesRes = await fetch('/api/warehouses?all=true')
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
    if (warehouseFilter) params.warehouseId = warehouseFilter
    if (sortField) params.sortBy = sortField
    if (sortOrder) params.sortOrder = sortOrder
    setAdditionalParams(params)
  }, [statusFilter, warehouseFilter, sortField, sortOrder, setAdditionalParams])

  useEffect(() => {
    applyFilters()
  }, [applyFilters])

  // Handle column sort
  function handleSort(field: string) {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')
    } else {
      setSortField(field)
      setSortOrder('desc')
    }
  }

  function handleRowClick(orderId: string) {
    router.push(tenantSlug ? `/c/${tenantSlug}/sales-orders/${orderId}` : `/sales-orders/${orderId}`)
  }

  function clearFilters() {
    setStatusFilter('')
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

  const hasFilters = statusFilter || warehouseFilter
  const hasSelection = selectedIds.size > 0

  if (loading && orders.length === 0) {
    return <PageLoading text={t('salesOrderList.loading')} />
  }

  return (
    <div className="h-full flex flex-col -m-5">
      {/* Breadcrumb */}
      <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border text-sm">
        <div className="flex items-center gap-2 text-pp-fg-muted">
          <Link href={tenantSlug ? `/c/${tenantSlug}/dashboard` : '/dashboard'} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-primary">
            <Home size={14} />
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
          <span className="text-pp-fg-muted">{t('salesOrderList.breadcrumbSelling')}</span>
          <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
          <span className="text-pp-fg font-medium">{t('salesOrderList.breadcrumbOrder')}</span>
        </div>
      </div>

      {/* Title Bar */}
      <div className="px-4 py-3 bg-pp-surface border-b border-pp-border">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold text-pp-fg">{t('salesOrderList.title')}</h1>
          <button
            onClick={() => router.push(tenantSlug ? `/c/${tenantSlug}/sales-orders/new` : '/sales-orders/new')}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            {t('salesOrderList.addOrder')}
          </button>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {hasSelection && (
        <div className="px-4 py-2 bg-pp-primary text-pp-primary-fg flex items-center justify-between">
          <div className="flex items-center gap-4">
            <span className="font-medium">{t('salesOrderList.itemsSelected', { count: selectedIds.size, countText: String(selectedIds.size) })}</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <button
                onClick={() => setShowActionsMenu(!showActionsMenu)}
                className="flex items-center gap-1.5 min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-surface hover:bg-pp-surface rounded text-sm transition-colors"
              >
                {t('salesOrderList.actions')}
                <ChevronDown size={14} />
              </button>
              {showActionsMenu && (
                <div className="absolute end-0 top-full mt-1 w-48 bg-pp-surface rounded shadow-pp-lg border border-pp-border py-1 z-50">
                  <button className="w-full min-h-[44px] xl:min-h-0 px-4 py-2 text-start text-sm text-pp-fg-soft hover:bg-pp-surface-2 flex items-center gap-2">
                    <Edit3 size={14} />
                    {t('salesOrderList.edit')}
                  </button>
                  <button className="w-full min-h-[44px] xl:min-h-0 px-4 py-2 text-start text-sm text-pp-fg-soft hover:bg-pp-surface-2 flex items-center gap-2">
                    <Printer size={14} />
                    {t('salesOrderList.print')}
                  </button>
                  <button className="w-full min-h-[44px] xl:min-h-0 px-4 py-2 text-start text-sm text-pp-fg-soft hover:bg-pp-surface-2 flex items-center gap-2">
                    <Download size={14} />
                    {t('salesOrderList.export')}
                  </button>
                  <hr className="my-1 border-pp-border" />
                  <button className="w-full min-h-[44px] xl:min-h-0 px-4 py-2 text-start text-sm text-pp-danger hover:bg-pp-danger-soft flex items-center gap-2">
                    <Trash2 size={14} />
                    {t('salesOrderList.delete')}
                  </button>
                </div>
              )}
            </div>
            <button
              onClick={clearSelection}
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1.5 hover:bg-pp-surface rounded transition-colors"
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}

      {/* Toolbar */}
      {!hasSelection && (
        <div className="px-4 py-2 bg-pp-surface border-b border-pp-border flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <button
              onClick={() => refresh()}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
            >
              <RefreshCw size={14} />
              {t('salesOrderList.refresh')}
            </button>
            <button
              onClick={openExport}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
            >
              <Download size={14} />
              {t('salesOrderList.export')}
            </button>
          </div>

          <div className="relative flex-1 max-w-md">
            <Search className="absolute start-3 top-1/2 transform -translate-y-1/2 text-pp-fg-muted" size={16} />
            <input
              type="text"
              placeholder={t('salesOrderList.searchPlaceholder')}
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
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('salesOrderList.allStatuses')}</option>
            {Object.entries(statusConfig).map(([status, config]) => (
              <option key={status} value={status}>{config.label}</option>
            ))}
          </select>
          <select
            value={warehouseFilter}
            onChange={(e) => setWarehouseFilter(e.target.value)}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('salesOrderList.allWarehouses')}</option>
            {warehouses.map((warehouse) => (
              <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
            ))}
          </select>
          {hasFilters && (
            <button onClick={clearFilters} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5">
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
              <div className="w-12 min-w-[44px] xl:min-w-0 px-0 xl:px-4 py-3 flex items-center justify-center">
                <input
                  type="checkbox"
                  checked={orders.length > 0 && selectedIds.size === orders.length}
                  onChange={toggleSelectAll}
                  className="w-4 h-4 box-content p-[15px] xl:p-0 shrink-0 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                />
              </div>
              <button
                onClick={() => handleSort('orderNo')}
                className="min-h-[44px] xl:min-h-0 flex-1 px-4 py-3 flex items-center gap-1 hover:bg-pp-surface-2 transition-colors text-start"
              >
                {t('salesOrderList.nameColumn')}
                <SortIcon field="orderNo" sortField={sortField} sortOrder={sortOrder} />
              </button>
              <button
                onClick={() => handleSort('status')}
                className="min-h-[44px] xl:min-h-0 w-44 px-4 py-3 flex items-center gap-1 hover:bg-pp-surface-2 transition-colors text-start"
              >
                {t('salesOrderList.statusColumn')}
                <SortIcon field="status" sortField={sortField} sortOrder={sortOrder} />
              </button>
              <div className="w-48 px-4 py-3 text-start">
                {t('salesOrderList.customerColumn')}
              </div>
              <button
                onClick={() => handleSort('total')}
                className="min-h-[44px] xl:min-h-0 w-32 px-4 py-3 flex items-center gap-1 justify-end hover:bg-pp-surface-2 transition-colors text-end"
              >
                {t('salesOrderList.grandTotalColumn')}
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
                <h3 className="text-lg font-medium text-pp-fg mb-1">{t('salesOrderList.emptyTitle')}</h3>
                <p className="text-sm text-pp-fg-muted mb-4">
                  {search || hasFilters ? t('salesOrderList.emptyMatch') : t('salesOrderList.emptyHint')}
                </p>
                {!search && !hasFilters && (
                  <button
                    onClick={() => router.push(tenantSlug ? `/c/${tenantSlug}/sales-orders/new` : '/sales-orders/new')}
                    className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover transition-colors"
                  >
                    <Plus size={18} />
                    {t('salesOrderList.createOrder')}
                  </button>
                )}
              </div>
            ) : (
              orders.map((order) => {
                const status = statusConfig[order.status] || {
                  label: order.status || t('salesOrderList.unknownStatus'),
                  color: 'text-pp-fg-soft',
                  bgColor: 'bg-pp-surface-2',
                  borderColor: 'border-s-pp-border-strong',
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
                    <div className="w-12 min-w-[44px] xl:min-w-0 px-0 xl:px-4 py-3 flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelect(order.id)}
                        className="w-4 h-4 box-content p-[15px] xl:p-0 shrink-0 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                      />
                    </div>
                    <div className="flex-1 px-4 py-3">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={(e) => toggleLike(order.id, e)}
                          className={`flex-shrink-0 inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 transition-colors ${
                            isLiked ? 'text-pp-danger' : 'text-pp-fg-muted hover:text-pp-danger'
                          }`}
                        >
                          <Heart size={14} fill={isLiked ? 'currentColor' : 'none'} />
                        </button>
                        <div>
                          <span className="text-sm font-medium text-pp-primary hover:underline">
                            <bdi dir="ltr">{order.orderNo}</bdi>
                          </span>
                          <div className="text-xs text-pp-fg-muted">
                            {formatting.formatDateTime(order.createdAt)}
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="w-44 px-4 py-3">
                      <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${status.color}`}>
                        <span className={`w-2 h-2 rounded-full ${
                          order.status === 'draft' ? 'bg-pp-danger' :
                          order.status === 'confirmed' ? 'bg-pp-primary' :
                          order.status === 'partially_fulfilled' ? 'bg-pp-warning' :
                          order.status === 'fulfilled' ? 'bg-pp-success' :
                          order.status === 'cancelled' ? 'bg-pp-border-strong' :
                          'bg-pp-border-strong'
                        }`} />
                        {status.label}
                      </span>
                    </div>
                    <div className="w-48 px-4 py-3">
                      <span className="text-sm text-pp-fg truncate block">
                        {order.customerName || t('salesOrderList.walkIn')}
                      </span>
                    </div>
                    <div className="w-32 px-4 py-3 text-end">
                      <span className="text-sm font-medium text-pp-fg">
                        {displayMoney(order.total, currency)}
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
                {t('salesOrderList.showing', {
                  from: ((pagination.page - 1) * pagination.pageSize) + 1,
                  to: Math.min(pagination.page * pagination.pageSize, pagination.total),
                  total: pagination.total,
                })}
              </div>
              <div className="flex items-center gap-4">
                <select
                  value={pagination.pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="min-h-[44px] xl:min-h-0 px-2 py-1 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
                >
                  <option value="20">20</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                </select>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setPage(pagination.page - 1)}
                    disabled={pagination.page <= 1}
                    className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 px-3 py-1 text-sm border border-pp-border rounded hover:bg-pp-surface-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span className="rtl:-scale-x-100">←</span>
                  </button>
                  {Array.from({ length: Math.min(pagination.totalPages, 5) }, (_, i) => {
                    const pageNum = i + 1
                    return (
                      <button
                        key={pageNum}
                        onClick={() => setPage(pageNum)}
                        className={`inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 px-3 py-1 text-sm rounded transition-colors ${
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
                    className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 px-3 py-1 text-sm border border-pp-border rounded hover:bg-pp-surface-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span className="rtl:-scale-x-100">→</span>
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
        entity="sales-orders"
        currentFilters={{ search, status: statusFilter }}
      />
    </div>
  )
}

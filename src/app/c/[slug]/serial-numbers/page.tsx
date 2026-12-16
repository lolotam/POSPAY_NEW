'use client'

import { Fragment, useState, useCallback, useEffect } from 'react'
import { useParams } from 'next/navigation'
import {
  Search,
  ChevronDown,
  ChevronRight,
  Hash,
  ArrowRight,
  RefreshCw,
  Loader2,
  Package,
} from 'lucide-react'
import { useRealtimeData, useDebouncedValue } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface SerialResult {
  id: string
  serialNumber: string
  status: string
  itemId: string
  itemName: string
  itemSku: string | null
  warehouseId: string | null
  warehouseName: string | null
  warrantyStartDate: string | null
  warrantyEndDate: string | null
  createdAt: string
  updatedAt: string
}

interface Movement {
  id: string
  fromStatus: string | null
  toStatus: string
  fromWarehouseId: string | null
  fromWarehouseName: string | null
  toWarehouseId: string | null
  toWarehouseName: string | null
  referenceType: string | null
  referenceId: string | null
  changedBy: string | null
  changedByName: string | null
  notes: string | null
  createdAt: string
}

interface PaginationData {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

// ---------------------------------------------------------------------------
// Status badge constants
// ---------------------------------------------------------------------------

const STATUS_VALUES = [
  'available',
  'reserved',
  'sold',
  'returned',
  'defective',
  'scrapped',
  'lost',
] as const

const statusStyles: Record<string, string> = {
  available:
    'bg-pp-success-soft text-pp-success',
  reserved:
    'bg-pp-info-soft text-pp-info',
  sold: 'bg-pp-info-soft text-pp-primary',
  returned:
    'bg-pp-accent-soft text-pp-accent',
  defective:
    'bg-pp-danger-soft text-pp-danger',
  scrapped:
    'bg-pp-surface-2 text-pp-fg-soft',
  lost: 'bg-pp-warning-soft text-pp-warning',
}

function getStatusBadge(status: string, label: string) {
  return (
    <span
      className={`px-2 py-0.5 text-xs font-medium rounded-full capitalize ${
        statusStyles[status] || 'bg-pp-surface-2 text-pp-fg-soft'
      }`}
    >
      {label}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function SerialNumbersPage() {
  const { slug } = useParams()
  const t = useTranslations('inventory')
  const formatting = useFormatting()

  /** Known status codes get a translated caption; an unknown code keeps its raw value. */
  function statusLabel(status: string): string {
    const known: Record<string, string> = {
      available: t('common.available'),
      reserved: t('common.reserved'),
      sold: t('serialNumbers.statusSold'),
      returned: t('serialNumbers.statusReturned'),
      defective: t('serialNumbers.statusDefective'),
      scrapped: t('serialNumbers.statusScrapped'),
      lost: t('serialNumbers.statusLost'),
    }
    return known[status] ?? status
  }

  /** The reference type is data; its caption is translated, unknown types keep the raw value. */
  function referenceTypeLabel(referenceType: string): string {
    const known: Record<string, string> = {
      purchase: t('serialNumbers.referenceTypes.purchase'),
      purchase_order_receive: t('serialNumbers.referenceTypes.purchase_order_receive'),
      sale: t('serialNumbers.referenceTypes.sale'),
      sale_return: t('serialNumbers.referenceTypes.sale_return'),
      work_order: t('serialNumbers.referenceTypes.work_order'),
      stock_transfer: t('serialNumbers.referenceTypes.stock_transfer'),
      manual_adjustment: t('serialNumbers.referenceTypes.manual_adjustment'),
      initial: t('serialNumbers.referenceTypes.initial'),
    }
    return known[referenceType] ?? referenceType
  }
  void slug // silence unused param warning

  // Search & filter state
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const statusOptions = [
    { value: '', label: t('serialNumbers.allStatuses') },
    ...STATUS_VALUES.map(value => ({ value, label: statusLabel(value) })),
  ]
  const debouncedSearch = useDebouncedValue(search, 300)

  // Data state
  const [results, setResults] = useState<SerialResult[]>([])
  const [pagination, setPagination] = useState<PaginationData>({
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 0,
  })
  const [loading, setLoading] = useState(false)
  const [hasSearched, setHasSearched] = useState(false)

  // Expanded row state
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [movements, setMovements] = useState<Record<string, Movement[]>>({})
  const [movementsLoading, setMovementsLoading] = useState<string | null>(null)

  // Page size persistence
  const [pageSize, setPageSize] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('serial-numbers-page-size')
      const parsed = parseInt(saved || '', 10)
      return !isNaN(parsed) && parsed > 0 ? parsed : 25
    }
    return 25
  })

  // Fetch data
  const fetchData = useCallback(async () => {
    if (!debouncedSearch.trim()) {
      setResults([])
      setPagination({ page: 1, pageSize, total: 0, totalPages: 0 })
      setHasSearched(false)
      return
    }

    setLoading(true)
    setHasSearched(true)
    try {
      const params = new URLSearchParams({
        search: debouncedSearch.trim(),
        page: String(pagination.page),
        pageSize: String(pageSize),
      })
      if (statusFilter) {
        params.set('status', statusFilter)
      }

      const res = await fetch(`/api/serial-numbers/search?${params}`)
      if (!res.ok) {
        throw new Error('Failed to search serial numbers')
      }
      const json = await res.json()
      setResults(json.data || [])
      setPagination(json.pagination || { page: 1, pageSize, total: 0, totalPages: 0 })
    } catch {
      setResults([])
      setPagination({ page: 1, pageSize, total: 0, totalPages: 0 })
    } finally {
      setLoading(false)
    }
  }, [debouncedSearch, pagination.page, pageSize, statusFilter])

  // Real-time subscription
  useRealtimeData(fetchData, {
    entityType: 'serial-number',
    refreshOnMount: false,
  })

  // Trigger fetch when debounced search, status filter, page, or pageSize change
  useEffect(() => {
    fetchData()
  }, [fetchData])

  // Reset page to 1 when search or status changes
  useEffect(() => {
    setPagination((prev) => ({ ...prev, page: 1 }))
  }, [debouncedSearch, statusFilter])

  // Page change handlers
  function handlePageChange(page: number) {
    setPagination((prev) => ({ ...prev, page }))
  }

  function handlePageSizeChange(newSize: number) {
    setPageSize(newSize)
    localStorage.setItem('serial-numbers-page-size', String(newSize))
    setPagination((prev) => ({ ...prev, page: 1, pageSize: newSize }))
  }

  // Expand / collapse row
  function toggleRow(serialId: string) {
    if (expandedId === serialId) {
      setExpandedId(null)
    } else {
      setExpandedId(serialId)
      loadMovements(serialId)
    }
  }

  // Fetch movement history on demand
  async function loadMovements(serialId: string) {
    if (movements[serialId]) return
    setMovementsLoading(serialId)
    try {
      const res = await fetch(
        `/api/serial-numbers/${serialId}/movements?pageSize=10`
      )
      if (!res.ok) throw new Error('Failed to load movements')
      const data = await res.json()
      setMovements((prev) => ({
        ...prev,
        [serialId]: data.data || [],
      }))
    } catch {
      setMovements((prev) => ({
        ...prev,
        [serialId]: [],
      }))
    } finally {
      setMovementsLoading(null)
    }
  }

  return (
    <div className="p-4 md:p-6 space-y-4">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-pp-info-soft rounded">
            <Hash className="h-5 w-5 text-pp-primary" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-pp-fg">
              {t('serialNumbers.title')}
            </h1>
            <p className="text-sm text-pp-fg-muted">
              {t('serialNumbers.subtitle')}
            </p>
          </div>
        </div>
        {hasSearched && (
          <Button
            type="button"
            variant="ghost"
            onClick={fetchData}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm text-pp-fg-soft hover:bg-pp-surface-2 dark:hover:bg-pp-surface-2 hover:text-pp-fg dark:hover:text-pp-fg"
          >
            <RefreshCw size={14} />
            {t('common.refresh')}
          </Button>
        )}
      </div>

      {/* Search & Filter Bar */}
      <div className="flex flex-col sm:flex-row gap-3">
        {/* Search Input */}
        <div className="relative flex-1">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={16} />
          <Input
            type="text"
            placeholder={t('serialNumbers.searchPlaceholder')}
            aria-label={t('serialNumbers.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-auto min-h-[44px] xl:min-h-0 w-full ps-10 pe-4 py-2 text-[16px] sm:text-[16px] md:text-sm border-pp-border bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface"
          />
        </div>

        {/* Status Filter */}
        <Select items={statusOptions} value={statusFilter} onValueChange={value => setStatusFilter(value ?? '')}>
          <SelectTrigger
            aria-label={t('common.status')}
            className="min-h-[44px] xl:min-h-0 w-full sm:w-44 px-3 py-2 text-sm text-start border border-pp-border rounded focus:outline-none focus:ring-2 focus:ring-pp-ring bg-pp-surface text-pp-fg"
          >
            <SelectValue placeholder={t('serialNumbers.allStatuses')} />
          </SelectTrigger>
          <SelectContent className="z-50 max-h-[var(--available-height)] min-w-[var(--anchor-width)] overflow-auto rounded border border-pp-border bg-pp-surface shadow-pp-lg">
            {statusOptions.map(({ value, label }) => (
              <SelectItem key={value} value={value} className="flex min-h-[44px] xl:min-h-0 cursor-pointer items-center px-3 py-2 data-highlighted:bg-pp-surface-2">{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Results */}
      {!hasSearched && !loading ? (
        /* Empty state before search */
        <div className="bg-pp-surface rounded border border-pp-border py-16 flex flex-col items-center justify-center text-center">
          <div className="p-3 bg-pp-surface-2 rounded-full mb-4">
            <Package className="h-8 w-8 text-pp-fg-muted" />
          </div>
          <h3 className="text-sm font-medium text-pp-fg mb-1">
            {t('serialNumbers.searchEmptyTitle')}
          </h3>
          <p className="text-sm text-pp-fg-muted max-w-sm">
            {t('serialNumbers.searchEmptyText')}
          </p>
        </div>
      ) : (
        /* Results table */
        <div className="bg-pp-surface rounded border border-pp-border overflow-hidden">
          <div className="overflow-x-auto list-container-xl">
            <table className="w-full text-xs md:text-sm">
              <thead className="table-sticky-header bg-pp-surface-2">
                <tr>
                  <th className="w-8 px-3 py-3" />
                  <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                    {t('serialNumbers.columnSerialNumber')}
                  </th>
                  <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                    {t('common.item')}
                  </th>
                  <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                    {t('common.warehouse')}
                  </th>
                  <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                    {t('common.status')}
                  </th>
                  <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                    {t('serialNumbers.columnWarrantyExpiry')}
                  </th>
                  <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                    {t('serialNumbers.columnCreated')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {loading && results.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center">
                      <div className="flex flex-col items-center gap-2">
                        <Loader2 className="h-6 w-6 animate-spin text-pp-primary" />
                        <span className="text-sm text-pp-fg-muted">
                          {t('serialNumbers.searching')}
                        </span>
                      </div>
                    </td>
                  </tr>
                ) : results.length === 0 && hasSearched ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-12 text-center text-xs md:text-sm text-pp-fg-muted"
                    >
                      {t('serialNumbers.noFoundMatching', { search: debouncedSearch })}
                      {statusFilter && t('serialNumbers.withStatus', { status: statusLabel(statusFilter).toLowerCase() })}
                    </td>
                  </tr>
                ) : (
                  results.map((serial) => (
                    <Fragment key={serial.id}>
                      {/* Main row */}
                      <tr
                        onClick={() => toggleRow(serial.id)}
                        className="hover:bg-pp-surface-2 cursor-pointer transition-colors"
                      >
                        <td className="px-3 py-3 text-pp-fg-muted">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={t('serialNumbersPage.movementForSerial', { serial: serial.serialNumber })}
                            aria-expanded={expandedId === serial.id}
                            onClick={(event) => {
                              event.stopPropagation()
                              toggleRow(serial.id)
                            }}
                            className="size-[44px] xl:size-8"
                          >
                            {expandedId === serial.id
                              ? <ChevronDown size={16} aria-hidden="true" />
                              : <ChevronRight size={16} className="rtl:-scale-x-100" aria-hidden="true" />}
                          </Button>
                        </td>
                        <td className="px-4 py-3">
                          <span className="text-sm font-mono font-medium text-pp-fg">
                            <bdi dir="ltr">{serial.serialNumber}</bdi>
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="text-sm font-medium text-pp-fg">
                            {serial.itemName || '-'}
                          </div>
                          {serial.itemSku && (
                            <div className="text-xs text-pp-fg-muted">
                              {t('common.skuLabel')} <bdi dir="ltr">{serial.itemSku}</bdi>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs md:text-sm text-pp-fg-soft">
                          {serial.warehouseName || '-'}
                        </td>
                        <td className="px-4 py-3">
                          {getStatusBadge(serial.status, statusLabel(serial.status))}
                        </td>
                        <td className="px-4 py-3 text-xs md:text-sm text-pp-fg-soft">
                          {formatting.formatCivilDate(serial.warrantyEndDate)}
                        </td>
                        <td className="px-4 py-3 text-xs md:text-sm text-pp-fg-soft">
                          {formatting.formatCivilDate(serial.createdAt)}
                        </td>
                      </tr>

                      {/* Expanded movement history */}
                      {expandedId === serial.id && (
                        <tr key={`${serial.id}-movements`}>
                          <td
                            colSpan={7}
                            className="bg-pp-surface-2 px-4 py-0 whitespace-normal"
                          >
                            <div className="py-3 ps-8 sticky start-0 max-w-[calc(100dvw-3rem)] md:max-w-none">
                              <h4 className="text-xs font-semibold text-pp-fg-muted uppercase tracking-wider mb-3">
                                {t('serialNumbers.movementHistory')}
                              </h4>

                              {movementsLoading === serial.id ? (
                                <div className="flex items-center gap-2 py-3">
                                  <Loader2 className="h-4 w-4 animate-spin text-pp-primary" />
                                  <span className="text-sm text-pp-fg-muted">
                                    {t('serialNumbers.loadingMovements')}
                                  </span>
                                </div>
                              ) : (movements[serial.id] || []).length === 0 ? (
                                <p className="text-sm text-pp-fg-muted py-2">
                                  {t('serialNumbers.noMovementHistory')}
                                </p>
                              ) : (
                                <div className="space-y-2">
                                  {(movements[serial.id] || []).map(
                                    (movement) => (
                                      <div
                                        key={movement.id}
                                        className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 text-sm bg-pp-surface rounded border border-pp-border px-3 py-2"
                                      >
                                        {/* Timestamp */}
                                        <span className="text-xs text-pp-fg-muted whitespace-nowrap min-w-[140px]">
                                          {formatting.formatInstant(movement.createdAt)}
                                        </span>

                                        {/* Status transition */}
                                        <div className="flex items-center gap-1.5 flex-shrink-0">
                                          {movement.fromStatus ? (
                                            <>
                                              {getStatusBadge(movement.fromStatus, statusLabel(movement.fromStatus))}
                                              <ArrowRight
                                                size={12}
                                                className="text-pp-fg-muted rtl:-scale-x-100"
                                              />
                                            </>
                                          ) : null}
                                          {getStatusBadge(movement.toStatus, statusLabel(movement.toStatus))}
                                        </div>

                                        {/* Warehouse transition */}
                                        {(movement.fromWarehouseName ||
                                          movement.toWarehouseName) && (
                                          <span className="text-xs text-pp-fg-muted">
                                            {movement.fromWarehouseName && movement.toWarehouseName
                                              ? `${movement.fromWarehouseName} \u2192 ${movement.toWarehouseName}`
                                              : movement.toWarehouseName
                                                ? `\u2192 ${movement.toWarehouseName}`
                                                : `${movement.fromWarehouseName} \u2192`}
                                          </span>
                                        )}

                                        {/* Reference */}
                                        {movement.referenceType && (
                                          <span className="text-xs px-1.5 py-0.5 bg-pp-surface-2 text-pp-fg-soft rounded">
                                            {referenceTypeLabel(movement.referenceType)}
                                          </span>
                                        )}

                                        {/* Notes */}
                                        {movement.notes && (
                                          <span
                                            className="text-xs text-pp-fg-muted truncate max-w-[200px]"
                                            title={movement.notes}
                                          >
                                            {movement.notes}
                                          </span>
                                        )}

                                        {/* Changed by - pushed to end */}
                                        {movement.changedByName && (
                                          <span className="text-xs text-pp-fg-muted sm:ms-auto">
                                            {t('serialNumbers.byUser', { name: movement.changedByName })}
                                          </span>
                                        )}
                                      </div>
                                    )
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {pagination.total > 0 && (
            <Pagination
              page={pagination.page}
              pageSize={pagination.pageSize}
              total={pagination.total}
              totalPages={pagination.totalPages}
              onPageChange={handlePageChange}
              onPageSizeChange={handlePageSizeChange}
              className="border-t border-pp-border px-4"
            />
          )}
        </div>
      )}
    </div>
  )
}

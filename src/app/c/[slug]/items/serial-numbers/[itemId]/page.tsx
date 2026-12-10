'use client'

import { useState, useEffect, useCallback, use } from 'react'
import { useRouter } from 'next/navigation'
import {
  ArrowLeft,
  Plus,
  Hash,
  Shield,
  Calendar,
  Pencil,
  RefreshCw,
  Search,
  Package,
  AlertTriangle,
  CheckCircle,
  XCircle,
  Clock,
  RotateCcw,
  Trash2,
  MapPin,
} from 'lucide-react'
import { usePaginatedData, useRealtimeData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { useTranslations } from 'next-intl'

// ============================================
// TYPES
// ============================================

interface SerialNumber {
  id: string
  serialNumber: string
  status: string
  warehouseId: string | null
  warehouseName: string | null
  warrantyStartDate: string | null
  warrantyEndDate: string | null
  warrantyNotes: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
}

interface Warehouse {
  id: string
  name: string
}

interface ItemInfo {
  id: string
  name: string
  sku: string | null
  trackSerialNumbers: boolean
}

// ============================================
// STATUS HELPERS
// ============================================

const STATUS_OPTIONS = [
  'available',
  'reserved',
  'sold',
  'returned',
  'defective',
  'scrapped',
  'lost',
] as const

function getStatusBadge(status: string, label: string) {
  const styles: Record<string, string> = {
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
  return (
    <span
      className={`px-2 py-0.5 text-xs font-medium rounded-full ${styles[status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}
    >
      {label}
    </span>
  )
}

function getStatusIcon(status: string) {
  const iconProps = { size: 16, className: 'flex-shrink-0' }
  switch (status) {
    case 'available':
      return <CheckCircle {...iconProps} className="text-pp-success" />
    case 'reserved':
      return <Clock {...iconProps} className="text-pp-info" />
    case 'sold':
      return <Package {...iconProps} className="text-pp-primary" />
    case 'returned':
      return <RotateCcw {...iconProps} className="text-pp-accent" />
    case 'defective':
      return <AlertTriangle {...iconProps} className="text-pp-danger" />
    case 'scrapped':
      return <Trash2 {...iconProps} className="text-pp-fg-muted" />
    case 'lost':
      return <XCircle {...iconProps} className="text-pp-warning" />
    default:
      return <Hash {...iconProps} className="text-pp-fg-muted" />
  }
}

function getStatusCardStyle(status: string) {
  const styles: Record<string, string> = {
    available:
      'bg-pp-success-soft border-pp-success',
    reserved:
      'bg-pp-info-soft border-pp-info',
    sold: 'bg-pp-info-soft border-pp-primary',
    returned:
      'bg-pp-accent-soft border-pp-accent',
    defective:
      'bg-pp-danger-soft border-pp-danger',
    scrapped:
      'bg-pp-surface-2 border-pp-border',
    lost: 'bg-pp-warning-soft border-pp-warning',
  }
  return styles[status] || 'bg-pp-surface-2 border-pp-border'
}

function getStatusCountColor(status: string) {
  const colors: Record<string, string> = {
    available: 'text-pp-success',
    reserved: 'text-pp-info',
    sold: 'text-pp-primary',
    returned: 'text-pp-accent',
    defective: 'text-pp-danger',
    scrapped: 'text-pp-fg-soft',
    lost: 'text-pp-warning',
  }
  return colors[status] || 'text-pp-fg-soft'
}

// ============================================
// MAIN PAGE COMPONENT
// ============================================

export default function ItemSerialNumbersPage({
  params,
}: {
  params: Promise<{ slug: string; itemId: string }>
}) {
  const { slug, itemId } = use(params)
  const t = useTranslations('inventory')
  const tCommon = useTranslations('common')
  void slug // Used by layout for tenant validation
  const router = useRouter()

  // Item info
  const [item, setItem] = useState<ItemInfo | null>(null)
  const [itemLoading, setItemLoading] = useState(true)

  // Warehouses for filter + modals
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])

  // Filters
  const [statusFilter, setStatusFilter] = useState('')
  const [warehouseFilter, setWarehouseFilter] = useState('')

  // Status counts
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({})
  const [totalCount, setTotalCount] = useState(0)

  // Add modal state
  const [showAddModal, setShowAddModal] = useState(false)
  const [bulkInput, setBulkInput] = useState('')
  const [addWarehouseId, setAddWarehouseId] = useState('')
  const [warrantyStart, setWarrantyStart] = useState('')
  const [warrantyEnd, setWarrantyEnd] = useState('')
  const [addNotes, setAddNotes] = useState('')
  const [adding, setAdding] = useState(false)

  // Edit modal state
  const [editSerial, setEditSerial] = useState<SerialNumber | null>(null)
  const [editStatus, setEditStatus] = useState('')
  const [editWarehouseId, setEditWarehouseId] = useState('')
  const [editWarrantyStart, setEditWarrantyStart] = useState('')
  const [editWarrantyEnd, setEditWarrantyEnd] = useState('')
  const [editWarrantyNotes, setEditWarrantyNotes] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [saving, setSaving] = useState(false)

  // Paginated data
  const {
    data: serials,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<SerialNumber>({
    endpoint: `/api/items/${itemId}/serial-numbers`,
    entityType: 'serial-number',
    storageKey: 'item-serials-page-size',
    additionalParams: {
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(warehouseFilter ? { warehouseId: warehouseFilter } : {}),
    },
  })

  // Fetch item details
  useEffect(() => {
    setItemLoading(true)
    fetch(`/api/items/${itemId}`)
      .then((r) => r.json())
      .then((d) => setItem(d))
      .catch(() => toast.error(t('serialNumbers.loadItemFailed')))
      .finally(() => setItemLoading(false))
  }, [itemId, t])

  // Fetch warehouses
  useEffect(() => {
    fetch('/api/warehouses?all=true')
      .then((r) => r.json())
      .then((data) => {
        const list = Array.isArray(data) ? data : data.data || []
        setWarehouses(list)
      })
      .catch(() => {
        /* warehouses not critical */
      })
  }, [])

  // Fetch status counts
  const fetchStatusCounts = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/items/${itemId}/serial-numbers?all=true`
      )
      if (!res.ok) return
      const data = await res.json()
      const arr = Array.isArray(data) ? data : data.data || []
      const counts: Record<string, number> = {}
      let total = 0
      arr.forEach((s: { status: string }) => {
        counts[s.status] = (counts[s.status] || 0) + 1
        total++
      })
      setStatusCounts(counts)
      setTotalCount(total)
    } catch {
      /* non-critical */
    }
  }, [itemId])

  useEffect(() => {
    fetchStatusCounts()
  }, [fetchStatusCounts])

  // Realtime updates for status counts
  useRealtimeData(fetchStatusCounts, {
    entityType: 'serial-number',
    refreshOnMount: false,
  })

  // ============================================
  // STATUS CAPTIONS
  // ============================================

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

  // ============================================
  // ADD SERIAL NUMBERS
  // ============================================

  function openAddModal() {
    setBulkInput('')
    setAddWarehouseId('')
    setWarrantyStart('')
    setWarrantyEnd('')
    setAddNotes('')
    setShowAddModal(true)
  }

  async function handleBulkAdd() {
    if (!bulkInput.trim()) return
    setAdding(true)
    try {
      const res = await fetch(`/api/items/${itemId}/serial-numbers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serialNumbers: bulkInput,
          warehouseId: addWarehouseId || undefined,
          warrantyStartDate: warrantyStart || undefined,
          warrantyEndDate: warrantyEnd || undefined,
          notes: addNotes || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || t('serialNumbers.addFailed'))
        return
      }
      toast.success(t('serialNumbers.addedToast', { count: data.count, countText: String(data.count) }))
      setShowAddModal(false)
      refresh()
      fetchStatusCounts()
    } catch {
      toast.error(t('serialNumbers.addFailed'))
    } finally {
      setAdding(false)
    }
  }

  // ============================================
  // EDIT SERIAL NUMBER
  // ============================================

  function openEditModal(serial: SerialNumber) {
    setEditSerial(serial)
    setEditStatus(serial.status)
    setEditWarehouseId(serial.warehouseId || '')
    setEditWarrantyStart(serial.warrantyStartDate || '')
    setEditWarrantyEnd(serial.warrantyEndDate || '')
    setEditWarrantyNotes(serial.warrantyNotes || '')
    setEditNotes(serial.notes || '')
  }

  async function handleSaveEdit() {
    if (!editSerial) return
    setSaving(true)
    try {
      const res = await fetch(`/api/serial-numbers/${editSerial.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: editStatus || undefined,
          warehouseId: editWarehouseId || null,
          warrantyStartDate: editWarrantyStart || null,
          warrantyEndDate: editWarrantyEnd || null,
          warrantyNotes: editWarrantyNotes || null,
          notes: editNotes || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || t('serialNumbers.updateFailed'))
        return
      }
      toast.success(t('serialNumbers.updatedToast'))
      setEditSerial(null)
      refresh()
      fetchStatusCounts()
    } catch {
      toast.error(t('serialNumbers.updateFailed'))
    } finally {
      setSaving(false)
    }
  }

  // ============================================
  // HELPERS
  // ============================================

  function formatDate(dateStr: string | null) {
    if (!dateStr) return '-'
    try {
      return new Date(dateStr).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    } catch {
      return dateStr
    }
  }

  function isWarrantyExpired(endDate: string | null) {
    if (!endDate) return false
    return new Date(endDate) < new Date()
  }

  function isWarrantyExpiringSoon(endDate: string | null) {
    if (!endDate) return false
    const end = new Date(endDate)
    const now = new Date()
    const thirtyDays = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
    return end >= now && end <= thirtyDays
  }

  // ============================================
  // LOADING STATE
  // ============================================

  if (itemLoading) {
    return <PageLoading text={t('serialNumbers.loadingItemDetails')} />
  }

  // ============================================
  // RENDER
  // ============================================

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => router.back()}
            className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 mt-0.5 p-1.5 text-pp-fg-muted hover:text-pp-fg-soft hover:bg-pp-surface-2 dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg-soft"
            aria-label={t('serialNumbers.goBack')}
          >
            <ArrowLeft size={20} className="rtl:-scale-x-100" />
          </Button>
          <div>
            <h1 className="text-xl font-bold text-pp-fg">
              {t('serialNumbers.title')}
            </h1>
            {item && (
              <p className="text-sm text-pp-fg-muted mt-0.5">
                {item.name}
                {item.sku && (
                  <span className="ms-2 text-pp-fg-muted">
                    {t('common.skuLabel')} <bdi dir="ltr">{item.sku}</bdi>
                  </span>
                )}
              </p>
            )}
          </div>
        </div>

        <Button
          type="button"
          onClick={openAddModal}
          className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium hover:bg-pp-primary-hover active:bg-pp-primary-hover self-start sm:self-auto"
        >
          <Plus size={16} />
          {t('serialNumbers.addSerialNumbers')}
        </Button>
      </div>

      {/* Status Summary Cards */}
      {totalCount > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {STATUS_OPTIONS.map((status) => {
            const count = statusCounts[status] || 0
            return (
              <button
                key={status}
                type="button"
                onClick={() => {
                  if (statusFilter === status) {
                    setStatusFilter('')
                  } else {
                    setStatusFilter(status)
                  }
                  setPage(1)
                }}
                className={`min-h-[44px] p-3 rounded border transition-all text-start ${getStatusCardStyle(status)} ${
                  statusFilter === status
                    ? 'ring-2 ring-pp-ring ring-offset-1'
                    : 'hover:shadow-pp-sm'
                }`}
              >
                <div className="flex items-center gap-1.5 mb-1">
                  {getStatusIcon(status)}
                  <span className="text-xs font-medium text-pp-fg-soft capitalize">
                    {statusLabel(status)}
                  </span>
                </div>
                <div
                  className={`text-lg font-bold ${getStatusCountColor(status)}`}
                >
                  {count}
                </div>
              </button>
            )
          })}
        </div>
      )}

      {/* Filters Bar */}
      <div className="flex flex-col sm:flex-row gap-3">
        {/* Search */}
        <div className="relative flex-1">
          <Search
            size={16}
            className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none"
          />
          <Input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('serialNumbers.searchPlaceholder')}
            className="h-auto min-h-[44px] xl:min-h-0 w-full ps-9 pe-3 py-2 text-[16px] sm:text-[16px] md:text-sm border-pp-border rounded-md bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface"
          />
        </div>

        {/* Status filter */}
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value)
            setPage(1)
          }}
          className="min-h-[44px] xl:min-h-0 px-3 py-2 text-sm border border-pp-border rounded-md bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-primary"
        >
          <option value="">{t('serialNumbers.allStatuses')}</option>
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {statusLabel(s)}
            </option>
          ))}
        </select>

        {/* Warehouse filter */}
        <select
          value={warehouseFilter}
          onChange={(e) => {
            setWarehouseFilter(e.target.value)
            setPage(1)
          }}
          className="min-h-[44px] xl:min-h-0 px-3 py-2 text-sm border border-pp-border rounded-md bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-primary"
        >
          <option value="">{t('common.allWarehouses')}</option>
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>

        {/* Refresh button */}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => {
            refresh()
            fetchStatusCounts()
          }}
          className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-2 text-pp-fg-muted hover:text-pp-fg-soft hover:bg-pp-surface-2 dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg-soft"
          aria-label={t('common.refresh')}
        >
          <RefreshCw size={18} />
        </Button>
      </div>

      {/* Active filters indicator */}
      {(statusFilter || warehouseFilter) && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-pp-fg-muted">
            {t('serialNumbers.filteredBy')}
          </span>
          {statusFilter && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-pp-info-soft text-pp-primary text-xs font-medium">
              {t('serialNumbers.filterStatus', { status: statusLabel(statusFilter).toLowerCase() })}
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('')
                  setPage(1)
                }}
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] -my-2 -me-2 xl:min-h-0 xl:min-w-0 xl:my-0 xl:me-0 xl:ms-0.5 hover:text-pp-info"
                aria-label={t('serialNumbers.clearStatusFilter')}
              >
                <XCircle size={12} />
              </button>
            </span>
          )}
          {warehouseFilter && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-pp-info-soft text-pp-primary text-xs font-medium">
              {t('serialNumbers.filterWarehouse', { warehouse: warehouses.find((w) => w.id === warehouseFilter)?.name || '...' })}
              <button
                type="button"
                onClick={() => {
                  setWarehouseFilter('')
                  setPage(1)
                }}
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] -my-2 -me-2 xl:min-h-0 xl:min-w-0 xl:my-0 xl:me-0 xl:ms-0.5 hover:text-pp-info"
                aria-label={t('serialNumbers.clearWarehouseFilter')}
              >
                <XCircle size={12} />
              </button>
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setStatusFilter('')
              setWarehouseFilter('')
              setPage(1)
            }}
            className="min-h-[44px] xl:min-h-0 px-1 text-xs text-pp-fg-muted hover:text-pp-fg-soft underline"
          >
            {t('serialNumbers.clearAll')}
          </button>
        </div>
      )}

      {/* Serial Numbers Table */}
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <div>
        <table className="w-full text-xs md:text-sm">
          <caption className="sr-only">
            {t('serialNumbers.tableCaption', { item: item?.name || t('serialNumbers.captionFallback') })}
          </caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th
                scope="col"
                className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft"
              >
                {t('serialNumbers.columnSerialNumber')}
              </th>
              <th
                scope="col"
                className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft"
              >
                {t('common.status')}
              </th>
              <th
                scope="col"
                className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft"
              >
                {t('common.warehouse')}
              </th>
              <th
                scope="col"
                className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft"
              >
                {t('serialNumbers.columnWarrantyExpiry')}
              </th>
              <th
                scope="col"
                className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft"
              >
                {t('common.notes')}
              </th>
              <th
                scope="col"
                className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft"
              >
                {t('serialNumbers.columnCreated')}
              </th>
              <th
                scope="col"
                className="px-4 py-3 text-end text-xs md:text-sm font-medium text-pp-fg-soft"
              >
                {t('serialNumbers.columnActions')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {loading && serials.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-4 py-12 text-center text-pp-fg-muted"
                >
                  <RefreshCw
                    size={24}
                    className="animate-spin mx-auto mb-2 text-pp-primary"
                  />
                  {t('serialNumbers.loadingSerials')}
                </td>
              </tr>
            ) : serials.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-4 py-12 text-center text-pp-fg-muted"
                >
                  <Hash
                    size={32}
                    className="mx-auto mb-2 text-pp-fg-muted"
                  />
                  {search || statusFilter || warehouseFilter
                    ? t('serialNumbers.noMatchFilters')
                    : t('serialNumbers.emptyNone')}
                </td>
              </tr>
            ) : (
              serials.map((serial) => (
                <tr
                  key={serial.id}
                  className="hover:bg-pp-surface-2 transition-colors"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Hash
                        size={14}
                        className="text-pp-fg-muted flex-shrink-0"
                      />
                      <span className="font-mono text-sm font-medium text-pp-fg">
                        <bdi dir="ltr">{serial.serialNumber}</bdi>
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {getStatusBadge(serial.status, statusLabel(serial.status).toLowerCase())}
                  </td>
                  <td className="px-4 py-3">
                    {serial.warehouseName ? (
                      <div className="flex items-center gap-1.5 text-sm text-pp-fg-soft">
                        <MapPin size={14} className="flex-shrink-0" />
                        {serial.warehouseName}
                      </div>
                    ) : (
                      <span className="text-pp-fg-muted">
                        -
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {serial.warrantyEndDate ? (
                      <div className="flex items-center gap-1.5 text-sm">
                        {isWarrantyExpired(serial.warrantyEndDate) ? (
                          <span className="text-pp-danger font-medium">
                            {t('serialNumbers.expiredOn', { date: formatDate(serial.warrantyEndDate) })}
                          </span>
                        ) : isWarrantyExpiringSoon(serial.warrantyEndDate) ? (
                          <span className="text-pp-warning font-medium">
                            {formatDate(serial.warrantyEndDate)}
                          </span>
                        ) : (
                          <span className="text-pp-fg-soft">
                            {formatDate(serial.warrantyEndDate)}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-pp-fg-muted">
                        -
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-sm text-pp-fg-soft truncate max-w-[200px] block">
                      {serial.notes || '-'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs md:text-sm text-pp-fg-muted whitespace-nowrap">
                    {formatDate(serial.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => openEditModal(serial)}
                      aria-label={t('serialNumbers.editSerial', { serial: serial.serialNumber })}
                      className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1.5 text-pp-primary hover:bg-pp-info-soft dark:hover:bg-pp-info-soft hover:text-pp-primary dark:hover:text-pp-primary"
                    >
                      <Pencil size={16} />
                    </Button>
                  </td>
                </tr>
              ))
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
          className="border-t border-pp-border px-4 pagination-sticky"
        />
      </div>

      {/* ============================================ */}
      {/* ADD SERIAL NUMBERS MODAL */}
      {/* ============================================ */}
      <Modal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        title={
          <span className="flex items-center gap-2">
            <Plus size={18} className="text-pp-primary" />
            {t('serialNumbers.addSerialNumbers')}
          </span>
        }
        size="lg"
      >
        <div className="space-y-4">
          {/* Bulk input */}
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('serialNumbers.serialNumbersLabel')} <span className="text-pp-danger">*</span>
            </label>
            <textarea
              value={bulkInput}
              onChange={(e) => setBulkInput(e.target.value)}
              placeholder={t('serialNumbers.bulkPlaceholder')}
              rows={6}
              className="w-full px-3 py-2 text-sm border border-pp-border rounded-md bg-pp-surface text-pp-fg placeholder-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-primary font-mono"
            />
            <p className="mt-1 text-xs text-pp-fg-muted">
              {t('serialNumbers.bulkHelp')}
            </p>
          </div>

          {/* Warehouse */}
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('common.warehouse')}
            </label>
            <select
              value={addWarehouseId}
              onChange={(e) => setAddWarehouseId(e.target.value)}
              className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border rounded-md bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-primary"
            >
              <option value="">{t('serialNumbers.noWarehouseOption')}</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          {/* Warranty dates */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                <Calendar size={14} className="inline me-1" />
                {t('serialNumbers.warrantyStart')}
              </label>
              <Input
                type="date"
                value={warrantyStart}
                onChange={(e) => setWarrantyStart(e.target.value)}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-[16px] sm:text-[16px] md:text-sm border-pp-border rounded-md bg-pp-surface text-pp-fg focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface placeholder:text-pp-fg-muted"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                <Shield size={14} className="inline me-1" />
                {t('serialNumbers.warrantyEnd')}
              </label>
              <Input
                type="date"
                value={warrantyEnd}
                onChange={(e) => setWarrantyEnd(e.target.value)}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-[16px] sm:text-[16px] md:text-sm border-pp-border rounded-md bg-pp-surface text-pp-fg focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface placeholder:text-pp-fg-muted"
              />
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('common.notes')}
            </label>
            <Input
              type="text"
              value={addNotes}
              onChange={(e) => setAddNotes(e.target.value)}
              placeholder={t('serialNumbers.notesPlaceholder')}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-[16px] sm:text-[16px] md:text-sm border-pp-border rounded-md bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface"
            />
          </div>
        </div>

        {/* Add modal footer */}
        <div className="flex flex-wrap justify-end gap-2 pt-4 mt-4 border-t border-pp-border">
          <Button
            type="button"
            variant="outline"
            onClick={() => setShowAddModal(false)}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg-soft bg-pp-surface-2 border-pp-border hover:bg-pp-surface-3 dark:bg-pp-surface-2 dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-3 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            {tCommon('cancel')}
          </Button>
          <Button
            type="button"
            onClick={() => { if (showAddModal) handleBulkAdd() }}
            disabled={adding || !bulkInput.trim() || !showAddModal}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            {adding && (
              <RefreshCw size={14} className="animate-spin" />
            )}
            {adding ? t('serialNumbers.adding') : t('serialNumbers.addSerialNumbers')}
          </Button>
        </div>
      </Modal>

      {/* ============================================ */}
      {/* EDIT SERIAL NUMBER MODAL */}
      {/* ============================================ */}
      <Modal
        isOpen={!!editSerial}
        onClose={() => setEditSerial(null)}
        title={
          <span className="flex items-center gap-2">
            <Hash size={18} className="text-pp-primary" />
            {t('serialNumbers.editSerialTitle')}
          </span>
        }
        size="lg"
      >
        {editSerial && (
          <>
            <div className="space-y-4">
              {/* Serial Number (read-only) */}
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('serialNumbers.columnSerialNumber')}
                </label>
                <div className="px-3 py-2 text-sm font-mono bg-pp-surface-2 border border-pp-border rounded-md text-pp-fg">
                  <bdi dir="ltr">{editSerial.serialNumber}</bdi>
                </div>
              </div>

              {/* Status */}
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('common.status')}
                </label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                  className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border rounded-md bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-primary"
                >
                  {STATUS_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {statusLabel(s)}
                    </option>
                  ))}
                </select>
              </div>

              {/* Warehouse */}
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('common.warehouse')}
                </label>
                <select
                  value={editWarehouseId}
                  onChange={(e) => setEditWarehouseId(e.target.value)}
                  className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border rounded-md bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-primary"
                >
                  <option value="">{t('serialNumbers.noWarehouseOption')}</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Warranty dates */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    <Calendar size={14} className="inline me-1" />
                    {t('serialNumbers.warrantyStart')}
                  </label>
                  <Input
                    type="date"
                    value={editWarrantyStart}
                    onChange={(e) =>
                      setEditWarrantyStart(e.target.value)
                    }
                    className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-[16px] sm:text-[16px] md:text-sm border-pp-border rounded-md bg-pp-surface text-pp-fg focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface placeholder:text-pp-fg-muted"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    <Shield size={14} className="inline me-1" />
                    {t('serialNumbers.warrantyEnd')}
                  </label>
                  <Input
                    type="date"
                    value={editWarrantyEnd}
                    onChange={(e) =>
                      setEditWarrantyEnd(e.target.value)
                    }
                    className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-[16px] sm:text-[16px] md:text-sm border-pp-border rounded-md bg-pp-surface text-pp-fg focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface placeholder:text-pp-fg-muted"
                  />
                </div>
              </div>

              {/* Warranty Notes */}
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('serialNumbers.warrantyNotes')}
                </label>
                <Input
                  type="text"
                  value={editWarrantyNotes}
                  onChange={(e) =>
                    setEditWarrantyNotes(e.target.value)
                  }
                  placeholder={t('serialNumbers.warrantyPlaceholder')}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-[16px] sm:text-[16px] md:text-sm border-pp-border rounded-md bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface"
                />
              </div>

              {/* Notes */}
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('common.notes')}
                </label>
                <textarea
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder={t('serialNumbers.additionalNotes')}
                  rows={3}
                  className="w-full px-3 py-2 text-sm border border-pp-border rounded-md bg-pp-surface text-pp-fg placeholder-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-primary"
                />
              </div>
            </div>

            {/* Edit modal footer */}
            <div className="flex flex-wrap justify-end gap-2 pt-4 mt-4 border-t border-pp-border">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditSerial(null)}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg-soft bg-pp-surface-2 border-pp-border hover:bg-pp-surface-3 dark:bg-pp-surface-2 dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-3 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
              >
                {tCommon('cancel')}
              </Button>
              <Button
                type="button"
                onClick={handleSaveEdit}
                disabled={saving}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover"
              >
                {saving && (
                  <RefreshCw size={14} className="animate-spin" />
                )}
                {saving ? t('serialNumbers.saving') : t('serialNumbers.saveChanges')}
              </Button>
            </div>
          </>
        )}
      </Modal>
    </div>
  )
}

'use client'

import { useState, useCallback, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useFormatting } from '@/hooks/useFormatting'
import { useCurrency } from '@/hooks/useCurrency'
import { useParams } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { Users, ChevronRight, Plus, Download, X } from 'lucide-react'
import { usePaginatedData, useRealtimeData } from '@/hooks'
import { useExport } from '@/hooks/useExport'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination } from '@/components/ui/pagination'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { FormInput, FormSelect, FormLabel } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'
import { OrderDetailDrawer } from '@/components/restaurant/OrderDetailDrawer'
import { restaurantReasonKey } from '@/components/modals/cancellation-reasons'
import { ExportDialog } from '@/components/import-export/ExportDialog'

interface Table {
  id: string
  name: string
  area: string | null
  capacity: number
  status: string
}

interface Customer {
  id: string
  name: string
  phone: string | null
}

interface OrderItem {
  id: string
  itemName: string
  quantity: number
  unitPrice: string
  status: string | null
}

interface RestaurantOrder {
  id: string
  orderNo: string
  tableId: string | null
  customerId: string | null
  orderType: 'dine_in' | 'takeaway' | 'delivery'
  status: string
  customerCount: number
  subtotal: string
  taxAmount: string
  tipAmount: string
  total: string
  cancellationReason: string | null
  cancelledAt: string | null
  createdAt: string
  updatedAt: string
  table: Table | null
  customer: Customer | null
  items: OrderItem[]
}

const statusColors: Record<string, string> = {
  open: 'bg-pp-info-soft text-pp-info',
  closed: 'bg-pp-warning-soft text-pp-warning',
  completed: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

const orderTypeColors: Record<string, string> = {
  dine_in: 'bg-pp-surface-2 text-pp-fg-soft border border-pp-border',
  takeaway: 'bg-pp-warning-soft text-pp-warning',
  delivery: 'bg-pp-info-soft text-pp-info',
}

export default function RestaurantOrdersPage() {
  const t = useTranslations('restaurant')
  // Station 2.7d: the day and the time of the order are read through the
  // shared formatting layer.
  const formatting = useFormatting()
  const tNav = useTranslations('nav')
  const tPos = useTranslations('pos')
  const tSales = useTranslations('sales')
  const { currency } = useCurrency()
  const params = useParams()
  const { data: session } = useSession()
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const slug = params.slug as string
  const userRole = session?.user?.role
  const userId = session?.user?.id

  const { showExportDialog, openExport, closeExport } = useExport()

  const [statusFilter, setStatusFilter] = useState('')
  const [orderTypeFilter, setOrderTypeFilter] = useState('')
  const [tableFilter, setTableFilter] = useState('')
  const [myOrdersOnly, setMyOrdersOnly] = useState(userRole === 'waiter')
  const statusLabels: Record<string, string> = {
    open: t('orderStatus.open'),
    closed: t('orderStatus.closed'),
    completed: t('orderStatus.completed'),
    cancelled: t('orderStatus.cancelled'),
  }

  const orderTypeLabels: Record<string, string> = {
    dine_in: tPos('orderType.dineIn'),
    takeaway: tPos('orderType.takeaway'),
    delivery: tPos('orderType.delivery'),
  }

  const [showCreateModal, setShowCreateModal] = useState(false)
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null)
  const [tables, setTables] = useState<Table[]>([])

  // Create order form
  const [createForm, setCreateForm] = useState({
    orderType: 'dine_in',
    tableId: '',
    customerId: '',
    customerCount: 1,
  })
  const [creating, setCreating] = useState(false)

  // Fetch tables for filter and create modal
  const fetchTables = useCallback(async () => {
    try {
      const res = await fetch('/api/restaurant-tables?all=true')
      if (res.ok) {
        const data = await res.json()
        setTables(data)
      }
    } catch (error) {
      console.error('Error fetching tables:', error)
    }
  }, [])

  useEffect(() => {
    fetchTables()
  }, [fetchTables])

  // Subscribe to table updates
  useRealtimeData(fetchTables, { entityType: 'table' })

  // Paginated orders data
  const {
    data: orders,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<RestaurantOrder>({
    endpoint: '/api/restaurant-orders',
    entityType: ['restaurant-order', 'kitchen-order'],
    storageKey: 'restaurant-orders-page-size',
    additionalParams: {
      ...(statusFilter && { status: statusFilter }),
      ...(orderTypeFilter && { orderType: orderTypeFilter }),
      ...(tableFilter && { tableId: tableFilter }),
      ...(myOrdersOnly && userId && { createdBy: userId }),
    },
  })

  // Handle row click to open detail drawer
  function handleRowClick(orderId: string) {
    setSelectedOrderId(orderId)
  }

  // Handle create order
  async function handleCreateOrder() {
    if (createForm.orderType === 'dine_in' && !createForm.tableId) {
      toast.error(t('orders.create.tableRequired'))
      return
    }

    setCreating(true)
    try {
      const res = await fetch('/api/restaurant-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderType: createForm.orderType,
          tableId: createForm.tableId || null,
          customerId: createForm.customerId || null,
          customerCount: createForm.customerCount,
        }),
      })

      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || t('orders.create.createFailed'))
      }

      const newOrder = await res.json()
      toast.success(t('orders.create.created'))
      setShowCreateModal(false)
      setCreateForm({
        orderType: 'dine_in',
        tableId: '',
        customerId: '',
        customerCount: 1,
      })
      // Open the new order detail
      setSelectedOrderId(newOrder.id)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('orders.create.createFailed'))
    } finally {
      setCreating(false)
    }
  }

  // Reset form when modal opens
  useEffect(() => {
    if (showCreateModal) {
      setCreateForm({
        orderType: 'dine_in',
        tableId: '',
        customerId: '',
        customerCount: 1,
      })
    }
  }, [showCreateModal])

  // Filter available tables
  const availableTables = tables.filter(t => t.status === 'available' || t.status === 'reserved')

  if (loading && orders.length === 0) {
    return <PageLoading text={t('orders.loading')} />
  }

  return (
    <>
      <ListPageLayout
        module={tNav('labels.restaurant')}
        moduleHref="/restaurant"
        title={tNav('labels.orders')}
        actionContent={
          <div className="flex items-center gap-2">
            <button
              onClick={openExport}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border rounded hover:bg-pp-surface-2"
            >
              <Download size={16} />
              {t('orders.export')}
            </button>
            <button
              onClick={() => setShowCreateModal(true)}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
            >
              <Plus size={16} />
              {t('orders.newOrder')}
            </button>
          </div>
        }
        search={search}
        setSearch={setSearch}
        onRefresh={refresh}
        searchPlaceholder={t('orders.searchPlaceholder')}
        filterContent={
          <>
            <div className="flex gap-1 bg-pp-surface-2 rounded p-0.5">
              <button
                onClick={() => setMyOrdersOnly(true)}
                className={`min-h-[44px] xl:min-h-0 text-xs font-medium px-3 py-1 rounded transition-colors ${
                  myOrdersOnly ? 'bg-pp-surface text-pp-fg shadow-pp-xs' : 'text-pp-fg-muted'
                }`}
              >
                {t('orders.myOrders')}
              </button>
              <button
                onClick={() => setMyOrdersOnly(false)}
                className={`min-h-[44px] xl:min-h-0 text-xs font-medium px-3 py-1 rounded transition-colors ${
                  !myOrdersOnly ? 'bg-pp-surface text-pp-fg shadow-pp-xs' : 'text-pp-fg-muted'
                }`}
              >
                {t('orders.allOrders')}
              </button>
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-surface text-pp-fg border border-pp-border-strong rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
            >
              <option value="">{t('orders.allStatuses')}</option>
              {Object.entries(statusLabels).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            <select
              value={orderTypeFilter}
              onChange={(e) => setOrderTypeFilter(e.target.value)}
              className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-surface text-pp-fg border border-pp-border-strong rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
            >
              <option value="">{t('orders.allTypes')}</option>
              {Object.entries(orderTypeLabels).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            <FormSelect
              value={tableFilter}
              onChange={(e) => setTableFilter(e.target.value)}
              selectSize="sm"
              className="min-h-[44px] xl:min-h-0"
            >
              <option value="">{t('orders.allTables')}</option>
              {tables.map((table) => (
                <option key={table.id} value={table.id}>
                  {table.name}{table.area ? ` (${table.area})` : ''}
                </option>
              ))}
            </FormSelect>
            {(statusFilter || orderTypeFilter || tableFilter) && (
              <button
                onClick={() => { setStatusFilter(''); setOrderTypeFilter(''); setTableFilter('') }}
                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5"
              >
                <X size={14} />
              </button>
            )}
          </>
        }
      >
        <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
          <table className="w-full text-[12px] md:text-sm">
            <caption className="sr-only">{t('orders.caption')}</caption>
            <thead className="bg-pp-surface-2">
              <tr>
                <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-sm font-medium text-pp-fg-soft">{t('orders.columns.orderNo')}</th>
                <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-sm font-medium text-pp-fg-soft">{t('orders.columns.table')}</th>
                <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-sm font-medium text-pp-fg-soft">{t('orders.columns.type')}</th>
                <th scope="col" className="px-4 py-3 text-center text-[11px] md:text-sm font-medium text-pp-fg-soft">{t('orders.columns.guests')}</th>
                <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-sm font-medium text-pp-fg-soft">{t('orders.columns.total')}</th>
                <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-sm font-medium text-pp-fg-soft">{t('orders.columns.status')}</th>
                <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-sm font-medium text-pp-fg-soft">{t('orders.columns.created')}</th>
                <th scope="col" className="px-4 py-3 text-center text-[11px] md:text-sm font-medium text-pp-fg-soft"></th>
              </tr>
            </thead>
            <tbody>
              {orders.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-pp-fg-muted">
                    {search || statusFilter || orderTypeFilter || tableFilter
                      ? t('orders.noMatch')
                      : t('orders.empty')}
                  </td>
                </tr>
              ) : (
                orders.map((order) => (
                  <tr
                    key={order.id}
                    onClick={() => handleRowClick(order.id)}
                    className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                  >
                    <td className="px-4 py-3">
                      <span className="font-medium text-pp-accent">
                        <bdi dir="ltr">{order.orderNo}</bdi>
                      </span>
                    </td>
                    <td className="px-4 py-3 text-pp-fg-soft">
                      {order.table ? (
                        <span>
                          {order.table.name}
                          {order.table.area && (
                            <span className="text-pp-fg-muted text-xs ms-1">({order.table.area})</span>
                          )}
                        </span>
                      ) : (
                        <span className="text-pp-fg-muted">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-1 text-xs font-medium rounded-full ${orderTypeColors[order.orderType]}`}>
                        {orderTypeLabels[order.orderType]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <div className="flex items-center justify-center gap-1 text-pp-fg-soft">
                        <Users size={14} />
                        <span>{order.customerCount}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-end font-medium text-pp-fg tabular-nums">
                      <bdi dir="ltr">{displayMoney(order.total, currency)}</bdi>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-1 text-xs font-medium rounded-full ${statusColors[order.status]}`}>
                        {statusLabels[order.status] || order.status}
                      </span>
                      {order.status === 'cancelled' && order.cancellationReason && (() => {
                        // The caption of a reason the product knows, before it
                        // is shortened for the list.
                        const key = restaurantReasonKey(order.cancellationReason)
                        const caption = key ? tSales(key) : order.cancellationReason
                        return (
                          <p className="text-xs text-pp-danger mt-1" title={caption}>
                            {caption.length > 20 ? `${caption.slice(0, 20)}...` : caption}
                          </p>
                        )
                      })()}
                    </td>
                    <td className="px-4 py-3 text-pp-fg-muted text-[12px] md:text-sm">
                      {formatting.formatCivilDate(order.createdAt)}{' '}
                      {formatting.formatWallTime(order.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <ChevronRight size={16} className="text-pp-fg-muted rtl:-scale-x-100" />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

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
      </ListPageLayout>

      {/* Create Order Modal */}
      <Modal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        title={t('orders.create.title')}
        size="md"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowCreateModal(false)}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-surface text-pp-fg-soft border border-pp-border hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none"
            >
              {t('orders.create.cancel')}
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={handleCreateOrder}
              disabled={creating}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {creating ? t('orders.create.creating') : t('orders.create.create')}
            </Button>
          </ModalFooter>
        }
      >
        <div className="space-y-4">
          {/* Order Type */}
          <div>
            <FormLabel required>{t('orders.create.orderType')}</FormLabel>
            <FormSelect
              value={createForm.orderType}
              onChange={(e) => setCreateForm({ ...createForm, orderType: e.target.value as 'dine_in' | 'takeaway' | 'delivery', tableId: '' })}
            >
              <option value="dine_in">{tPos('orderType.dineIn')}</option>
              <option value="takeaway">{tPos('orderType.takeaway')}</option>
              <option value="delivery">{tPos('orderType.delivery')}</option>
            </FormSelect>
          </div>

          {/* Table (required for dine_in) */}
          {createForm.orderType === 'dine_in' && (
            <div>
              <FormLabel required>{t('orders.create.table')}</FormLabel>
              <FormSelect
                value={createForm.tableId}
                onChange={(e) => setCreateForm({ ...createForm, tableId: e.target.value })}
              >
                <option value="">{t('orders.create.selectTable')}</option>
                {availableTables.map((table) => (
                  <option key={table.id} value={table.id}>
                    {table.name}{table.area ? ` (${table.area})` : ''} - {t('orders.create.seats', { count: table.capacity, countText: String(table.capacity) })}
                  </option>
                ))}
              </FormSelect>
              {availableTables.length === 0 && (
                <p className="mt-1 text-xs text-pp-warning">
                  {t('orders.create.noTables')}
                </p>
              )}
            </div>
          )}

          {/* Customer Count */}
          <div>
            <FormLabel>{t('orders.create.guests')}</FormLabel>
            <FormInput
              type="number"
              min={1}
              value={createForm.customerCount}
              onChange={(e) => setCreateForm({ ...createForm, customerCount: parseInt(e.target.value) || 1 })}
            />
          </div>
        </div>
      </Modal>

      {/* Order Detail Drawer */}
      <OrderDetailDrawer
        orderId={selectedOrderId}
        isOpen={!!selectedOrderId}
        onClose={() => setSelectedOrderId(null)}
        onOrderUpdated={refresh}
      />

      <ExportDialog
        isOpen={showExportDialog}
        onClose={closeExport}
        entity="restaurant-orders"
        currentFilters={{ search: search || '', status: statusFilter, orderType: orderTypeFilter || '' }}
      />
    </>
  )
}

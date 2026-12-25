'use client'
import { Button as StationButton } from '@ui-sdk/react/button'
import { parseDeliveryFee } from '@/components/pos/DeliveryOrderFields'
import { DeliveryQuote, type DeliveryQuoteData, type DeliveryQuoteValue } from '@/components/pos/DeliveryQuote'
import { RestaurantSelect } from '@/components/restaurant/RestaurantSelect'

import { FirstOrderItem, type InitialLine } from '@/components/restaurant/FirstOrderItem'
import { useState, useCallback, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useFormatting } from '@/hooks/useFormatting'
import { useCurrency } from '@/hooks/useCurrency'
import { useParams } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { Users, ChevronRight, Plus, Download, X } from 'lucide-react'
import { OrderTypeIcon } from '@/components/pos/OrderTypeIcon'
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
import { ServiceChargeRow, serviceChargeView } from '@/components/restaurant/ServiceChargeRow'
import { restaurantReasonKey } from '@/components/modals/cancellation-reasons'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { usePermission, useAllowedOrderTypes } from '@/hooks/usePermission'
import { ERROR_MESSAGE_KEYS } from '@/lib/errors/message-keys'
import type { ErrorCode } from '@/lib/errors/catalogue'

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
  orderType: 'dine_in' | 'takeaway' | 'delivery' | 'drive_through'
  status: string
  customerCount: number
  subtotal: string
  taxAmount: string
  tipAmount: string
  total: string
  servicePolicyRevision?: number | null
  serviceRateBps?: number | null
  serviceBase?: string | null
  serviceAmount?: string | null
  serviceCurrency?: string | null
  serviceRemovedAt?: string | null
  serviceRemovedAmount?: string | null
  serviceRemovalId?: string | null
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
  drive_through: 'bg-pp-accent-soft text-pp-accent',
}

import { KitchenPrintBaseline } from '@/components/restaurant/KitchenPrintBaseline'

export default function RestaurantOrdersPage() {
  return <KitchenPrintBaseline><OrdersScreen/></KitchenPrintBaseline>
}

function OrdersScreen() {
  const t = useTranslations('restaurant')
  // Station 2.7d: the day and the time of the order are read through the
  // shared formatting layer.
  const formatting = useFormatting()
  const tNav = useTranslations('nav')
  const tPos = useTranslations('pos')
  const tSales = useTranslations('sales')
  const tErrors = useTranslations('errors')
  const { currency } = useCurrency()
  const params = useParams()
  const { data: session } = useSession()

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
    drive_through: tPos('orderType.driveThrough'),
  }

  // The person may take the orders of the restaurant only with the
  // permission of the order taking: the button of the new order is hidden
  // without it, so it never answers 403.
  const canTakeOrders = usePermission('takeRestaurantOrders')
  // The export of the orders is the work of the roles that manage them.
  const canManageOrders = usePermission('manageRestaurantOrders')
  // The order types the person may take, as the server decided them.
  const allowedOrderTypes = useAllowedOrderTypes()
  const [firstItem, setFirstItem] = useState<InitialLine | null>(null)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null)
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('orderId')
    if (id && /^[a-f0-9-]{36}$/i.test(id)) setSelectedOrderId(id)
  }, [])
  const [tables, setTables] = useState<Table[]>([])

  const [delivery, setDelivery] = useState<DeliveryQuoteValue>({
    deliveryAddress: '', deliveryPhone: '', deliveryFee: '', deliveryAreaId: null, deliveryAreaName: '',
  })
  const deliveryFee = parseDeliveryFee(delivery.deliveryFee, currency)
  const [deliveryPolicyMode, setDeliveryPolicyMode] = useState<'governed' | 'manual' | null>(null)
  const [deliveryQuote, setDeliveryQuote] = useState<DeliveryQuoteData | null>(null)
  const [review, setReview] = useState<{ id: string; value: DeliveryQuoteValue } | null>(null)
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
  useRealtimeData(fetchTables, { entityType: 'table', reconcile:true, refreshOnMount:false })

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

  useRealtimeData(()=>refresh(),{entityType:'restaurant-order',reconcile:true,refreshOnMount:false})
  // Every row stays openable regardless of status: the drawer records
  // customer pickup for completed/paid Ready orders too (station 021).
  function handleRowClick(orderId: string) {
    setSelectedOrderId(orderId)
  }

  function localizedFailure(body: { code?: unknown } | null): string {
    const code = body?.code
    if (typeof code === 'string' && code in ERROR_MESSAGE_KEYS) {
      return tErrors(ERROR_MESSAGE_KEYS[code as ErrorCode])
    }
    return t('orders.create.createFailed')
  }

  // Handle create order
  async function handleCreateOrder(prepareException = false) {
    if (!firstItem) return

    const governedDelivery = createForm.orderType === 'delivery' && deliveryPolicyMode === 'governed'
    if (prepareException && (!governedDelivery || !deliveryQuote?.exceptionReview || !navigator.onLine)) return
    let deliveryFields
    if (createForm.orderType === 'delivery') {
      if (governedDelivery) {
        if (!prepareException && (deliveryQuote?.outcome !== 'ELIGIBLE' || !deliveryQuote.deliveryFee)) return
        deliveryFields = {
          deliveryAddress: delivery.deliveryAddress.trim() || null,
          deliveryPhone: delivery.deliveryPhone.trim() || null,
        }
      } else {
        if (deliveryFee === null) return
        deliveryFields = {
          deliveryAddress: delivery.deliveryAddress.trim() || null,
          deliveryPhone: delivery.deliveryPhone.trim() || null,
          deliveryFee,
        }
      }
    }

    setCreating(true)
    try {
      const res = await fetch('/api/restaurant-orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [firstItem],
          ...deliveryFields,
          orderType: createForm.orderType,
          tableId: createForm.tableId || null,
          customerId: createForm.customerId || null,
          customerCount: createForm.customerCount,
        }),
      })

      if (!res.ok) {
        const error = await res.json().catch(() => null)
        toast.error(error?.code === 'TABLE_UNAVAILABLE' ? tPos('cart.tableUnavailable') : localizedFailure(error))
        return
      }

      const newOrder = await res.json()
      if (prepareException) {
        setReview({ id: newOrder.id, value: delivery })
        setFirstItem(null)
        setShowCreateModal(false)
        setSelectedOrderId(newOrder.id)
        refresh()
        return
      }
      if (governedDelivery) {
        const destination = {
          areaId: delivery.deliveryAreaId ?? null,
          areaName: delivery.deliveryAreaName?.trim() || null,
          address: delivery.deliveryAddress.trim() || null,
          phone: delivery.deliveryPhone.trim() || null,
          notes: delivery.deliveryNotes?.trim() || null,
        }
        const quoteRes = await fetch('/api/restaurant-orders/delivery-quote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: newOrder.id, destination }),
        })
        const quote = await quoteRes.json().catch(() => null) as DeliveryQuoteData | null
        if (!quoteRes.ok || !quote || quote.outcome !== 'ELIGIBLE' || !quote.deliveryFee) {
          toast.error(localizedFailure(quote))
          setFirstItem(null)
          setShowCreateModal(false)
          setSelectedOrderId(newOrder.id)
          return
        }
        const confirmRes = await fetch('/api/restaurant-orders/' + newOrder.id + '/confirm-delivery', {
          method: 'POST',
          headers: { 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expectedUpdatedAt: newOrder.updatedAt,
            destination,
            quotationFingerprint: quote.quoteFingerprint,
            reviewedDeliveryFee: quote.deliveryFee,
          }),
        })
        if (!confirmRes.ok) {
          const error = await confirmRes.json().catch(() => null)
          toast.error(localizedFailure(error))
          setFirstItem(null)
          setShowCreateModal(false)
          setSelectedOrderId(newOrder.id)
          return
        }
      }
      toast.success(t('orders.create.created'))
      setFirstItem(null)
      setShowCreateModal(false)
      setCreateForm({
        orderType: 'dine_in',
        tableId: '',
        customerId: '',
        customerCount: 1,
      })
      // Open the new order detail
      setSelectedOrderId(newOrder.id)
    } catch {
      toast.error(t('orders.create.createFailed'))
    } finally {
      setCreating(false)
    }
  }

  // Reset form when modal opens
  useEffect(() => {
    if (showCreateModal) {
      setDelivery({
        deliveryAddress: '', deliveryPhone: '', deliveryFee: '', deliveryAreaId: null, deliveryAreaName: '',
      })
      setDeliveryPolicyMode(null)
      setDeliveryQuote(null)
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
            {canManageOrders && (
            <StationButton
              onClick={openExport}
              className="max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border rounded hover:bg-pp-surface-2"
            >
              <Download size={16} />
              {t('orders.export')}
            </StationButton>
            )}
            {canTakeOrders && (
            <StationButton
              onClick={() => setShowCreateModal(true)}
              className="max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
            >
              <Plus size={16} />
              {t('orders.newOrder')}
            </StationButton>
            )}
          </div>
        }
        search={search}
        setSearch={setSearch}
        onRefresh={refresh}
        searchPlaceholder={t('orders.searchPlaceholder')}
        filterContent={
          <>
            <div className="flex gap-1 bg-pp-surface-2 rounded p-0.5">
              <StationButton
                onClick={() => setMyOrdersOnly(true)}
                className={`max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 text-xs font-medium px-3 py-1 rounded transition-colors ${
                  myOrdersOnly ? 'bg-pp-surface text-pp-fg shadow-pp-xs' : 'text-pp-fg-muted'
                }`}
              >
                {t('orders.myOrders')}
              </StationButton>
              <StationButton
                onClick={() => setMyOrdersOnly(false)}
                className={`max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 text-xs font-medium px-3 py-1 rounded transition-colors ${
                  !myOrdersOnly ? 'bg-pp-surface text-pp-fg shadow-pp-xs' : 'text-pp-fg-muted'
                }`}
              >
                {t('orders.allOrders')}
              </StationButton>
            </div>
            <RestaurantSelect value={statusFilter} label={t('orders.allStatuses')} options={statusLabels} onChange={setStatusFilter}/>
            <RestaurantSelect value={orderTypeFilter} label={t('orders.allTypes')} options={orderTypeLabels} onChange={setOrderTypeFilter}/>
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
              <StationButton
                onClick={() => { setStatusFilter(''); setOrderTypeFilter(''); setTableFilter('') }}
                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5"
              >
                <X size={14} />
              </StationButton>
            )}
          </>
        }
      >
        <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
          <table className="w-full whitespace-nowrap text-[12px] md:text-sm">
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
                      <span className={`px-2 py-1 text-xs font-medium rounded-full inline-flex items-center gap-1 ${orderTypeColors[order.orderType]}`}>
                        <OrderTypeIcon type={order.orderType} size={12} />
                        {orderTypeLabels[order.orderType]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <div className="flex items-center justify-center gap-1 text-pp-fg-soft">
                        <Users size={14} />
                        <span>{formatting.formatCount(order.customerCount)}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-end font-medium text-pp-fg tabular-nums">
                      <bdi dir="ltr">{displayMoney(order.total, currency)}</bdi>
                      <ServiceChargeRow view={serviceChargeView(order, currency)} className="text-xs font-normal text-pp-fg-muted" />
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
              onClick={() => { void handleCreateOrder() }}
              disabled={creating || !firstItem || (createForm.orderType === 'delivery' &&
                deliveryPolicyMode === 'governed' && deliveryQuote?.outcome !== 'ELIGIBLE')}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {creating ? t('orders.create.creating') : t('orders.create.create')}
            </Button>
          </ModalFooter>
        }
      >
        <div className="space-y-4">
          <FirstOrderItem value={firstItem} onChange={setFirstItem} />
          {/* Order Type */}
          <div>
            <FormLabel required>{t('orders.create.orderType')}</FormLabel>
            <FormSelect
              value={createForm.orderType}
              onChange={(e) => setCreateForm({ ...createForm, orderType: e.target.value as 'dine_in' | 'takeaway' | 'delivery' | 'drive_through', tableId: '' })}
            >
              <option value="dine_in" disabled={!allowedOrderTypes.includes('dine_in')}>{tPos('orderType.dineIn')}</option>
              <option value="takeaway" disabled={!allowedOrderTypes.includes('takeaway')}>{tPos('orderType.takeaway')}</option>
              <option value="delivery" disabled={!allowedOrderTypes.includes('delivery')}>{tPos('orderType.delivery')}</option>
              <option value="drive_through" disabled={!allowedOrderTypes.includes('drive_through')}>{tPos('orderType.driveThrough')}</option>
            </FormSelect>
          </div>

          {createForm.orderType === 'delivery' && (
            <DeliveryQuote
              currency={currency}
              value={delivery}
              onChange={setDelivery}
              quoteItems={firstItem ? [firstItem] : []}
              policyMode={deliveryPolicyMode}
              onPolicyModeChange={setDeliveryPolicyMode}
              onQuoteChange={setDeliveryQuote}
              onPrepareException={() => { void handleCreateOrder(true) }}
              disabled={creating}
            />
          )}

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
                    {table.name}{table.area ? ` (${table.area})` : ''} - {t('orders.create.seats', { count: table.capacity, countText: formatting.formatCount(table.capacity) })}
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
        posPath={"/c/"+slug+"/pos"}
        orderId={selectedOrderId}
        isOpen={!!selectedOrderId}
        initialDelivery={review?.id === selectedOrderId ? review?.value : undefined}
        onClose={() => { setSelectedOrderId(null); setReview(null) }}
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

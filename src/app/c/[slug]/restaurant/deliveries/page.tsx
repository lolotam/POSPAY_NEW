'use client'
import { RestaurantSelect } from '@/components/restaurant/RestaurantSelect'

import { useTranslations } from 'next-intl'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useFormatting } from '@/hooks/useFormatting'
import { useState } from 'react'
import { useResolvedPermission, useCanDispatchDelivery } from '@/hooks/usePermission'
import { compareMoneyExact } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useParams } from 'next/navigation'
import { Truck, MapPin, Phone, X } from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { Pagination } from '@/components/ui/pagination'
import { DeliveryStatusTracker } from '@/components/restaurant/DeliveryStatusTracker'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Button } from '@ui-sdk/react/button'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { Input } from '@/components/ui/input'

import { toast } from '@/components/ui/toast'

interface DeliveryOrder {
  id: string
  orderNo: string
  deliveryAddress: string | null
  deliveryPhone: string | null
  deliveryNotes: string | null
  driverName: string | null
  driverPhone: string | null
  estimatedDeliveryTime: string | null
  actualDeliveryTime: string | null
  updatedAt: string
  deliveryStatus: string
  deliveryFee: string | null
  total: string
  status: string
  customer: { name: string; phone: string | null } | null
  createdAt: string
}

const deliveryStatusColors: Record<string, string> = {
  pending: 'bg-pp-warning-soft text-pp-warning',
  dispatched: 'bg-pp-info-soft text-pp-info',
  in_transit: 'bg-pp-info text-pp-primary-fg',
  delivered: 'bg-pp-success-soft text-pp-success',
  failed: 'bg-pp-danger-soft text-pp-danger',
}

const deliveryStatuses = ['pending', 'dispatched', 'in_transit', 'delivered', 'failed'] as const
type DeliveryStatus = (typeof deliveryStatuses)[number]

export default function DeliveriesPage() {
  const formatting = useFormatting()
  const t = useTranslations('restaurant.deliveries')
  const tOrders = useTranslations('restaurant.orders')
  const tCommon = useTranslations('common')
  const actions = useTranslations('restaurant.deliveryActions')
  const errorDisplay = useErrorDisplay()
  const deliveryStatusLabels = Object.fromEntries(
    deliveryStatuses.map(status => [status, t(`status.${status}`)])
  )
  const { currency } = useCurrency()
  const moneyLocale = useMoneyLocale()
  const params = useParams()
  const _slug = params.slug as string

  const [selectedOrder, setSelectedOrder] = useState<DeliveryOrder | null>(null)
  const [showDispatchModal, setShowDispatchModal] = useState(false)
  const [dispatchForm, setDispatchForm] = useState({
    driverName: '',
    driverPhone: '',
    estimatedDeliveryTime: '',
  })
  const [updating, setUpdating] = useState(false)
  const [statusFilter, setStatusFilter] = useState('')
  // The dispatch of a delivery is the work of the station of the restaurant:
  // the cashier collects the money of the counter and never dispatches the
  // driver, so the buttons of the dispatch are hidden for him.
  const mayManageOrders = useResolvedPermission('manageRestaurantOrders')
  // The server decides whether the role may handle a delivery: the station of
  // the restaurant drives it without takeRestaurantOrders, while the waiter
  // manages the kitchen station and never dispatches a driver.
  const canDispatchDelivery = useCanDispatchDelivery()
  const canDispatch = mayManageOrders && canDispatchDelivery

  const {
    data: orders,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<DeliveryOrder>({
    endpoint: '/api/restaurant-orders',
    entityType: ['restaurant-order'],
    storageKey: 'deliveries-page-size',
    additionalParams: {
      orderType: 'delivery',
      ...(statusFilter && { deliveryStatus: statusFilter }),
    },
  })

  const dispatchable = canDispatch && orders.some(order =>
    order.id === selectedOrder?.id && order.status !== 'cancelled' &&
    (!order.deliveryStatus || order.deliveryStatus === 'pending'))
  if (showDispatchModal && !dispatchable) {
    setShowDispatchModal(false)
    setSelectedOrder(null)
  }

  async function updateDeliveryStatus(orderId: string, newStatus: DeliveryStatus, extraData?: Record<string, string>) {
    if (!canDispatch || !orders.some(order => order.id === orderId && order.status !== 'cancelled')) return
    setUpdating(true)
    try {
      const expectedUpdatedAt = (selectedOrder?.id === orderId ? selectedOrder : orders.find(o => o.id === orderId))?.updatedAt
      if (!expectedUpdatedAt) { refresh(); return }
      const body: Record<string, string> = { expectedUpdatedAt, deliveryStatus: newStatus, ...extraData }
      const res = await fetch(`/api/restaurant-orders/${orderId}`, {
        method: 'PUT',
        headers: { ...errorContractHeaders(), 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        if (res.status === 409) {
          setSelectedOrder(null)
          setShowDispatchModal(false)
          refresh()
          toast.error(actions('conflict'))
          return
        }
        const descriptor = resolveErrorDescriptor(await res.json().catch(() => null))
        toast.error(descriptor ? errorDisplay.describe(descriptor) : actions('error'))
        return
      }
      const result = await res.json()
      if (result.id !== orderId || result.deliveryStatus !== newStatus || !result.updatedAt) throw new Error("Invalid delivery response")
      toast.success(t('statusUpdated', { status: t(`status.${newStatus}`) }))
      refresh()
      setSelectedOrder(null)
      setShowDispatchModal(false)
    } catch {
      toast.error(actions('error'))
    } finally {
      setUpdating(false)
    }
  }

  function handleDispatch(order: DeliveryOrder) {
    setSelectedOrder(order)
    setDispatchForm({
      driverName: order.driverName || '',
      driverPhone: order.driverPhone || '',
      estimatedDeliveryTime: '',
    })
    setShowDispatchModal(true)
  }

  if (loading && orders.length === 0) {
    return <PageLoading text={t('loading')} />
  }

  return (
    <>
      <ListPageLayout
        module="Restaurant"
        moduleHref="/restaurant"
        title={t('title')}
        search={search}
        setSearch={setSearch}
        onRefresh={refresh}
        searchPlaceholder={t('search')}
        filterContent={
          <>
            <RestaurantSelect value={statusFilter} label={tOrders('allStatuses')} options={deliveryStatusLabels} onChange={setStatusFilter}/>
            {statusFilter && (
              <Button type="button" aria-label={tOrders('allStatuses')} onClick={() => setStatusFilter('')} className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5">
                <X aria-hidden="true" size={14} />
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-3">
          {orders.length === 0 ? (
            <div className="bg-pp-surface border border-pp-border rounded p-12 text-center">
              <Truck aria-hidden="true" size={48} className="mx-auto text-pp-fg-muted mb-4" />
              <h3 className="text-lg font-medium text-pp-fg-muted">{t('emptyTitle')}</h3>
              <p className="text-sm text-pp-fg-muted mt-1">{t('emptyHint')}</p>
            </div>
          ) : (
            orders.map(order => (
              <div key={order.id} className="bg-pp-surface border border-pp-border rounded p-4">
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-pp-fg">#<bdi dir="ltr">{order.orderNo}</bdi></span>
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${deliveryStatusColors[order.deliveryStatus] || deliveryStatusColors.pending}`}>
                        {t(`status.${deliveryStatuses.find(status => status === order.deliveryStatus) ?? 'pending'}`)}
                      </span>
                    </div>
                    {order.customer && (
                      <p className="text-sm text-pp-fg-muted mt-1">{order.customer.name}</p>
                    )}
                  </div>
                  <div className="text-end">
                    <div className="text-lg font-bold text-pp-fg tabular-nums">
                      <bdi>{displayMoney(order.total, currency, { symbol: true, locale: moneyLocale })}</bdi>
                    </div>
                    <div className="text-xs text-pp-fg-muted">
                      <bdi>{formatting.formatWallTime(order.createdAt)}</bdi>
                    </div>
                  </div>
                </div>

                {order.deliveryFee != null && compareMoneyExact(order.deliveryFee, '0') > 0 && (
                  <div className="mb-2 text-sm text-pp-fg-soft">
                    {tOrders('create.deliveryFee')}{' '}
                    <bdi>{displayMoney(order.deliveryFee, currency, { symbol: true, locale: moneyLocale })}</bdi>
                  </div>
                )}
                {order.deliveryAddress && (
                  <div className="flex items-start gap-2 text-sm text-pp-fg-soft mb-2">
                    <MapPin aria-hidden="true" size={14} className="mt-0.5 shrink-0" />
                    <bdi className="min-w-0 break-words">{order.deliveryAddress}</bdi>
                  </div>
                )}
                {order.deliveryPhone && (
                  <div className="flex items-center gap-2 text-sm text-pp-fg-soft mb-2">
                    <Phone aria-hidden="true" size={14} className="shrink-0" />
                    <bdi dir="ltr">{order.deliveryPhone}</bdi>
                  </div>
                )}
                {order.driverName && (
                  <div className="flex items-center gap-2 text-sm text-pp-fg-soft mb-2">
                    <Truck aria-hidden="true" size={14} className="shrink-0" />
                    <span>{order.driverName} {order.driverPhone && (<>(<bdi dir="ltr">{order.driverPhone}</bdi>)</>)}</span>
                  </div>
                )}

                <DeliveryStatusTracker
                  status={order.deliveryStatus || 'pending'}
                  estimatedTime={order.estimatedDeliveryTime}
                  actualTime={order.actualDeliveryTime}
                />

                {canDispatch && order.status !== 'cancelled' && (
                <div className="flex flex-wrap gap-2 mt-3 border-t border-pp-border pt-3">
                  {(!order.deliveryStatus || order.deliveryStatus === 'pending') && (
                    <Button type="button"
                      onClick={() => handleDispatch(order)}
                      disabled={updating}
                      className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50"
                    >
                      {t('dispatch')}
                    </Button>
                  )}
                  {order.deliveryStatus === 'dispatched' && (
                    <Button type="button"
                      onClick={() => updateDeliveryStatus(order.id, 'in_transit')}
                      disabled={updating}
                      className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-info text-pp-primary-fg rounded hover:opacity-90 disabled:opacity-50"
                    >
                      {t('markInTransit')}
                    </Button>
                  )}
                  {order.deliveryStatus === 'in_transit' && (
                    <>
                      <Button type="button"
                        onClick={() => updateDeliveryStatus(order.id, 'delivered')}
                        disabled={updating}
                        className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-success text-pp-primary-fg rounded hover:opacity-90 disabled:opacity-50"
                      >
                        {t('markDelivered')}
                      </Button>
                      <Button type="button"
                        onClick={() => updateDeliveryStatus(order.id, 'failed')}
                        disabled={updating}
                        className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-danger text-pp-primary-fg rounded hover:opacity-90 disabled:opacity-50"
                      >
                        {t('markFailed')}
                      </Button>
                    </>
                  )}
                </div>
                )}
              </div>
            ))
          )}
        </div>

        {orders.length > 0 && (
          <Pagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            totalPages={pagination.totalPages}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            className="mt-4"
          />
        )}
      </ListPageLayout>

      {/* Dispatch Modal */}
      <Modal
        isOpen={showDispatchModal && dispatchable}
        onClose={() => setShowDispatchModal(false)}
        title={t('dispatchTitle')}
        size="sm"
        footer={
          <ModalFooter>
            <Button
              type="button"
              onClick={() => setShowDispatchModal(false)}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm bg-pp-surface text-pp-fg-soft border border-pp-border hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none"
            >
              {tCommon('cancel')}
            </Button>
            <Button
              type="button"
              onClick={() => {
                if (selectedOrder) {
                  updateDeliveryStatus(selectedOrder.id, 'dispatched', {
                    driverName: dispatchForm.driverName,
                    driverPhone: dispatchForm.driverPhone,
                    ...(dispatchForm.estimatedDeliveryTime && { estimatedDeliveryTime: new Date(dispatchForm.estimatedDeliveryTime).toISOString() }),
                  })
                }
              }}
              disabled={!dispatchForm.driverName || updating}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {updating ? t('dispatching') : t('dispatch')}
            </Button>
          </ModalFooter>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('driverName')} *</label>
            <Input
              value={dispatchForm.driverName}
              onChange={e => setDispatchForm(f => ({ ...f, driverName: e.target.value }))}
              placeholder={actions('enterDriver')}
              required
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring placeholder:text-pp-fg-muted"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('driverPhone')}</label>
            <Input
              value={dispatchForm.driverPhone}
              onChange={e => setDispatchForm(f => ({ ...f, driverPhone: e.target.value }))}
              placeholder={actions('enterPhone')}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring placeholder:text-pp-fg-muted"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('estimatedDeliveryTime')}</label>
            <Input
              type="datetime-local"
              value={dispatchForm.estimatedDeliveryTime}
              onChange={e => setDispatchForm(f => ({ ...f, estimatedDeliveryTime: e.target.value }))}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring placeholder:text-pp-fg-muted"
            />
          </div>
        </div>
      </Modal>
    </>
  )
}

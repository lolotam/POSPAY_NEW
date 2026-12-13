'use client'

import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { useState } from 'react'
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
import { Button } from '@/components/ui/button'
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
  const { currency } = useCurrency()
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

  async function updateDeliveryStatus(orderId: string, newStatus: DeliveryStatus, extraData?: Record<string, string>) {
    setUpdating(true)
    try {
      const body: Record<string, string> = { deliveryStatus: newStatus, ...extraData }
      const res = await fetch(`/api/restaurant-orders/${orderId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || 'Failed to update')
      }
      toast.success(t('statusUpdated', { status: t(`status.${newStatus}`) }))
      refresh()
      setSelectedOrder(null)
      setShowDispatchModal(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update')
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
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-surface text-pp-fg border border-pp-border-strong rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
            >
              <option value="">{tOrders('allStatuses')}</option>
              {deliveryStatuses.map(value => (
                <option key={value} value={value}>{t(`status.${value}`)}</option>
              ))}
            </select>
            {statusFilter && (
              <button onClick={() => setStatusFilter('')} className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5">
                <X size={14} />
              </button>
            )}
          </>
        }
      >
        <div className="space-y-3">
          {orders.length === 0 ? (
            <div className="bg-pp-surface border border-pp-border rounded p-12 text-center">
              <Truck size={48} className="mx-auto text-pp-fg-muted mb-4" />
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
                      <bdi dir="ltr">{displayMoney(parseFloat(order.total), currency)}</bdi>
                    </div>
                    <div className="text-xs text-pp-fg-muted">
                      <bdi>{formatting.formatWallTime(order.createdAt)}</bdi>
                    </div>
                  </div>
                </div>

                {order.deliveryAddress && (
                  <div className="flex items-start gap-2 text-sm text-pp-fg-soft mb-2">
                    <MapPin size={14} className="mt-0.5 shrink-0" />
                    <span>{order.deliveryAddress}</span>
                  </div>
                )}
                {order.deliveryPhone && (
                  <div className="flex items-center gap-2 text-sm text-pp-fg-soft mb-2">
                    <Phone size={14} className="shrink-0" />
                    <bdi dir="ltr">{order.deliveryPhone}</bdi>
                  </div>
                )}
                {order.driverName && (
                  <div className="flex items-center gap-2 text-sm text-pp-fg-soft mb-2">
                    <Truck size={14} className="shrink-0" />
                    <span>{order.driverName} {order.driverPhone && (<>(<bdi dir="ltr">{order.driverPhone}</bdi>)</>)}</span>
                  </div>
                )}

                <DeliveryStatusTracker
                  status={order.deliveryStatus || 'pending'}
                  estimatedTime={order.estimatedDeliveryTime}
                  actualTime={order.actualDeliveryTime}
                />

                <div className="flex flex-wrap gap-2 mt-3 border-t border-pp-border pt-3">
                  {(!order.deliveryStatus || order.deliveryStatus === 'pending') && (
                    <button
                      onClick={() => handleDispatch(order)}
                      disabled={updating}
                      className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50"
                    >
                      {t('dispatch')}
                    </button>
                  )}
                  {order.deliveryStatus === 'dispatched' && (
                    <button
                      onClick={() => updateDeliveryStatus(order.id, 'in_transit')}
                      disabled={updating}
                      className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-info text-pp-primary-fg rounded hover:opacity-90 disabled:opacity-50"
                    >
                      {t('markInTransit')}
                    </button>
                  )}
                  {order.deliveryStatus === 'in_transit' && (
                    <>
                      <button
                        onClick={() => updateDeliveryStatus(order.id, 'delivered')}
                        disabled={updating}
                        className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-success text-pp-primary-fg rounded hover:opacity-90 disabled:opacity-50"
                      >
                        {t('markDelivered')}
                      </button>
                      <button
                        onClick={() => updateDeliveryStatus(order.id, 'failed')}
                        disabled={updating}
                        className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-danger text-pp-primary-fg rounded hover:opacity-90 disabled:opacity-50"
                      >
                        {t('markFailed')}
                      </button>
                    </>
                  )}
                </div>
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
        isOpen={showDispatchModal}
        onClose={() => setShowDispatchModal(false)}
        title={t('dispatchTitle')}
        size="sm"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowDispatchModal(false)}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm bg-pp-surface text-pp-fg-soft border border-pp-border hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none"
            >
              {tCommon('cancel')}
            </Button>
            <Button
              type="button"
              variant="default"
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
              placeholder="Enter driver name"
              required
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring placeholder:text-pp-fg-muted"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('driverPhone')}</label>
            <Input
              value={dispatchForm.driverPhone}
              onChange={e => setDispatchForm(f => ({ ...f, driverPhone: e.target.value }))}
              placeholder="Enter driver phone"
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

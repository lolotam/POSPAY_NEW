'use client'

import { useState, useCallback, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { ChefHat, Clock, CheckCircle, Users, RefreshCw, Loader2 } from 'lucide-react'
import { useRealtimeData } from '@/hooks'
import { PageLoading } from '@/components/ui/loading-spinner'
import { toast } from '@/components/ui/toast'

interface KitchenItem {
  id: string
  status: string
  restaurantOrderItemId: string
  itemName: string
  quantity: number
  modifiers: unknown[]
  notes: string | null
}

interface KitchenOrder {
  id: string
  status: string
  createdAt: string
  updatedAt: string
  restaurantOrderId: string
  orderNo: string
  orderType: 'dine_in' | 'takeaway' | 'delivery'
  tableName: string | null
  tableArea: string | null
  items: KitchenItem[]
  totalItems: number
  pendingItems: number
  preparingItems: number
  readyItems: number
  servedItems: number
}

const statusColors: Record<string, string> = {
  pending: 'bg-pp-surface-2 border-pp-border-strong',
  preparing: 'bg-pp-warning-soft border-pp-warning',
  ready: 'bg-pp-success-soft border-pp-success',
  served: 'bg-pp-info-soft border-pp-info',
  cancelled: 'bg-pp-danger-soft border-pp-danger',
}

const itemStatusColors: Record<string, string> = {
  pending: 'bg-pp-surface-3',
  preparing: 'bg-pp-warning-soft border border-pp-warning/30',
  ready: 'bg-pp-success-soft border border-pp-success/30',
  served: 'bg-pp-info-soft border border-pp-info/30',
  cancelled: 'bg-pp-danger-soft border border-pp-danger/30 line-through',
}

const orderTypeBadgeColors: Record<string, string> = {
  dine_in: 'bg-pp-surface-2 text-pp-fg-soft border border-pp-border',
  takeaway: 'bg-pp-warning-soft text-pp-warning',
  delivery: 'bg-pp-info-soft text-pp-info',
}

// Get the next status in the workflow
function getNextStatus(currentStatus: string): string | null {
  const workflow: Record<string, string> = {
    pending: 'preparing',
    preparing: 'ready',
    ready: 'served',
  }
  return workflow[currentStatus] || null
}

export default function KitchenDisplayPage() {
  const t = useTranslations('restaurant')
  const tNav = useTranslations('nav')
  const tPos = useTranslations('pos')
  const statusLabels: Record<string, string> = {
    pending: t('kitchenStatus.pending'),
    preparing: t('kitchenStatus.preparing'),
    ready: t('kitchenStatus.ready'),
    served: t('kitchenStatus.served'),
    cancelled: t('kitchenStatus.cancelled'),
  }

  const orderTypeLabels: Record<string, string> = {
    dine_in: tPos('orderType.dineIn'),
    takeaway: tPos('orderType.takeaway'),
    delivery: tPos('orderType.delivery'),
  }

  const [orders, setOrders] = useState<KitchenOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [updatingItem, setUpdatingItem] = useState<string | null>(null)
  const [updatingOrder, setUpdatingOrder] = useState<string | null>(null)

  // Fetch active kitchen orders
  const fetchOrders = useCallback(async () => {
    try {
      const res = await fetch('/api/kitchen-orders?activeOnly=true&sortOrder=asc')
      if (!res.ok) throw new Error(t('kitchen.fetchFailed'))
      const data = await res.json()
      setOrders(data)
    } catch (error) {
      console.error('Error fetching kitchen orders:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  // Initial fetch
  useEffect(() => {
    fetchOrders()
  }, [fetchOrders])

  // Real-time updates
  const { isRealtime } = useRealtimeData(fetchOrders, {
    entityType: ['kitchen-order', 'restaurant-order'],
    enabled: true,
  })

  // Update individual item status
  async function handleUpdateItemStatus(kitchenOrderId: string, itemId: string, currentStatus: string) {
    const nextStatus = getNextStatus(currentStatus)
    if (!nextStatus) return

    setUpdatingItem(itemId)
    try {
      const res = await fetch(`/api/kitchen-orders/${kitchenOrderId}/items/${itemId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      })

      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || t('kitchen.updateFailed'))
      }

      // Optimistically update local state
      setOrders(prev => prev.map(order => {
        if (order.id === kitchenOrderId) {
          return {
            ...order,
            items: order.items.map(item =>
              item.id === itemId ? { ...item, status: nextStatus } : item
            ),
          }
        }
        return order
      }))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('kitchen.updateFailed'))
    } finally {
      setUpdatingItem(null)
    }
  }

  // Mark all items as ready
  async function handleMarkAllReady(order: KitchenOrder) {
    const pendingOrPreparingItems = order.items.filter(
      item => item.status === 'pending' || item.status === 'preparing'
    )

    if (pendingOrPreparingItems.length === 0) return

    setUpdatingOrder(order.id)
    try {
      // Update all items to ready
      for (const item of pendingOrPreparingItems) {
        await fetch(`/api/kitchen-orders/${order.id}/items/${item.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'ready' }),
        })
      }

      toast.success(t('kitchen.allReadyDone'))
    } catch {
      toast.error(t('kitchen.someFailed'))
    } finally {
      setUpdatingOrder(null)
    }
  }

  // Mark all items as served
  async function handleMarkAllServed(order: KitchenOrder) {
    const readyItems = order.items.filter(item => item.status === 'ready')

    if (readyItems.length === 0) return

    setUpdatingOrder(order.id)
    try {
      for (const item of readyItems) {
        await fetch(`/api/kitchen-orders/${order.id}/items/${item.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'served' }),
        })
      }

      toast.success(t('kitchen.allServedDone'))
    } catch {
      toast.error(t('kitchen.someFailed'))
    } finally {
      setUpdatingOrder(null)
    }
  }

  // Calculate time since order was created. The arithmetic stays as it is; only
  // the wording around the same values is translated.
  function getTimeSinceCreated(createdAt: string): string {
    const created = new Date(createdAt)
    const now = new Date()
    const diffMinutes = Math.floor((now.getTime() - created.getTime()) / (1000 * 60))

    if (diffMinutes < 1) return t('kitchen.elapsed.justNow')
    if (diffMinutes < 60) {
      return t('kitchen.elapsed.minutesAgo', {
        count: diffMinutes,
        countText: String(diffMinutes),
      })
    }
    const hours = Math.floor(diffMinutes / 60)
    const mins = diffMinutes % 60
    return t('kitchen.elapsed.hoursMinutesAgo', {
      hours,
      hoursText: String(hours),
      minutes: mins,
      minutesText: String(mins),
    })
  }

  if (loading) {
    return <PageLoading text={t('kitchen.loading')} />
  }

  return (
    <div className="h-full flex flex-col -m-5">
      {/* Header */}
      <div className="px-4 py-3 bg-pp-surface text-pp-fg border-b border-pp-border flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <ChefHat size={24} />
          <h1 className="text-xl font-bold">{tNav('labels.kitchenDisplay')}</h1>
          {isRealtime && (
            <span className="flex items-center gap-1 text-xs bg-pp-success-soft text-pp-success px-2 py-0.5 rounded-full">
              <span className="w-2 h-2 bg-pp-success rounded-full animate-pulse" />
              {t('kitchen.live')}
            </span>
          )}
        </div>
        <button
          onClick={fetchOrders}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-3 py-1.5 text-sm bg-pp-surface-2 hover:bg-pp-surface-3 text-pp-fg border border-pp-border rounded transition-colors"
        >
          <RefreshCw size={16} />
          {t('kitchen.refresh')}
        </button>
      </div>

      {/* Orders Grid */}
      <div className="flex-1 overflow-auto p-4 bg-pp-bg">
        {orders.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-pp-fg-muted">
            <ChefHat size={64} className="mb-4 opacity-50" />
            <p className="text-xl font-medium">{t('kitchen.empty')}</p>
            <p className="text-sm">{t('kitchen.emptyHint')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {orders.map((order) => (
              <div
                key={order.id}
                className={`rounded border-2 overflow-hidden shadow-pp-xs ${statusColors[order.status]}`}
              >
                {/* Card Header */}
                <div className="p-3 bg-pp-surface/70 border-b border-pp-border">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-bold text-lg text-pp-fg">
                      <bdi dir="ltr">{order.orderNo}</bdi>
                    </span>
                    <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${orderTypeBadgeColors[order.orderType]}`}>
                      {orderTypeLabels[order.orderType]}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-sm">
                    <div className="flex items-center gap-2">
                      {order.tableName && (
                        <span className="font-medium text-pp-fg-soft">
                          {order.tableName}
                          {order.tableArea && (
                            <span className="text-pp-fg-muted text-xs ms-1">({order.tableArea})</span>
                          )}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-pp-fg-muted">
                      <Clock size={14} />
                      <span>{getTimeSinceCreated(order.createdAt)}</span>
                    </div>
                  </div>
                </div>

                {/* Card Body - Items */}
                <div className="p-3 space-y-2">
                  {order.items.map((item) => (
                    <button
                      key={item.id}
                      onClick={() => handleUpdateItemStatus(order.id, item.id, item.status)}
                      disabled={updatingItem === item.id || item.status === 'served' || item.status === 'cancelled'}
                      className={`min-h-[44px] w-full text-start p-2 rounded transition-all ${itemStatusColors[item.status]} ${
                        item.status !== 'served' && item.status !== 'cancelled'
                          ? 'hover:opacity-80 cursor-pointer'
                          : 'cursor-default'
                      } disabled:opacity-60`}
                    >
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-pp-fg">
                              {item.quantity}x {item.itemName}
                            </span>
                            {updatingItem === item.id && (
                              <Loader2 size={14} className="animate-spin text-pp-fg-soft" />
                            )}
                          </div>
                          {item.notes && (
                            <p className="text-xs text-pp-fg-soft mt-1 italic">
                              {item.notes}
                            </p>
                          )}
                        </div>
                        <span className="text-xs font-medium text-pp-fg-soft ms-2">
                          {statusLabels[item.status]}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>

                {/* Card Footer - Actions */}
                <div className="p-3 bg-pp-surface/70 border-t border-pp-border flex gap-2">
                  {(order.pendingItems > 0 || order.preparingItems > 0) && (
                    <button
                      onClick={() => handleMarkAllReady(order)}
                      disabled={updatingOrder === order.id}
                      className="min-h-[44px] xl:min-h-0 flex-1 flex items-center justify-center gap-1 px-3 py-2 text-sm font-medium text-pp-success bg-pp-success-soft hover:opacity-90 rounded transition-colors disabled:opacity-50"
                    >
                      {updatingOrder === order.id ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : (
                        <CheckCircle size={16} />
                      )}
                      {t('kitchen.allReady')}
                    </button>
                  )}
                  {order.readyItems > 0 && (
                    <button
                      onClick={() => handleMarkAllServed(order)}
                      disabled={updatingOrder === order.id}
                      className="min-h-[44px] xl:min-h-0 flex-1 flex items-center justify-center gap-1 px-3 py-2 text-sm font-medium text-pp-info bg-pp-info-soft hover:opacity-90 rounded transition-colors disabled:opacity-50"
                    >
                      {updatingOrder === order.id ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : (
                        <Users size={16} />
                      )}
                      {t('kitchen.markServed')}
                    </button>
                  )}
                </div>

                {/* Progress Bar */}
                <div className="h-1 flex bg-pp-surface-3">
                  {order.totalItems > 0 && (
                    <>
                      <div
                        className="bg-pp-success transition-all"
                        style={{ width: `${(order.servedItems / order.totalItems) * 100}%` }}
                      />
                      <div
                        className="bg-pp-info transition-all"
                        style={{ width: `${(order.readyItems / order.totalItems) * 100}%` }}
                      />
                      <div
                        className="bg-pp-warning transition-all"
                        style={{ width: `${(order.preparingItems / order.totalItems) * 100}%` }}
                      />
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

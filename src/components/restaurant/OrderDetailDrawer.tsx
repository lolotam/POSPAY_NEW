'use client'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { compareMoney, moneyInputStep, mulMoney } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Drawer } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { FormInput } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'
import { useRealtimeData, useDebouncedValue } from '@/hooks'
import { CancellationReasonModal } from '@/components/modals'
import { restaurantReasonKey } from '@/components/modals/cancellation-reasons'
import { OrderSettleDialog } from '@/components/restaurant/OrderSettleDialog'
import {
  Plus, Trash2, Search, Minus, Users, ChefHat,
  Clock, CheckCircle, XCircle, AlertCircle, Loader2
} from 'lucide-react'
import { isItemAvailable, formatAvailabilityWindow } from '@/lib/utils/menu-availability'

interface Table {
  id: string
  name: string
  area: string | null
}

interface Customer {
  id: string
  name: string
}

interface OrderItem {
  id: string
  itemId: string | null
  itemName: string
  quantity: number
  unitPrice: string
  modifiers: unknown[]
  notes: string | null
  status: string | null
}

interface Order {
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
  /**
   * What the table still owes on its invoice (B9/R2, HIGH-1).
   *
   * A table that was put on the account of a customer is completed with an
   * invoice that is not paid: the balance stays here, and the drawer
   * collects it.
   */
  outstanding?: string | null
  cancellationReason: string | null
  createdAt: string
  updatedAt: string
  table: Table | null
  customer: Customer | null
  items: OrderItem[]
}

interface MenuItem {
  id: string
  name: string
  sellingPrice: string
  categoryId: string | null
  availableFrom: string | null
  availableTo: string | null
}

interface OrderDetailDrawerProps {
  orderId: string | null
  isOpen: boolean
  onClose: () => void
  onOrderUpdated?: () => void
}

const statusColors: Record<string, string> = {
  open: 'bg-pp-info-soft text-pp-info',
  closed: 'bg-pp-warning-soft text-pp-warning',
  completed: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

const itemStatusIcons: Record<string, React.ReactNode> = {
  pending: <Clock size={14} className="text-pp-fg-muted" />,
  preparing: <Loader2 size={14} className="text-pp-warning animate-spin" />,
  ready: <CheckCircle size={14} className="text-pp-success" />,
  served: <CheckCircle size={14} className="text-pp-info" />,
  cancelled: <XCircle size={14} className="text-pp-danger" />,
}

export function OrderDetailDrawer({
  orderId,
  isOpen,
  onClose,
  onOrderUpdated,
}: OrderDetailDrawerProps) {
  const t = useTranslations('restaurant')
  const tPos = useTranslations('pos')
  const tSales = useTranslations('sales')
  const { currency } = useCurrency()
  const orderTypeLabels: Record<string, string> = {
    dine_in: tPos('orderType.dineIn'),
    takeaway: tPos('orderType.takeaway'),
    delivery: tPos('orderType.delivery'),
  }

  const [order, setOrder] = useState<Order | null>(null)
  const [loading, setLoading] = useState(false)
  const [menuItems, setMenuItems] = useState<MenuItem[]>([])
  const [menuSearch, setMenuSearch] = useState('')
  const debouncedMenuSearch = useDebouncedValue(menuSearch, 300)
  const [loadingMenu, setLoadingMenu] = useState(false)
  const [addingItem, setAddingItem] = useState<string | null>(null)
  const [removingItem, setRemovingItem] = useState<string | null>(null)
  const [tipAmount, setTipAmount] = useState('')
  const [savingTip, setSavingTip] = useState(false)
  const [processingAction, setProcessingAction] = useState(false)
  const [showCancellationModal, setShowCancellationModal] = useState(false)
  const [showSettleDialog, setShowSettleDialog] = useState(false)

  // Fetch order details
  const fetchOrder = useCallback(async () => {
    if (!orderId) return

    setLoading(true)
    try {
      const res = await fetch(`/api/restaurant-orders/${orderId}`)
      if (!res.ok) throw new Error(t('drawer.fetchFailed'))
      const data = await res.json()
      setOrder(data)
      setTipAmount(data.tipAmount || '0')
    } catch (error) {
      console.error('Error fetching order:', error)
      toast.error(t('drawer.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [orderId, t])

  // Fetch menu items
  const fetchMenuItems = useCallback(async () => {
    setLoadingMenu(true)
    try {
      const params = new URLSearchParams({ pageSize: '20' })
      if (debouncedMenuSearch) params.set('search', debouncedMenuSearch)
      const res = await fetch(`/api/items?${params}`)
      if (res.ok) {
        const result = await res.json()
        setMenuItems(result.data || result)
      }
    } catch (error) {
      console.error('Error fetching menu items:', error)
    } finally {
      setLoadingMenu(false)
    }
  }, [debouncedMenuSearch])

  // Initial fetch
  useEffect(() => {
    if (isOpen && orderId) {
      fetchOrder()
      fetchMenuItems()
    }
  }, [isOpen, orderId, fetchOrder, fetchMenuItems])

  // Real-time updates
  useRealtimeData(fetchOrder, {
    entityType: ['restaurant-order', 'kitchen-order'],
    enabled: isOpen && !!orderId,
    refreshOnMount: false,
  })

  // Add item to order
  async function handleAddItem(item: MenuItem) {
    if (!order || order.status !== 'open') return

    setAddingItem(item.id)
    try {
      const res = await fetch(`/api/restaurant-orders/${order.id}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemId: item.id,
          itemName: item.name,
          quantity: 1,
          unitPrice: item.sellingPrice,
        }),
      })

      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || t('drawer.addFailed'))
      }

      toast.success(t('drawer.added', { name: item.name }))
      fetchOrder()
      onOrderUpdated?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('drawer.addFailed'))
    } finally {
      setAddingItem(null)
    }
  }

  // Update item quantity
  async function handleUpdateQuantity(itemId: string, newQuantity: number) {
    if (!order || order.status !== 'open' || newQuantity < 1) return

    try {
      const res = await fetch(`/api/restaurant-orders/${order.id}/items/${itemId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity: newQuantity }),
      })

      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || t('drawer.quantityFailed'))
      }

      fetchOrder()
      onOrderUpdated?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('drawer.quantityFailed'))
    }
  }

  // Remove item from order
  async function handleRemoveItem(itemId: string) {
    if (!order || order.status !== 'open') return

    setRemovingItem(itemId)
    try {
      const res = await fetch(`/api/restaurant-orders/${order.id}/items/${itemId}`, {
        method: 'DELETE',
      })

      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || t('drawer.removeFailed'))
      }

      toast.success(t('drawer.removed'))
      fetchOrder()
      onOrderUpdated?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('drawer.removeFailed'))
    } finally {
      setRemovingItem(null)
    }
  }

  // Save tip
  async function handleSaveTip() {
    if (!order) return

    setSavingTip(true)
    try {
      const res = await fetch(`/api/restaurant-orders/${order.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tipAmount,
          expectedUpdatedAt: order.updatedAt,
        }),
      })

      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || t('drawer.tipFailed'))
      }

      toast.success(t('drawer.tipSaved'))
      fetchOrder()
      onOrderUpdated?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('drawer.tipFailed'))
    } finally {
      setSavingTip(false)
    }
  }

  // Close order (send to payment)
  async function handleCloseOrder() {
    if (!order || order.status !== 'open') return

    if (order.items.length === 0) {
      toast.error(t('drawer.emptyClose'))
      return
    }

    setProcessingAction(true)
    try {
      const res = await fetch(`/api/restaurant-orders/${order.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'closed',
          expectedUpdatedAt: order.updatedAt,
        }),
      })

      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || t('drawer.closeFailed'))
      }

      toast.success(t('drawer.closed'))
      fetchOrder()
      onOrderUpdated?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('drawer.closeFailed'))
    } finally {
      setProcessingAction(false)
    }
  }

  // B9/R2 (HIGH-1): the balance the table still owes on its invoice.
  //
  // A table that was put on the account of a customer is completed with an
  // invoice that is not paid: the cashier collects that balance from the
  // drawer, and the dialog of the tenders starts with the balance and not
  // with the total of the table.
  const outstandingText = order?.outstanding ?? null
  const outstandingAmount = outstandingText ? Number(outstandingText) : 0
  // The money is compared as the exact text of the currency, never as a float.
  const hasOutstanding =
    !!outstandingText && compareMoney(outstandingText, '0', currency) > 0
  // The order carries the balance of its invoice when it has one: the server
  // sends the outstanding only when the table has an invoice. The bill the
  // drawer settles is that balance, whatever the status of the order is: a
  // table that stays CLOSED after its invoice was issued and paid in part
  // still owes the rest of its money, and the total of the table is money
  // that was already collected.
  const hasLinkedInvoice = outstandingText !== null
  const isCompletedWithBalance = order?.status === 'completed' && hasOutstanding
  const settleTotal = hasLinkedInvoice
    ? (outstandingText as string)
    : (order?.total ?? '0')

  // Complete order (finalize payment) with the tenders the cashier chose (B9).
  async function handleCompleteOrder(tenders: { method: string; amount: string }[]) {
    if (!order || (order.status !== 'closed' && !isCompletedWithBalance)) return

    setProcessingAction(true)
    try {
      const res = await fetch(`/api/restaurant-orders/${order.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'completed',
          payments: tenders,
          expectedUpdatedAt: order.updatedAt,
        }),
      })

      if (!res.ok) {
        const error = await res.json()
        throw new Error(settleErrorMessage(error))
      }

      toast.success(t('drawer.completed'))
      setShowSettleDialog(false)
      fetchOrder()
      onOrderUpdated?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('drawer.completeFailed'))
    } finally {
      setProcessingAction(false)
    }
  }

  // Cancel order
  async function handleCancelOrder(reason: string) {
    if (!order) return

    setProcessingAction(true)
    try {
      const res = await fetch(`/api/restaurant-orders/${order.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'cancelled',
          cancellationReason: reason,
          expectedUpdatedAt: order.updatedAt,
        }),
      })

      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || t('drawer.cancelFailed'))
      }

      toast.success(t('drawer.cancelled'))
      setShowCancellationModal(false)
      fetchOrder()
      onOrderUpdated?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('drawer.cancelFailed'))
    } finally {
      setProcessingAction(false)
    }
  }

  // B9: the server answers a refused settle with a stable code. The drawer
  // shows the caption of that code in the language of the person, never the
  // raw English sentence of the server; a code without a caption falls back to
  // the generic message.
  function settleErrorMessage(error: { error?: string; code?: string } | null): string {
    const code = error?.code
    if (code) {
      const key = `drawer.settleErrors.${code}` as 'drawer.settleErrors.CONFLICT'
      if (t.has(key)) return t(key)
    }
    return t('drawer.completeFailed')
  }

  // Known order statuses get their caption; an unknown code keeps the raw value.
  function orderStatusLabel(status: string): string {
    const key = `orderStatus.${status}` as 'orderStatus.open'
    return t.has(key) ? t(key) : status.charAt(0).toUpperCase() + status.slice(1)
  }

  /**
   * The caption of a cancellation reason the product knows; a reason the
   * tenant typed keeps its own text.
   */
  function cancellationReasonCaption(reason: string | null): string {
    const key = restaurantReasonKey(reason)
    return key ? tSales(key) : (reason ?? '')
  }

  const isOpen_ = order?.status === 'open'
  const isClosed = order?.status === 'closed'
  const isTerminal = order?.status === 'completed' || order?.status === 'cancelled'

  return (
    <>
      <Drawer
        isOpen={isOpen}
        onClose={onClose}
        title={
          <div className="flex items-center gap-3">
            <span>{order?.orderNo ? <bdi dir="ltr">{order.orderNo}</bdi> : t('drawer.title')}</span>
            {order && (
              <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${statusColors[order.status]}`}>
                {orderStatusLabel(order.status)}
              </span>
            )}
          </div>
        }
        size="lg"
        footer={
          order && (isCompletedWithBalance ? (
            // B9/R2 (HIGH-1): a table that was completed and still owes money
            // can be collected from the drawer: the balance of its invoice is
            // what the cashier settles.
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="default"
                onClick={() => setShowSettleDialog(true)}
                disabled={processingAction}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-success text-pp-primary-fg hover:bg-pp-success/90 active:bg-pp-success/90 rounded transition-colors disabled:opacity-50"
              >
                {processingAction ? t('drawer.processing') : t('drawer.collectBalance')}
              </Button>
            </div>
          ) : !isTerminal ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setShowCancellationModal(true)}
                disabled={processingAction}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium text-pp-danger bg-transparent hover:bg-pp-danger-soft active:bg-pp-danger-soft dark:hover:bg-pp-danger-soft dark:hover:text-pp-danger shadow-none rounded transition-colors"
              >
                {t('drawer.cancelOrder')}
              </Button>
              <div className="flex gap-2">
                {isOpen_ && (
                  <Button
                    type="button"
                    variant="default"
                    onClick={handleCloseOrder}
                    disabled={processingAction || order.items.length === 0}
                    className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-warning text-pp-primary-fg hover:bg-pp-warning/90 active:bg-pp-warning/90 rounded transition-colors disabled:opacity-50"
                  >
                    {processingAction ? t('drawer.processing') : t('drawer.closeOrder')}
                  </Button>
                )}
                {isClosed && (
                  <Button
                    type="button"
                    variant="default"
                    onClick={() => setShowSettleDialog(true)}
                    disabled={processingAction}
                    className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-success text-pp-primary-fg hover:bg-pp-success/90 active:bg-pp-success/90 rounded transition-colors disabled:opacity-50"
                  >
                    {processingAction ? t('drawer.processing') : t('drawer.completeOrder')}
                  </Button>
                )}
              </div>
            </div>
          ) : null)
        }
      >
        {loading && !order ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="animate-spin text-pp-accent" size={32} />
          </div>
        ) : order ? (
          <div className="space-y-6">
            {/* Order Info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 bg-pp-surface-2 rounded">
              <div>
                <p className="text-xs text-pp-fg-muted">{t('drawer.type')}</p>
                <p className="font-medium text-pp-fg">{orderTypeLabels[order.orderType]}</p>
              </div>
              <div>
                <p className="text-xs text-pp-fg-muted">{t('drawer.table')}</p>
                <p className="font-medium text-pp-fg">
                  {order.table ? `${order.table.name}${order.table.area ? ` (${order.table.area})` : ''}` : '-'}
                </p>
              </div>
              <div>
                <p className="text-xs text-pp-fg-muted">{t('drawer.customer')}</p>
                <p className="font-medium text-pp-fg">{order.customer?.name || '-'}</p>
              </div>
              <div className="flex items-center gap-1">
                <Users size={14} className="text-pp-fg-muted" />
                <p className="text-xs text-pp-fg-muted">{t('drawer.guests')}</p>
                <p className="font-medium text-pp-fg tabular-nums">{order.customerCount}</p>
              </div>
            </div>

            {/* Order Items */}
            <div>
              <h3 className="text-sm font-semibold text-pp-fg mb-3 flex items-center gap-2">
                <ChefHat size={16} />
                {t('drawer.orderItems')}
              </h3>

              {order.items.length === 0 ? (
                <p className="text-sm text-pp-fg-muted py-4 text-center">
                  {t('drawer.noItems')}
                </p>
              ) : (
                <div className="space-y-2">
                  {order.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 p-3 bg-pp-surface border border-pp-border rounded"
                    >
                      <div className="flex items-center gap-3 flex-1 min-w-[10rem] sm:min-w-0">
                        {itemStatusIcons[item.status || 'pending']}
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-pp-fg truncate">{item.itemName}</p>
                          <p className="text-xs text-pp-fg-muted tabular-nums">
                            <bdi>{displayMoney(parseFloat(item.unitPrice), currency)}</bdi> x {item.quantity}
                          </p>
                          {item.notes && (
                            <p className="text-xs text-pp-fg-muted italic mt-1">{item.notes}</p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-shrink-0 ms-auto">
                        {isOpen_ && item.status === 'pending' && (
                          <>
                            <button
                              onClick={() => handleUpdateQuantity(item.id, item.quantity - 1)}
                              disabled={item.quantity <= 1}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-fg-soft disabled:opacity-50"
                            >
                              <Minus size={16} />
                            </button>
                            <span className="w-8 text-center font-medium text-pp-fg tabular-nums">
                              {item.quantity}
                            </span>
                            <button
                              onClick={() => handleUpdateQuantity(item.id, item.quantity + 1)}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-fg-soft"
                            >
                              <Plus size={16} />
                            </button>
                            <button
                              onClick={() => handleRemoveItem(item.id)}
                              disabled={removingItem === item.id}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center p-1 text-pp-danger/80 hover:text-pp-danger ms-2"
                            >
                              {removingItem === item.id ? (
                                <Loader2 size={16} className="animate-spin" />
                              ) : (
                                <Trash2 size={16} />
                              )}
                            </button>
                          </>
                        )}
                        {(!isOpen_ || item.status !== 'pending') && (
                          <span className="w-8 text-center font-medium text-pp-fg tabular-nums">
                            x{item.quantity}
                          </span>
                        )}
                        <span className="font-medium text-pp-fg ms-4 w-20 text-end tabular-nums">
                          {/* Station 2.7d: the line of the order is priced
                              the way the route of the order items prices it:
                              the price of the item read at the decimals of the
                              currency, then multiplied by the quantity. */}
                          <bdi>
                            {displayMoney(
                              mulMoney(
                                moneyText(item.unitPrice, currency),
                                String(item.quantity),
                                currency,
                              ),
                              currency,
                            )}
                          </bdi>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Add Items (only for open orders) */}
            {isOpen_ && (
              <div>
                <h3 className="text-sm font-semibold text-pp-fg mb-3">{t('drawer.addItems')}</h3>
                <div className="relative mb-3">
                  <Search className="absolute start-3 top-1/2 transform -translate-y-1/2 text-pp-fg-muted" size={16} />
                  <FormInput
                    type="text"
                    placeholder={t('drawer.searchPlaceholder')}
                    value={menuSearch}
                    onChange={(e) => setMenuSearch(e.target.value)}
                    className="ps-9"
                    inputSize="sm"
                  />
                </div>
                <div className="max-h-48 overflow-y-auto border border-pp-border rounded">
                  {loadingMenu ? (
                    <div className="flex items-center justify-center py-4">
                      <Loader2 className="animate-spin text-pp-fg-muted" size={20} />
                    </div>
                  ) : menuItems.length === 0 ? (
                    <p className="text-sm text-pp-fg-muted text-center py-4">{t('drawer.noMenuItems')}</p>
                  ) : (
                    menuItems.map((item) => {
                      const available = isItemAvailable(item)
                      const availabilityWindow = formatAvailabilityWindow(item, {
                        from: t('drawer.availability.from'),
                        until: t('drawer.availability.until'),
                      })
                      return (
                        <button
                          key={item.id}
                          onClick={() => available && handleAddItem(item)}
                          disabled={!available || addingItem === item.id}
                          className={`min-h-[44px] w-full flex items-center justify-between p-3 border-b border-pp-border last:border-b-0 text-start ${
                            available
                              ? 'hover:bg-pp-surface-2'
                              : 'opacity-60 cursor-not-allowed bg-pp-surface-2'
                          }`}
                        >
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className={`font-medium ${available ? 'text-pp-fg' : 'text-pp-fg-muted'}`}>
                                {item.name}
                              </span>
                              {!available && (
                                <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-pp-danger-soft text-pp-danger shrink-0">
                                  {t('drawer.unavailable')}
                                </span>
                              )}
                            </div>
                            {availabilityWindow && (
                              <div className="flex items-center gap-1 mt-0.5">
                                <Clock size={11} className="text-pp-fg-muted shrink-0" />
                                <span className="text-[11px] text-pp-fg-muted">{availabilityWindow}</span>
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2 ms-2 shrink-0">
                            <span className={`tabular-nums ${available ? 'text-pp-fg-soft' : 'text-pp-fg-muted'}`}>
                              <bdi>{displayMoney(parseFloat(item.sellingPrice), currency)}</bdi>
                            </span>
                            {addingItem === item.id ? (
                              <Loader2 size={16} className="animate-spin text-pp-accent" />
                            ) : (
                              <Plus size={16} className={available ? 'text-pp-accent' : 'text-pp-fg-muted'} />
                            )}
                          </div>
                        </button>
                      )
                    })
                  )}
                </div>
              </div>
            )}

            {/* Totals */}
            <div className="border-t border-pp-border pt-4 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-pp-fg-muted">{t('drawer.subtotal')}</span>
                <span className="text-pp-fg tabular-nums"><bdi>{displayMoney(parseFloat(order.subtotal), currency)}</bdi></span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-pp-fg-muted">{t('drawer.tax')}</span>
                <span className="text-pp-fg tabular-nums"><bdi>{displayMoney(parseFloat(order.taxAmount), currency)}</bdi></span>
              </div>

              {/* Tip Input */}
              {!isTerminal && (
                <div className="flex items-center justify-between text-sm">
                  <span className="text-pp-fg-muted">{t('drawer.tip')}</span>
                  <div className="flex items-center gap-2">
                    <FormInput
                      type="number"
                      value={tipAmount}
                      onChange={(e) => setTipAmount(e.target.value)}
                      className="w-24 text-end"
                      inputSize="sm"
                      min={0}
                      step={moneyInputStep(currency)}
                    />
                    <button
                      onClick={handleSaveTip}
                      disabled={savingTip || tipAmount === order.tipAmount}
                      className="min-h-[44px] xl:min-h-0 px-2 text-xs text-pp-accent hover:text-pp-accent-hover disabled:opacity-50"
                    >
                      {savingTip ? t('drawer.saving') : t('drawer.save')}
                    </button>
                  </div>
                </div>
              )}
              {isTerminal && (
                <div className="flex justify-between text-sm">
                  <span className="text-pp-fg-muted">{t('drawer.tip')}</span>
                  <span className="text-pp-fg tabular-nums"><bdi>{displayMoney(parseFloat(order.tipAmount), currency)}</bdi></span>
                </div>
              )}

              <div className="flex justify-between text-lg font-bold border-t border-pp-border pt-2 mt-2">
                <span className="text-pp-fg">{t('drawer.total')}</span>
                <span className="text-pp-fg tabular-nums"><bdi>{displayMoney(parseFloat(order.total), currency)}</bdi></span>
              </div>

              {/* B9/R2 (HIGH-1): the balance the table still owes on its
                  invoice. It is what the drawer collects. */}
              {hasOutstanding && (
                <div className="flex justify-between text-sm font-medium">
                  <span className="text-pp-fg-muted">{t('drawer.outstanding')}</span>
                  <span className="text-pp-danger tabular-nums">
                    <bdi>{displayMoney(outstandingAmount, currency)}</bdi>
                  </span>
                </div>
              )}
            </div>

            {/* Cancellation Reason (for cancelled orders) */}
            {order.status === 'cancelled' && order.cancellationReason && (
              <div className="p-3 bg-pp-danger-soft border border-pp-danger/30 rounded">
                <div className="flex items-start gap-2">
                  <AlertCircle size={16} className="text-pp-danger mt-0.5" />
                  <div>
                    <p className="text-sm font-medium text-pp-danger">{t('drawer.cancellationReason')}</p>
                    <p className="text-sm text-pp-danger">
                      {cancellationReasonCaption(order.cancellationReason)}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </Drawer>

      {/* The tenders of the bill (B9): the cashier chooses how the guest pays. */}
      <OrderSettleDialog
        open={showSettleDialog && (isClosed || isCompletedWithBalance)}
        onOpenChange={setShowSettleDialog}
        total={settleTotal}
        currency={currency}
        processing={processingAction}
        onConfirm={handleCompleteOrder}
      />

      {/* Cancellation Reason Modal */}
      <CancellationReasonModal
        isOpen={showCancellationModal}
        onClose={() => setShowCancellationModal(false)}
        onConfirm={handleCancelOrder}
        title={t('drawer.cancelOrder')}
        itemName={order?.orderNo || ''}
        processing={processingAction}
        documentType="sales_order"
        restaurantCaptions
      />
    </>
  )
}

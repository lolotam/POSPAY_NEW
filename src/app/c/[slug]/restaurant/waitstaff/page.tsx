'use client'
import { Button as StationButton } from '@ui-sdk/react/button'

import { useTranslations } from 'next-intl'
import { CancellationReasonModal } from '@/components/modals/CancellationReasonModal'
import { FirstOrderItem, type InitialLine } from '@/components/restaurant/FirstOrderItem'
import { useState, useCallback, useEffect } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { useFormatting } from '@/hooks/useFormatting'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useCurrency } from '@/hooks/useCurrency'
import { useParams } from 'next/navigation'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { type RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { useAllowedOrderTypes } from '@/hooks/usePermission'
import { useSession } from 'next-auth/react'
import {
  Users, Clock, Plus, ChevronRight, ChevronDown, ChevronUp,
  UtensilsCrossed, AlertCircle, CheckCircle, Minus, Search,
  Coffee, ShoppingBag, Truck, MessageSquare, Car
} from 'lucide-react'
import { useRealtimeData } from '@/hooks'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'

interface TableInfo {
  id: string
  name: string
  area: string | null
  capacity: number
  status: string
  serverId: string | null
  currentOrderId: string | null
  occupiedAt: string | null
}

interface OrderItem {
  sentQuantity?: number
  id: string
  itemName: string
  quantity: number
  unitPrice: string
  modifiers: unknown
  notes: string | null
  status: string | null
}

interface ActiveOrder {
  updatedAt: string
  id: string
  orderNo: string
  tableId: string | null
  orderType: string
  status: string
  customerCount: number
  subtotal: string
  total: string
  createdAt: string
  items: OrderItem[]
  table: { name: string } | null
}

interface MenuItem {
  id: string
  name: string
  sellingPrice: string
  category: string | null
}

const statusColors: Record<string, string> = {
  available: 'bg-pp-success-soft text-pp-success border-pp-success/30',
  occupied: 'bg-pp-danger-soft text-pp-danger border-pp-danger/30',
  reserved: 'bg-pp-info-soft text-pp-info border-pp-info/30',
  unavailable: 'bg-pp-surface-2 text-pp-fg-soft border-pp-border',
}

const orderStatusColors: Record<string, string> = {
  open: 'bg-pp-info-soft text-pp-info',
  closed: 'bg-pp-warning-soft text-pp-warning',
  completed: 'bg-pp-success-soft text-pp-success',
}

/**
 * The legacy sentence of a refusal, and the code that names the outcome.
 *
 * The routes of the restaurant name most of their refusals by a code. The
 * few that still answer with the English sentence are mapped here, so the
 * screen never shows the prose of the server.
 */
const LEGACY_REFUSAL_CODES: Record<string, string> = {
  'Shift closed': 'SHIFT_NOT_OPEN',
  'This shift is not open': 'SHIFT_NOT_OPEN',
  'This shift is not open.': 'SHIFT_NOT_OPEN',
  'A cash sale needs an open shift: open a shift before you sell': 'OPEN_SHIFT_REQUIRED',
}

export default function WaitstaffPage() {
  const { currency } = useCurrency()
  const params = useParams()
  void params.slug
  const { data: session } = useSession()
  const company = useCompanyOptional()
  const userId = company?.userId ?? session?.user?.id
  const role = company?.role ?? session?.user?.role
  // The order types the person may take, as the server decided them.
  const orderTypesOfRole = useAllowedOrderTypes()
  const isManager = role === 'owner' || role === 'manager' || role === 'system_manager'
  // May the person touch an order that is ALREADY stored with this type? The
  // waiter never edits the takeaway of the counter, so the buttons of those
  // orders are never shown to him.
  const mayTouchOrder = useCallback((orderType: string) =>
    orderTypesOfRole.includes(orderType as RestaurantOrderType), [orderTypesOfRole])

  const [loading, setLoading] = useState(true)
  const [tables, setTables] = useState<TableInfo[]>([])
  const t = useTranslations('restaurant')
  const tNav = useTranslations('nav')
  const { describe, describeStatus } = useErrorDisplay()
  const formatting = useFormatting()
  const moneyLocale = useMoneyLocale()
  const [withdrawLine,setWithdrawLine] = useState<{name:string;run:(reason:string)=>void} | null>(null)
  const [activeOrders, setActiveOrders] = useState<ActiveOrder[]>([])
  const [selectedTable, setSelectedTable] = useState<TableInfo | null>(null)
  const [firstItem, setFirstItem] = useState<InitialLine | null>(null)
  const [showNewOrder, setShowNewOrder] = useState(false)
  const [showAddItem, setShowAddItem] = useState(false)
  const [activeOrderForTable, setActiveOrderForTable] = useState<ActiveOrder | null>(null)

  // New order form
  const [newOrderType, setNewOrderType] = useState<string>('dine_in')
  const [newOrderCustomerCount, setNewOrderCustomerCount] = useState(1)
  const [creatingOrder, setCreatingOrder] = useState(false)

  // Add item form
  const [menuItems, setMenuItems] = useState<MenuItem[]>([])
  const [menuSearch, setMenuSearch] = useState('')
  const [addingItem, setAddingItem] = useState(false)
  const [itemNotes, setItemNotes] = useState('')
  const [expandedOrders, setExpandedOrders] = useState<Set<string>>(new Set())

  // View mode: 'tables' or 'orders'
  const [viewMode, setViewMode] = useState<'tables' | 'orders'>('tables')

  const fetchData = useCallback(async () => {
    if (!userId) return
    try {
      // Fetch tables assigned to this server + all tables if owner/manager
      const [tablesRes, ordersRes] = await Promise.all([
        fetch(`/api/restaurant-tables?all=true&pageSize=100`),
        fetch(`/api/restaurant-orders?status=open&pageSize=100&all=true`),
      ])

      if (tablesRes.ok) {
        const tablesData = await tablesRes.json()
        const allTables = Array.isArray(tablesData) ? tablesData : (tablesData.data || [])
        // Filter to show tables assigned to current server, or all tables for managers
        const myTables = isManager
          ? allTables.filter((t: TableInfo) => t.status !== 'unavailable')
          : allTables.filter((t: TableInfo) => t.serverId === userId || !t.serverId)
        setTables(myTables)
      }

      if (ordersRes.ok) {
        const ordersData = await ordersRes.json()
        const allOrders = Array.isArray(ordersData) ? ordersData : (ordersData.data || [])
        setActiveOrders(allOrders)
      }
    } catch {
      // silent
    } finally {
      setLoading(false)
    }
  }, [userId, isManager])

  const { isRealtime } = useRealtimeData(fetchData, {
    entityType: ['restaurant-order', 'table', 'kitchen-order'], refreshOnMount: false,
  })

  useEffect(() => {
    fetchData()
  }, [fetchData])

  /** The label of a stored order status; the stored value stays English. */
  function orderStatusLabel(status: string): string {
    switch (status) {
      case 'open':
        return t('orderStatus.open')
      case 'closed':
        return t('orderStatus.closed')
      case 'completed':
        return t('orderStatus.completed')
      case 'cancelled':
        return t('orderStatus.cancelled')
      default:
        return status
    }
  }

  // Get active order for a specific table
  const getTableOrder = useCallback((tableId: string) => {
    return activeOrders.find(o => o.tableId === tableId && o.status === 'open')
  }, [activeOrders])

  // Create new order for table
  const handleCreateOrder = async () => {
    if (!firstItem) return
    setCreatingOrder(true)
    try {
      // Station 1.8: the id of the open shift of the waiter is NOT sent with
      // the order. The screen fetched it once when it opened, so a shift that
      // was closed in the meantime was sent again and every new order was
      // refused with SHIFT_NOT_OPEN. The server looks the open shift of the
      // actor up on every request, so the order always follows the shift that
      // is open NOW.
      const res = await fetch('/api/restaurant-orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [firstItem],
          tableId: newOrderType === 'dine_in' ? selectedTable?.id : undefined,
          orderType: newOrderType,
          customerCount: newOrderCustomerCount,
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(serverErrorMessage(data, res.status))
      }
      const order = await res.json()
      toast.success(t('waitstaff.messages.orderCreated', { orderNo: order.orderNo }))
      setFirstItem(null)
      setShowNewOrder(false)
      setSelectedTable(null)
      setNewOrderCustomerCount(1)
      fetchData()
      // Open the order to add items
      setActiveOrderForTable(order)
      setShowAddItem(true)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('waitstaff.messages.createFailed'))
    } finally {
      setCreatingOrder(false)
    }
  }

  // Add item to order
  const handleAddItem = async (item: MenuItem) => {
    if (!activeOrderForTable) return
    setAddingItem(true)
    try {
      const res = await fetch(`/api/restaurant-orders/${activeOrderForTable.id}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          expectedUpdatedAt: activeOrderForTable.updatedAt,
          itemId: item.id,
          itemName: item.name,
          quantity: 1,
          unitPrice: item.sellingPrice,
          notes: itemNotes || null,
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(serverErrorMessage(data, res.status))
      }
      setActiveOrderForTable(await res.json())
      toast.success(t('waitstaff.messages.itemAdded', { name: item.name }))
      setItemNotes('')
      fetchData()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('waitstaff.messages.addItemFailed'))
    } finally {
      setAddingItem(false)
    }
  }

  /**
   * The sentence of a refusal.
   *
   * The server names the outcome by its code. The code is read first, then the
   * legacy sentence of the few routes that still answer with one, then the
   * shared helper of the errors. The prose of the server never reaches the
   * screen.
   */
  function serverErrorMessage(data: { error?: string; code?: string } | null, status: number): string {
    const code = data?.code ?? LEGACY_REFUSAL_CODES[data?.error ?? '']
    if (code) {
      // The refusals of the restaurant come first, then the ones of the drawer.
      const own = `errors.${code}` as 'errors.TABLE_UNAVAILABLE'
      if (t.has(own)) return t(own)
      const drawer = `drawer.settleErrors.${code}` as 'drawer.settleErrors.SHIFT_NOT_OPEN'
      if (t.has(drawer)) return t(drawer)
    }
    const descriptor = resolveErrorDescriptor(data)
    if (descriptor) return describe(descriptor)
    return describeStatus(status)
  }
  // Update item quantity
  const handleUpdateItemQty = async (orderId: string, itemId: string, newQty: number, cancellationReason?: string) => {
    if (newQty < 1) return
    const order = activeOrders.find(row=>row.id === orderId)
    if (!order) return
    const target = order.items.find(row=>row.id===itemId)
    if (!cancellationReason && target && (target.sentQuantity ?? 0) > newQty) {
      setWithdrawLine({name:target.itemName,run:reason=>void handleUpdateItemQty(orderId, itemId,newQty,reason)})
      return
    }
    try {
      const res = await fetch(`/api/restaurant-orders/${orderId}/items/${itemId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ expectedUpdatedAt:order.updatedAt, cancellationReason, quantity:newQty }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(serverErrorMessage(data, res.status))
      }
      if (cancellationReason) toast.success(t('drawer.withdrawalConfirmed'))
      fetchData()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('waitstaff.messages.quantityFailed'))
    }
  }

  // Remove item from order
  const handleRemoveItem = async (orderId: string, itemId: string, cancellationReason?: string) => {
    const order = activeOrders.find(row=>row.id === orderId)
    if (!order) return
    const target = order.items.find(row=>row.id===itemId)
    if (!cancellationReason && target && (target.sentQuantity ?? 0) > 0) {
      setWithdrawLine({name:target.itemName,run:reason=>void handleRemoveItem(orderId, itemId,reason)})
      return
    }
    try {
      const res = await fetch(`/api/restaurant-orders/${orderId}/items/${itemId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ expectedUpdatedAt:order.updatedAt, cancellationReason }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(serverErrorMessage(data, res.status))
      }
      toast.success(t(cancellationReason ? 'drawer.withdrawalConfirmed' : 'waitstaff.messages.itemRemoved'))
      fetchData()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('waitstaff.messages.itemRemoveFailed'))
    }
  }

  // Fetch menu items for adding
  const fetchMenuItems = useCallback(async (search: string) => {
    try {
      const params = new URLSearchParams({ pageSize: '20', type: 'product' })
      if (search) params.set('search', search)
      const res = await fetch(`/api/items?${params}`)
      if (res.ok) {
        const data = await res.json()
        setMenuItems(Array.isArray(data) ? data : (data.data || []))
      }
    } catch {
      // silent
    }
  }, [])

  useEffect(() => {
    if (showAddItem) {
      fetchMenuItems(menuSearch)
    }
  }, [showAddItem, menuSearch, fetchMenuItems])

  // Toggle order expansion
  const toggleOrder = (orderId: string) => {
    setExpandedOrders(prev => {
      const next = new Set(prev)
      if (next.has(orderId)) next.delete(orderId)
      else next.add(orderId)
      return next
    })
  }

  // The relative time of a row, in the language of the screen
  const timeAgo = (dateStr: string) => formatting.formatRelativeTime(dateStr)

  if (loading) return <PageLoading />

  const assignedTables = tables.filter(t => isManager ? !!t.serverId : t.serverId === userId)
  const occupiedTables = tables.filter(t => t.status === 'occupied')
  const availableTables = tables.filter(t => t.status === 'available' || t.status === 'reserved')
  const myOrders = activeOrders.filter(o => o.status === 'open')

  return (
    <div className="min-h-dvh bg-pp-bg pb-20">
      {/* Header */}
      <div className="bg-pp-surface border-b border-pp-border sticky top-0 z-10">
        <div className="px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-lg font-bold text-pp-fg">{tNav('labels.waitstaff')}</h1>
              <p className="text-xs text-pp-fg-muted">
                {t('waitstaff.summary', { tables: formatting.formatCount(assignedTables.length), orders: formatting.formatCount(myOrders.length) })}
                {isRealtime && <span className="ms-1 text-pp-success">&#9679;</span>}
              </p>
            </div>
            <StationButton
              onClick={() => {
                setSelectedTable(null)
                setShowNewOrder(true)
              }}
              className="max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-2 bg-pp-primary text-pp-primary-fg rounded text-sm font-medium hover:bg-pp-primary-hover active:bg-pp-primary-hover transition-colors"
            >
              <Plus className="h-4 w-4" />
              {t('waitstaff.newOrder')}
            </StationButton>
          </div>

          {/* View toggle */}
          <div className="flex gap-1 mt-3 bg-pp-surface-2 rounded p-0.5">
            <StationButton
              onClick={() => setViewMode('tables')}
              className={`max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-sm font-medium transition-colors ${
                viewMode === 'tables'
                  ? 'bg-pp-surface text-pp-fg shadow-pp-xs'
                  : 'text-pp-fg-muted'
              }`}
            >
              <UtensilsCrossed className="h-3.5 w-3.5" />
              {t('waitstaff.tables')}
            </StationButton>
            <StationButton
              onClick={() => setViewMode('orders')}
              className={`max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-sm font-medium transition-colors ${
                viewMode === 'orders'
                  ? 'bg-pp-surface text-pp-fg shadow-pp-xs'
                  : 'text-pp-fg-muted'
              }`}
            >
              <Coffee className="h-3.5 w-3.5" />
              {t('waitstaff.orders', { count: myOrders.length, countText: formatting.formatCount(myOrders.length) })}
            </StationButton>
          </div>
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-2 px-4 py-3">
        <div className="bg-pp-surface rounded border border-pp-border p-3 text-center">
          <div className="text-2xl font-bold text-pp-success tabular-nums">{formatting.formatCount(availableTables.length)}</div>
          <div className="text-[10px] text-pp-fg-muted uppercase tracking-wide">{t('tableStatus.available')}</div>
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-3 text-center">
          <div className="text-2xl font-bold text-pp-danger tabular-nums">{formatting.formatCount(occupiedTables.length)}</div>
          <div className="text-[10px] text-pp-fg-muted uppercase tracking-wide">{t('tableStatus.occupied')}</div>
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-3 text-center">
          <div className="text-2xl font-bold text-pp-info tabular-nums">{formatting.formatCount(myOrders.length)}</div>
          <div className="text-[10px] text-pp-fg-muted uppercase tracking-wide">{t('waitstaff.active')}</div>
        </div>
      </div>

      {/* Tables View */}
      {viewMode === 'tables' && (
        <div className="px-4 space-y-2">
          {tables.length === 0 ? (
            <div className="text-center py-12 text-pp-fg-muted">
              <UtensilsCrossed className="h-12 w-12 mx-auto mb-3 opacity-30" />
              <p className="font-medium">{t('waitstaff.noTablesAssigned')}</p>
              <p className="text-sm mt-1">{t('waitstaff.noTablesAssignedHint')}</p>
            </div>
          ) : (
            tables.map(table => {
              const order = getTableOrder(table.id)
              return (
                <div
                  key={table.id}
                  className={`bg-pp-surface rounded border border-pp-border overflow-hidden ${
                    table.status === 'occupied' ? 'border-s-4 border-s-pp-danger' : ''
                  }`}
                >
                  <div
                    className="flex items-center justify-between p-3 cursor-pointer active:bg-pp-surface-2"
                    onClick={() => {
                      if (order) {
                        setActiveOrderForTable(order)
                        toggleOrder(order.id)
                      } else if (table.status === 'available' || table.status === 'reserved') {
                        setSelectedTable(table)
                        setShowNewOrder(true)
                      }
                    }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`h-10 w-10 rounded flex items-center justify-center text-sm font-bold border flex-shrink-0 ${statusColors[table.status] || statusColors.unavailable}`}>
                        {table.name.replace(/[^0-9]/g, '') || table.name.slice(0, 2)}
                      </div>
                      <div className="min-w-0">
                        <div className="font-medium text-pp-fg text-sm truncate">{table.name}</div>
                        <div className="flex items-center flex-wrap gap-2 text-xs text-pp-fg-muted">
                          <span className="flex items-center gap-0.5">
                            <Users className="h-3 w-3" /> {table.capacity}
                          </span>
                          {table.area && <span>{table.area}</span>}
                          {table.occupiedAt && (
                            <span className="flex items-center gap-0.5">
                              <Clock className="h-3 w-3" /> {timeAgo(table.occupiedAt)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      {order && (
                        <span className="text-xs font-medium text-pp-accent">
                          <bdi dir="ltr">{order.orderNo}</bdi>
                        </span>
                      )}
                      {table.status === 'available' ? (
                        <Plus className="h-5 w-5 text-pp-success" />
                      ) : (
                        <ChevronRight className="h-5 w-5 text-pp-fg-muted rtl:-scale-x-100" />
                      )}
                    </div>
                  </div>

                  {/* Expanded order items */}
                  {order && expandedOrders.has(order.id) && (
                    <div className="border-t border-pp-border bg-pp-surface-2 p-3">
                      <div className="flex items-center justify-between mb-2 gap-2">
                        <span className="text-xs font-medium text-pp-fg-muted tabular-nums">
                          {t('waitstaff.itemsCount', { count: order.items?.length || 0, countText: formatting.formatCount(order.items?.length || 0) })}
                          {' · '}
                          <bdi>{t('waitstaff.total', { amount: displayMoney(Number(order.total), currency, { symbol: true, locale: moneyLocale }) })}</bdi>
                        </span>
                        {mayTouchOrder(order.orderType) && (
                        <StationButton
                          onClick={(e) => {
                            e.stopPropagation()
                            setActiveOrderForTable(order)
                            setShowAddItem(true)
                          }}
                          className="max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 text-xs px-2.5 py-1 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover rounded font-medium"
                        >
                          + {t('waitstaff.addItem')}
                        </StationButton>
                        )}
                      </div>
                      {order.items?.map(item => (
                        <div key={item.id} className="flex items-center justify-between py-1.5 border-b border-pp-border last:border-0">
                          <div className="flex-1 min-w-0">
                            <div className="text-sm text-pp-fg truncate">{item.itemName}</div>
                            {item.notes && (
                              <div className="text-xs text-pp-warning flex items-center gap-0.5">
                                <MessageSquare className="h-3 w-3" /> {item.notes}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2 ms-2">
                            <StationButton
                              onClick={(e) => {
                                e.stopPropagation()
                                if (item.quantity > 1) handleUpdateItemQty(order.id, item.id, item.quantity - 1)
                                else handleRemoveItem(order.id, item.id)
                              }}
                              disabled={!mayTouchOrder(order.orderType)}
                              className="min-h-[44px] min-w-[44px] xl:min-h-6 xl:min-w-6 h-6 w-6 flex items-center justify-center rounded-full bg-pp-surface-3 text-pp-fg-soft disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <Minus className="h-3 w-3" />
                            </StationButton>
                            <span className="text-sm font-medium w-5 text-center text-pp-fg tabular-nums">{item.quantity}</span>
                            <StationButton
                              onClick={(e) => {
                                e.stopPropagation()
                                handleUpdateItemQty(order.id, item.id, item.quantity + 1)
                              }}
                              disabled={!mayTouchOrder(order.orderType)}
                              className="min-h-[44px] min-w-[44px] xl:min-h-6 xl:min-w-6 h-6 w-6 flex items-center justify-center rounded-full bg-pp-primary text-pp-primary-fg disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <Plus className="h-3 w-3" />
                            </StationButton>
                            <span className="text-xs text-pp-fg-muted w-14 text-end tabular-nums">
                              <bdi>{displayMoney((Number(item.unitPrice) * item.quantity), currency, { symbol: true, locale: moneyLocale })}</bdi>
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      )}

      {/* Orders View */}
      {viewMode === 'orders' && (
        <div className="px-4 space-y-2">
          {myOrders.length === 0 ? (
            <div className="text-center py-12 text-pp-fg-muted">
              <Coffee className="h-12 w-12 mx-auto mb-3 opacity-30" />
              <p className="font-medium">{t('waitstaff.noActiveOrders')}</p>
              <p className="text-sm mt-1">{t('waitstaff.noActiveOrdersHint')}</p>
            </div>
          ) : (
            myOrders.map(order => (
              <div key={order.id} className="bg-pp-surface rounded border border-pp-border overflow-hidden">
                <StationButton
                  onClick={() => toggleOrder(order.id)}
                  className="max-lg:min-w-[44px] min-h-[44px] w-full flex items-center justify-between p-3 text-start active:bg-pp-surface-2"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {order.orderType === 'dine_in' && <UtensilsCrossed className="h-4 w-4 text-pp-info" />}
                      {order.orderType === 'takeaway' && <ShoppingBag className="h-4 w-4 text-pp-warning" />}
                      {order.orderType === 'delivery' && <Truck className="h-4 w-4 text-pp-accent" />}
                      {order.orderType === 'drive_through' && <Car className="h-4 w-4 text-pp-success" />}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm text-pp-fg"><bdi dir="ltr">{order.orderNo}</bdi></span>
                        {order.table && (
                          <span className="text-xs px-1.5 py-0.5 bg-pp-surface-2 rounded text-pp-fg-soft">
                            {order.table.name}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-pp-fg-muted">
                        {t('waitstaff.itemsCount', { count: order.items?.length || 0, countText: formatting.formatCount(order.items?.length || 0) })}
                        {' · '}
                        {timeAgo(order.createdAt)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-sm font-semibold text-pp-fg tabular-nums">
                      <bdi>{displayMoney(Number(order.total), currency, { symbol: true, locale: moneyLocale })}</bdi>
                    </span>
                    {expandedOrders.has(order.id) ? (
                      <ChevronUp className="h-4 w-4 text-pp-fg-muted" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-pp-fg-muted" />
                    )}
                  </div>
                </StationButton>

                {expandedOrders.has(order.id) && (
                  <div className="border-t border-pp-border bg-pp-surface-2 p-3">
                    <div className="flex items-center justify-between mb-2">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${orderStatusColors[order.status] || ''}`}>
                        {orderStatusLabel(order.status)}
                      </span>
                      {mayTouchOrder(order.orderType) && (
                      <StationButton
                        onClick={() => {
                          setActiveOrderForTable(order)
                          setShowAddItem(true)
                        }}
                        className="max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 text-xs px-2.5 py-1 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover rounded font-medium"
                      >
                        + {t('waitstaff.addItem')}
                      </StationButton>
                      )}
                    </div>
                    {order.items?.map(item => (
                      <div key={item.id} className="flex items-center justify-between py-1.5 border-b border-pp-border last:border-0">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm text-pp-fg">{item.itemName}</span>
                            {item.status === 'ready' && <CheckCircle className="h-3 w-3 text-pp-success" />}
                            {item.status === 'preparing' && <Clock className="h-3 w-3 text-pp-warning" />}
                            {item.status === 'pending' && <AlertCircle className="h-3 w-3 text-pp-fg-muted" />}
                          </div>
                          {item.notes && (
                            <div className="text-xs text-pp-warning">{item.notes}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-2 ms-2">
                          <StationButton
                            onClick={() => {
                              if (item.quantity > 1) handleUpdateItemQty(order.id, item.id, item.quantity - 1)
                              else handleRemoveItem(order.id, item.id)
                            }}
                            disabled={!mayTouchOrder(order.orderType)}
                            className="min-h-[44px] min-w-[44px] xl:min-h-6 xl:min-w-6 h-6 w-6 flex items-center justify-center rounded-full bg-pp-surface-3 text-pp-fg-soft disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Minus className="h-3 w-3" />
                          </StationButton>
                          <span className="text-sm font-medium w-5 text-center text-pp-fg tabular-nums">{item.quantity}</span>
                          <StationButton
                            onClick={() => handleUpdateItemQty(order.id, item.id, item.quantity + 1)}
                            disabled={!mayTouchOrder(order.orderType)}
                            className="min-h-[44px] min-w-[44px] xl:min-h-6 xl:min-w-6 h-6 w-6 flex items-center justify-center rounded-full bg-pp-primary text-pp-primary-fg disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Plus className="h-3 w-3" />
                          </StationButton>
                          <span className="text-xs text-pp-fg-muted w-14 text-end tabular-nums">
                            <bdi>{displayMoney((Number(item.unitPrice) * item.quantity), currency, { symbol: true, locale: moneyLocale })}</bdi>
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* New Order Modal */}
      <CancellationReasonModal listedOnly restaurantCaptions documentType="sales_order"
        title={t('drawer.withdraw')} isOpen={!!withdrawLine} itemName={withdrawLine?.name}
        onClose={() => setWithdrawLine(null)}
        onConfirm={reason => {withdrawLine?.run(reason);setWithdrawLine(null)}} />
      <Modal
        isOpen={showNewOrder}
        onClose={() => {
          if (!creatingOrder) setShowNewOrder(false)
        }}
        title={<span className="text-lg font-bold text-pp-fg">{t('waitstaff.newOrder')}</span>}
        size="sm"
        footer={
          <Button
            type="button"
            variant="default"
            onClick={handleCreateOrder}
            disabled={creatingOrder || !firstItem}
            className="h-auto min-h-[44px] xl:min-h-0 w-full py-3 bg-pp-primary text-pp-primary-fg rounded-md font-medium text-sm hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
          >
            {creatingOrder ? t('waitstaff.creating') : t('waitstaff.createOrder')}
          </Button>
        }
      >
        <div>
          <FirstOrderItem value={firstItem} onChange={setFirstItem} />
          {/* Table selection (if not pre-selected). A table belongs to an
              order of the restaurant: the order of the cars and the takeaway
              have no table, so the picker is hidden for them. */}
          {!selectedTable && newOrderType === 'dine_in' && (
            <div className="mb-4">
              <label className="text-sm font-medium text-pp-fg-soft mb-1 block">{t('waitstaff.selectTable')}</label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-40 overflow-y-auto">
                {tables.filter(t => t.status === 'available' || t.status === 'reserved').map(t => (
                  <StationButton
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTable(t)}
                    className="max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 p-2 rounded border border-pp-border text-pp-fg-soft hover:border-pp-accent text-center text-sm font-medium transition-colors"
                  >
                    {t.name}
                  </StationButton>
                ))}
              </div>
              {tables.filter(t => t.status === 'available' || t.status === 'reserved').length === 0 && (
                <p className="text-sm text-pp-fg-muted text-center py-4">{t('waitstaff.noAvailableTables')}</p>
              )}
            </div>
          )}

          {selectedTable && newOrderType === 'dine_in' && (
            <div className="mb-4 p-2 bg-pp-accent-soft rounded text-sm text-pp-accent-soft-fg">
              {t('waitstaff.tableCaption', { name: selectedTable.name, capacity: formatting.formatCount(selectedTable.capacity) })}
            </div>
          )}

          {/* Order type */}
          <div className="mb-4">
            <label className="text-sm font-medium text-pp-fg-soft mb-1 block">{t('waitstaff.orderType')}</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { value: 'dine_in', label: t('printing.dine_in'), icon: UtensilsCrossed },
                { value: 'takeaway', label: t('printing.takeaway'), icon: ShoppingBag },
                { value: 'delivery', label: t('printing.delivery'), icon: Truck },
                { value: 'drive_through', label: t('printing.drive_through'), icon: Car },
              ].map(type => {
                // A type the role of the person may not take is closed, and
                // it says why.
                const blocked = !orderTypesOfRole.includes(type.value as RestaurantOrderType)
                return (
                <StationButton
                  key={type.value}
                  type="button"
                  disabled={blocked}
                  title={blocked ? t('waitstaff.orderTypeNotAllowed') : undefined}
                  onClick={() => setNewOrderType(type.value)}
                  className={`max-lg:min-w-[44px] min-h-[44px] flex flex-col items-center gap-1 p-3 rounded border text-sm font-medium transition-colors ${
                    newOrderType === type.value
                      ? 'border-pp-accent bg-pp-accent-soft text-pp-accent-soft-fg'
                      : 'border-pp-border text-pp-fg-muted'
                  } ${blocked ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  <type.icon className="h-5 w-5" />
                  {type.label}
                </StationButton>
                )
              })}
            </div>
          </div>

          {/* Guest count */}
          <div className="mb-2">
            <label className="text-sm font-medium text-pp-fg-soft mb-1 block">{t('waitstaff.guests')}</label>
            <div className="flex items-center gap-3">
              <StationButton
                type="button"
                onClick={() => setNewOrderCustomerCount(Math.max(1, newOrderCustomerCount - 1))}
                className="min-h-[44px] min-w-[44px] h-10 w-10 rounded-full bg-pp-surface-2 text-pp-fg flex items-center justify-center"
              >
                <Minus className="h-4 w-4" />
              </StationButton>
              <span className="text-2xl font-bold text-pp-fg w-10 text-center tabular-nums">
                {formatting.formatCount(newOrderCustomerCount)}
              </span>
              <StationButton
                type="button"
                onClick={() => setNewOrderCustomerCount(newOrderCustomerCount + 1)}
                className="min-h-[44px] min-w-[44px] h-10 w-10 rounded-full bg-pp-surface-2 text-pp-fg flex items-center justify-center"
              >
                <Plus className="h-4 w-4" />
              </StationButton>
            </div>
          </div>
        </div>
      </Modal>

      {/* Add Item Sheet */}
      <Modal
        isOpen={Boolean(showAddItem && activeOrderForTable)}
        onClose={() => {
          if (!addingItem) {
            setShowAddItem(false)
            setMenuSearch('')
          }
        }}
        title={
          <div>
            <div className="font-bold text-pp-fg">{t('drawer.addItems')}</div>
            {activeOrderForTable && (
              <p className="text-xs font-normal text-pp-fg-muted">
                {t('waitstaff.orderNumber', { orderNo: activeOrderForTable.orderNo })}
                {activeOrderForTable.table && ` - ${activeOrderForTable.table.name}`}
              </p>
            )}
          </div>
        }
        size="md"
        footer={
          activeOrderForTable && activeOrderForTable.items && activeOrderForTable.items.length > 0 ? (
            <div className="flex items-center justify-between text-sm">
              <span className="text-pp-fg-muted">
                {t('waitstaff.itemsInOrder', { count: activeOrderForTable.items.length, countText: formatting.formatCount(activeOrderForTable.items.length) })}
              </span>
              <span className="font-bold text-pp-fg tabular-nums">
                {t('waitstaff.total', { amount: displayMoney(Number(activeOrderForTable.total), currency, { symbol: true, locale: moneyLocale }) })}
              </span>
            </div>
          ) : undefined
        }
      >
        <div className="space-y-3">
          {/* Search */}
          <div className="relative">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-pp-fg-muted pointer-events-none" />
            <Input
              type="text"
              value={menuSearch}
              onChange={e => setMenuSearch(e.target.value)}
              placeholder={t('drawer.searchPlaceholder')}
              className="h-auto min-h-[44px] xl:min-h-0 w-full ps-9 pe-3 py-2.5 bg-pp-surface-2 dark:bg-pp-surface-2 border border-pp-border rounded text-sm text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-2 focus-visible:ring-pp-ring"
              autoFocus
            />
          </div>

          {/* Notes input */}
          <div>
            <Input
              type="text"
              value={itemNotes}
              onChange={e => setItemNotes(e.target.value)}
              placeholder={t('waitstaff.instructionsPlaceholder')}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-1.5 bg-pp-warning-soft dark:bg-pp-warning-soft border border-pp-warning/40 rounded text-sm text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-2 focus-visible:ring-pp-ring"
            />
          </div>

          {/* Menu items */}
          <div className="max-h-[45dvh] overflow-y-auto space-y-1">
            {menuItems.length === 0 ? (
              <div className="text-center py-8 text-pp-fg-muted">
                <Search className="h-8 w-8 mx-auto mb-2 opacity-30" />
                <p className="text-sm">{t('waitstaff.searchMenuItems')}</p>
              </div>
            ) : (
              menuItems.map(item => (
                <StationButton
                  key={item.id}
                  type="button"
                  onClick={() => handleAddItem(item)}
                  disabled={addingItem}
                  className="max-lg:min-w-[44px] min-h-[44px] w-full flex items-center justify-between p-3 rounded hover:bg-pp-surface-2 active:bg-pp-surface-3 transition-colors text-start"
                >
                  <div>
                    <div className="text-sm font-medium text-pp-fg">{item.name}</div>
                    {item.category && (
                      <div className="text-xs text-pp-fg-muted">{item.category}</div>
                    )}
                  </div>
                  <div className="text-sm font-semibold text-pp-fg tabular-nums">
                    <bdi>{displayMoney(Number(item.sellingPrice), currency, { symbol: true, locale: moneyLocale })}</bdi>
                  </div>
                </StationButton>
              ))
            )}
          </div>
        </div>
      </Modal>
    </div>
  )
}

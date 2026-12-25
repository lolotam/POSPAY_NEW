'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { recoverPaid } from '@/lib/pos/restaurant-queue'
import { restaurantCommandSucceeded } from '@/lib/pos/checkout-intent'
import { useTranslations } from 'next-intl'
import { addMoney, compareMoney, moneyInputStep, mulMoney } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Drawer } from '@/components/ui/modal'
import { Button as LineButton } from '@ui-sdk/react/button'
import { FormInput } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'
import {useRealtimeData} from '@/hooks/useRealtimeData'
import {useDebouncedValue} from '@/hooks/useDebounce'
import { CancellationReasonModal } from '@/components/modals'
import { restaurantReasonKey } from '@/components/modals/cancellation-reasons'
import { OrderSettleDialog } from '@/components/restaurant/OrderSettleDialog'
import { ServiceChargeRow, serviceChargeView } from '@/components/restaurant/ServiceChargeRow'
import { RemoveServiceChargeDialog } from '@/components/restaurant/RemoveServiceChargeDialog'
import { KitchenStationProgress } from './KitchenStationProgress'
import { deriveOrderStationProgress, hasVisibleStationProgress, type OrderStationProgress } from '@/lib/pos/kitchen-station-progress'
import {
  DeliveryRefusal,
  isDeliveryDecisionRefusal,
  type DeliveryRefusalPayload,
} from '@/components/pos/DeliveryRefusal'
import {
  Plus, Trash2, Search, Minus, Users, ChefHat,
  Clock, CheckCircle, XCircle, AlertCircle, Loader2
} from 'lucide-react'
import { isItemAvailable, formatAvailabilityWindow } from '@/lib/utils/menu-availability'
import { namedPaymentRefusal } from '@/lib/pos/payment-refusal'
import { DeliveryQuote, type DeliveryQuoteValue } from '@/components/pos/DeliveryQuote'
import { useAllowedOrderTypes, usePermission, usePermissionsPending, useResolvedPermission } from '@/hooks/usePermission'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'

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
  modifiers: { id?: string; name?: string }[]
  sentQuantity?: number
  unsentQuantity?: number
  voidedQuantity?: number
  notes: string | null
  status: string | null
}

import { BillSplitPanel } from '../pos/BillSplitPanel'
import { OrderReceipt } from './OrderReceipt'
import { acceptedPublicOrderNumber, type StaffCollectionState } from '@/lib/restaurant/customer-display/contracts'
import type { RestaurantOrderSplitResponse } from '@/app/api/restaurant-orders/[id]/route'
import { OrderPrintActions } from './KitchenPrintActions'
import { PickupAction } from './customer-display/PickupAction'

type OrderDocuments = React.ComponentProps<typeof OrderPrintActions>['order']
interface Order extends OrderDocuments {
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
  deliveryFee?: string | null
  servicePolicyRevision?: number | null
  serviceRateBps?: number | null
  serviceBase?: string | null
  serviceAmount?: string | null
  serviceCurrency?: string | null
  serviceRemovedAt?: string | null
  serviceRemovedAmount?: string | null
  serviceRemovalId?: string | null
  deliveryPolicyState?: string | null
  deliveryAddress?: string | null
  deliveryPhone?: string | null
  deliveryNotes?: string | null
  deliveryAreaId?: string | null
  deliveryAreaName?: string | null
  invoiceTotal?: string | null
  /**
   * What the table still owes on its invoice (B9/R2, HIGH-1).
   *
   * A table that was put on the account of a customer is completed with an
   * invoice that is not paid: the balance stays here, and the drawer
   * collects it.
   */
  pendingOfflineActionId?:string|null
  paid?:boolean
  saleId?:string|null
  canOpenPos?:boolean
  splitMode?:string|null
  split?: RestaurantOrderSplitResponse | null
  outstanding?: string | null
  collection?: StaffCollectionState | null
  paymentVerificationPending?: boolean
  stationProgress?: OrderStationProgress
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
  initialDelivery?: DeliveryQuoteValue
  posPath?:string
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
  initialDelivery,
  posPath, onClose,
  onOrderUpdated,
}: OrderDetailDrawerProps) {
  const t = useTranslations('restaurant')
  const tPos = useTranslations('pos')
  const tSales = useTranslations('sales')
  const offlinePayment = useTranslations('posCheckout.offlineCash')
  const checkoutErrors = useTranslations('posCheckout')
  const { currency } = useCurrency()
  // The permissions and the order types of the person, as the server decided
  // them. The order of the drawer is already stored: its type is the one that
  // counts, so the waiter never opens the controls of the takeaway of the
  // counter.
  const canTakeOrders = usePermission('takeRestaurantOrders')
  const canCreateSales = usePermission('createSales')
  // The cancellation of an order is the work of the station of the
  // restaurant: the button is only there for the people who drive it.
  const canManageOrders = usePermission('manageRestaurantOrders')
  // Full removal of the service charge is controlled by its own effective
  // permission; it fails closed while the server answer is pending or absent.
  const canRemoveServiceCharge = useResolvedPermission('removeServiceCharge')
  const permissionsPending = usePermissionsPending()
  const allowedOrderTypes = useAllowedOrderTypes()
  const orderTypeLabels: Record<string, string> = {
    dine_in: tPos('orderType.dineIn'),
    takeaway: tPos('orderType.takeaway'),
    delivery: tPos('orderType.delivery'),
    drive_through: tPos('orderType.driveThrough'),
  }

  const [withdrawLine,setWithdrawLine] = useState<{name:string;run:(reason:string)=>void} | null>(null)
  const [freshSale,setFreshSale]=useState<string>()
  useEffect(()=>{if(!isOpen)setFreshSale(undefined)},[isOpen])
  const [order, setOrder] = useState<Order | null>(null)
  const [progressFailureOrderId, setProgressFailureOrderId] = useState<string | null>(null)
  useEffect(() => {
    if (!isOpen) {
      activeRead.current += 1
      lastVersion.current = null
    }
  }, [isOpen])
  const [destination, setDestination] = useState<{ id: string; version: string; value: DeliveryQuoteValue }>()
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
  const [showRemoveServiceDialog, setShowRemoveServiceDialog] = useState(false)
  const [deliveryRefusal, setDeliveryRefusal] = useState<{
    payload: DeliveryRefusalPayload
    action: 'close' | 'complete'
    tenders?: { method: string; amount: string }[]
  } | null>(null)

  const activeRead=useRef(0)
  const lastVersion=useRef<{id:string;updatedAt:string}|null>(null)
  // Fetch order details
  const fetchOrder = useCallback(async () => {
    if (!orderId) return

    const read=++activeRead.current
    const previous=lastVersion.current
    if(previous?.id!==orderId)setLoading(true)
    try {
      const res = await fetch(`/api/restaurant-orders/${orderId}`)
      if(read!==activeRead.current)return
      if([401,403,404].includes(res.status)){
        setOrder(null)
        lastVersion.current=null
        setShowSettleDialog(false)
        setDeliveryRefusal(null)
      }
      if (!res.ok) throw new Error(t('drawer.fetchFailed'))
      const data = await res.json()
      if(read!==activeRead.current||data.id!==orderId)return
      if(previous?.id!==data.id || previous?.updatedAt!==data.updatedAt){
        setShowSettleDialog(false)
        setShowCancellationModal(false)
        setWithdrawLine(null)
        setTipAmount(data.tipAmount || '0')
        setDeliveryRefusal(null)
      }
      lastVersion.current={id:data.id,updatedAt:data.updatedAt}
      setProgressFailureOrderId(null)
      setOrder(data)
    } catch (error) {
      if (read === activeRead.current) setProgressFailureOrderId(orderId)
      console.error('Error fetching order:', error)
      toast.error(t('drawer.loadFailed'))
    } finally {
      if(read===activeRead.current)setLoading(false)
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
    reconcile:true,
    entityType: ['restaurant-order', 'kitchen-order'],
    enabled: isOpen && !!orderId,
    refreshOnMount: false,
  })

  async function refreshAfterOrderSave(response: Response, previous: Order, submittedTip?: string) {
    const saved = await response.json().catch(() => null)
    if (saved?.id === previous.id && saved.status === previous.status && typeof saved.updatedAt === 'string'
      && (submittedTip !== undefined || Array.isArray(saved.items))
      && lastVersion.current?.id === previous.id && lastVersion.current.updatedAt === previous.updatedAt) {
      const { updatedAt, tipAmount: savedTipAmount } = saved
      const lineSnapshot = submittedTip === undefined
        ? {
            items: saved.items,
            subtotal: saved.subtotal,
            taxAmount: saved.taxAmount,
            total: saved.total,
            ...(Array.isArray(saved.kitchenOrders) ? { kitchenOrders: saved.kitchenOrders } : {}),
            stationProgress: saved.stationProgress && typeof saved.stationProgress === 'object'
              ? saved.stationProgress
              : undefined,
          }
        : {}
      lastVersion.current = { id: previous.id, updatedAt }
      setOrder(current => current?.id === previous.id && current.updatedAt === previous.updatedAt
        ? { ...current, ...lineSnapshot, updatedAt, tipAmount: typeof savedTipAmount === 'string' ? savedTipAmount : current.tipAmount }
        : current)
      if (submittedTip !== undefined && typeof savedTipAmount === 'string') {
        setTipAmount(current => current === submittedTip ? savedTipAmount : current)
      }
    }
    void fetchOrder()
  }

  // Add item to order
  async function handleAddItem(item: MenuItem) {
    if (!order || order.status !== 'open') return

    setAddingItem(item.id)
    try {
      const res = await fetch(`/api/restaurant-orders/${order.id}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          expectedUpdatedAt: order.updatedAt,
          itemId: item.id,
          itemName: item.name,
          quantity: 1,
          unitPrice: item.sellingPrice,
        }),
      })

      if (!res.ok) throw new Error()

      toast.success(t('drawer.added', { name: item.name }))
      await refreshAfterOrderSave(res, order)
      onOrderUpdated?.()
    } catch {
      toast.error(t('drawer.addFailed'))
    } finally {
      setAddingItem(null)
    }
  }

  // Update item quantity
  async function handleUpdateQuantity(itemId: string, newQuantity: number, cancellationReason?: string) {
    if (!order || order.status !== 'open' || newQuantity < 1) return

    const target = order.items.find(row=>row.id===itemId)
    if (!cancellationReason && target && (target.sentQuantity ?? 0) > newQuantity) {
      setWithdrawLine({name:target.itemName,run:reason=>void handleUpdateQuantity(itemId,newQuantity,reason)})
      return
    }
    try {
      const res = await fetch(`/api/restaurant-orders/${order.id}/items/${itemId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ expectedUpdatedAt:order.updatedAt, cancellationReason, quantity:newQuantity }),
      })

      if (!res.ok) throw new Error()

      await refreshAfterOrderSave(res, order)
      if (cancellationReason) toast.success(t('drawer.withdrawalConfirmed'))
      onOrderUpdated?.()
    } catch {
      toast.error(t('drawer.quantityFailed'))
    }
  }

  // Remove item from order
  async function handleRemoveItem(itemId: string, cancellationReason?: string) {
    if (!order || order.status !== 'open') return


    const target = order.items.find(row=>row.id===itemId)
    if (!cancellationReason && target && (target.sentQuantity ?? 0) > 0) {
      setWithdrawLine({name:target.itemName,run:reason=>void handleRemoveItem(itemId,reason)})
      return
    }
    setRemovingItem(itemId)
    try {
      const res = await fetch(`/api/restaurant-orders/${order.id}/items/${itemId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ expectedUpdatedAt:order.updatedAt, cancellationReason }),
      })

      if (!res.ok) throw new Error()

      toast.success(t(cancellationReason ? 'drawer.withdrawalConfirmed' : 'drawer.removed'))
      await refreshAfterOrderSave(res, order)
      onOrderUpdated?.()
    } catch {
      toast.error(t('drawer.removeFailed'))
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
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          tipAmount,
          expectedUpdatedAt: order.updatedAt,
        }),
      })

      if (res.status === 409) {
        const error = await res.json().catch(() => null)
        toast.error(settleErrorMessage(error, t('drawer.tipFailed')))
        return
      }
      if (!res.ok) throw new Error()

      await refreshAfterOrderSave(res, order, tipAmount)
      toast.success(t('drawer.tipSaved'))
      onOrderUpdated?.()
    } catch {
      toast.error(t('drawer.tipFailed'))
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
    setDeliveryRefusal(null)
    try {
      const res = await fetch(`/api/restaurant-orders/${order.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          status: 'closed',
          expectedUpdatedAt: order.updatedAt,
        }),
      })

      if (!res.ok) {
        const error = await res.json().catch(() => null)
        if (isDeliveryDecisionRefusal(error)) {
          setDeliveryRefusal({ payload: error, action: 'close' })
          return
        }
        toast.error(settleErrorMessage(error, t('drawer.closeFailed')))
        return
      }

      const confirmed=await res.json()
      if(confirmed.id!==order.id || !restaurantCommandSucceeded('close',confirmed)) throw new Error(t('commandFailed'))
      toast.success(t('drawer.closed'))
      fetchOrder()
      onOrderUpdated?.()
    } catch {
      toast.error(t('drawer.closeFailed'))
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
  const deliveryFee = order?.orderType === 'delivery' ? order.deliveryFee ?? '0' : '0'
  const orderTotal = (order?.orderType === 'delivery' ? order.invoiceTotal : null)
    ?? addMoney(order?.total ?? '0', deliveryFee, currency)
  const orderServiceCharge = serviceChargeView(order, currency)
  const settleTotal = hasLinkedInvoice
    ? (outstandingText as string)
    : orderTotal
  const matchedOrder = order && order.id === orderId ? order : null
  const progressUnavailable = !!orderId && progressFailureOrderId === orderId
  const stationProgress = matchedOrder
    ? (matchedOrder.stationProgress ?? (matchedOrder.kitchenOrders?.length
      ? deriveOrderStationProgress({
          ...matchedOrder,
          kitchenOrders: matchedOrder.kitchenOrders as NonNullable<Parameters<typeof deriveOrderStationProgress>[0]['kitchenOrders']>,
        })
      : null))
    : null

  // Complete order (finalize payment) with the tenders the cashier chose (B9).
  async function handleCompleteOrder(tenders: { method: string; amount: string }[]) {
    if (!order || order.pendingOfflineActionId || (!order.paid && order.status !== 'closed' && !isCompletedWithBalance)) return

    setProcessingAction(true)
    setDeliveryRefusal(null)
    try {
      if(order.paid && order.saleId && !isCompletedWithBalance){
        await recoverPaid(fetch,{id:order.id,saleId:order.saleId,updatedAt:order.updatedAt})
        toast.success(t('drawer.completed'))
        await fetchOrder()
        onOrderUpdated?.()
        return
      }
      const res = await fetch(`/api/restaurant-orders/${order.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          status: 'completed',
          ...(order.paid && !isCompletedWithBalance ? {skipSaleCreation:true,saleId:order.saleId} : {payments:tenders}),
          expectedUpdatedAt: order.updatedAt,
        }),
      })

      if (!res.ok) {
        const error = await res.json().catch(() => null)
        if (isDeliveryDecisionRefusal(error)) {
          setDeliveryRefusal({ payload: error, action: 'complete', tenders })
          return
        }
        // A refusal that names the setting the cashier has to fix (the bank
        // account of KNET, the assignment of the cashier on the register of the
        // shift) is answered with the sentence of that setting (fix round 1,
        // P1-1).
        const named = namedPaymentRefusal(res.status, error)
        toast.error(
          named === 'knetBankAccount'
            ? checkoutErrors('errors.knetBankAccountMissing')
            : named === 'staffProfileMissing'
              ? checkoutErrors('posPage.staffProfileMissing')
              : settleErrorMessage(error),
        )
        return
      }

      const confirmed=await res.json()
      if(confirmed.id!==order.id || !restaurantCommandSucceeded('complete',confirmed)) throw new Error(t('commandFailed'))
      setFreshSale(confirmed.saleId)
      toast.success(t('drawer.completed'))
      setShowSettleDialog(false)
      fetchOrder()
      onOrderUpdated?.()
    } catch {
      toast.error(t('drawer.completeFailed'))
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
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          status: 'cancelled',
          cancellationReason: reason,
          expectedUpdatedAt: order.updatedAt,
        }),
      })

      if (!res.ok) throw new Error()

      const confirmed=await res.json()
      if(confirmed.id!==order.id || !restaurantCommandSucceeded('cancel',confirmed)) throw new Error(t('commandFailed'))
      toast.success(t('drawer.cancelled'))
      setShowCancellationModal(false)
      fetchOrder()
      onOrderUpdated?.()
    } catch {
      toast.error(t('drawer.cancelFailed'))
    } finally {
      setProcessingAction(false)
    }
  }

  // B9: the server answers a refused settle with a stable code. The drawer
  // shows the caption of that code in the language of the person, never the
  // raw English sentence of the server; a code without a caption falls back to
  // the generic message.
  function settleErrorMessage(error: { code?: string } | null, fallback = t('drawer.completeFailed')): string {
    const code = error?.code
    if (code) {
      const key = `drawer.settleErrors.${code}` as 'drawer.settleErrors.CONFLICT'
      if (t.has(key)) return t(key)
    }
    return fallback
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

  const isOpen_ = !order?.splitMode && order?.status === 'open' && !order.paid
  // May the person act on this order? The type of the stored order is the one
  // that counts, and the money of the order is only collected by a person who
  // may create a sale.
  const mayActOnOrder = !!order && canTakeOrders && allowedOrderTypes.includes(order.orderType as RestaurantOrderType)
  // What the kitchen got decides who may cancel the order: the people who
  // drive the station of the restaurant cancel any order, the people who
  // only take the orders cancel an order while nothing was sent to the
  // kitchen. The server decides the same thing (round 9): the button
  // follows it, so a refusal is never a button that answers 403.
  const nothingSent = !!order && order.items.every(item => (item.sentQuantity ?? 0) === 0)
  const mayCancelOrder = canManageOrders || (canTakeOrders && nothingSent)
  const mayCollectMoney = mayActOnOrder && canCreateSales
  const isClosed = !order?.splitMode && order?.status === 'closed'
  const isTerminal = order?.status === 'completed' || order?.status === 'cancelled'
  const mayRemoveServiceCharge = !!order && mayActOnOrder && !permissionsPending && canRemoveServiceCharge &&
    order.status === 'open' && !order.splitMode && !order.paid && !order.saleId && !order.pendingOfflineActionId &&
    orderServiceCharge.visible && !orderServiceCharge.removed &&
    compareMoney(orderServiceCharge.amount, '0', currency) > 0

  // Station 021: the settlement state passed to the pickup panel. For a split
  // bill the drawer reads the issued parts' outstanding and treats the bill as
  // paid only once every live part has an invoice. When the split details are
  // withheld, the balance stays unknown instead of claiming it is settled.
  let pickupOutstanding: string | null | undefined = order?.outstanding
  let pickupPaid: boolean | undefined = order?.paid
  if (order?.splitMode && !order.split) {
    pickupOutstanding = null
    pickupPaid = undefined
  } else if (order?.split) {
    const activeParts = order.split.parts.filter(part => !part.voided)
    const invoicedParts = activeParts.filter(part => !!part.saleId)
    const unissuedParts = activeParts.filter(part => !part.saleId)
    if (invoicedParts.length === 0) {
      pickupOutstanding = null
      pickupPaid = false
    } else {
      pickupOutstanding = activeParts.reduce(
        (sum, part) => addMoney(sum, part.saleId ? (part.outstanding ?? '0') : part.total, currency),
        '0',
      )
      pickupPaid = unissuedParts.length === 0
    }
  }

  function handleServiceChargeRemoved() {
    toast.success(t('serviceCharge.removal.removed'))
    void fetchOrder()
    onOrderUpdated?.()
    setShowRemoveServiceDialog(false)
  }

  return (
    <>
      <Drawer
        isOpen={isOpen}
        onClose={onClose}
        title={
          <div className="flex items-center gap-3">
            <span>{acceptedPublicOrderNumber(matchedOrder?.orderNo) ? <bdi dir="ltr">{acceptedPublicOrderNumber(matchedOrder?.orderNo)}</bdi> : t('drawer.title')}</span>
            {matchedOrder && (
              <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${statusColors[matchedOrder.status]}`}>
                {orderStatusLabel(matchedOrder.status)}
              </span>
            )}
          </div>
        }
        size="lg"
        footer={
          matchedOrder && (matchedOrder.pendingOfflineActionId ? (
            <p role="status">{offlinePayment('protected')}</p>
          ) : matchedOrder.splitMode ? null : isCompletedWithBalance && mayCollectMoney ? (
            // B9/R2 (HIGH-1): a table that was completed and still owes money
            // can be collected from the drawer: the balance of its invoice is
            // what the cashier settles.
            <div className="flex flex-wrap items-center justify-end gap-2">
              {matchedOrder.canOpenPos && (
              <LineButton
                type="button"
                onClick={() => setShowSettleDialog(true)}
                disabled={processingAction}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-success text-pp-primary-fg hover:bg-pp-success/90 active:bg-pp-success/90 rounded transition-colors disabled:opacity-50"
              >
                {processingAction ? t('drawer.processing') : t('drawer.collectBalance')}
              </LineButton>
              )}
            </div>
          ) : !isTerminal && matchedOrder.paid && mayCollectMoney ? (
            <LineButton className="min-h-11" disabled={processingAction} onClick={()=>handleCompleteOrder([])}>
              {t('finishPaid')}
            </LineButton>
          ) : !isTerminal && mayActOnOrder ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {posPath && matchedOrder.canOpenPos && <LineButton className="min-h-[44px] min-w-[44px]"
                onClick={()=>window.location.assign(posPath+'?restaurantOrderId='+encodeURIComponent(matchedOrder.id))}>
                {t('openPos')}
              </LineButton>}
              {mayCancelOrder && (
                <LineButton
                  type="button"
                  onClick={() => setShowCancellationModal(true)}
                  disabled={processingAction}
                  className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium text-pp-danger bg-transparent hover:bg-pp-danger-soft active:bg-pp-danger-soft dark:hover:bg-pp-danger-soft dark:hover:text-pp-danger shadow-none rounded transition-colors"
                >
                  {t('drawer.cancelOrder')}
                </LineButton>
              )}
              <div className="flex gap-2">
                {isOpen_ && (
                  <LineButton
                    type="button"
                    onClick={handleCloseOrder}
                    disabled={processingAction || matchedOrder.items.length === 0}
                    className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-warning text-pp-primary-fg hover:bg-pp-warning/90 active:bg-pp-warning/90 rounded transition-colors disabled:opacity-50"
                  >
                    {processingAction ? t('drawer.processing') : t('drawer.closeOrder')}
                  </LineButton>
                )}
                {isClosed && matchedOrder.canOpenPos && mayCollectMoney && (
                  <LineButton
                    type="button"
                    onClick={() => setShowSettleDialog(true)}
                    disabled={processingAction}
                    className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-success text-pp-primary-fg hover:bg-pp-success/90 active:bg-pp-success/90 rounded transition-colors disabled:opacity-50"
                  >
                    {processingAction ? t('drawer.processing') : t('drawer.completeOrder')}
                  </LineButton>
                )}
              </div>
            </div>
          ) : null)
        }
      >
        {isOpen && orderId && (!order || order.id !== orderId) ? (
          progressUnavailable ? (
            <div className="py-6">
              <KitchenStationProgress progress={null} statusState="unavailable" />
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 h-64">
              <Loader2 className="animate-spin text-pp-accent" size={32} />
              <KitchenStationProgress progress={null} statusState="loading" />
            </div>
          )
        ) : loading && !order ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="animate-spin text-pp-accent" size={32} />
          </div>
        ) : order && (!orderId || order.id === orderId) ? (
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

            {isOpen && order.id === orderId && isOpen_ && mayActOnOrder && !order.pendingOfflineActionId &&
              order.orderType === 'delivery' && order.deliveryPolicyState === 'draft' && (
                <DeliveryQuote
                  key={order.id}
                  currency={currency}
                  orderId={order.id}
                  order={order}
                  disabled={processingAction || savingTip || !!addingItem || !!removingItem}
                  value={destination?.id === order.id && destination.version === order.updatedAt
                    ? destination.value : initialDelivery ?? {
                      deliveryAddress: order.deliveryAddress ?? '', deliveryPhone: order.deliveryPhone ?? '',
                      deliveryNotes: order.deliveryNotes ?? '', deliveryFee: '',
                      deliveryAreaId: order.deliveryAreaId, deliveryAreaName: order.deliveryAreaName,
                    }}
                  onChange={value => setDestination({ id: order.id, version: order.updatedAt, value })}
                  onConfirmDelivery={async body => {
                    const response = await fetch('/api/restaurant-orders/' + order.id + '/confirm-delivery', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
                      body: JSON.stringify(body),
                    })
                    const result = await response.json()
                    if (!response.ok) return result?.code ? result : null
                    await fetchOrder()
                    onOrderUpdated?.()
                    return result
                  }}
                />
              )}

            {isOpen && order.id===orderId && order.canOpenPos && mayActOnOrder && !order.pendingOfflineActionId && (order.orderType === 'dine_in' || order.orderType === 'delivery') && !order.paid &&
          (order.splitMode||order.status==='open'||order.status==='closed')&&<BillSplitPanel orders key={order.id} orderId={order.id} currency={currency}/>}
        {isOpen && order.id===orderId && order.paid && order.saleId && <OrderReceipt key={order.saleId} saleId={order.saleId} fresh={freshSale===order.saleId}/>}
            {isOpen && order.id===orderId && <OrderPrintActions order={order}/>}
            {isOpen && order.id === orderId && (progressUnavailable || loading || hasVisibleStationProgress(stationProgress)) && (
              <KitchenStationProgress
                progress={progressUnavailable || loading ? null : stationProgress}
                statusState={progressUnavailable ? 'unavailable' : loading ? 'loading' : undefined}
                orderNo={acceptedPublicOrderNumber(order.orderNo)}
              />
            )}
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
                          {item.modifiers?.map((modifier,index) => modifier?.name && (
                            <p className="text-xs break-words" key={modifier.id ?? index}><bdi>{modifier.name}</bdi></p>
                          ))}
                          {item.unsentQuantity !== undefined && (
                            <p className="text-xs text-pp-fg-muted">{t('drawer.quantities', {
                              sent: item.sentQuantity ?? 0, unsent: item.unsentQuantity, voided: item.voidedQuantity ?? 0,
                            })}</p>
                          )}
                          <p className="text-xs text-pp-fg-muted tabular-nums">
                            <bdi>{displayMoney(parseFloat(item.unitPrice), currency)}</bdi> x {item.quantity}
                          </p>
                          {item.notes && (
                            <p className="text-xs text-pp-fg-muted italic mt-1">{item.notes}</p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-shrink-0 ms-auto">
                        {isOpen_ && mayActOnOrder && item.status === 'pending' && (
                          <>
                            <LineButton type="button" aria-label={t('drawer.decrease', { item: item.itemName })}
                              onClick={() => handleUpdateQuantity(item.id, item.quantity - 1)}
                              disabled={item.quantity <= 1}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-fg-soft disabled:opacity-50"
                            >
                              <Minus size={16} />
                            </LineButton>
                            <span className="w-8 text-center font-medium text-pp-fg tabular-nums">
                              {item.quantity}
                            </span>
                            <LineButton type="button" aria-label={t('drawer.increase', { item: item.itemName })}
                              onClick={() => handleUpdateQuantity(item.id, item.quantity + 1)}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-fg-soft"
                            >
                              <Plus size={16} />
                            </LineButton>
                            <LineButton type="button" aria-label={t('drawer.removeLine', { item: item.itemName })}
                              onClick={() => handleRemoveItem(item.id)}
                              disabled={removingItem === item.id}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center p-1 text-pp-danger/80 hover:text-pp-danger ms-2"
                            >
                              {removingItem === item.id ? (
                                <Loader2 size={16} className="animate-spin" />
                              ) : (
                                <Trash2 size={16} />
                              )}
                            </LineButton>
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
            {isOpen_ && mayActOnOrder && (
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
                        <LineButton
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
                        </LineButton>
                      )
                    })
                  )}
                </div>
              </div>
            )}

            {deliveryRefusal?.action === 'close' && (
              <DeliveryRefusal
                refusal={deliveryRefusal.payload}
                currency={currency}
                onRetry={() => { void handleCloseOrder() }}
                onEdit={() => setDeliveryRefusal(null)}
                retrying={processingAction}
              />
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
              {/* Station 5.2: the accepted service charge of the bill. */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ServiceChargeRow view={orderServiceCharge} className="text-sm flex-1 min-w-0" />
                {mayRemoveServiceCharge && (
                  <LineButton
                    type="button"
                    data-testid="remove-service-charge-open"
                    onClick={() => setShowRemoveServiceDialog(true)}
                    disabled={processingAction}
                    className="h-auto min-h-[44px] xl:min-h-0 px-2 text-xs text-pp-danger bg-transparent hover:bg-pp-danger-soft shadow-none"
                  >
                    {t('serviceCharge.removal.action')}
                  </LineButton>
                )}
              </div>

              {/* Tip Input */}
              {!isTerminal && mayActOnOrder && (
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
                    <LineButton
                      onClick={handleSaveTip}
                      disabled={savingTip || tipAmount === order.tipAmount}
                      className="min-h-[44px] xl:min-h-0 px-2 text-xs text-pp-accent hover:text-pp-accent-hover disabled:opacity-50"
                    >
                      {savingTip ? t('drawer.saving') : t('drawer.save')}
                    </LineButton>
                  </div>
                </div>
              )}
              {isTerminal && (
                <div className="flex justify-between text-sm">
                  <span className="text-pp-fg-muted">{t('drawer.tip')}</span>
                  <span className="text-pp-fg tabular-nums"><bdi>{displayMoney(parseFloat(order.tipAmount), currency)}</bdi></span>
                </div>
              )}

              {compareMoney(deliveryFee, '0', currency) > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="text-pp-fg-muted">{t('orders.create.deliveryFee')}</span>
                  <span className="text-pp-fg tabular-nums"><bdi>{displayMoney(deliveryFee, currency)}</bdi></span>
                </div>
              )}
              <div className="flex justify-between text-lg font-bold border-t border-pp-border pt-2 mt-2">
                <span className="text-pp-fg">{t('drawer.total')}</span>
                <span className="text-pp-fg tabular-nums"><bdi>{displayMoney(orderTotal, currency)}</bdi></span>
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

            {isOpen && order.id === orderId && (order.collection || order.paymentVerificationPending) && (
              <PickupAction
                orderId={order.id}
                orderNo={order.orderNo}
                orderType={order.orderType as RestaurantOrderType}
                orderStatus={order.status}
                collection={order.collection}
                outstanding={pickupOutstanding}
                invoiceTotal={order.invoiceTotal}
                paid={pickupPaid}
                currency={currency}
                paymentVerificationPending={order.paymentVerificationPending}
                onCollected={() => { void fetchOrder(); onOrderUpdated?.() }}
                onRefresh={() => { void fetchOrder(); onOrderUpdated?.() }}
              />
            )}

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
        open={showSettleDialog && !order?.pendingOfflineActionId && (isClosed || isCompletedWithBalance)}
        onOpenChange={(next) => {
          setShowSettleDialog(next)
          if (!next) setDeliveryRefusal(null)
        }}
        total={settleTotal}
        currency={currency}
        serviceCharge={orderServiceCharge}
        processing={processingAction}
        onConfirm={handleCompleteOrder}
        refusal={deliveryRefusal?.action === 'complete' ? deliveryRefusal.payload : null}
        onRetry={() => { void handleCompleteOrder(deliveryRefusal?.tenders ?? []) }}
        onEdit={() => { setDeliveryRefusal(null); setShowSettleDialog(false) }}
      />

      {/* Full removal of the service charge of this bill (station 5.2). */}
      <RemoveServiceChargeDialog
        open={showRemoveServiceDialog && mayRemoveServiceCharge}
        onOpenChange={setShowRemoveServiceDialog}
        orderId={order?.id ?? ''}
        expectedUpdatedAt={order?.updatedAt ?? ''}
        view={orderServiceCharge}
        currency={currency}
        total={orderTotal}
        canRemove={canRemoveServiceCharge && !permissionsPending}
        permissionsPending={permissionsPending}
        onRemoved={handleServiceChargeRemoved}
        onRefresh={() => { void fetchOrder(); onOrderUpdated?.() }}
      />

      {/* Cancellation Reason Modal */}
      <CancellationReasonModal listedOnly restaurantCaptions documentType="sales_order"
        title={t('drawer.withdraw')} isOpen={!!withdrawLine} itemName={withdrawLine?.name}
        onClose={() => setWithdrawLine(null)}
        onConfirm={reason => {withdrawLine?.run(reason);setWithdrawLine(null)}} />
      <CancellationReasonModal
        isOpen={showCancellationModal}
        onClose={() => setShowCancellationModal(false)}
        onConfirm={handleCancelOrder}
        title={t('drawer.cancelOrder')}
        itemName={acceptedPublicOrderNumber(order?.orderNo)}
        processing={processingAction}
        documentType="sales_order"
        restaurantCaptions
      />
    </>
  )
}

import { Button } from '@ui-sdk/react/button'
import { useEffect, useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import type { DeliveryStatus, RestaurantOrder, RestaurantState } from '../../api/restaurant'
import {
  equalSplitParts, restaurantBridge, withDeliveryStatus, withOrder, withSentTickets, withSplit,
} from '../../api/restaurant'
import { kwdMills, type Money } from '../../api/protocol'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { useSession } from '../../session'
import { Notice } from '../shell/Notice'
import { restaurantError } from './errors'
import { Kitchen } from './Kitchen'
import { NewOrder } from './Orders'
import { OrderDetail } from './OrderDetail'
import { OrderList } from './OrderList'

type WorkspaceProps = {
  snapshot: RestaurantState
  refresh(): void
  apply(mutate: (snapshot: RestaurantState) => RestaurantState): void
}

type Pending = 'send' | 'check' | 'delivery' | 'split' | null

// The restaurant workspace region: order types, the open-order list and the
// selected order's actions. Every bridge call is handled here so the refusal
// wording, the recovery flag and the merges stay in one place.
export function RestaurantWorkspace({ snapshot, refresh, apply }: WorkspaceProps) {
  const { t } = useI18n()
  const { controller } = useSession()
  const workspaceMemory = controller.restaurantMemory
  // The working context initializes from the workspace memory and mirrors
  // back on every change, so a connectivity remount reopens the same place.
  const [selectedId, setSelectedId] = useState<string | null>(workspaceMemory.selectedId)
  const [pending, setPending] = useState<Pending>(null)
  const [error, setError] = useState<MessageKey | null>(null)
  const [notice, setNotice] = useState<MessageKey | null>(null)
  const [showKitchen, setShowKitchen] = useState(false)
  const [sendFailedFor, setSendFailedFor] = useState<string | null>(workspaceMemory.sendFailedFor)
  const [splitParts, setSplitParts] = useState(workspaceMemory.splitParts)
  const [splitPreview, setSplitPreview] = useState<Money[] | null>(workspaceMemory.splitPreview)
  // The print pass of the last successful authoritative send: a token bump
  // paired with exactly the ticket ids that send created. The print controls
  // dispatch automatically only for those ids, so tickets of other orders
  // shown on redisplay never auto print. Both stay out of the workspace
  // memory on purpose, so a reconnect remount never re-dispatches (FR-020).
  const [printToken, setPrintToken] = useState(0)
  const [printTargets, setPrintTargets] = useState<readonly string[]>([])

  useEffect(() => {
    controller.saveRestaurant({ selectedId, sendFailedFor, splitParts, splitPreview })
  }, [controller, selectedId, sendFailedFor, splitParts, splitPreview])

  const orders = snapshot.openOrders.filter((order) => snapshot.orderTypes.includes(order.orderType))
  const selected = selectedId === null ? null : orders.find((order) => order.orderId === selectedId) ?? null

  function handleFailure(failure: BridgeFailure, split = false) {
    if (failure === 'session-ended') void controller.revalidate()
    else setError(restaurantError(failure, split))
  }

  function clearMessages() {
    setError(null)
    setNotice(null)
  }

  async function runSend(order: RestaurantOrder) {
    const capture = controller.capture()
    setPending('send')
    clearMessages()
    const result = await restaurantBridge.orderSend(order.orderId)
    if (!capture()) return
    setPending(null)
    if (!result.ok) {
      // A refused or lost send may still have taken on the service: recovery
      // is the explicit read-only check of the same order, never a retry.
      setSendFailedFor(order.orderId)
      handleFailure(result.failure)
      return
    }
    apply((current) => withSentTickets(current, order.orderId, result.value.tickets))
    const existing = new Set(order.kitchen.map((ticket) => ticket.ticketId))
    setPrintTargets(result.value.tickets.map((ticket) => ticket.ticketId).filter((id) => !existing.has(id)))
    setPrintToken((current) => current + 1)
    refresh()
  }

  async function runCheck(order: RestaurantOrder) {
    const capture = controller.capture()
    setPending('check')
    clearMessages()
    const result = await restaurantBridge.orderStatus(order.orderId)
    if (!capture()) return
    setPending(null)
    if (!result.ok) {
      handleFailure(result.failure)
      return
    }
    setSendFailedFor(null)
    apply((current) => withOrder(current, result.value))
    refresh()
    if (result.value.kitchen.length > 0) setNotice('restaurant.kitchen.recorded')
  }

  async function runDelivery(order: RestaurantOrder, next: Exclude<DeliveryStatus, 'pending'>) {
    const capture = controller.capture()
    setPending('delivery')
    clearMessages()
    const result = await restaurantBridge.deliveryUpdate(order.orderId, next)
    if (!capture()) return
    setPending(null)
    if (!result.ok) {
      handleFailure(result.failure)
      return
    }
    apply((current) => withDeliveryStatus(current, order.orderId, result.value.deliveryStatus))
    refresh()
  }

  function previewSplit(order: RestaurantOrder, partCount: number) {
    clearMessages()
    const total = kwdMills(order.total)
    if (total === null) {
      setError('failure.invalidResponse')
      return
    }
    setSplitPreview(equalSplitParts(total, partCount))
  }

  async function confirmSplit(order: RestaurantOrder, partCount: number) {
    const capture = controller.capture()
    setPending('split')
    clearMessages()
    const result = await restaurantBridge.splitOrder(order.orderId, partCount)
    if (!capture()) return
    setPending(null)
    if (!result.ok) {
      // A refused split leaves the bill unsplit and drops the local preview,
      // so nothing on the surface suggests a split that did not happen.
      setSplitPreview(null)
      setSplitParts('')
      handleFailure(result.failure, true)
      return
    }
    const { orderId, ...split } = result.value
    apply((current) => withSplit(current, orderId, split))
    setSplitPreview(null)
    setSplitParts('')
    refresh()
  }

  return (
    <section className="card pos-card restaurant" aria-label={t('restaurant.title')}>
      <div className="pos-card-head">
        <span className="icon-tile icon-tile-orange"><CookingGlyph /></span>
        <h2 className="text-lg font-semibold leading-snug">{t('restaurant.title')}</h2>
        {snapshot.permissions.manageKitchen && (
          <Button className="action action-secondary justify-self-start" disabled={pending !== null}
            onClick={() => setShowKitchen((open) => !open)}>{t('restaurant.kitchen.title')}</Button>
        )}
      </div>
      {error && <Notice tone="error" message={t(error)} />}
      {notice && <Notice tone="success" message={t(notice)} />}
      {showKitchen && <Kitchen onClose={() => setShowKitchen(false)} onFailure={handleFailure} />}
      {snapshot.permissions.takeOrders && (
        <NewOrder snapshot={snapshot} disabled={pending !== null} onFailure={handleFailure}
          onCreated={(order) => {
            apply((current) => withOrder(current, order))
            refresh()
          }} />
      )}
      <OrderList orders={orders} selectedId={selectedId} onSelect={(orderId) => {
        if (orderId !== selectedId) {
          setSplitParts('')
          setSplitPreview(null)
        }
        setSelectedId(orderId)
        clearMessages()
      }} />
      {selected && (
        <OrderDetail
          order={selected}
          snapshot={snapshot}
          sendFailed={sendFailedFor === selected.orderId}
          pending={pending}
          splitParts={splitParts}
          splitPreview={splitPreview}
          printToken={printToken}
          printTargets={printTargets}
          onSplitParts={setSplitParts}
          onSend={() => void runSend(selected)}
          onCheck={() => void runCheck(selected)}
          onDelivery={(next) => void runDelivery(selected, next)}
          onPreviewSplit={(partCount) => previewSplit(selected, partCount)}
          onConfirmSplit={(partCount) => void confirmSplit(selected, partCount)}
        />
      )}
    </section>
  )
}

// Local cloche glyph: the shell icon set has no restaurant mark and the
// feature keeps its addition self-contained, like the register's cart glyph.
function CookingGlyph() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden="true" focusable="false">
      <path d="M3 17h18" /><path d="M4 17a8 8 0 0 1 16 0" /><path d="M12 9V7" /><circle cx="12" cy="6" r="1" />
    </svg>
  )
}

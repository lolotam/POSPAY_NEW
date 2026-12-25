import type { OrderStationProgress } from './kitchen-station-progress'

export const OPEN_ORDER_STALE_MS = 30 * 60 * 1000
export const OPEN_REGISTER_ORDER_TYPES = ['takeaway', 'delivery', 'drive_through'] as const

export interface OpenRegisterOrder {
  id: string
  orderNo: string
  orderType: (typeof OPEN_REGISTER_ORDER_TYPES)[number]
  updatedAt: string
  stale: boolean
  blocked: boolean
  stationProgress?: OrderStationProgress
}

export function hasPendingRegisterOrderAttempt(orderId: string, hasPending: (billId: string) => boolean) {
  return [orderId, `command-${orderId}`, `split:${orderId}`].some(hasPending)
}

/**
 * Whether a relative endpoint path names a command of the register order
 * workflow the online queue may replay (create, header edit, send, split,
 * item correction or delivery confirmation).
 */
export function isRegisterOrderCommandPath(path: string) {
  return /^([/][a-zA-Z0-9-]+([/](send|confirm-delivery|split|items([/][a-zA-Z0-9-]+)?))?)?$/.test(path)
}

/** Whether a path names the delivery confirmation command of one order. */
export function isDeliveryConfirmationEndpoint(path: string, orderId?: string) {
  const match = /^(?:\/api\/restaurant-orders)?\/([a-zA-Z0-9-]+)\/confirm-delivery\/?$/.exec(path)
  if (!match) return false
  return !orderId || match[1] === orderId
}

/** Whether the order still awaits its delivery confirmation (T039/T041). */
export function requiresDeliveryConfirmation(order: {
  orderType?: string | null
  deliveryPolicyState?: string | null
} | null | undefined) {
  return !!order && order.orderType === 'delivery' && order.deliveryPolicyState === 'draft'
}

export function canParkRegisterOrder(order: Parameters<typeof isOpenRegisterOrder>[0] & {
  splitMode?: string | null
  paid?: boolean
  saleId?: string | null
}, needsReview = false) {
  return !needsReview && isOpenRegisterOrder(order) && !order.splitMode && !order.paid && !order.saleId
}

export function isOpenRegisterOrder(order: {
  orderType?: string
  tableId?: string | null
  status?: string
}) {
  return order.status === 'open' && !order.tableId &&
    OPEN_REGISTER_ORDER_TYPES.some(type => type === order.orderType)
}

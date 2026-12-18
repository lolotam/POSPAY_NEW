export const OPEN_ORDER_STALE_MS = 30 * 60 * 1000
export const OPEN_REGISTER_ORDER_TYPES = ['takeaway', 'delivery', 'drive_through'] as const

export interface OpenRegisterOrder {
  id: string
  orderNo: string
  orderType: (typeof OPEN_REGISTER_ORDER_TYPES)[number]
  updatedAt: string
  stale: boolean
  blocked: boolean
}

export function hasPendingRegisterOrderAttempt(orderId: string, hasPending: (billId: string) => boolean) {
  return [orderId, `command-${orderId}`, `split:${orderId}`].some(hasPending)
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

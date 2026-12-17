export const OPEN_ORDER_STALE_MS = 30 * 60 * 1000
export const OPEN_REGISTER_ORDER_TYPES = ['takeaway', 'delivery'] as const

export interface OpenRegisterOrder {
  id: string
  orderNo: string
  orderType: (typeof OPEN_REGISTER_ORDER_TYPES)[number]
  updatedAt: string
  stale: boolean
  blocked: boolean
}

export function isOpenRegisterOrder(order: {
  orderType?: string
  tableId?: string | null
  status?: string
}) {
  return order.status === 'open' && !order.tableId &&
    OPEN_REGISTER_ORDER_TYPES.some(type => type === order.orderType)
}

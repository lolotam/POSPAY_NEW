import type { DeliveryStatus, RestaurantOrderType, TicketStatus } from '../../api/restaurant'
import type { MessageKey } from '../../i18n/messages/en'

// One home per status and order-type wording, shared by the workspace, the
// order detail and the kitchen board so the three surfaces cannot drift.
export function orderTypeLabel(type: RestaurantOrderType, t: (key: MessageKey) => string): string {
  const keys: Record<RestaurantOrderType, MessageKey> = {
    dine_in: 'restaurant.type.dine_in',
    takeaway: 'restaurant.type.takeaway',
    delivery: 'restaurant.type.delivery',
  }
  return t(keys[type])
}

export function ticketStatusLabel(status: TicketStatus, t: (key: MessageKey) => string): string {
  const keys: Record<TicketStatus, MessageKey> = {
    pending: 'restaurant.status.pending',
    ready: 'restaurant.status.ready',
    served: 'restaurant.status.served',
  }
  return t(keys[status])
}

export function deliveryStatusLabel(status: DeliveryStatus, t: (key: MessageKey) => string): string {
  const keys: Record<DeliveryStatus, MessageKey> = {
    pending: 'restaurant.status.pending',
    dispatched: 'restaurant.status.dispatched',
    delivered: 'restaurant.status.delivered',
  }
  return t(keys[status])
}

export function tableStatusLabel(available: boolean, t: (key: MessageKey) => string): string {
  return t(available ? 'restaurant.table.available' : 'restaurant.table.occupied')
}

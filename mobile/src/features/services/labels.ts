import type { AppointmentStatus, WorkOrderStatus } from '../../api/services'
import type { MessageKey } from '../../i18n/messages/en'

// One home per status wording, shared by the salon, workshop and dealership
// sections so the surfaces cannot drift.
export function appointmentStatusLabel(status: AppointmentStatus, t: (key: MessageKey) => string): string {
  const keys: Record<AppointmentStatus, MessageKey> = {
    scheduled: 'services.status.scheduled',
    confirmed: 'services.status.confirmed',
    arrived: 'services.status.arrived',
    completed: 'services.status.completed',
    cancelled: 'services.status.cancelled',
    no_show: 'services.status.noShow',
  }
  return t(keys[status])
}

export function workOrderStatusLabel(status: WorkOrderStatus, t: (key: MessageKey) => string): string {
  const keys: Record<WorkOrderStatus, MessageKey> = {
    draft: 'services.status.draft',
    confirmed: 'services.status.confirmed',
    in_progress: 'services.status.inProgress',
    completed: 'services.status.completed',
    invoiced: 'services.status.invoiced',
    cancelled: 'services.status.cancelled',
  }
  return t(keys[status])
}

export function inventoryStatusLabel(status: 'available' | 'sold', t: (key: MessageKey) => string): string {
  return t(status === 'available' ? 'services.status.available' : 'services.status.sold')
}

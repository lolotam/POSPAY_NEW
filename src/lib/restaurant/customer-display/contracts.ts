import { z } from 'zod'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import type { displayDevice, pickup, reassignDisplay, registerDisplay, updateDisplayPolicy } from '@/lib/validation/schemas/customer-display'

export const publicOrderNumber = z.string().regex(/^RO-[0-9]{6,47}$/)
export function acceptedPublicOrderNumber(value?: string | null): string | undefined {
  const parsed = publicOrderNumber.safeParse(value)
  return parsed.success ? parsed.data : undefined
}
const numbers = z.array(publicOrderNumber).refine(values => values.length === new Set(values).size)
export const guestBoard = z.strictObject({
  preparing: numbers, ready: numbers, announcements: numbers,
  cursor: z.string().regex(/^[A-Za-z0-9_-]{40,4096}$/),
}).refine(board => {
  const ready = new Set(board.ready)
  return !board.preparing.some(n => ready.has(n)) && board.announcements.every(n => ready.has(n))
})
export type GuestBoardSnapshot = z.infer<typeof guestBoard>

function refusal<S extends number, C extends string>(status: S, ...codes: [C, ...C[]]) {
  const code = z.enum(codes)
  return z.strictObject({ status: z.literal(status), code, error: code }).refine(r => r.code === r.error)
}
export const guestRefusal = z.union([
  refusal(401, 'CUSTOMER_DISPLAY_UNAUTHORIZED'),
  refusal(503, 'CUSTOMER_DISPLAY_UNAVAILABLE'),
])
export const staffRefusal = z.union([
  refusal(400, 'CUSTOMER_DISPLAY_INELIGIBLE', 'CUSTOMER_DISPLAY_BRANCH_REQUIRED', 'CUSTOMER_DISPLAY_INVALID_TYPES',
    'CUSTOMER_DISPLAY_INVALID_REQUEST', 'CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED'),
  refusal(403, 'CUSTOMER_DISPLAY_FORBIDDEN', 'CUSTOMER_DISPLAY_PICKUP_FORBIDDEN', 'BRANCH_OUT_OF_SCOPE',
    'ORDER_TYPE_NOT_ALLOWED', 'INSUFFICIENT_PERMISSIONS'),
  refusal(404, 'ROW_NOT_FOUND'),
  refusal(409, 'CUSTOMER_DISPLAY_DISABLED', 'CUSTOMER_DISPLAY_KDS_REQUIRED', 'CUSTOMER_DISPLAY_BRANCH_INACTIVE',
    'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED', 'CUSTOMER_DISPLAY_NOT_READY', 'CUSTOMER_DISPLAY_PREPARATION_CHANGED',
    'CUSTOMER_DISPLAY_ALREADY_PICKED_UP', 'PAYMENT_VERIFICATION_PENDING', 'CONFLICT', 'SPLIT_INELIGIBLE'),
  z.strictObject({ status: z.literal(400), error: z.literal('Idempotency-Key required') }),
  z.strictObject({ status: z.literal(401), error: z.literal('Unauthorized') }),
  z.strictObject({ status: z.literal(403), error: z.literal('Insufficient permissions') }),
  z.strictObject({ status: z.literal(409), error: z.enum(['Preparation changed', 'Ticket inactive', 'Paid ticket required']) }),
  z.strictObject({ status: z.literal(422), error: z.literal('Idempotency-Key reused with a different request') }),
  z.strictObject({ status: z.literal(503), error: z.literal('Permissions are temporarily unavailable') }),
  z.strictObject({ status: z.literal(503), error: z.literal('Request in progress, retry') }),
])

export type UpdateDisplayPolicy = z.infer<typeof updateDisplayPolicy>
export type RegisterDisplay = z.infer<typeof registerDisplay>
export type ReassignDisplay = z.infer<typeof reassignDisplay>
export type RevokeDisplay = z.infer<typeof displayDevice>
export type RecordRestaurantPickup = z.infer<typeof pickup>
export type StaffDisplayPolicy = {
  branchId: string, enabled: boolean, orderTypes: readonly RestaurantOrderType[], revision: number
}
export type StaffDisplay = {
  id: string, branchId: string, label: string, deviceRevision: number,
  state: 'pending' | 'active' | 'expired' | 'revoked'
}
export type RestaurantPickupResult = { pickedUp: true, handedAt: string, orderNo: string }
export type StaffCollectionState = {
  available: boolean, preparationRevision: string | null, collected: boolean, handedAt: string | null
}

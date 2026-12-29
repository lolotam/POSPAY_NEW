import { z } from 'zod'

// Request bodies of the PosPayRestaurant v1 bridge contract (037-E1 T033;
// e2e/tests/mobile/store-restaurant-fixture.ts). The plugin posts
// { action, input } where input carries every method argument except the
// bridge version; state and kitchenState post {}.
//
// The refusal codes of the fixture are part of the contract, so a few fields
// stay unknown here and are judged in the service: a wrong split shape is
// SPLIT_INELIGIBLE (409), a wrong delivery step INVALID_STATE (409), and a
// type outside the role scope ORDER_TYPE_NOT_ALLOWED (403) — never the 400 of
// a failed body parse. Record references are plain strings: an unmatched
// reference is NOT_FOUND, exactly like the bridge answers.

/** The three order types of the mobile restaurant contract; drive_through stays a web type. */
export const MOBILE_RESTAURANT_ORDER_TYPES = ['dine_in', 'takeaway', 'delivery'] as const

export const mobileRestaurantActionNames = [
  'state', 'orderCreate', 'orderSend', 'orderStatus', 'splitOrder', 'kitchenState', 'kitchenAction', 'deliveryUpdate',
] as const

export type MobileRestaurantAction = (typeof mobileRestaurantActionNames)[number]

export const mobileRestaurantBodySchema = z.strictObject({
  action: z.enum(mobileRestaurantActionNames),
  input: z.unknown(),
})

export const mobileRestaurantStateInputSchema = z.strictObject({})

export const mobileRestaurantOrderCreateInputSchema = z.strictObject({
  orderType: z.string(),
  tableId: z.string().max(100).optional(),
  items: z.array(z.strictObject({
    itemId: z.string().max(100),
    quantity: z.number().int().min(1).max(99999),
  })).min(1).max(200),
  deliveryAddress: z.string().trim().min(1).max(500).optional(),
  deliveryPhone: z.string().max(20).optional(),
})

export const mobileRestaurantOrderRefInputSchema = z.strictObject({
  orderId: z.string().max(100),
})

export const mobileRestaurantSplitInputSchema = z.strictObject({
  orderId: z.string().max(100),
  // Judged in the service: anything but an equal split of 2..50 parts is
  // SPLIT_INELIGIBLE, not a bad request.
  mode: z.unknown(),
  partCount: z.unknown(),
})

export const mobileRestaurantKitchenStateInputSchema = z.strictObject({})

export const mobileRestaurantKitchenActionInputSchema = z.strictObject({
  ticketId: z.string().max(100),
  action: z.enum(['all_ready', 'mark_served']),
})

export const mobileRestaurantDeliveryInputSchema = z.strictObject({
  orderId: z.string().max(100),
  // Judged in the service: a step outside pending→dispatched→delivered is
  // INVALID_STATE, not a bad request.
  deliveryStatus: z.unknown(),
})

export const MOBILE_RESTAURANT_INPUT_SCHEMAS = {
  state: mobileRestaurantStateInputSchema,
  orderCreate: mobileRestaurantOrderCreateInputSchema,
  orderSend: mobileRestaurantOrderRefInputSchema,
  orderStatus: mobileRestaurantOrderRefInputSchema,
  splitOrder: mobileRestaurantSplitInputSchema,
  kitchenState: mobileRestaurantKitchenStateInputSchema,
  kitchenAction: mobileRestaurantKitchenActionInputSchema,
  deliveryUpdate: mobileRestaurantDeliveryInputSchema,
} as const satisfies Record<MobileRestaurantAction, z.ZodTypeAny>

export type MobileRestaurantInputMap = {
  [Action in MobileRestaurantAction]: z.output<(typeof MOBILE_RESTAURANT_INPUT_SCHEMAS)[Action]>
}

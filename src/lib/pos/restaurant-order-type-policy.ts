/**
 * The order types a restaurant order can carry.
 *
 * The list is the source of truth of the code that names the types: the
 * enum of the database (orderTypeEnum in src/lib/db/schema.ts), the
 * validation schema (orderTypeValues in src/lib/validation/schemas/common.ts)
 * and the screens of the point of sale all read it.
 */
export const RESTAURANT_ORDER_TYPES = ['dine_in', 'takeaway', 'delivery', 'drive_through'] as const

export type RestaurantOrderType = (typeof RESTAURANT_ORDER_TYPES)[number]

/**
 * The stable code of a refusal of an order type the role of the person may
 * not take. The offline register reads it to tell this refusal from another
 * one, and the routes answer it with it.
 */
export const ORDER_TYPE_NOT_ALLOWED = 'ORDER_TYPE_NOT_ALLOWED'

/** Every order type of the restaurant. */
const ALL_ORDER_TYPES: readonly RestaurantOrderType[] = RESTAURANT_ORDER_TYPES

/**
 * The order types of the waiter: the orders of the tables and the orders of
 * the cars, and never a takeaway or a delivery.
 */
const WAITER_ORDER_TYPES: readonly RestaurantOrderType[] = ['dine_in', 'drive_through']

/**
 * The order types of the roles of the restaurant.
 *
 * The list is an allow-list: a role that is not named here takes no order
 * type at all. The roles of the restaurant are the owner, the manager, the
 * cashier, the chef and the waiter.
 *
 * The owner, the manager and the cashier take every type of the restaurant:
 * the counter takes the takeaway and the delivery of the house, and the
 * station of the restaurant drives them.
 *
 * The chef takes every type as well: the chef takes the orders of the
 * restaurant when the station of the kitchen asks him to, and he takes them
 * as the counter does, the whole of them and not a part.
 *
 * The waiter takes the orders of the tables and of the cars, and never a
 * takeaway or a delivery, because the counter and the driver are the ones of
 * those orders.
 */
const ORDER_TYPES_BY_ROLE: Record<string, readonly RestaurantOrderType[]> = {
  owner: ALL_ORDER_TYPES,
  manager: ALL_ORDER_TYPES,
  cashier: ALL_ORDER_TYPES,
  chef: ALL_ORDER_TYPES,
  waiter: WAITER_ORDER_TYPES,
}

/**
 * The order types a person may take.
 *
 * The permission to take restaurant orders is the gate: a person who does
 * not hold it takes no order type at all, whatever their role is.
 *
 * A role that is not a role of the restaurant takes no order type either,
 * even when the company opened the permission to take restaurant orders to
 * it: a custom role of a pos_user or of a sales_manager is not a role of
 * the restaurant, and it takes nothing. The rule fails closed.
 */
export function allowedOrderTypesFor(
  role: string,
  mayTakeRestaurantOrders: boolean,
): readonly RestaurantOrderType[] {
  if (!role || !mayTakeRestaurantOrders) return []
  return ORDER_TYPES_BY_ROLE[role] ?? []
}

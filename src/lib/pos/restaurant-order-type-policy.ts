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
export const ALL_ORDER_TYPES: readonly RestaurantOrderType[] = RESTAURANT_ORDER_TYPES

/**
 * The order types of the waiter: the orders of the tables and the orders of
 * the cars, and never a takeaway or a delivery.
 */
export const WAITER_ORDER_TYPES: readonly RestaurantOrderType[] = ['dine_in', 'drive_through']

/**
 * The order types a person may take.
 *
 * The permission to take restaurant orders is the gate: a person who does
 * not hold it takes no order type at all, whatever their role is.
 *
 * A person who holds it takes every type, except the waiter: the waiter
 * takes the orders of the tables and of the cars, and never a takeaway or
 * a delivery, because the counter and the driver are the ones of those
 * orders. A company may grant the permission to a role that is not a role
 * of the restaurant (a pos_user, for example); that role then takes every
 * type, because it has no order of its own to keep.
 */
export function allowedOrderTypesFor(
  role: string,
  mayTakeRestaurantOrders: boolean,
): readonly RestaurantOrderType[] {
  if (!role || !mayTakeRestaurantOrders) return []
  if (role === 'waiter') return WAITER_ORDER_TYPES
  return ALL_ORDER_TYPES
}

/**
 * May the person of this role take an order of this type?
 *
 * The role is the base role of the person: a person with a custom role is
 * judged on the base role of the custom role, the same way the permissions
 * are judged (see hasPermission in src/lib/auth/roles.ts).
 */
export function canTakeOrderTypeFor(
  role: string,
  mayTakeRestaurantOrders: boolean,
  type: string,
): boolean {
  return allowedOrderTypesFor(role, mayTakeRestaurantOrders).includes(type as RestaurantOrderType)
}

import type { Session } from 'next-auth'
import type { CompanySession } from '@/lib/auth'
import { arePermissionOverridesUnavailable, hasPermission, sessionEffectiveRole } from '@/lib/auth/roles'
import { allowedOrderTypesFor, type RestaurantOrderType } from './restaurant-order-type-policy'

/**
 * The order types a session may take, read on the server.
 *
 * The screen asks the server for its order types instead of reading the role
 * of the company: the role of the company is the role of the membership, and
 * a person with a custom role is judged on the base role of that custom
 * role. The server knows both, and it knows the grants of the company, so
 * the answer it gives is the one the routes will apply.
 *
 * A role that is not a role of the restaurant takes no order type, even when
 * the company opened the permission to take restaurant orders to it: the
 * rule of the policy is an allow-list, and it fails closed.
 */
export interface OrderTypeAccess {
  /** The order types the person may take. */
  types: readonly RestaurantOrderType[]
}

export function orderTypeAccess(session: Session | CompanySession | null): OrderTypeAccess {
  const user = (session?.user ?? {}) as Record<string, unknown>
  const tenantId = typeof user.tenantId === 'string' ? user.tenantId : undefined
  const customRoleId = typeof user.customRoleId === 'string' ? user.customRoleId : null
  const mayTakeRestaurantOrders = hasPermission(
    typeof user.role === 'string' ? user.role : '',
    'takeRestaurantOrders',
    tenantId,
    customRoleId,
  )
  const role = sessionEffectiveRole(session)
  return {
    types: allowedOrderTypesFor(role, mayTakeRestaurantOrders),
  }
}

/**
 * May the person of this session take an order of this type?
 *
 * The permission and the role are both read here, so the screen and the
 * route answer the same way.
 */
export function canTakeOrderType(
  session: Session | CompanySession | null,
  type: string,
): boolean {
  return orderTypeAccess(session).types.includes(type as RestaurantOrderType)
}

/**
 * May the effective role of this session handle an order of this type when
 * the permission that opened the door is another one (the station of the
 * restaurant dispatches a delivery with `manageRestaurantOrders`)?
 *
 * This reads only the allow-list of the role: it does not require
 * `takeRestaurantOrders`, because a company may hand the station to a role
 * without the order taking. It fails closed when the grants of the company
 * are unknown.
 */
export function canRoleHandleOrderType(
  session: Session | CompanySession | null,
  type: string,
): boolean {
  const user = (session?.user ?? {}) as Record<string, unknown>
  const tenantId = typeof user.tenantId === 'string' ? user.tenantId : undefined
  // The owner takes no override, so the cache of the company is not his gate.
  const isOwner = user.role === 'owner' && !user.customRoleId
  if (!isOwner && arePermissionOverridesUnavailable(tenantId)) return false
  const role = sessionEffectiveRole(session)
  return allowedOrderTypesFor(role, true).includes(type as RestaurantOrderType)
}

/**
 * The effective roles that may record the dedicated cashier pickup (O1): the
 * cashier and the owner and the manager who supervise the counter. Chef and
 * waiter keep the hand-over of the kitchen station.
 *
 * The list is an allow-list and fails closed: a role that is not named here
 * records no pickup.
 */
const PICKUP_ROLES: ReadonlySet<string> = new Set(['cashier', 'owner', 'manager'])

/**
 * May a person of this effective role, holding this effective permission,
 * record the dedicated cashier pickup?
 *
 * O1: the effective cashier role (including a custom role based on the
 * cashier) and the owner and manager supervision, with the effective
 * `takeRestaurantOrders` permission and at least one allowed order type.
 * `manageRestaurantOrders` is not the pickup authority: a cashier takes the
 * orders of the counter without driving the kitchen station. A withdrawn
 * `takeRestaurantOrders` leaves no allowed order type, so the answer is false
 * and the missing permission fails closed.
 *
 * This is a pure decision: the caller resolves the effective role
 * (sessionEffectiveRole) and the effective permission (hasPermission) on the
 * request, so the screen, the route and the command answer the same way.
 */
export function canRoleRecordRestaurantPickup(
  effectiveRole: string,
  mayTakeRestaurantOrders: boolean,
): boolean {
  if (!PICKUP_ROLES.has(effectiveRole)) return false
  return allowedOrderTypesFor(effectiveRole, mayTakeRestaurantOrders).length > 0
}

/**
 * May the person of this session act on an order that is ALREADY stored with
 * this type?
 *
 * The type of a request may be written by the request itself, so the type of
 * the stored order is the one that counts: the waiter never settles the
 * takeaway of the counter, never changes one into a table order and never
 * sends one to the kitchen. Every path that acts on an order that already
 * exists asks this question here, so the screen and the route answer the
 * same way.
 */
export function canActOnStoredOrderType(
  session: Session | CompanySession | null,
  storedType: string | null | undefined,
): boolean {
  if (!storedType) return true
  return canTakeOrderType(session, storedType)
}

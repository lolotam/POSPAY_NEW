import type { Session } from 'next-auth'
import type { CompanySession } from '@/lib/auth'
import { hasPermission, sessionEffectiveRole } from '@/lib/auth/roles'
import { allowedOrderTypesFor, type RestaurantOrderType } from './restaurant-order-type-policy'

/**
 * The order types a session may take, read on the server.
 *
 * The screen asks the server for its order types instead of reading the role
 * of the company: the role of the company is the role of the membership, and
 * a person with a custom role is judged on the base role of that custom
 * role. The server knows both, and it knows the grants of the company, so
 * the answer it gives is the one the routes will apply.
 */
export interface OrderTypeAccess {
  /** The role the decisions are taken on: the base role of the custom role. */
  role: string
  /** Whether the person holds the permission to take restaurant orders. */
  mayTakeRestaurantOrders: boolean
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
    role,
    mayTakeRestaurantOrders,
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

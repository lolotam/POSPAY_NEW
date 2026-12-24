/**
 * Effective delivery authorization (spec FR-033, plan §7.2/§7.4).
 *
 * The delivery capabilities are decided on the server from the effective role
 * and the company overrides of the session, exactly as the routes will enforce
 * them. Unknown roles, unresolved overrides and missing company context fail
 * closed. The owner keeps the established unconditional permission semantics
 * inside a restaurant company.
 */
import type { Session } from 'next-auth'
import type { CompanySession } from '@/lib/auth'
import {
  hasPermission,
  sessionEffectiveRole,
  type Permission,
  type UserRole,
} from '@/lib/auth/roles'
import {
  requireFreshPermission,
  type FreshPermissionRefusalCode,
} from '@/lib/auth/require-fresh-permission'
import type { TenantDb } from '@/lib/db/tenant-context'
import { allowedOrderTypesFor, type RestaurantOrderType } from '../restaurant-order-type-policy'
import { canRoleHandleOrderType, canTakeOrderType } from '../restaurant-order-type-access'

type SessionLike = Session | CompanySession | null

interface SessionFields {
  role: string
  tenantId: string | undefined
  customRoleId: string | null
  businessType: string
  userId: string | null
  accountId: string | null
}

function sessionFields(session: SessionLike): SessionFields {
  const user = (session?.user ?? {}) as Record<string, unknown>
  return {
    role: typeof user.role === 'string' ? user.role : '',
    tenantId: typeof user.tenantId === 'string' && user.tenantId.length > 0 ? user.tenantId : undefined,
    customRoleId: typeof user.customRoleId === 'string' && user.customRoleId.length > 0 ? user.customRoleId : null,
    businessType: typeof user.businessType === 'string' ? user.businessType : '',
    userId: typeof user.id === 'string' && user.id.length > 0 ? user.id : null,
    accountId: typeof user.accountId === 'string' && user.accountId.length > 0 ? user.accountId : null,
  }
}

/** Whether the session belongs to a restaurant company. */
export function isDeliveryBusiness(session: SessionLike): boolean {
  return sessionFields(session).businessType === 'restaurant'
}

/**
 * May the person take a delivery order? Requires the restaurant business and
 * the existing order-type allow-list with takeRestaurantOrders. The waiter's
 * allow-list never contains delivery.
 */
export function canTakeDelivery(session: SessionLike): boolean {
  const fields = sessionFields(session)
  if (fields.businessType !== 'restaurant' || !fields.tenantId) return false
  return canTakeOrderType(session, 'delivery')
}

/**
 * May the person configure branch delivery settings? Effective owner or
 * manager status AND manageRestaurantOrders in the restaurant business.
 */
export function canConfigureDelivery(session: SessionLike): boolean {
  const fields = sessionFields(session)
  if (fields.businessType !== 'restaurant' || !fields.tenantId) return false
  const effectiveRole = sessionEffectiveRole(session)
  if (effectiveRole !== 'owner' && effectiveRole !== 'manager') return false
  return hasPermission(fields.role, 'manageRestaurantOrders', fields.tenantId, fields.customRoleId)
}

/**
 * May the person grant a single-order delivery exception? Combines effective
 * delivery eligibility (takeRestaurantOrders + restaurant allow-list),
 * order-taking authority and overrideDeliveryRules. A cashier may receive the
 * explicit grant; a waiter never takes a delivery.
 */
export function canOverrideDelivery(session: SessionLike): boolean {
  const fields = sessionFields(session)
  if (fields.businessType !== 'restaurant' || !fields.tenantId) return false
  if (!canTakeOrderType(session, 'delivery')) return false
  return hasPermission(fields.role, 'overrideDeliveryRules', fields.tenantId, fields.customRoleId)
}

/**
 * May the person handle an existing delivery order at the restaurant station
 * (dispatch and reconnect authority)? Requires manageRestaurantOrders in the
 * restaurant business and the role allow-list for delivery.
 */
export function canHandleDelivery(session: SessionLike): boolean {
  const fields = sessionFields(session)
  if (fields.businessType !== 'restaurant' || !fields.tenantId) return false
  if (!hasPermission(fields.role, 'manageRestaurantOrders', fields.tenantId, fields.customRoleId)) {
    return false
  }
  return canRoleHandleOrderType(session, 'delivery')
}

/** Capabilities returned to the screen by the effective permissions API. */
export interface DeliveryCapabilities {
  canConfigureDelivery: boolean
  canOverrideDelivery: boolean
}

export function deliveryCapabilities(session: SessionLike): DeliveryCapabilities {
  return {
    canConfigureDelivery: canConfigureDelivery(session),
    canOverrideDelivery: canOverrideDelivery(session),
  }
}

// ─── Fresh transactional authority (plan §7.4) ──────────────────────────────

export type FreshDeliveryAuthorityCode =
  | FreshPermissionRefusalCode
  | 'DELIVERY_SETTINGS_FORBIDDEN'
  | 'DELIVERY_OVERRIDE_FORBIDDEN'

export type FreshDeliveryAuthorityDecision =
  | {
      kind: 'granted'
      permission: Permission
      role: UserRole
      customRoleId: string | null
    }
  | {
      kind: 'refused'
      code: FreshDeliveryAuthorityCode
      permission: Permission
      reason: string
    }

function actorIds(session: SessionLike): { userId: string | null; accountId: string | null } {
  const fields = sessionFields(session)
  return { userId: fields.userId, accountId: fields.accountId }
}

function allowsDeliveryRole(role: string): boolean {
  return (allowedOrderTypesFor(role, true) as readonly RestaurantOrderType[]).includes('delivery')
}

/**
 * Fresh transaction authority for branch delivery configuration. The helper
 * reads the rows inside the transaction and fails closed on any refusal or a
 * non owner/manager effective role.
 */
export async function freshDeliveryConfigureAuthority(
  tx: TenantDb,
  session: SessionLike,
  actor?: { userId?: string | null; accountId?: string | null },
): Promise<FreshDeliveryAuthorityDecision> {
  const fields = sessionFields(session)
  if (fields.businessType !== 'restaurant' || !fields.tenantId) {
    return {
      kind: 'refused',
      code: 'DELIVERY_SETTINGS_FORBIDDEN',
      permission: 'manageRestaurantOrders',
      reason: 'Delivery settings require a restaurant company session.',
    }
  }
  const ids = actorIds(session)
  const decision = await requireFreshPermission(tx, {
    permission: 'manageRestaurantOrders',
    userId: actor?.userId ?? ids.userId,
    accountId: actor?.accountId ?? ids.accountId,
  })
  if (decision.kind === 'refused') {
    return { kind: 'refused', code: decision.code, permission: decision.permission, reason: decision.reason }
  }
  if (decision.role !== 'owner' && decision.role !== 'manager') {
    return {
      kind: 'refused',
      code: 'DELIVERY_SETTINGS_FORBIDDEN',
      permission: 'manageRestaurantOrders',
      reason: 'Delivery settings require an effective owner or manager role.',
    }
  }
  return {
    kind: 'granted',
    permission: 'manageRestaurantOrders',
    role: decision.role,
    customRoleId: decision.customRoleId,
  }
}

/**
 * Fresh transaction authority for a single-order delivery exception. Reads
 * overrideDeliveryRules and takeRestaurantOrders from the rows inside the
 * transaction and checks that the effective role can take a delivery.
 */
export async function freshDeliveryOverrideAuthority(
  tx: TenantDb,
  session: SessionLike,
  actor?: { userId?: string | null; accountId?: string | null },
): Promise<FreshDeliveryAuthorityDecision> {
  const fields = sessionFields(session)
  if (fields.businessType !== 'restaurant' || !fields.tenantId) {
    return {
      kind: 'refused',
      code: 'DELIVERY_OVERRIDE_FORBIDDEN',
      permission: 'overrideDeliveryRules',
      reason: 'Delivery exceptions require a restaurant company session.',
    }
  }
  const ids = actorIds(session)
  const userId = actor?.userId ?? ids.userId
  const accountId = actor?.accountId ?? ids.accountId
  const override = await requireFreshPermission(tx, {
    permission: 'overrideDeliveryRules',
    userId,
    accountId,
  })
  if (override.kind === 'refused') {
    return { kind: 'refused', code: override.code, permission: override.permission, reason: override.reason }
  }
  const take = await requireFreshPermission(tx, {
    permission: 'takeRestaurantOrders',
    userId,
    accountId,
  })
  if (take.kind === 'refused') {
    return { kind: 'refused', code: take.code, permission: take.permission, reason: take.reason }
  }
  if (override.role !== take.role || override.customRoleId !== take.customRoleId ||
      !allowsDeliveryRole(override.role)) {
    return {
      kind: 'refused',
      code: 'DELIVERY_OVERRIDE_FORBIDDEN',
      permission: 'overrideDeliveryRules',
      reason: 'The effective role may not take a delivery order.',
    }
  }
  return {
    kind: 'granted',
    permission: 'overrideDeliveryRules',
    role: override.role,
    customRoleId: override.customRoleId,
  }
}

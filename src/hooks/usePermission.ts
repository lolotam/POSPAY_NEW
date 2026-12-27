'use client'

import { useSession } from 'next-auth/react'
import { hasPermission, ROLE_PERMISSIONS, type Permission } from '@/lib/auth/roles'
import {
  RESTAURANT_ORDER_TYPES,
  type RestaurantOrderType,
} from '@/lib/pos/restaurant-order-type-policy'
import { useEffectivePermissions } from './useEffectivePermissions'

export type ResolvedPermissionState = {
  pending: boolean
  permissions: Record<string, boolean> | null
  allowedOrderTypes: readonly RestaurantOrderType[]
  canRecordRestaurantPickup: boolean
}

function isPermissionMap(value: unknown): value is Record<string, boolean> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isAllowedOrderType(value: unknown): value is RestaurantOrderType {
  return (
    typeof value === 'string' &&
    (RESTAURANT_ORDER_TYPES as readonly string[]).includes(value)
  )
}

function allowedOrderTypesOf(value: unknown): readonly RestaurantOrderType[] {
  if (!Array.isArray(value) || !value.every(isAllowedOrderType)) return []
  return value as readonly RestaurantOrderType[]
}

/** A permission is granted only by an own entry with the literal true. */
export function hasResolvedPermission(
  permissions: Record<string, boolean> | null,
  permission: Permission,
): boolean {
  return (
    permissions !== null &&
    Object.prototype.hasOwnProperty.call(permissions, permission) &&
    permissions[permission] === true
  )
}

/**
 * Existing effective state resolved against the current session only: no
 * read of its own. Missing, invalid, loading or stale state fails closed and
 * the capabilities stay false until the server map is valid.
 */
export function useResolvedPermissionState(): ResolvedPermissionState {
  const { status, data: session } = useSession()
  const {
    permissions: rawPermissions,
    allowedOrderTypes: rawAllowedOrderTypes,
    canRecordRestaurantPickup,
    loading,
    stale,
    failed,
  } = useEffectivePermissions()
  const tenantId = session?.user?.tenantId
  const role = session?.user?.role
  const userId = session?.user?.id
  const sessionLoading = status === 'loading'
  const pending = sessionLoading
    ? true
    : !tenantId
      ? false
      : loading || stale || failed || rawPermissions === null
  const sessionValid =
    status === 'authenticated' &&
    typeof userId === 'string' &&
    userId.trim().length > 0 &&
    typeof tenantId === 'string' &&
    tenantId.length > 0 &&
    typeof role === 'string' &&
    role.length > 0
  const permissions =
    sessionValid && !pending && isPermissionMap(rawPermissions)
      ? rawPermissions
      : null
  const open = permissions !== null
  return {
    pending,
    permissions,
    allowedOrderTypes: open ? allowedOrderTypesOf(rawAllowedOrderTypes) : [],
    canRecordRestaurantPickup: open && canRecordRestaurantPickup === true,
  }
}

/**
 * Hook to check if the current user has a specific permission.
 * Uses server-fetched effective permissions (includes tenant overrides).
 * Falls back to system defaults while loading.
 */
/**
 * True while the effective permissions of the person of the session are
 * still being read. A screen waits for them before it starts a read that
 * depends on a company grant, so the default of the role is never mistaken
 * for the answer of the server.
 */
export function usePermissionsPending(): boolean {
  return useResolvedPermissionState().pending
}

/**
 * A permission read from the effective map only: false while the map is still
 * loading, failed, missing or stale. The gates that open a read the server may
 * refuse use this hook, so the system defaults of the role never open them.
 */
export function useResolvedPermission(permission: Permission): boolean {
  const state = useResolvedPermissionState()
  return hasResolvedPermission(state.permissions, permission)
}

export function usePermission(permission: Permission): boolean {
  const { data: session } = useSession()
  const { permissions: effectivePerms } = useEffectivePermissions()
  const role = session?.user?.role
  if (!role) return false

  // Use server-resolved permissions if available
  if (effectivePerms) {
    return effectivePerms[permission] ?? false
  }

  // Fallback to system defaults while loading
  return hasPermission(role, permission)
}

/**
 * Hook to get the current user's role.
 */
export function useUserRole(): string | undefined {
  const { data: session } = useSession()
  return session?.user?.role
}

/**
 * The order types the person may take, as the server decided them.
 *
 * The list is the answer of the server: the role of the membership is not
 * the role of a person with a custom role, and the grants of the company
 * may open the permission to take restaurant orders to a role that is not a
 * role of the restaurant. The list is empty until the server answers, so a
 * button is never enabled for a refusal the server will answer.
 */
export function useAllowedOrderTypes(): readonly RestaurantOrderType[] {
  const { allowedOrderTypes } = useEffectivePermissions()
  return allowedOrderTypes ?? []
}

/**
 * Whether the server allows the role of the person to handle a delivery
 * (dispatch a driver). It fails closed while the session identity or the
 * answer is missing, loading or stale, and does not require
 * takeRestaurantOrders.
 */
export function useCanDispatchDelivery(): boolean {
  const { data: session } = useSession()
  const { canDispatchDelivery, loading, stale, failed } = useEffectivePermissions()
  if (!session?.user?.role || !session?.user?.id || !session?.user?.tenantId) return false
  return !loading && !stale && !failed && canDispatchDelivery === true
}

/** The eight delivery platform capabilities, all false. */
const PLATFORM_ACCESS_DENIED = {
  configure: false,
  takeOrders: false,
  settle: false,
  prepare: false,
  cancelSubmitted: false,
  refund: false,
  void: false,
  viewCommercialReports: false,
}

/** The trusted shape of the server capability object: the eight booleans and nothing else. */
function trustedPlatformAccess(value: unknown): Record<string, boolean> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  for (const key of Object.keys(PLATFORM_ACCESS_DENIED)) {
    if (typeof record[key] !== 'boolean') return null
  }
  for (const key of Object.keys(record)) {
    if (!Object.prototype.hasOwnProperty.call(PLATFORM_ACCESS_DENIED, key)) return null
  }
  return record as Record<string, boolean>
}

/**
 * The delivery platform capabilities of the current person (023 T016).
 *
 * Every state that is not a current, trusted server answer — loading, stale,
 * failed refresh, missing identity, omitted capability object — reads all
 * false, and a protected read or control never opens from a role default.
 * Entry and settlement are intersected with the resolved
 * `takeRestaurantOrders`/`createSales` grants and the delivery entry of the
 * server order types, so a revoked grant closes them even while the capability
 * object of the server still says otherwise. A late answer of another user or
 * tenant is dropped by the identity binding of the shared read.
 */
export function useDeliveryPlatformAccess() {
  const { data: session } = useSession()
  // Fail-closed during refreshes: a pending settings event revokes every
  // platform capability hint until a fresh success answers, exactly like the
  // kitchen station surface (R1 item 6). Other consumers keep their own
  // non-fail-closed instances.
  const {
    permissions,
    allowedOrderTypes,
    deliveryPlatformAccess,
    loading,
    stale,
    failed,
  } = useEffectivePermissions(true)

  const user = session?.user
  const userId = typeof user?.id === 'string' ? user.id : ''
  const tenantId = typeof user?.tenantId === 'string' ? user.tenantId : ''
  if (!userId || !tenantId || !permissions) return { ...PLATFORM_ACCESS_DENIED }
  if (loading || stale || failed) return { ...PLATFORM_ACCESS_DENIED }
  const server = trustedPlatformAccess(deliveryPlatformAccess)
  if (!server) return { ...PLATFORM_ACCESS_DENIED }

  const granted = (permission: string): boolean => permissions[permission] === true
  const deliveryAllowed = (allowedOrderTypes ?? []).includes('delivery')
  const takeOrders = server.takeOrders === true && granted('takeRestaurantOrders') && deliveryAllowed
  // Entry, settlement and post-send cancellation are intersections of the
  // server capability with the resolved grants of the same answer: a server
  // false stays false, and a revoked grant closes the control even when a
  // stale capability object still says otherwise.
  const cancelSubmitted = server.cancelSubmitted === true && takeOrders
    && granted('manageRestaurantOrders')

  return {
    configure: server.configure === true,
    takeOrders,
    settle: server.settle === true && takeOrders && granted('createSales'),
    prepare: server.prepare === true,
    cancelSubmitted,
    refund: server.refund === true,
    void: server.void === true,
    viewCommercialReports: server.viewCommercialReports === true,
  }
}

/**
 * May the person configure branch delivery settings? Uses the resolved map and
 * the server capability; fails closed on loading, failed refreshes, stale maps,
 * missing identity, unavailable overrides or an omitted server capability.
 */
export function useCanConfigureDelivery(): boolean {
  const { data: session } = useSession()
  const { permissions, canConfigureDelivery, loading, stale, failed } = useEffectivePermissions()
  if (!session?.user?.role || !session?.user?.tenantId) return false
  if (loading || stale || failed || permissions === null) return false
  if (permissions.manageRestaurantOrders !== true) return false
  return canConfigureDelivery === true
}

/**
 * May the person grant a single-order delivery exception? Requires the resolved
 * overrideDeliveryRules and takeRestaurantOrders grants, delivery order-type
 * eligibility and the server capability; fails closed in every pending state.
 */
export function useCanOverrideDelivery(): boolean {
  const { data: session } = useSession()
  const { permissions, allowedOrderTypes, canOverrideDelivery, loading, stale, failed } = useEffectivePermissions()
  if (!session?.user?.role || !session?.user?.tenantId) return false
  if (loading || stale || failed || permissions === null) return false
  if (permissions.overrideDeliveryRules !== true) return false
  if (permissions.takeRestaurantOrders !== true) return false
  if (!(allowedOrderTypes ?? []).includes('delivery')) return false
  return canOverrideDelivery === true
}

/**
 * Hook to get the current user's custom role name (if any).
 */
export function useCustomRoleName(): string | null {
  const { data: session } = useSession()
  return (session?.user as Record<string, unknown> | undefined)?.customRoleName as string | null ?? null
}

/**
 * Hook to get all effective permissions for the current user.
 * Useful for the role permissions settings page.
 */
export function useAllPermissions(): {
  permissions: Record<string, boolean> | null
  loading: boolean
  systemDefaults: typeof ROLE_PERMISSIONS
} {
  const { permissions, loading } = useEffectivePermissions()
  return { permissions, loading, systemDefaults: ROLE_PERMISSIONS }
}

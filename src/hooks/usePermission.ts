'use client'

import { useSession } from 'next-auth/react'
import { hasPermission, ROLE_PERMISSIONS, type Permission } from '@/lib/auth/roles'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { useEffectivePermissions } from './useEffectivePermissions'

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
  const { data: session } = useSession()
  const { loading } = useEffectivePermissions()
  return loading && !!session?.user?.tenantId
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

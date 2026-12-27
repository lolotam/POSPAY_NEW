import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import {
  arePermissionOverridesUnavailable,
  getEffectivePermissions,
  ROLE_HIERARCHY,
  sessionEffectiveRole,
  type UserRole,
} from '@/lib/auth/roles'
import {
  canRoleHandleOrderType,
  canRoleRecordRestaurantPickup,
  orderTypeAccess,
} from '@/lib/pos/restaurant-order-type-access'
import { deliveryCapabilities } from '@/lib/pos/delivery/access'
import {
  deliveryPlatformAccess,
  readDeliveryPlatformModuleDisabled,
} from '@/lib/pos/delivery-platform-access'
import { withTenant } from '@/lib/db'
import { logError } from '@/lib/ai/error-logger'

/** The actor roles a module_access hint may be read for: the known roles only. */
const PLATFORM_ACTOR_ROLES: ReadonlySet<string> = new Set(Object.keys(ROLE_HIERARCHY))

function isPlatformActorRole(value: string): value is UserRole {
  return PLATFORM_ACTOR_ROLES.has(value)
}

// GET /api/role-permissions/effective — Get effective permissions for the current user
export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // SEC-PERM-2: a map of refusals would be applied to the screen as the
    // answer and kept after the server recovers; a 503 lets the screen retry.
    const isOwner = session.user.role === 'owner' && !session.user.customRoleId
    if (!isOwner && arePermissionOverridesUnavailable(session.user.tenantId)) {
      return NextResponse.json({ error: 'Permissions are temporarily unavailable' }, { status: 503 })
    }

    const permissions = getEffectivePermissions(
      session.user.role,
      session.user.tenantId,
      session.user.customRoleId,
    )

    // The order types the person may take are decided on the server: the
    // role of the membership is not the role of a person with a custom role.
    // The screen reads the answer of the server, so a button is never enabled
    // for a refusal the server will answer.
    const access = orderTypeAccess(session)
    // The delivery capabilities are computed on the server so the screen
    // never grants a configuration or exception control the route refuses.
    const capabilities = deliveryCapabilities(session)

    // O1: the pickup is a derived capability of the effective role and the
    // effective permission, never a new configurable permission. The role is
    // the effective one (the base role of a custom role), not the role of the
    // membership, and the permission comes from the same effective map the
    // screen receives, so a withdrawn takeRestaurantOrders closes the pickup
    // while manageRestaurantOrders stays untouched.
    const canRecordRestaurantPickup = canRoleRecordRestaurantPickup(
      sessionEffectiveRole(session),
      permissions.takeRestaurantOrders === true,
    )

    // 023 T018: the module hint is read only for a restaurant session whose
    // actor role is a known role and whose effective role resolved — every
    // other account (retail, salon, an unknown role, no identity) answers
    // without touching the database, and the platform capabilities fail
    // closed on their own. The hint is keyed by the ACTOR role, the same row
    // `require-fresh-permission` reads; the effective role stays in charge of
    // the role grants themselves.
    const actorRole = typeof session.user.role === 'string' && isPlatformActorRole(session.user.role)
      ? session.user.role
      : null
    const effectiveRole = sessionEffectiveRole(session)
    let platformModuleDisabled: Record<string, boolean> | undefined
    if (session.user.businessType === 'restaurant' && actorRole !== null && effectiveRole !== '') {
      try {
        platformModuleDisabled = await withTenant(session, (db) =>
          readDeliveryPlatformModuleDisabled(db, session.user.tenantId, actorRole))
      } catch {
        // SEC-PERM-2: for an eligible actor an unreadable module state is a
        // temporary failure, not a map of refusals.
        return NextResponse.json({ error: 'Permissions are temporarily unavailable' }, { status: 503 })
      }
    }
    const deliveryPlatform = deliveryPlatformAccess(session, platformModuleDisabled)

    return NextResponse.json({
      permissions,
      allowedOrderTypes: access.types,
      // The dispatch of a delivery is gated by manageRestaurantOrders and the
      // allow-list of the role, not by takeRestaurantOrders: a station role
      // without the order taking still dispatches its driver.
      canDispatchDelivery: canRoleHandleOrderType(session, 'delivery'),
      canRecordRestaurantPickup,
      canConfigureDelivery: capabilities.canConfigureDelivery,
      canOverrideDelivery: capabilities.canOverrideDelivery,
      deliveryPlatformAccess: deliveryPlatform,
    })
  } catch (error) {
    logError('api/role-permissions/effective', error)
    return NextResponse.json({ error: 'Failed to get permissions' }, { status: 500 })
  }
}

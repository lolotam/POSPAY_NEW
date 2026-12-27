import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import {
  arePermissionOverridesUnavailable,
  getEffectivePermissions,
  sessionEffectiveRole,
} from '@/lib/auth/roles'
import {
  canRoleHandleOrderType,
  canRoleRecordRestaurantPickup,
  orderTypeAccess,
} from '@/lib/pos/restaurant-order-type-access'
import { deliveryCapabilities } from '@/lib/pos/delivery/access'
import { deliveryPlatformAccess } from '@/lib/pos/delivery-platform-access'
import { logError } from '@/lib/ai/error-logger'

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

    // The eight platform capabilities are computed on the server with the
    // same effective map and the owner decision Q1 boundary (023 T018): the
    // capability object carries no rate, no catalogue row and no branch.
    const deliveryPlatform = deliveryPlatformAccess(session)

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

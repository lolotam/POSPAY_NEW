import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { arePermissionOverridesUnavailable, getEffectivePermissions } from '@/lib/auth/roles'
import { orderTypeAccess } from '@/lib/pos/restaurant-order-type-access'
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
    // role of the membership is not the role of a person with a custom role,
    // and the grants of the company may open the permission to a role that
    // is not a role of the restaurant. The screen reads the answer of the
    // server, so a button is never enabled for a refusal the server will
    // answer.
    const access = orderTypeAccess(session)

    return NextResponse.json({
      permissions,
      effectiveRole: access.role,
      allowedOrderTypes: access.types,
    })
  } catch (error) {
    logError('api/role-permissions/effective', error)
    return NextResponse.json({ error: 'Failed to get permissions' }, { status: 500 })
  }
}

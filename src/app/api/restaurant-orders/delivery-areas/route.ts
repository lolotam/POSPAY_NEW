import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { logError } from '@/lib/ai/error-logger'
import { AbortWrite } from '@/lib/idempotency'
import { validateSearchParams } from '@/lib/validation/helpers'
import { deliveryAreasQuerySchema } from '@/lib/validation/schemas/restaurant-delivery'
import { ORDER_TYPE_NOT_ALLOWED } from '@/lib/pos/restaurant-order-type-policy'
import { canTakeOrderType } from '@/lib/pos/restaurant-order-type-access'
import { resolveDeliveryOrderBranch } from '@/lib/pos/delivery/branch-resolution'
import { loadDeliveryBranchContext } from '@/lib/pos/delivery/policy'
import { loadDeliveryDecisionSource } from '@/lib/pos/delivery/decision'
import { refuse } from '@/lib/pos/restaurant-bill'

/**
 * Authorized ordering-area choices of one branch (plan §8.3; T038).
 *
 * The guard and the order type policy answer before any read, so a person who
 * may not take a delivery never sees the tariff of the branch. The branch is
 * resolved from the named order, the named opening, the open shift of the
 * actor or the permitted default branch, and is always checked against the
 * branch scope of the session. Only active areas of an active policy are
 * returned; an inactive or absent policy answers manual mode with no areas.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const denied = requirePermission(session, 'takeRestaurantOrders')
    if (denied) return denied
    if (!canTakeOrderType(session, 'delivery')) {
      return NextResponse.json(
        { error: 'Order type not allowed', code: ORDER_TYPE_NOT_ALLOWED },
        { status: 403 },
      )
    }

    const parsed = validateSearchParams(request, deliveryAreasQuerySchema)
    if (!parsed.success) return parsed.response
    const { orderId, branchId: requestedBranchId, posOpeningEntryId } = parsed.data
    const tenantId = session.user.tenantId
    const userId = session.user.id

    const payload = await withTenant(session, async (db) => {
      const scope = scopeOf(session)
      const resolved = await resolveDeliveryOrderBranch(db, {
        tenantId,
        userId,
        scope,
        orderId: orderId ?? null,
        branchId: requestedBranchId ?? null,
        posOpeningEntryId: posOpeningEntryId ?? null,
      })
      requireBranchAccess(scope, resolved.branchId)

      const context = await loadDeliveryBranchContext(db, tenantId, resolved.branchId)
      if (!context) refuse('Branch not found', 404)

      const source = await loadDeliveryDecisionSource(db, tenantId, resolved.branchId)
      const governed = source.policy?.isActive === true
      const policyRevision = governed && source.policy ? source.policy.revision : null

      return {
        branchId: context.branchId,
        currency: context.currency,
        timeZone: context.timeZone,
        policyMode: governed ? 'governed' : 'manual',
        policyRevision,
        areas: governed
          ? source.areas
              .filter((area) => area.isActive)
              .map((area) => ({
                id: area.id,
                nameAr: area.nameAr,
                nameEn: area.nameEn,
                fee: area.fee,
                minimumOrder: area.minimumOrder,
                freeDeliveryFrom: area.freeDeliveryFrom,
              }))
          : [],
      }
    })

    const response = NextResponse.json(payload)
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/restaurant-orders/delivery-areas', error)
    return NextResponse.json({ error: 'Failed to load delivery areas' }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { errorResponse } from '@/lib/errors/response'
import { findScheduledServiceInput } from '@/lib/pos/delivery/scheduling'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { requireBranchAccess } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { onlineDeliveryConfirmationSchema } from '@/lib/validation/schemas/restaurant-delivery'
import { ORDER_TYPE_NOT_ALLOWED } from '@/lib/pos/restaurant-order-type-policy'
import { canTakeOrderType } from '@/lib/pos/restaurant-order-type-access'
import { billCommand } from '@/lib/pos/restaurant-bill'
import { kitchenProjection } from '@/lib/pos/restaurant-kitchen'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import {
  acceptDraftDelivery,
  deliveryTermsProjection,
} from '@/lib/pos/delivery/acceptance'
import { deferIfCollecting } from '@/lib/effects/scope'
import { logAndBroadcast } from '@/lib/websocket/broadcast'

/**
 * Confirm one server delivery draft (spec FR-023, FR-024; plan §8.5; T039).
 *
 * The command is idempotent through the Idempotency-Key of the header and
 * commits the accepted terms, the order state and the transactional audit in
 * one transaction. The delivery policy row is locked FOR SHARE at slot 2b
 * before the order row at slot 4 by the acceptance module.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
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

    const resource = validateParams(await params, idParamSchema, request)
    if (!resource.success) return resource.response
    const { id } = resource.data
    const tenantId = session.user.tenantId
    const currency = await withTenant(session, (db) => getTenantCurrency(db, tenantId))
    const raw = await validateBody(request, z.unknown(), { strictBody: true })
    if (!raw.success) return raw.response
    const body = onlineDeliveryConfirmationSchema(currency).safeParse(raw.data)
    if (!body.success) {
      const issues = body.error.issues
      const exception = issues.some(issue => issue.path[0] === 'exception')
      const reason = issues.some(issue => issue.path[0] === 'exception' && issue.path[1] === 'reason' &&
        (issue.code === 'invalid_type' || issue.message === 'Exception reason is required'))
      const code = findScheduledServiceInput(raw.data) ? 'DELIVERY_SCHEDULING_UNSUPPORTED'
        : reason ? 'DELIVERY_OVERRIDE_REASON_REQUIRED'
        : exception ? 'DELIVERY_OVERRIDE_INVALID' : 'VALIDATION_FAILED'
      const details = issues.map(issue => ({ field: issue.path.join('.'), message: issue.message }))
      return errorResponse(request, { error: 'Validation failed', code, details }, { status: 400, issue: { code } })
    }

    const userId = await resolveUserIdRequired(session)
    return await billCommand(
      request,
      session,
      userId,
      'restaurant.confirm-delivery',
      { id },
      body.data,
      async (db, scope) => {
        const accepted = await acceptDraftDelivery(db, {
          tenantId,
          actorUserId: userId,
          scope,
          orderId: id,
          expectedUpdatedAt: body.data.expectedUpdatedAt,
          destination: body.data.destination,
          quotationFingerprint: body.data.quotationFingerprint,
          reviewedDeliveryFee: body.data.reviewedDeliveryFee,
          basketDigest: body.data.basketDigest ?? null,
          exception: body.data.exception,
          session,
        })
        requireBranchAccess(scope, accepted.order.branchId)
        const projection = await kitchenProjection(db, accepted.order)
        deferIfCollecting(() =>
          logAndBroadcast(tenantId, 'restaurant-order', 'updated', id, {
            branchIds: [accepted.order.branchId],
          }),
        )
        return {
          branchId: accepted.order.branchId,
          result: {
            ...projection,
            deliveryTerms: deliveryTermsProjection(accepted.order, accepted.currency),
          },
        }
      },
    )
  } catch {
    // Driver errors can contain bound values, including the private audit reason.
    logError('api/restaurant-orders/[id]/confirm-delivery', new Error('Delivery confirmation failed'))
    return NextResponse.json({ error: 'Failed to confirm delivery' }, { status: 500 })
  }
}

import { type NextRequest, NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { requireBranchAccess } from '@/lib/branches/scope'
import { restaurantOrders } from '@/lib/db/schema'
import { deferIfCollecting } from '@/lib/effects/scope'
import { assertUnpaid, billCommand, lockBill, nextBillVersion, readSplit, refuse } from '@/lib/pos/restaurant-bill'
import { isOpenRegisterOrder } from '@/lib/pos/restaurant-open-orders'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { resumeRestaurantOrderSchema } from '@/lib/validation/schemas/restaurant'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { deliveryTermsProjection } from '@/lib/pos/delivery/acceptance'

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const denied = requirePermission(session, 'createSales')
    if (denied) return denied
    const resource = validateParams(await params, idParamSchema)
    if (!resource.success) return resource.response
    const body = await validateBody(request, resumeRestaurantOrderSchema)
    if (!body.success) return body.response
    const { id } = resource.data
    const { branchId, expectedUpdatedAt } = body.data
    const userId = await resolveUserIdRequired(session)
    const { tenantId } = session.user

    return await billCommand(request, session, userId, 'restaurant.resume', { id }, body.data, async (db, scope) => {
      requireBranchAccess(scope, branchId)
      const order = await lockBill(db, tenantId, scope, id, expectedUpdatedAt)
      if (order.branchId !== branchId) refuse('Restaurant order not found', 404)
      if (!isOpenRegisterOrder(order) || order.saleId) refuse('Order cannot be resumed', 409)
      if (order.splitMode) {
        if ((await readSplit(db, order))?.protected) refuse('PAYMENT_VERIFICATION_PENDING', 409)
      } else {
        await assertUnpaid(db, order)
      }

      const [version] = await db.update(restaurantOrders).set({ updatedAt: nextBillVersion }).where(and(
        eq(restaurantOrders.tenantId, tenantId),
        eq(restaurantOrders.branchId, branchId),
        eq(restaurantOrders.id, id),
      )).returning({ updatedAt: restaurantOrders.updatedAt })
      deferIfCollecting(() => logAndBroadcast(tenantId, 'restaurant-order', 'updated', id, { branchIds: [branchId] }))
      const currency = await getTenantCurrency(db, tenantId)
      return { branchId, result: { id, updatedAt: version.updatedAt, deliveryTerms: deliveryTermsProjection(order, currency) } }
    })
  } catch (error) {
    logError('api/restaurant-orders/[id]/resume', error)
    return NextResponse.json({ error: 'Failed to resume restaurant order' }, { status: 500 })
  }
}

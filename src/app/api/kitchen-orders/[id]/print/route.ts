import { and, eq, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requirePermission } from '@/lib/auth/roles'
import { branchFilter, scopeOf, visibleRow } from '@/lib/branches/scope'
import { withAuthTenant } from '@/lib/db/with-auth-tenant'
import { kitchenOrders, kitchenStationPortions, restaurantOrders, users } from '@/lib/db/schema'
import { AbortWrite } from '@/lib/idempotency'
import { kitchenTickets } from '@/lib/pos/restaurant-kitchen'
import { branchOutputs } from '@/lib/print/branch-outputs'
import { canPrint } from '@/lib/print/output-mode'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'

const printRequest = z.object({
  branchId: z.string().uuid().toLowerCase(),
  screen: z.enum(['cashier', 'kds']),
  automatic: z.literal(true).optional(),
  expectedUpdatedAt: z.string().datetime().optional(),
  stationId: z.string().uuid().toLowerCase().optional(),
}).strict().refine(value => !!value.automatic === !!value.expectedUpdatedAt)

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const result = await withAuthTenant(async (session, db) => {
    const resource = validateParams(await params, idParamSchema)
    if (!resource.success) return resource.response
    // The screen of the print decides which permission the ticket needs. The
    // first gate does not read the body: a caller who may print neither ticket
    // is refused before the request itself is read.
    const deniedTake = requirePermission(session, 'takeRestaurantOrders')
    const deniedManage = requirePermission(session, 'manageRestaurantOrders')
    if (deniedTake && deniedManage) return deniedTake
    const body = await validateBody(request, printRequest)
    if (!body.success) return body.response
    // The ticket of the cashier belongs to the people who take the orders:
    // the cashier prints the ticket of his order without driving the
    // station of the kitchen. The ticket of the station belongs to the roles
    // that drive the kitchen.
    const denied = requirePermission(session, body.data.screen === 'cashier'
      ? 'takeRestaurantOrders'
      : 'manageRestaurantOrders')
    if (denied) return denied

    const { id } = resource.data
    const { branchId, screen, stationId } = body.data
    const { tenantId } = session.user
    const scope = scopeOf(session)
    try {
      // Preparation and withdrawal writers lock the same parent before changing allocations.
      if (body.data.automatic) {
        const [parent] = await db.select({id: restaurantOrders.id}).from(restaurantOrders)
          .innerJoin(kitchenOrders, and(eq(kitchenOrders.tenantId, tenantId), eq(kitchenOrders.restaurantOrderId, restaurantOrders.id)))
          .where(and(eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.branchId, branchId),
            branchFilter(scope, restaurantOrders.branchId), eq(kitchenOrders.id, id)))
          .for('share', {of: restaurantOrders})
        if (!parent) return NextResponse.json({ error: 'Ticket not found' }, { status: 404 })
      }
      const [ticket] = await kitchenTickets(db, tenantId, scope, id, false, false, stationId ? { branchId, stationId } : undefined)
      if (!visibleRow(scope, ticket) || ticket.branchId.toLowerCase() !== branchId.toLowerCase()) {
        return NextResponse.json({ error: 'Ticket not found' }, { status: 404 })
      }
      if (ticket.routingVersion === 1 && !stationId) {
        return NextResponse.json({ error: 'Station context required', code: 'KITCHEN_STATION_MISMATCH' }, { status: 409 })
      }
      const portion = ticket.routingVersion === 1 ? ticket.portions[0] : undefined
      if (ticket.routingVersion === 1 && !portion) {
        return NextResponse.json({ error: 'Ticket not found' }, { status: 404 })
      }
      const effectiveUpdatedAt = portion && portion.updatedAt.getTime() > ticket.updatedAt.getTime()
        ? portion.updatedAt
        : ticket.updatedAt
      if (body.data.automatic && (!ticket.batchNo || !ticket.active || !ticket.totalItems ||
          effectiveUpdatedAt.toISOString() !== body.data.expectedUpdatedAt)) {
        return NextResponse.json({ error: 'Ticket changed' }, { status: 409 })
      }
      const [branch] = await branchOutputs(db, tenantId, scope, branchId)
      if (!canPrint(branch?.outputMode.kitchen, screen) ||
          !ticket.printItems?.some(item => item.remainingQuantity + item.voidedQuantity > 0)) {
        return NextResponse.json({ error: 'Ticket unavailable' }, { status: 409 })
      }

      // Record the request before opening the dialog. Concurrent callers recheck
      // printed_at after waiting for the winning update to commit.
      const [actor] = await db.select({ id: users.id }).from(users).where(and(
        eq(users.tenantId, tenantId), session.user.accountId
          ? eq(users.accountId, session.user.accountId)
          : eq(users.id, session.user.id)))
      if (!actor) return NextResponse.json({ error: 'User unavailable' }, { status: 403 })
      if (portion) {
        const [first] = await db.update(kitchenStationPortions)
          .set({ printedAt: sql`now()`, printedBy: actor.id, printOrigin: 'online' })
          .where(and(
            eq(kitchenStationPortions.tenantId, tenantId),
            eq(kitchenStationPortions.branchId, branchId),
            eq(kitchenStationPortions.restaurantOrderId, ticket.restaurantOrderId),
            eq(kitchenStationPortions.kitchenOrderId, id),
            eq(kitchenStationPortions.id, portion.id),
            isNull(kitchenStationPortions.printedAt),
            or(
              isNull(kitchenStationPortions.handoffState),
              and(
                isNotNull(kitchenStationPortions.dispatchedAt),
                eq(kitchenStationPortions.deliveryRequired, false),
              ),
            ),
          ))
          .returning({ id: kitchenStationPortions.id })
        return NextResponse.json({ copy: !first, stationId: portion.stationId, portionId: portion.id })
      }
      const [first] = await db.update(kitchenOrders)
        .set({ printedAt: sql`now()`, printedBy: actor.id })
        .where(and(eq(kitchenOrders.tenantId, tenantId), eq(kitchenOrders.id, id),
          eq(kitchenOrders.restaurantOrderId, ticket.restaurantOrderId), isNull(kitchenOrders.printedAt)))
        .returning({ id: kitchenOrders.id })
      return NextResponse.json({ copy: !first })
    } catch (error) {
      if (error instanceof AbortWrite) return error.response
      throw error
    }
  })
  return result ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}

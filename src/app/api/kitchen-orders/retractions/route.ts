import { type NextRequest, NextResponse } from 'next/server'
import { and, asc, eq, isNull, or } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { branchFilter, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { AbortWrite } from '@/lib/idempotency'
import { validateSearchParams } from '@/lib/validation/helpers'
import { kitchenRetractionsQuerySchema } from '@/lib/validation/schemas/restaurant'
import { kitchenReadScope, validateKitchenBoardFilter, sanitizeKitchenModifiers } from '@/lib/pos/restaurant-kitchen'
import { restaurantOrderItemVoids as v, restaurantOrders as o, kitchenOrders as b,
  kitchenOrderItems as k, restaurantOrderItems as line, users, restaurantTables,
  kitchenStationPortions as p } from '@/lib/db/schema'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({error:'Unauthorized'}, {status:401})
    const denied = requirePermission(session,'manageRestaurantOrders')
    if (denied) return denied
    const parsed = validateSearchParams(request, kitchenRetractionsQuerySchema)
    if (!parsed.success) return parsed.response
    const filter = { branchId: parsed.data.branchId, stationId: parsed.data.stationId }
    const { tenantId } = session.user
    return await withTenant(session, async db => {
      const scope = scopeOf(session)
      const resolvedFilter = await validateKitchenBoardFilter(db, tenantId, scope, filter)
      const notices = await db.select({
        branchId:o.branchId, id:v.id, correctionId:v.correctionId, restaurantOrderId:o.id, orderNo:o.orderNo, orderType:o.orderType,
        kitchenOrderId:b.id, batchNo:b.batchNo, restaurantOrderItemId:line.id, kitchenOrderItemId:k.id,
        itemName:line.itemName, quantity:v.quantity, modifiers:line.modifiers, notes:line.notes,
        reason:v.reason, voidedAt:v.voidedAt, status:k.status, tableName:restaurantTables.name, serverName:users.fullName,
        routingVersion:b.routingVersion, stationPortionId:k.stationPortionId,
        stationId:p.stationId, stationName:p.stationName, stationNameAr:p.stationNameAr,
      }).from(v)
        .innerJoin(o,and(eq(o.tenantId,tenantId),eq(o.id,v.restaurantOrderId),eq(o.branchId,v.branchId)))
        .innerJoin(line,and(eq(line.tenantId,tenantId),eq(line.id,v.restaurantOrderItemId),eq(line.orderId,o.id)))
        .innerJoin(k,and(eq(k.tenantId,tenantId),eq(k.id,v.kitchenOrderItemId),eq(k.restaurantOrderItemId,line.id)))
        .innerJoin(b,and(eq(b.tenantId,tenantId),eq(b.id,k.kitchenOrderId),eq(b.restaurantOrderId,o.id)))
        .leftJoin(p,and(eq(p.tenantId,tenantId),eq(p.branchId,o.branchId),eq(p.kitchenOrderId,b.id),eq(p.id,k.stationPortionId)))
        .leftJoin(restaurantTables,and(eq(restaurantTables.tenantId,tenantId),eq(restaurantTables.id,o.tableId)))
        .leftJoin(users,and(eq(users.tenantId,tenantId),eq(users.id,o.serverId)))
        .where(and(eq(v.tenantId,tenantId),isNull(v.acknowledgedAt),branchFilter(scope,o.branchId),
          resolvedFilter.branchId ? eq(o.branchId, resolvedFilter.branchId) : undefined,
          resolvedFilter.stationId ? (resolvedFilter.includeLegacyGeneral
            ? or(and(eq(b.routingVersion, 1), eq(p.stationId, resolvedFilter.stationId)), eq(b.routingVersion, 0))
            : and(eq(b.routingVersion, 1), eq(p.stationId, resolvedFilter.stationId))) : undefined))
        .orderBy(asc(v.voidedAt),asc(v.id))
      return NextResponse.json(notices.map((row) => ({ ...row, modifiers: sanitizeKitchenModifiers(row.modifiers) })), {
        headers: { 'X-Kitchen-Scope': kitchenReadScope(tenantId, session.user.id, scope, { branchId: resolvedFilter.branchId, stationId: resolvedFilter.stationId }) },
      })
    })
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

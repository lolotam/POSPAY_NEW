import { type NextRequest, NextResponse } from 'next/server'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { branchFilter, scopeOf } from '@/lib/branches/scope'
import { sanitizeKitchenModifiers } from '@/lib/pos/restaurant-kitchen'
import { restaurantOrderItemVoids as v, restaurantOrders as o, kitchenOrders as b,
  kitchenOrderItems as k, restaurantOrderItems as line, users, restaurantTables } from '@/lib/db/schema'

export async function GET(request: NextRequest) {
  const session = await authWithCompany()
  if (!session) return NextResponse.json({error:'Unauthorized'}, {status:401})
  const denied = requirePermission(session,'manageRestaurantOrders')
  if (denied) return denied
  if (request.nextUrl.search) return NextResponse.json({error:'Unexpected parameters'}, {status:400})
  const { tenantId } = session.user
  return withTenant(session, async db => {
    const notices = await db.select({
      branchId:o.branchId, id:v.id, correctionId:v.correctionId, restaurantOrderId:o.id, orderNo:o.orderNo, orderType:o.orderType,
      kitchenOrderId:b.id, batchNo:b.batchNo, restaurantOrderItemId:line.id, kitchenOrderItemId:k.id,
      itemName:line.itemName, quantity:v.quantity, modifiers:line.modifiers, notes:line.notes,
      reason:v.reason, voidedAt:v.voidedAt, status:k.status, tableName:restaurantTables.name, serverName:users.fullName,
    }).from(v)
      .innerJoin(o,and(eq(o.tenantId,tenantId),eq(o.id,v.restaurantOrderId),eq(o.branchId,v.branchId)))
      .innerJoin(line,and(eq(line.tenantId,tenantId),eq(line.id,v.restaurantOrderItemId),eq(line.orderId,o.id)))
      .innerJoin(k,and(eq(k.tenantId,tenantId),eq(k.id,v.kitchenOrderItemId),eq(k.restaurantOrderItemId,line.id)))
      .innerJoin(b,and(eq(b.tenantId,tenantId),eq(b.id,k.kitchenOrderId),eq(b.restaurantOrderId,o.id)))
      .leftJoin(restaurantTables,and(eq(restaurantTables.tenantId,tenantId),eq(restaurantTables.id,o.tableId)))
      .leftJoin(users,and(eq(users.tenantId,tenantId),eq(users.id,o.serverId)))
      .where(and(eq(v.tenantId,tenantId),isNull(v.acknowledgedAt),branchFilter(scopeOf(session),o.branchId)))
      .orderBy(asc(v.voidedAt),asc(v.id))
    return NextResponse.json(notices.map((row) => ({ ...row, modifiers: sanitizeKitchenModifiers(row.modifiers) })))
  })
}

import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requireAnyPermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { kitchenTickets,kitchenReadScope,validateKitchenBoardFilter } from '@/lib/pos/restaurant-kitchen'
import { and,eq,asc,sql,isNotNull,or,gte } from 'drizzle-orm'
import { kitchenOrders as batches,kitchenStationPortions,restaurantOrders } from '@/lib/db/schema'
import { branchFilter,scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { branchOutputs } from '@/lib/print/branch-outputs'
import { kitchenOrdersListSchema, kitchenOutputQuery } from '@/lib/validation/schemas/restaurant'
import { AbortWrite } from '@/lib/idempotency'

// GET kitchen orders for kitchen display
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // The board of the kitchen is read by the people who take the orders and
    // by the people who drive the station: a role that holds one of the two
    // keeps the read, and a role that holds neither never reads it.
    const permError = requireAnyPermission(session, ['takeRestaurantOrders', 'manageRestaurantOrders'])
    if (permError) return permError

    if (request.nextUrl.searchParams.has('view')) {
      const query = validateSearchParams(request, kitchenOutputQuery)
      if (!query.success) return query.response
      return withTenant(session, async db => NextResponse.json({
        branches: await branchOutputs(db, session.user.tenantId, scopeOf(session)),
      }))
    }
    const parsed = validateSearchParams(request, kitchenOrdersListSchema)
    if (!parsed.success) return parsed.response
    const { status, sortBy, sortOrder, activeOnly, branchId, stationId } = parsed.data

    return await withTenant(session, async (db) => {
      const {updatedSince,afterUpdatedAt,afterId,departedSince,pageSize}=parsed.data
      const serverTime=new Date().toISOString()
      const tenantId=session.user.tenantId
      const scope=scopeOf(session)
      const filter={branchId,stationId}
      const headers={'X-Kitchen-Offline-Delivery':'1','X-Server-Time':serverTime,'X-Kitchen-Scope':kitchenReadScope(tenantId,session.user.id,scope,filter)}
      if(parsed.data.offlineDeliveryRequired){
        const pending=await kitchenTickets(db,tenantId,scope,undefined,false,true,filter)
        return NextResponse.json(pending,{headers:{...headers,'Cache-Control':'private, no-store'}})
      }
      if(updatedSince || departedSince){
        const resolvedFilter=await validateKitchenBoardFilter(db,tenantId,scope,filter)
        const {branchId,stationId,includeLegacyGeneral}=resolvedFilter
        const lower=departedSince?Math.min(Date.parse(departedSince),Date.now()-720000):Date.parse(updatedSince!)-30000
        const lowerDate=new Date(lower)
        const branchStamp=sql`(${batches.updatedAt} AT TIME ZONE 'UTC')`
        let rows: Array<{id:string;updatedAt:string}>
        if(stationId){
          const stamp=sql`CASE WHEN ${batches.routingVersion} = 1
            THEN date_trunc('milliseconds', greatest(${branchStamp}, ${kitchenStationPortions.updatedAt}))
            ELSE date_trunc('milliseconds', ${branchStamp}) END`
          const routedMatch=and(eq(batches.routingVersion,1),isNotNull(kitchenStationPortions.id),
            departedSince
              ? and(isNotNull(kitchenStationPortions.leftScreenAt),
                  or(gte(kitchenStationPortions.leftScreenAt,lowerDate),gte(kitchenStationPortions.updatedAt,lowerDate)))
              : sql`greatest(${branchStamp}, ${kitchenStationPortions.updatedAt}) >= ${lowerDate.toISOString()}::timestamptz`)
          const legacyMatch=and(eq(batches.routingVersion,0),
            departedSince
              ? and(isNotNull(batches.leftScreenAt),
                  or(gte(batches.leftScreenAt,lowerDate),gte(batches.updatedAt,lowerDate)))
              : gte(batches.updatedAt,lowerDate))
          rows=await db.select({
            id:batches.id,
            updatedAt:sql<string>`to_char((${stamp} AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
          }).from(batches)
            .innerJoin(restaurantOrders,and(eq(restaurantOrders.id,batches.restaurantOrderId),eq(restaurantOrders.tenantId,tenantId)))
            .leftJoin(kitchenStationPortions,and(
              eq(kitchenStationPortions.tenantId,tenantId),
              eq(kitchenStationPortions.kitchenOrderId,batches.id),
              eq(kitchenStationPortions.stationId,stationId),
            ))
            .where(and(eq(batches.tenantId,tenantId),branchFilter(scope,restaurantOrders.branchId),
              branchId ? eq(restaurantOrders.branchId,branchId) : undefined,
              includeLegacyGeneral ? or(routedMatch,legacyMatch) : routedMatch,
              afterId?sql`(${stamp},${batches.id}) > (${afterUpdatedAt}::timestamptz,${afterId}::uuid)`:undefined))
            .orderBy(asc(stamp),asc(batches.id)).limit(pageSize+1)
        } else {
          const stamp=sql`CASE WHEN ${batches.routingVersion} = 1
            THEN date_trunc('milliseconds', greatest(${branchStamp}, coalesce((select max(p.updated_at) from kitchen_station_portions p where p.tenant_id = ${tenantId} and p.kitchen_order_id = ${batches.id}), ${branchStamp})))
            ELSE date_trunc('milliseconds', ${branchStamp}) END`
          rows=await db.select({
            id:batches.id,
            updatedAt:sql<string>`to_char((${stamp} AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
          }).from(batches)
            .innerJoin(restaurantOrders,and(eq(restaurantOrders.id,batches.restaurantOrderId),eq(restaurantOrders.tenantId,tenantId)))
            .where(and(eq(batches.tenantId,tenantId),branchFilter(scope,restaurantOrders.branchId),
              branchId ? eq(restaurantOrders.branchId,branchId) : undefined,
              departedSince
                ? or(
                    and(eq(batches.routingVersion,0),isNotNull(batches.leftScreenAt),
                      or(gte(batches.leftScreenAt,lowerDate),gte(batches.updatedAt,lowerDate))),
                    and(eq(batches.routingVersion,1),
                      sql`exists (select 1 from kitchen_station_portions p where p.tenant_id = ${tenantId} and p.kitchen_order_id = ${batches.id}) and not exists (select 1 from kitchen_station_portions p where p.tenant_id = ${tenantId} and p.kitchen_order_id = ${batches.id} and p.left_screen_at is null) and exists (select 1 from kitchen_station_portions p where p.tenant_id = ${tenantId} and p.kitchen_order_id = ${batches.id} and (p.left_screen_at >= ${lowerDate.toISOString()}::timestamptz or p.updated_at >= ${lowerDate.toISOString()}::timestamptz))`),
                  )
                : sql`${stamp} >= ${lowerDate.toISOString()}::timestamptz`,
              afterId?sql`(${stamp},${batches.id}) > (${afterUpdatedAt}::timestamptz,${afterId}::uuid)`:undefined))
            .orderBy(asc(stamp),asc(batches.id)).limit(pageSize+1)
        }
        const page=rows.slice(0,pageSize)
        const tickets=page.length?await kitchenTickets(db,tenantId,scope,page.map(row=>row.id),false,false,filter,resolvedFilter):[]
        const byId=new Map(tickets.map(ticket=>[ticket.id,ticket]))
        const data=page.map(row=>byId.get(row.id)).filter((ticket): ticket is NonNullable<typeof ticket> => ticket !== undefined)
        const included=page.filter(row=>byId.has(row.id))
        return NextResponse.json({data,cursor:included.at(-1)??null,hasMore:rows.length>pageSize,serverTime},{headers})
      }
      const tickets=await kitchenTickets(db,tenantId,scope,undefined,activeOnly,false,filter)
      return NextResponse.json(tickets.filter(t=>(!status||t.status===status)&&(!activeOnly||t.active))
        .sort((a,b)=>(sortOrder==='asc'?1:-1)*(a[sortBy].getTime()-b[sortBy].getTime())),{headers})
    })
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/kitchen-orders', error)
    return NextResponse.json({ error: 'Failed to fetch kitchen orders' }, { status: 500 })
  }
}

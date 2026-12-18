import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requireAnyPermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { kitchenTickets,kitchenReadScope } from '@/lib/pos/restaurant-kitchen'
import { and,eq,asc,sql,isNotNull,or,gte } from 'drizzle-orm'
import { kitchenOrders as batches,restaurantOrders } from '@/lib/db/schema'
import { branchFilter,scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { branchOutputs } from '@/lib/print/branch-outputs'
import { kitchenOrdersListSchema, kitchenOutputQuery } from '@/lib/validation/schemas/restaurant'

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
    const { status, sortBy, sortOrder, activeOnly } = parsed.data

    return await withTenant(session, async (db) => {
      const {updatedSince,afterUpdatedAt,afterId,departedSince,pageSize}=parsed.data
      const serverTime=new Date().toISOString()
      const tenantId=session.user.tenantId
      const scope=scopeOf(session)
      const headers={'X-Kitchen-Offline-Delivery':'1','X-Server-Time':serverTime,'X-Kitchen-Scope':kitchenReadScope(tenantId,session.user.id,scope)}
      if(parsed.data.offlineDeliveryRequired){
        const pending=await kitchenTickets(db,tenantId,scope,undefined,false,true)
        return NextResponse.json(pending,{headers:{...headers,'Cache-Control':'private, no-store'}})
      }
      if(updatedSince || departedSince){
        const lower=departedSince?Math.min(Date.parse(departedSince),Date.now()-720000):Date.parse(updatedSince!)-30000
        const stamp=sql`date_trunc('milliseconds',${batches.updatedAt})`
        const rows=await db.select({id:batches.id,updatedAt:sql<string>`to_char(${stamp}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`}).from(batches)
          .innerJoin(restaurantOrders,and(eq(restaurantOrders.id,batches.restaurantOrderId),eq(restaurantOrders.tenantId,tenantId)))
          .where(and(eq(batches.tenantId,tenantId),branchFilter(scope,restaurantOrders.branchId),
            departedSince ? and(isNotNull(batches.leftScreenAt),
              or(gte(batches.leftScreenAt,new Date(lower)),gte(batches.updatedAt,new Date(lower)))) :
              gte(batches.updatedAt,new Date(lower)),
            afterId?sql`(${stamp},${batches.id}) > (${afterUpdatedAt}::timestamp,${afterId}::uuid)`:undefined))
          .orderBy(asc(stamp),asc(batches.id)).limit(pageSize+1)
        const page=rows.slice(0,pageSize)
        const tickets=page.length?await kitchenTickets(db,tenantId,scope,page.map(row=>row.id)):[]
        const byId=new Map(tickets.map(ticket=>[ticket.id,ticket]))
        const data=page.map(row=>byId.get(row.id))
        return NextResponse.json({data,cursor:page.at(-1)??null,hasMore:rows.length>pageSize,serverTime},{headers})
      }
      const tickets=await kitchenTickets(db,tenantId,scope,undefined,activeOnly)
      return NextResponse.json(tickets.filter(t=>(!status||t.status===status)&&(!activeOnly||t.active))
        .sort((a,b)=>(sortOrder==='asc'?1:-1)*(a[sortBy].getTime()-b[sortBy].getTime())),{headers})
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/kitchen-orders', error)
    return NextResponse.json({ error: 'Failed to fetch kitchen orders' }, { status: 500 })
  }
}

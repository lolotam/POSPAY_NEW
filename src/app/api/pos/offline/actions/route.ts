import {NextResponse} from 'next/server'
import {and,eq,gt,asc} from 'drizzle-orm'
import {requireBranchAccess} from '@/lib/branches/scope'
import {posOfflineActions as actions} from '@/lib/db/schema'
import {authenticated,locked,orderingAccess,profile} from '@/lib/pos/offline/device'
import {outcome,scopedActions} from '@/lib/pos/offline/replay'
import {validateSearchParams} from '@/lib/validation/helpers'
import {actionQuery} from '@/lib/validation/schemas/offline-pos'

export async function GET(request:Request){
 return authenticated(request,requireBranchAccess,async c=>{
   const parsed=validateSearchParams(request,actionQuery)
   if(!parsed.success)return parsed.response
   const {deviceId,cursor,limit}=parsed.data
   orderingAccess(c)
   const d=await locked(c,deviceId)
   await profile(c,d.branchId,d.posProfileId,true)
   const rows=await c.db.select().from(actions).where(and(eq(actions.tenantId,c.tenantId),eq(actions.branchId,d.branchId),
     eq(actions.deviceId,d.id),eq(actions.userId,c.userId),gt(actions.deviceSequence,Number(cursor??0))))
     .orderBy(asc(actions.deviceSequence)).limit(limit+1)
   const visible=await scopedActions(c,rows.slice(0,limit))
   return NextResponse.json({results:visible.map(row=>outcome(row)),nextCursor:rows.length>limit?String(rows[limit-1].deviceSequence):null})
 })
}

import {NextResponse} from 'next/server'
import {lockCashIdentities} from '@/lib/pos/offline/cash-guard'
import {and,eq,isNull,gt,inArray} from 'drizzle-orm'
import {z} from 'zod'
import {requireBranchAccess} from '@/lib/branches/scope'
import {validateBody} from '@/lib/validation/helpers'
import {posOfflineActions as actions,posOfflineGrants as grants,posOfflineReviews as reviews} from '@/lib/db/schema'
import {proof,type PreparedCommand} from '@/lib/validation/schemas/offline-pos'
import {authenticated,consume,locked,fail,profile,sellingAccess} from '@/lib/pos/offline/device'
import {fresh} from '@/lib/pos/offline/webauthn'
import {event,replay} from '@/lib/pos/offline/replay'

const uuid=z.string().uuid()
const schema=proof.extend({deviceId:uuid,originalGrantId:uuid,currentGrantId:uuid,actionIds:z.array(uuid).min(1).max(50)})
export async function POST(request:Request){
 return authenticated(request,requireBranchAccess,async c=>{
   const parsed=await validateBody(request,schema)
   if(!parsed.success)return parsed.response
   const {deviceId,originalGrantId,currentGrantId,actionIds}=parsed.data
   const {db,tenantId,userId}=c
   sellingAccess(c)
   const bills=await db.select({id:actions.clientOrderId}).from(actions).where(and(
     eq(actions.tenantId,tenantId),eq(actions.deviceId,deviceId),
     eq(actions.grantId,originalGrantId),eq(actions.userId,userId),inArray(actions.id,actionIds)))
   await lockCashIdentities(db,tenantId,bills.map(b=>b.id))
   if(bills.length!==new Set(actionIds).size)return fail()
   const d=await locked(c,deviceId)
   const login=fresh(c,d)
   await profile(c,d.branchId,d.posProfileId,true)
   const [current]=await db.select().from(grants).where(and(eq(grants.tenantId,tenantId),eq(grants.id,currentGrantId),
     eq(grants.userId,userId),eq(grants.deviceId,deviceId),eq(grants.branchId,d.branchId),eq(grants.grantVersion,d.grantVersion),
     gt(grants.expiresAt,new Date()),isNull(grants.revokedAt)))
   if(!current||current.id===originalGrantId||current.membershipId!==c.membershipId||current.issuedAt.getTime()<login.issuedAt-999||
      !d.lastSyncAt||d.lastSyncAt<current.issuedAt||d.storageGap)return fail(409)
   await consume(c,parsed.data,'sync',d)
   const results=[]
   for(const id of actionIds){
     const [row]=await db.select().from(actions).where(and(eq(actions.tenantId,tenantId),eq(actions.id,id),
       eq(actions.deviceId,d.id),eq(actions.grantId,originalGrantId),eq(actions.userId,userId))).for('update')
     if(!row||row.membershipId!==c.membershipId||!(current.permissions as string[]).includes(row.operation))return fail()
     const [review]=await db.select().from(reviews).where(and(eq(reviews.tenantId,tenantId),eq(reviews.actionId,id))).for('update')
     if(row.state==='confirmed'){results.push({actionId:id,outcome:'already_confirmed'});continue}
     if(row.reasonCode!=='EXPIRED'||review?.state!=='open'){results.push({actionId:id,outcome:'manager_review_required'});continue}
     if(row.operation==='sale.create'||row.operation==='order.complete'){
       results.push({actionId:id,outcome:'manager_review_required'});continue
     }
     const result=await replay(c,row.requestBody as PreparedCommand,true)
     if(result.row.state!=='confirmed')return fail(409)
     await db.update(reviews).set({state:'resolved',revision:review.revision+1,resolvedAt:new Date(),updatedAt:new Date(),
       resolvedBy:userId,resolution:'reauthorized',resolutionReason:'Fresh original register sign-in'}).where(and(eq(reviews.tenantId,tenantId),eq(reviews.id,review.id)))
     await event(c,row,'reauthorized',{originalGrantId,currentGrantId},review.id)
     results.push({actionId:id,outcome:'released'})
   }
   return NextResponse.json({results})
 })
}

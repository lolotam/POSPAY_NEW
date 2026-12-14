import {NextResponse} from 'next/server'
import {and,eq,inArray,asc,count,sql,gte,lte} from 'drizzle-orm'
import {scopeOf,requireBranchAccess} from '@/lib/branches/scope'
import {requirePermission} from '@/lib/auth/roles'
import {posOfflineReviews,posOfflineActions,posOfflineActionEvents,posOpeningEntries,restaurantOrders,restaurantOrderItems} from '@/lib/db/schema'
import {validateBody,validateParams,validateSearchParams} from '@/lib/validation/helpers'
import {reviewParams,reviewQuery,decision,type PreparedCommand} from '@/lib/validation/schemas/offline-pos'
import {canonical} from './queue'
import {actionWhere} from './replay'
import {audit,digest,fail,type Context} from './device'
import {historical} from './pricing'
import {writeOrder} from './orders'
import {assertUnpaid,releaseTable,nextBillVersion} from '../restaurant-bill'
import {kitchenProjection} from '../restaurant-kitchen'

function manager(c:Context){
 if(requirePermission(c.session,'manageSales'))fail()
}
const reviews=posOfflineReviews,actions=posOfflineActions,events=posOfflineActionEvents
type Action=typeof actions.$inferSelect
async function comparison(c:Context,row:Action){
 const cmd=row.requestBody as PreparedCommand
 const orderId=row.restaurantOrderId??cmd.restaurantOrderId
 if(!orderId)return null
 const [header]=await c.db.select().from(restaurantOrders).where(and(eq(restaurantOrders.tenantId,c.tenantId),
   eq(restaurantOrders.branchId,row.branchId),eq(restaurantOrders.id,orderId)))
 if(!header)return null
 const items=await c.db.select({id:restaurantOrderItems.id,name:restaurantOrderItems.itemName,quantity:restaurantOrderItems.quantity,
   unitPrice:restaurantOrderItems.unitPrice}).from(restaurantOrderItems).where(and(eq(restaurantOrderItems.tenantId,c.tenantId),eq(restaurantOrderItems.orderId,orderId)))
 return {id:header.id,status:header.status,updatedAt:header.updatedAt,tableId:header.tableId,customerId:header.customerId,items}
}
export async function lookup(c:Context,request:Request,history=false,reviewId?:string){
 manager(c)
 const parsed=validateSearchParams(request,reviewQuery)
 if(!parsed.success)return parsed.response
 const {limit,cursor,branchId,deviceId,userId,category,state,from,to,openingId}=parsed.data
 const {db,tenantId}=c
 let branch=branchId
 if(reviewId){
   const [found]=await db.select().from(reviews).where(and(eq(reviews.tenantId,tenantId),eq(reviews.id,reviewId)))
   if(!found)return fail(404)
   branch=found.branchId
 }
 if(!branch)return fail(400)
 requireBranchAccess(scopeOf(c.session),branch)
 const join=and(eq(reviews.tenantId,tenantId),eq(reviews.branchId,branch),eq(reviews.actionId,actions.id))
 const where=and(eq(actions.tenantId,tenantId),eq(actions.branchId,branch),
   reviewId?eq(reviews.id,reviewId):!history?eq(reviews.state,'open'):undefined,
   state?eq(actions.state,state):undefined,category?eq(reviews.category,category):undefined,
   userId?eq(actions.userId,userId):undefined,deviceId?eq(actions.deviceId,deviceId):undefined,
   openingId?eq(actions.posOpeningEntryId,openingId):undefined,from?gte(actions.receivedAt,new Date(from)):undefined,to?lte(actions.receivedAt,new Date(to)):undefined)
 const [all]=await db.select({total:count()}).from(actions).leftJoin(reviews,join).where(where)
 const page=cursor?sql`(${actions.receivedAt},${actions.id}) > (select received_at,id from pos_offline_actions where tenant_id=${tenantId} and branch_id=${branch} and id=${cursor})`:undefined
 const rows=await db.select({action:actions,review:reviews}).from(actions).leftJoin(reviews,join).where(and(where,page))
   .orderBy(asc(actions.receivedAt),asc(actions.id)).limit(limit+1)
 const visible=rows.slice(0,limit)
 const logs=visible.length?await db.select().from(events).where(and(eq(events.tenantId,tenantId),eq(events.branchId,branch),
   inArray(events.actionId,visible.map(v=>v.action.id)))).orderBy(asc(events.recordedAt),asc(events.id)):[]
 const results=[]
 for(const {action,review} of visible){
   const decisions=['reject']
   if(!requirePermission(c.session,'manageRestaurantOrders')){
     if(review?.category==='quarantine')decisions.push('approve')
     else if(review?.reasonCode==='Shift closed')decisions.push('keep','transfer','cancel')
     else decisions.push('accept_valid_action','correct_association')
   }
   results.push({...review,actionId:action.id,deviceId:action.deviceId,userId:action.userId,openingId:action.posOpeningEntryId,
     clientOrderId:action.clientOrderId,restaurantOrderId:action.restaurantOrderId,operation:action.operation,outcome:action.state,
     receivedAt:action.receivedAt,capturedAt:action.capturedAt,original:(action.requestBody as PreparedCommand).body,
     confirmed:await comparison(c,action),events:logs.filter(e=>e.actionId===action.id),decisions:review?.state==='open'?decisions:[]})
 }
 if(reviewId)return results.length?NextResponse.json(results[0]):fail(404)
 return NextResponse.json({results,total:all.total,nextCursor:rows.length>limit?visible[limit-1].action.id:null})
}
export async function decide(c:Context,request:Request,params:Record<string,string>,kind:'resolve'|'reject'|'approve'){
 manager(c)
 const path=validateParams(params,reviewParams,request)
 if(!path.success)return path.response
 const parsed=await validateBody(request,decision,{keepNulls:true})
 if(!parsed.success)return parsed.response
 const input=parsed.data
 const choice=kind==='resolve'?input.decision:kind
 if(!choice||kind!=='resolve'&&input.decision&&input.decision!==kind||kind==='resolve'&&choice==='approve')return fail(400)
 const {reviewId}=path.data
 const {tenantId,db,userId}=c
 const clause=and(eq(reviews.tenantId,tenantId),eq(reviews.id,reviewId))
 const [review]=await db.select().from(reviews).where(clause).for('update')
 if(!review)return fail(404)
 const {branchId,actionId}=review
 requireBranchAccess(scopeOf(c.session),branchId)
 if(choice!=='reject'&&requirePermission(c.session,'manageRestaurantOrders'))return fail()
 const hash=digest(canonical({input,reviewId,userId,branchId,tenantId,choice}))
 const [prior]=await db.select().from(events).where(and(eq(events.tenantId,tenantId),eq(events.decisionId,input.decisionId)))
 if(prior)return prior.decisionHash===hash?NextResponse.json(prior.decisionResult):fail(422)
 if(review.state!=='open'||String(review.revision)!==input.expectedReviewVersion)return fail(409)
 const [row]=await db.select().from(actions).where(actionWhere(c,actionId)).for('update')
 if(!row||row.branchId!==branchId)return fail(404)
 const cmd=row.requestBody as PreparedCommand
 let result:unknown=null
 if(choice!=='reject'){
   if((review.category==='quarantine')!==(choice==='approve'))return fail(409)
   if(['keep','transfer','cancel'].includes(choice)){
     if(input.chainDigest!==review.chainDigest||review.reasonCode!=='Shift closed')return fail(409)
     const [original]=await db.select().from(posOpeningEntries).where(and(eq(posOpeningEntries.tenantId,tenantId),
       eq(posOpeningEntries.branchId,branchId),eq(posOpeningEntries.id,row.posOpeningEntryId))).for('update')
     if(!original||original.status!=='closed')return fail(409)
     if(cmd.restaurantOrderId){
       const [order]=await db.select().from(restaurantOrders).where(and(eq(restaurantOrders.tenantId,tenantId),
         eq(restaurantOrders.branchId,branchId),eq(restaurantOrders.id,cmd.restaurantOrderId))).for('update')
       if(!order||order.status!=='open'||order.updatedAt.toISOString()!==cmd.baseVersion)return fail(409)
       await assertUnpaid(db,order)
       if(choice==='cancel'){
         const kitchen=await kitchenProjection(db,order,true)
         if(kitchen.hasSent||kitchen.kitchenOrders.some(batch=>batch.offlineDeliveryRequired))return fail(409)
         await releaseTable(db,order)
         await db.update(restaurantOrders).set({status:'cancelled',cancellationReason:input.reason,cancelledAt:new Date(),updatedAt:nextBillVersion})
           .where(and(eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.id,order.id)))
       }
     }
     if(choice==='transfer'){
       if(!input.targetOpeningId)return fail(400)
       const [target]=await db.select().from(posOpeningEntries).where(and(eq(posOpeningEntries.tenantId,tenantId),
         eq(posOpeningEntries.branchId,branchId),eq(posOpeningEntries.id,input.targetOpeningId),eq(posOpeningEntries.status,'open'))).for('update')
       if(!target||target.posProfileId!==row.posProfileId||target.userId!==userId)return fail(409)
     }
   }else if(review.reasonCode==='Shift closed')return fail(409)
   if(!['keep','cancel'].includes(choice)){
     if(choice==='correct_association'&&(!input.association||!['order.create','order.update'].includes(cmd.operation)))return fail(400)
     const proof=await historical(c,cmd)
     result=await writeOrder(c,{...cmd.scope,openingId:choice==='transfer'?input.targetOpeningId!:cmd.scope.openingId,
       operation:cmd.operation,clientOrderId:cmd.clientOrderId,restaurantOrderId:cmd.restaurantOrderId,
       baseVersion:input.expectedUpdatedAt??cmd.baseVersion,body:choice==='correct_association'?{...cmd.body,...input.association}:cmd.body},proof.links)
   }
 }
 const revision=review.revision+1
 const now=new Date()
 const output={reviewId,actionId,revision,decision:choice,result}
 await db.update(posOfflineActions).set({state:result?'confirmed':'resolved',updatedAt:now,result:result??output,
   restaurantOrderId:(result as {id?:string})?.id??row.restaurantOrderId,confirmedAt:result?now:null}).where(actionWhere(c,actionId))
 await db.update(posOfflineReviews).set({state:'resolved',revision,updatedAt:now,resolvedBy:userId,resolvedAt:now,resolution:choice,resolutionReason:input.reason}).where(clause)
 await db.insert(posOfflineActionEvents).values({tenantId,branchId,actionId,reviewId,actorUserId:userId,decisionId:input.decisionId,
   eventType:'decision',decisionHash:hash,decisionResult:output,reviewRevision:revision,details:{choice,reason:input.reason,targetOpeningId:input.targetOpeningId}})
 await audit(c,row.deviceId,{reviewId,actionId,revision,choice,reason:input.reason})
 return NextResponse.json(output)
}

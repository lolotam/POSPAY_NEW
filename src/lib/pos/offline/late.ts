import {priorLateCash} from './late-report'
import {lockBranchTableBills} from '../open-table-bills'
import {lockKitchenRouting} from '../kitchen-stations'
import {lockDeliveryPolicy} from '../delivery/locks'
import {NextResponse} from 'next/server'
import {and,eq,sql} from 'drizzle-orm'
import {requirePermission} from '@/lib/auth/roles'
import {requireBranchAccess,scopeOf} from '@/lib/branches/scope'
import {posOfflineReviews,posOfflineActions,posOfflineActionEvents,posOpeningEntries,posClosingEntries,posClosingReconciliation,
 restaurantOrders,posOfflineGrants} from '@/lib/db/schema'
import {validateBody,validateParams} from '@/lib/validation/helpers'
import {lateDecision,reviewParams} from '@/lib/validation/schemas/offline-pos'
import {toMinor,toDbAmount} from '@/lib/money'
import {exactCash} from './cash'
import {canonical} from './queue'
import {type Context,profile,digest,fail,audit} from './device'
import {AbortWrite} from '@/lib/idempotency'
import {archivedCommand,actionWhere,kitchenWrite,event,offlineRemoval,recordFrozenHandoffEvents} from './replay'
import {historical} from './pricing'
import {applyOrder} from './orders'
import {settlement} from './settlement'
import {lockReviewIdentity} from './cash-guard'
import {classifyAttempt} from './terminal'
import type {TerminalReport} from '@/lib/validation/schemas/offline-pos'
import {chainFor} from './late-chain'

export async function reconcileLate(c:Context,request:Request,params:Record<string,string>){
 if(requirePermission(c.session,'manageSales'))return fail()
 const path=validateParams(params,reviewParams,request)
 if(!path.success)return path.response
 const parsed=await validateBody(request,lateDecision)
 if(!parsed.success)return parsed.response
 const input=parsed.data
 const {reviewId}=path.data
 const {db,tenantId,userId}=c
 const {decisionId,openingEntryId,closingEntryId,currency}=input
 const where=and(eq(posOfflineReviews.tenantId,tenantId),eq(posOfflineReviews.id,reviewId))
 if(!await lockReviewIdentity(db,tenantId,reviewId))return fail(404)
 const [review]=await db.select().from(posOfflineReviews).where(where).for('update')
 if(!review)return fail(404)
 const {branchId,actionId}=review
 requireBranchAccess(scopeOf(c.session),branchId)
 const decisionHash=digest(canonical({input,tenantId,branchId,userId,reviewId,operation:'late_sale'}))
 const [prior]=await db.select().from(posOfflineActionEvents).where(and(eq(posOfflineActionEvents.tenantId,tenantId),
   eq(posOfflineActionEvents.decisionId,decisionId)))
 if(prior)return prior.decisionHash===decisionHash?NextResponse.json(prior.decisionResult):fail(422)
 if(!['open','awaiting_money_disposition'].includes(review.state)||review.chainDigest!==input.chainDigest||String(review.revision)!==input.expectedReviewVersion)return fail(409)
 const [row]=await db.select().from(posOfflineActions).where(actionWhere(c,actionId)).for('update')
 if(!row||row.branchId!==branchId||!['sale.create','payment.verify'].includes(row.operation)||row.posOpeningEntryId!==openingEntryId||
    row.currency!==currency||row.saleId||!row.amount||!row.cashRetained||review.unresolvedAmount!==row.amount)return fail(409)
 const command=archivedCommand(row)
 const electronic=row.operation==='payment.verify'
 const tender=electronic?row.terminalMethod:row.allocationId?'credit':'cash'
 if(electronic){
   if(!row.terminalReportEventId||row.terminalMatchState!=='matched_approved'||!row.terminalReference||
      !command.body.request||row.state==='quarantined')return fail(409,'FINANCIAL_REVIEW_REQUIRED')
   const [report]=await db.select().from(posOfflineActionEvents).where(and(eq(posOfflineActionEvents.tenantId,tenantId),
     eq(posOfflineActionEvents.branchId,branchId),eq(posOfflineActionEvents.id,row.terminalReportEventId),
     eq(posOfflineActionEvents.eventType,'terminal_report')))
   if(!report?.coverageFrom||!report.coverageTo||!report.reportBusinessDate||report.reportTerminalId!==row.terminalId||
     classifyAttempt(row,{entries:(report.details as TerminalReport).entries,businessDate:report.reportBusinessDate,
       coverageFrom:report.coverageFrom.toISOString(),coverageTo:report.coverageTo.toISOString()},
       review.confirmedSnapshot)!=='matched_approved')return fail(409,'TERMINAL_MISMATCH')
 }else if(command.body.status!=='received'&&!command.collection&&!(review.confirmedSnapshot as {cashReceived?:boolean})?.cashReceived)return fail(409)
 const original=await profile(c,branchId,row.posProfileId)
 if(original.warehouseId!==row.warehouseId||original.activityId!==command.scope.activityId)return fail(409)
 const [grant]=await db.select().from(posOfflineGrants).where(and(eq(posOfflineGrants.tenantId,tenantId),eq(posOfflineGrants.branchId,branchId),
   eq(posOfflineGrants.id,row.grantId),eq(posOfflineGrants.deviceId,row.deviceId),eq(posOfflineGrants.userId,row.userId)))
 if(!grant||grant.membershipId!==row.membershipId)return fail(409)
 const [opening]=await db.select().from(posOpeningEntries).where(and(eq(posOpeningEntries.tenantId,tenantId),
   eq(posOpeningEntries.branchId,branchId),eq(posOpeningEntries.id,openingEntryId),eq(posOpeningEntries.userId,row.userId),
   eq(posOpeningEntries.posProfileId,row.posProfileId),eq(posOpeningEntries.warehouseId,row.warehouseId))).for('no key update')
 if(opening?.status!=='closed')return fail(409)
 const [closing]=await db.select().from(posClosingEntries).where(and(eq(posClosingEntries.tenantId,tenantId),
   eq(posClosingEntries.branchId,branchId),eq(posClosingEntries.id,closingEntryId),eq(posClosingEntries.openingEntryId,openingEntryId),
   eq(posClosingEntries.status,'submitted'))).for('update')
 if(!closing?.submittedAt||closing.posProfileId!==row.posProfileId)return fail(409)
 const [drawer]=await db.select().from(posClosingReconciliation).where(and(eq(posClosingReconciliation.tenantId,tenantId),
   eq(posClosingReconciliation.closingEntryId,closingEntryId),eq(posClosingReconciliation.paymentMethod,'cash'))).for('share')
 if(!drawer)return fail(409)
 const minor=(value:string)=>toMinor(value,currency)
 const amount=(value:string)=>toDbAmount(exactCash(value,currency),currency,{integerDigits:11})
 let cashAlreadyCounted:string,cashReceivedSeparately:string
 try{
   cashAlreadyCounted=amount(input.cashAlreadyCounted)
   cashReceivedSeparately=amount(input.cashReceivedSeparately)
 }catch{return fail(409)}
 const counted=minor(cashAlreadyCounted)
 if(tender!=='cash'&&(counted!==BigInt(0)||minor(cashReceivedSeparately)!==BigInt(0)||minor(row.cashRetained)!==BigInt(0)))return fail(409)
 if(counted+minor(cashReceivedSeparately)!==minor(row.cashRetained))return fail(409)
 const previous={used:await priorLateCash(db,tenantId,branchId,closingEntryId,currency)}
 if(counted>BigInt(0)&&counted+minor(previous.used)>minor(drawer.actualAmount)-minor(drawer.expectedAmount))return fail(409,'COUNT_NOT_EVIDENCED')
 const chain=await chainFor(c,row)
 if(!chain.complete||chain.hash!==input.chainDigest)return fail(409,'INCOMPLETE_CHAIN')
 let id:string|undefined,version:string|undefined
 const now=new Date()
 await lockBranchTableBills(db,tenantId,branchId)
 const knownOrderId=row.restaurantOrderId??command.restaurantOrderId??chain.rows.find(item=>item.restaurantOrderId)?.restaurantOrderId
 const [existingOrder]=await db.select({type:restaurantOrders.orderType}).from(restaurantOrders).where(and(
   eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.branchId,branchId),
   knownOrderId?eq(restaurantOrders.id,knownOrderId):eq(restaurantOrders.clientOrderId,row.clientOrderId)))
 if(existingOrder?.type==='delivery'||(command.body as {request?:{orderType?:string}}).request?.orderType==='delivery')
   await lockDeliveryPolicy(db,tenantId,branchId,'share')
 await lockKitchenRouting(db,tenantId,scopeOf(c.session),[branchId],'shared')
 for(const item of chain.rows){
   const cmd=archivedCommand(item)
   if(cmd.commandDigest!==item.commandDigest||cmd.scope.userId!==row.userId||cmd.scope.membershipId!==row.membershipId||
     cmd.scope.openingId!==openingEntryId||cmd.scope.posProfileId!==row.posProfileId||cmd.scope.warehouseId!==row.warehouseId||
     cmd.scope.branchId!==branchId||!(grant.permissions as string[]).includes(cmd.operation))return fail(409)
   if(!id){id=cmd.restaurantOrderId;version=cmd.baseVersion}
   if(id){
     const guard=and(eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.id,id),eq(restaurantOrders.branchId,branchId))
     const [bill]=await db.select().from(restaurantOrders).where(guard).for('update')
     if(!bill||bill.saleId||(bill.clientOrderId??bill.id)!==row.clientOrderId||bill.pendingOfflineActionId&&bill.pendingOfflineActionId!==actionId)return fail(409)
     if(bill.pendingOfflineActionId===actionId)await db.update(restaurantOrders).set({pendingOfflineActionId:null}).where(guard)
   }
   if(item.id===row.id)break
   if(item.state==='confirmed'){
     id=item.restaurantOrderId??undefined
     version=(item.result as {updatedAt:string}).updatedAt
     continue
   }
   if(item.state==='resolved'||item.state==='rejected'||item.operation==='payment.verify'||item.operation==='sale.create'||item.operation==='order.complete')return fail(409)
   const proof=await historical(c,cmd)
   let result:{id:string;updatedAt:string|Date;batchId?:string;serviceCharge?:unknown;total?:unknown;removal?:unknown}
   if(cmd.operation==='kitchen.send'||cmd.operation==='kitchen.handoff'){
     result=await kitchenWrite(c,cmd,item,id,version,{historicalCashier:row.userId},proof.kitchenRouting)
   }else if(cmd.operation==='service.remove'){
     if(!id)return fail(409)
     const removed=await offlineRemoval(c,cmd,item.id,item.deviceId,id,version,{
       lateLocks:{db,tenantId,branchId,orderId:id},
     })
     result={...removed.result,removal:{removedAmount:removed.removedAmount,beforeTotal:removed.beforeTotal,
       afterTotal:removed.afterTotal,policyRevision:removed.policyRevision,currency:removed.currency}}
   }else{
     result=await applyOrder(c,{...cmd.scope,operation:cmd.operation,clientOrderId:cmd.clientOrderId,body:cmd.body,
       restaurantOrderId:id,baseVersion:version},row.userId,proof.links,proof.service)
   }
   id=result.id
   version=new Date(result.updatedAt).toISOString()
   await db.update(posOfflineActions).set({state:'confirmed',confirmedAt:now,reasonCode:null,updatedAt:now,
     restaurantOrderId:id,kitchenOrderId:'batchId' in result?result.batchId:undefined,result}).where(actionWhere(c,item.id))
   await db.update(posOfflineReviews).set({state:'resolved',revision:sql`revision+1`,resolvedBy:userId,resolvedAt:now,
     updatedAt:now,resolution:'late_sale',resolutionReason:input.reason}).where(and(eq(posOfflineReviews.tenantId,tenantId),
       eq(posOfflineReviews.branchId,branchId),eq(posOfflineReviews.actionId,item.id),eq(posOfflineReviews.state,'open')))
   await event(c,item,'late_dependency',{decisionId,actionId,openingEntryId})
 }
 if(!id||!version)return fail(409)
 const posting={tender,amount:row.amount,closingEntryId,cashAlreadyCounted,previouslyCounted:previous.used,decisionId,
   result:undefined as {autoPostSales:boolean,adjustmentVoucherId:string|null}|undefined}
 const response=await settlement(c,command,id,version,undefined,{decisionId,historicalCashier:row.userId,late:posting,verifiedTerminal:electronic?row:undefined})
 if(!response.ok)throw new AbortWrite(response)
 const result=await response.json()
 if(!posting.result||!result.id)return fail(409,'POSTING_REQUIRED')
 const saleId=result.id
 const revision=review.revision+1
 const output={tender,terminalReference:row.terminalReference,reviewId,actionId,decisionId,revision,saleId,invoiceNo:result.invoiceNo,openingEntryId,closingEntryId,
   cashAlreadyCounted,cashReceivedSeparately,currency,...posting.result}
 await db.update(posOfflineActions).set({state:'confirmed',saleId,restaurantOrderId:id,kitchenOrderId:command.frozen?.batchId,
   result,reasonCode:null,updatedAt:now,confirmedAt:now}).where(actionWhere(c,actionId))
 if(command.frozen)await recordFrozenHandoffEvents({db,tenantId,userId:row.userId},row,command.frozen,reviewId)
 await db.update(posOfflineReviews).set({state:'resolved',revision,updatedAt:now,resolvedBy:userId,resolvedAt:now,
   resolution:'late_sale',resolutionReason:input.reason,unresolvedAmount:'0.000',resultSaleId:saleId,
   reconciliationReference:input.evidenceReference}).where(where)
 await db.insert(posOfflineActionEvents).values({tenantId,branchId,reviewId,actionId,actorUserId:userId,reviewRevision:revision,
   openingEntryId,closingEntryId,saleId,currency,saleAmount:row.amount,cashRetained:row.cashRetained,cashAlreadyCounted,cashReceivedSeparately,
   eventType:'late_sale_reconciled',decisionId,decisionHash,decisionResult:output,...posting.result,
   details:{historicalCashier:row.userId,reason:input.reason,evidenceReference:input.evidenceReference,tender,terminalReference:row.terminalReference,reportEventId:row.terminalReportEventId,invoiceNo:result.invoiceNo}})
 await audit(c,row.deviceId,{...output,operation:'late_sale'})
 return NextResponse.json(output)
}

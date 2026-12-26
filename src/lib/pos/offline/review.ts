import {lockBranchTableBills} from '../open-table-bills'
import {lockKitchenRouting} from '../kitchen-stations'
import {lockDeliveryPolicy} from '../delivery/locks'
import {items,modifiers,restaurantTables,customers} from '@/lib/db/schema'
import {sales,refunds,posClosingEntries,posOfflineCreditAllocations as allocations,posOfflineCreditDecisions} from '@/lib/db/schema'
import {lockReviewIdentity} from './cash-guard'
import {chainFor} from './late-chain'
import {settlement} from './settlement'
import {AbortWrite} from '@/lib/idempotency'
import {compareMoneyExact,toDbAmount,subMoney} from '@/lib/money'
import {NextResponse} from 'next/server'
import {and,eq,inArray,isNull,asc,count,sql,gte,lte,getTableColumns} from 'drizzle-orm'
import {scopeOf,requireBranchAccess} from '@/lib/branches/scope'
import {requirePermission} from '@/lib/auth/roles'
import {posOfflineReviews,posOfflineActions,posOfflineActionEvents,posOpeningEntries,restaurantOrders,restaurantOrderItems} from '@/lib/db/schema'
import {validateBody,validateParams,validateSearchParams} from '@/lib/validation/helpers'
import {terminalDecision,reviewParams,reviewQuery,decision,type PreparedCommand} from '@/lib/validation/schemas/offline-pos'
import {canonical} from './queue'
import {validCap} from './credit'
import {actionWhere,resolveDependent,kitchenWrite,archivedCommand,recordFrozenHandoffEvents} from './replay'
import {audit,digest,fail,profile,type Context} from './device'
import {historical} from './pricing'
import {applyOrder} from './orders'
import {assertUnpaid,releaseTable,nextBillVersion} from '../restaurant-bill'
import {kitchenProjection} from '../restaurant-kitchen'
import {acceptedPublicOrderNumber} from '@/lib/restaurant/customer-display/contracts'
import {syncOrderReadiness} from '@/lib/restaurant/customer-display/readiness'

function manager(c:Context){
 if(requirePermission(c.session,'manageSales'))fail()
}
const reviews=posOfflineReviews,actions=posOfflineActions,events=posOfflineActionEvents
type Action=typeof actions.$inferSelect
async function parentOf(c:Context,row:Action){
 const cmd=row.requestBody as PreparedCommand
 if(!cmd.dependsOn.length)return {id:cmd.restaurantOrderId,version:cmd.baseVersion}
 const parents=await c.db.select().from(actions).where(and(eq(actions.tenantId,c.tenantId),eq(actions.branchId,row.branchId),
   eq(actions.deviceId,row.deviceId),eq(actions.userId,row.userId),eq(actions.clientOrderId,row.clientOrderId),
   inArray(actions.id,cmd.dependsOn)))
 if(parents.length!==cmd.dependsOn.length||parents.some(p=>p.state!=='confirmed'||p.deviceSequence>=row.deviceSequence))return null
 const parent=parents.find(p=>p.id===cmd.dependsOn.at(-1))
 return {id:parent?.restaurantOrderId??cmd.restaurantOrderId,version:(parent?.result as {updatedAt?:string})?.updatedAt??cmd.baseVersion}
}

async function reconcile(authenticatedReviewer:Context,row:Action,approvedDecision:{
 targetOpeningId?:string,association?:{customerId?:string|null,tableId?:string|null},expectedUpdatedAt?:string
}){
 const c=authenticatedReviewer
 const historicalCashier=row.userId
 const cmd=archivedCommand(row)
 const parent=await parentOf(c,row)
 if(!parent)return fail(409,'DEPENDENCY')
 const [opening]=await c.db.select().from(posOpeningEntries).where(and(eq(posOpeningEntries.tenantId,c.tenantId),
   eq(posOpeningEntries.id,row.posOpeningEntryId),eq(posOpeningEntries.branchId,row.branchId),
   eq(posOpeningEntries.userId,historicalCashier),eq(posOpeningEntries.posProfileId,row.posProfileId),
   eq(posOpeningEntries.warehouseId,row.warehouseId))).for('no key update')
 if(!opening||opening.status!==(approvedDecision.targetOpeningId?'closed':'open'))return fail(409)
 const register=await profile(c,row.branchId,row.posProfileId)
 if(register.activityId!==cmd.scope.activityId||register.warehouseId!==row.warehouseId)return fail(409)
 const proof=await historical(c,cmd)
 const version=approvedDecision.expectedUpdatedAt??parent.version
 if(cmd.operation==='kitchen.send'||cmd.operation==='kitchen.handoff'){
   return kitchenWrite(c,cmd,row,parent.id,version,{historicalCashier},proof.kitchenRouting)
 }
 return applyOrder(c,{...cmd.scope,openingId:approvedDecision.targetOpeningId??opening.id,
   operation:cmd.operation,clientOrderId:cmd.clientOrderId,restaurantOrderId:parent.id,
   baseVersion:version,body:{...cmd.body,...approvedDecision.association}},historicalCashier,proof.links,proof.service)
}
async function hasProtectedCash(c:Context,row:Action){
 const [pending]=await c.db.select({id:actions.id}).from(actions).where(and(
   eq(actions.tenantId,c.tenantId),eq(actions.branchId,row.branchId),
   eq(actions.clientOrderId,row.clientOrderId),inArray(actions.operation,['sale.create','payment.verify']),
   sql`${actions.state} <> 'resolved'`)).limit(1)
 return !!pending
}

async function comparison(c:Context,row:Action){
 // A cash guard can bind the bill before its dependencies are confirmed.
 const parent=row.allocationId||!row.restaurantOrderId?await parentOf(c,row):null
 const orderId=row.restaurantOrderId??parent?.id
 if(!orderId)return null
 const [header]=await c.db.select().from(restaurantOrders).where(and(eq(restaurantOrders.tenantId,c.tenantId),
   eq(restaurantOrders.branchId,row.branchId),eq(restaurantOrders.id,orderId)))
 if(!header)return null
 const items=await c.db.select({id:restaurantOrderItems.id,name:restaurantOrderItems.itemName,quantity:restaurantOrderItems.quantity,
   unitPrice:restaurantOrderItems.unitPrice}).from(restaurantOrderItems).where(and(eq(restaurantOrderItems.tenantId,c.tenantId),eq(restaurantOrderItems.orderId,orderId)))
 const ready=parent?.id===header.id&&!!parent?.version&&header.pendingOfflineActionId===row.id
 return {settled:!!header.saleId,ready,details:{id:header.id,status:header.status,updatedAt:header.updatedAt,
   tableId:header.tableId,customerId:header.customerId,items,
   ...(acceptedPublicOrderNumber(header.orderNo)?{orderNo:acceptedPublicOrderNumber(header.orderNo)}:{})}}
}
function catalogRefs(data:unknown){
 const refs={menu:new Set<string>(),links:new Set<string>(),tables:new Set<string>(),customers:new Set<string>()}
 function add(ids:Set<string>,value:unknown){
   if(typeof value==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value))ids.add(value)
 }
 function visit(value:unknown,section?:string){
   if(!value||typeof value!=='object')return
   if(Array.isArray(value)){
     for(const child of value)visit(child,section)
     return
   }
   const row=value as Record<string,unknown>
   add(refs.menu,row.itemId)
   add(refs.links,section==='modifiers'?row.id??row.modifierId:row.modifierId)
   add(refs.tables,row.tableId)
   add(refs.customers,row.customerId)
   for(const key of ['request','automatic','items','cartItems','modifiers','details','portions'])visit(row[key],key)
 }
 visit(data)
 return refs
}

// Fetch each kind once per page, independent of register availability and stock filters.
async function reviewCatalog({db,tenantId}:Context,rows:{original:unknown,confirmed:unknown,events:unknown}[]){
 const refs=rows.map(row=>catalogRefs([row.original,row.confirmed,row.events]))
 async function names(key:keyof typeof refs[number],table:typeof items|typeof modifiers|typeof customers|typeof restaurantTables){
   const ids=[...new Set(refs.flatMap(row=>[...row[key]]))]
   // Device-signed bodies are not bounded per line; keep each query under the bind limit.
   const entries:{id:string,name:string|null}[]=[]
   for(let i=0;i<ids.length;i+=1000)entries.push(...await db.select({id:table.id,name:table.name}).from(table)
     .where(and(eq(table.tenantId,tenantId),inArray(table.id,ids.slice(i,i+1000)))))
   return new Map(entries.map(entry=>[entry.id,entry.name]))
 }
 const menu=await names('menu',items),links=await names('links',modifiers)
 const tables=await names('tables',restaurantTables),buyers=await names('customers',customers)
 function select(ids:Set<string>,entries:Map<string,string|null>){
   return [...ids].flatMap(id=>{
     const name=entries.get(id)
     return name?[{id,name}]:[]
   })
 }
 return refs.map(row=>({menu:select(row.menu,menu),links:select(row.links,links),
   tables:select(row.tables,tables),customers:select(row.customers,buyers)}))
}

export async function lookup(c:Context,request:Request,history=false,reviewId?:string){
 manager(c)
 const parsed=validateSearchParams(request,reviewQuery)
 if(!parsed.success)return parsed.response
 const {limit,cursor,branchId,deviceId,userId,category,state,from,to,openingId,receipt,clientOrderId,terminalReference}=parsed.data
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
   terminalReference?eq(actions.terminalReferenceNormalized,terminalReference):undefined,
   clientOrderId?eq(actions.clientOrderId,clientOrderId):undefined,
   receipt?sql`(${actions.offlineReceiptNo}=${receipt} or exists (select 1 from sales invoice
     where invoice.tenant_id=${tenantId} and invoice.branch_id=${branch} and invoice.id=${actions.saleId}
     and invoice.invoice_no=${receipt} and ${actions.operation}='sale.create'))`:undefined,
   reviewId?eq(reviews.id,reviewId):!history?inArray(reviews.state,['open','awaiting_money_disposition']):undefined,
   state?eq(actions.state,state):undefined,category?eq(reviews.category,category):undefined,
   userId?eq(actions.userId,userId):undefined,deviceId?eq(actions.deviceId,deviceId):undefined,
   openingId?eq(actions.posOpeningEntryId,openingId):undefined,from?gte(actions.receivedAt,new Date(from)):undefined,to?lte(actions.receivedAt,new Date(to)):undefined)
 const [all]=await db.select({total:count()}).from(actions).leftJoin(reviews,join).where(where)
 // One original financial action per attempt, excluding linked completions. Sum
 // before pagination and without joining the one-to-many event history.
 const totals=history?await db.select({currency:actions.currency,
   confirmedAmount:sql<string>`coalesce(sum(${actions.amount}) filter (where ${actions.saleId} is not null),0.000)::text`,
   unresolvedAmount:sql<string>`sum(coalesce(${reviews.unresolvedAmount},
     case when ${actions.saleId} is null then ${actions.amount} else 0.000 end))::text`
 }).from(actions).leftJoin(reviews,join).where(and(where,inArray(actions.operation,['sale.create','payment.verify'])))
   .groupBy(actions.currency).orderBy(actions.currency):undefined
 const page=cursor?sql`(${actions.receivedAt},${actions.id}) > (select received_at,id from pos_offline_actions where tenant_id=${tenantId} and branch_id=${branch} and id=${cursor})`:undefined
 // Drizzle uses the first joined column to detect a missing row. Money is nullable on unpaid reviews.
 const {id:reviewKey,...reviewColumns}=getTableColumns(reviews)
 const rows=await db.select({action:actions,review:{id:reviewKey,...reviewColumns}}).from(actions).leftJoin(reviews,join).where(and(where,page))
   .orderBy(asc(actions.receivedAt),asc(actions.id)).limit(limit+1)
 const visible=rows.slice(0,limit)
 const logs=visible.length?await db.select().from(events).where(and(eq(events.tenantId,tenantId),eq(events.branchId,branch),
   inArray(events.actionId,visible.map(v=>v.action.id)))).orderBy(asc(events.recordedAt),asc(events.id)):[]
 const reportIds=visible.flatMap(({action})=>action.terminalReportEventId?[action.terminalReportEventId]:[])
 const reports=reportIds.length?await db.select({id:events.id,reference:events.reportReference,from:events.coverageFrom,to:events.coverageTo})
   .from(events).where(and(eq(events.tenantId,tenantId),eq(events.branchId,branch),inArray(events.id,reportIds))):[]
 const allocationIds=visible.flatMap(({action})=>action.allocationId?[action.allocationId]:[])
 const active=allocationIds.length?await db.select({id:allocations.id,deviceId:allocations.deviceId}).from(allocations)
   .where(and(eq(allocations.tenantId,tenantId),eq(allocations.branchId,branch),
     inArray(allocations.id,allocationIds),isNull(allocations.reconciledAt))):[]
 const results=[]
 for(const {action,review} of visible){
   const cmd=action.requestBody as PreparedCommand
   const compared=await comparison(c,action)
   const decisions=['reject']
   const [closing]=['sale.create','payment.verify'].includes(action.operation)?await db.select({id:posClosingEntries.id}).from(posClosingEntries).where(and(
     eq(posClosingEntries.tenantId,tenantId),eq(posClosingEntries.branchId,branch),eq(posClosingEntries.status,'submitted'),
     eq(posClosingEntries.openingEntryId,action.posOpeningEntryId))).limit(1):[]
   if(action.operation==='sale.create'){
     const uncertain=cmd.body.status==='prepared_uncertain'&&!cmd.collection&&!(review?.confirmedSnapshot as {cashReceived?:boolean})?.cashReceived
     if(review?.state!=='open')decisions.length=0
     if(action.allocationId){
       decisions.length=0
       if(review?.state==='open'&&!action.saleId){
         decisions.push('reject')
         if(action.reasonCode!=='PARENT_REJECTED'&&!compared?.settled&&
            active.some(a=>a.id===action.allocationId&&a.deviceId===action.deviceId)){
           if(closing){
             // Late settlement can replay a complete unpaid prefix, including
             // a bill that could not be created before the shift closed.
             const chain=await chainFor(c,action)
             if(chain.complete&&chain.hash===review.chainDigest&&chain.rows.every(item=>item.state!=='resolved'))
               decisions.push('reconcile_late_sale')
           }else if(compared?.ready)decisions.push('approve')
         }
       }
     }else if(uncertain)decisions.push('no_cash','still_uncertain','cash_received')
     else if(closing)decisions.push('reconcile_late_sale')
     else if(review?.category==='quarantine')decisions.push('approve')
     else if(!requirePermission(c.session,'processReturns'))decisions.push('refund','original_settlement')
   }else if(action.operation==='payment.verify'){
     decisions.length=0
     if(!action.terminalReference)decisions.push('terminal_operated')
     if(action.terminalMatchState==='matched_declined'||(action.terminalMatchState==='matched_approved'&&
        (action.requestBody as PreparedCommand).body.request))decisions.push(closing&&action.terminalMatchState==='matched_approved'?'reconcile_late_sale':'verify_payment')
   }else if(action.operation==='order.complete')decisions.length=0
   else if(action.operation==='service.remove')decisions.length=1
   else if(review?.category==='quarantine')decisions.push('approve')
   else if(review?.reasonCode==='Shift closed'){
     if(await hasProtectedCash(c,action))decisions.length=0
     else if(!requirePermission(c.session,'manageRestaurantOrders'))decisions.push('keep','transfer','cancel')
   }else{
     decisions.push('accept_valid_action')
     if(['order.create','order.update'].includes(action.operation)&&!requirePermission(c.session,'manageRestaurantOrders'))decisions.push('correct_association')
   }
   const frozen=cmd.frozen
   const stationReceipts=frozen&&frozen.routingVersion===1&&frozen.portions?{
     batchId:frozen.batchId,routingVersion:1,routingRevision:frozen.routingRevision,
     portions:frozen.portions.map(portion=>({stationId:portion.stationId,stationName:portion.stationName,
       stationNameAr:portion.stationNameAr,isGeneral:portion.isGeneral,frozenRevision:portion.frozenRevision,
       disposition:portion.disposition,itemIds:portion.itemIds,print:portion.print})),
   }:cmd.operation==='kitchen.handoff'&&cmd.body.routingVersion===1?{
     batchId:cmd.body.batchId,routingVersion:1,stationId:cmd.body.stationId,revision:cmd.body.revision,
     disposition:cmd.body.disposition,
   }:undefined
   results.push({...review,actionId:action.id,deviceId:action.deviceId,userId:action.userId,openingId:action.posOpeningEntryId,
     clientOrderId:action.clientOrderId,restaurantOrderId:action.restaurantOrderId,operation:action.operation,outcome:action.state,
     allocationId:action.allocationId,closingEntryId:closing?.id,offlineReceiptNo:action.offlineReceiptNo,invoiceNo:(action.result as {invoiceNo?:string})?.invoiceNo,
     coverage:reports.find(r=>r.id===action.terminalReportEventId),terminalId:action.terminalId,terminalReference:action.terminalReference,terminalMethod:action.terminalMethod,
     terminalBusinessDate:action.terminalBusinessDate,terminalMatchState:action.terminalMatchState,
     terminalReportEventId:action.terminalReportEventId,terminalMatchedAt:action.terminalMatchedAt,terminalMatchedBy:action.terminalMatchedBy,
     originalAmount:action.operation==='payment.verify'?(action.requestBody as PreparedCommand).body.amount??action.amount:action.amount,currency:action.currency,confirmedAt:action.confirmedAt,
     confirmedAmount:['sale.create','payment.verify'].includes(action.operation)&&action.saleId?action.amount:null,
     unresolvedAmount:review?.unresolvedAmount??(action.operation==='sale.create'?(action.saleId?'0.000':action.amount):null),
     receivedAt:action.receivedAt,capturedAt:action.capturedAt,original:(action.requestBody as PreparedCommand).body,
     confirmed:compared?.details??null,events:logs.filter(e=>e.actionId===action.id),decisions:review&&review.state!=='resolved'?decisions:[],
     ...(stationReceipts?{stationReceipts}:{})})
 }
 const catalogs=await reviewCatalog(c,results)
 const named=results.map((row,index)=>({...row,catalog:catalogs[index]}))
 if(reviewId)return named.length?NextResponse.json(named[0]):fail(404)
 return NextResponse.json({results:named,totals,total:all.total,nextCursor:rows.length>limit?visible[limit-1].action.id:null})
}
export async function decide(c:Context,request:Request,params:Record<string,string>,kind:'resolve'|'reject'|'approve'|'money-disposition'|'resolve-preparation'){
 manager(c)
 const path=validateParams(params,reviewParams,request)
 if(!path.success)return path.response
 const parsed=await validateBody(request,decision,{keepNulls:true})
 if(!parsed.success)return parsed.response
 const input=parsed.data
 const money=kind==='money-disposition'||kind==='resolve-preparation'
 const choice=kind==='resolve'||money?input.decision:kind
 if(money&&(!choice||!(kind==='resolve-preparation'?['no_cash','cash_received','still_uncertain','terminal_operated']:['refund','original_settlement']).includes(choice)))return fail(400)
 if((choice==='terminal_operated'&&kind!=='resolve-preparation')||((input.terminalCapture||input.knownTerminalFacts)&&choice!=='terminal_operated'))return fail(400)
 if(!money&&choice&&['no_cash','cash_received','still_uncertain','refund','original_settlement'].includes(choice))return fail(400)
 if(!choice||!money&&kind!=='resolve'&&input.decision&&input.decision!==kind||kind==='resolve'&&choice==='approve')return fail(400)
 const {reviewId}=path.data
 const {tenantId,db,userId}=c
 const clause=and(eq(reviews.tenantId,tenantId),eq(reviews.id,reviewId))
 if(!await lockReviewIdentity(db,tenantId,reviewId))return fail(404)
 const [review]=await db.select().from(reviews).where(clause).for('update')
 if(!review)return fail(404)
 const {branchId,actionId}=review
 requireBranchAccess(scopeOf(c.session),branchId)
 if(['correct_association','transfer','cancel','keep'].includes(choice)&&requirePermission(c.session,'manageRestaurantOrders'))return fail()
 const hash=digest(canonical({input,reviewId,userId,branchId,tenantId,choice}))
 const [prior]=await db.select().from(events).where(and(eq(events.tenantId,tenantId),eq(events.decisionId,input.decisionId)))
 if(prior)return prior.decisionHash===hash?NextResponse.json(prior.decisionResult):fail(422)
 if((review.state!=='open'&&!(money&&review.state==='awaiting_money_disposition'))||String(review.revision)!==input.expectedReviewVersion)return fail(409)
 const [row]=await db.select().from(actions).where(actionWhere(c,actionId)).for('update')
 if(!row||row.branchId!==branchId)return fail(404)
 if(choice==='terminal_operated'){
   const capture=input.terminalCapture
   const knownTerminalFacts=input.knownTerminalFacts
   if(knownTerminalFacts&&(capture||!Object.keys(knownTerminalFacts).length||
      (knownTerminalFacts.amount&&!validCap(row.currency??'',knownTerminalFacts.amount))))return fail(422)
   if(row.operation!=='payment.verify'||row.terminalReference||row.saleId||input.actionId!==actionId||
      !input.evidence||!['terminal_log','operator','merchant_copy'].includes(input.evidence)||
      (row.requestBody as PreparedCommand).capture)return fail(409)
   if(capture&&(capture.method!==row.terminalMethod||capture.terminalId!==row.terminalId||
      capture.currency!==row.currency||capture.businessDate!==row.terminalBusinessDate))return fail(422)
   // The original signed request is immutable. Only fill an absent search key once.
   if(capture)await db.update(posOfflineActions).set({terminalReference:capture.reference,
     terminalReferenceNormalized:capture.reference.toUpperCase()}).where(and(actionWhere(c,actionId),eq(actions.branchId,branchId)))
   const revision=review.revision+1
   const output={reviewId,revision,requiresReport:true,complete:!!capture}
   await db.update(posOfflineReviews).set({revision,updatedAt:new Date(),flaggedAt:review.flaggedAt??new Date(),
     confirmedSnapshot:{terminalCapture:capture??null,knownTerminalFacts}}).where(and(clause,eq(reviews.branchId,branchId)))
   await db.insert(posOfflineActionEvents).values({tenantId,branchId,actionId,reviewId,reviewRevision:revision,
     actorUserId:userId,eventType:'terminal_recovery',decisionId:input.decisionId,decisionHash:hash,decisionResult:output,
     details:{source:input.evidence,reason:input.reason,knownTerminalFacts,capture:capture??null}})
   return NextResponse.json(output)
 }
 if(row.allocationId&&(row.operation!=='sale.create'||row.saleId||!['reject','approve'].includes(choice)||
    review.chainDigest!==input.chainDigest||!input.chainDigest))return fail(409,'FINANCIAL_REVIEW_REQUIRED')
 if(row.operation==='sale.create'&&(money||choice==='reject'||choice==='approve'))return financial(c,review,row,input,choice as MoneyChoice,hash)
 if(money||row.operation==='payment.verify'||row.operation==='sale.create'||row.operation==='order.complete')return fail(409,'FINANCIAL_REVIEW_REQUIRED')
 if(row.operation==='service.remove'&&choice!=='reject')return fail(409,'FINANCIAL_REVIEW_REQUIRED')
 if(review.reasonCode==='Shift closed'){
   if(await hasProtectedCash(c,row))return fail(409,'FINANCIAL_REVIEW_REQUIRED')
 }
 const cmd=row.requestBody as PreparedCommand
 let result:unknown=null
 if(choice!=='reject'){
   if((review.category==='quarantine')!==(choice==='approve')||choice==='approve'&&input.chainDigest!==review.chainDigest)return fail(409)
   if(['keep','transfer','cancel'].includes(choice)){
     if(input.chainDigest!==review.chainDigest||review.reasonCode!=='Shift closed')return fail(409)
     const [original]=await db.select().from(posOpeningEntries).where(and(eq(posOpeningEntries.tenantId,tenantId),
       eq(posOpeningEntries.branchId,branchId),eq(posOpeningEntries.id,row.posOpeningEntryId))).for('no key update')
     if(!original||original.status!=='closed')return fail(409)
     if(choice==='transfer'){
       if(!input.targetOpeningId)return fail(400)
       const [target]=await db.select().from(posOpeningEntries).where(and(eq(posOpeningEntries.tenantId,tenantId),
         eq(posOpeningEntries.branchId,branchId),eq(posOpeningEntries.id,input.targetOpeningId),eq(posOpeningEntries.status,'open'))).for('no key update')
       if(!target||target.posProfileId!==row.posProfileId||target.warehouseId!==row.warehouseId)return fail(409)
     }
     const parent=await parentOf(c,row)
     if(!parent||original.userId!==row.userId)return fail(409)
     if(parent.id){
       await lockBranchTableBills(db,tenantId,branchId)
       await lockKitchenRouting(db,tenantId,scopeOf(c.session),[branchId],'shared')
       const [order]=await db.select().from(restaurantOrders).where(and(eq(restaurantOrders.tenantId,tenantId),
         eq(restaurantOrders.branchId,branchId),eq(restaurantOrders.id,parent.id))).for('update')
       if(!order||order.status!=='open'||order.updatedAt.toISOString()!==parent.version)return fail(409)
       await assertUnpaid(db,order)
       if(choice==='cancel'){
         const kitchen=await kitchenProjection(db,order,true,true,true)
         if(kitchen.hasSent||kitchen.kitchenOrders.some(batch=>batch.offlineDeliveryRequired||batch.portions.some(portion=>portion.deliveryRequired)))return fail(409)
         await releaseTable(db,order)
         await db.update(restaurantOrders).set({status:'cancelled',cancellationReason:input.reason,cancelledAt:new Date(),updatedAt:nextBillVersion})
           .where(and(eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.id,order.id)))
         await syncOrderReadiness(db,tenantId,branchId,order.id)
       }
     }
   }else if(review.reasonCode==='Shift closed')return fail(409)
   if(!['keep','cancel'].includes(choice)){
     if(choice==='correct_association'&&(!input.association||!['order.create','order.update'].includes(cmd.operation)))return fail(400)
     result=await reconcile(c,row,{targetOpeningId:choice==='transfer'?input.targetOpeningId:undefined,
       association:choice==='correct_association'?input.association:undefined,expectedUpdatedAt:input.expectedUpdatedAt})
   }
 }
 const revision=review.revision+1
 const now=new Date()
 const output={reviewId,actionId,revision,decisionId:input.decisionId,decision:choice,result}
 if(!result){
   const descendants=await db.select().from(actions).where(and(eq(actions.tenantId,tenantId),eq(actions.branchId,branchId),
     eq(actions.deviceId,row.deviceId),eq(actions.userId,row.userId),eq(actions.clientOrderId,row.clientOrderId),
     eq(actions.state,'blocked'))).orderBy(asc(actions.deviceSequence)).for('update')
   const terminal=new Set([row.id])
   for(const child of descendants){
     const parent=(child.dependsOn as string[]).find(id=>terminal.has(id))
     if(!parent)continue
     await resolveDependent(c,child,parent,input.decisionId)
     terminal.add(child.id)
   }
 }
 const rejectedRemoval=row.operation==='service.remove'&&!result
 const priorResult=row.result&&typeof row.result==='object'&&!Array.isArray(row.result)?row.result as Record<string,unknown>:{}
 await db.update(posOfflineActions).set({state:result?'confirmed':rejectedRemoval?'rejected':'resolved',updatedAt:now,
   result:rejectedRemoval?{...priorResult,decision:output}:result??output,
   kitchenOrderId:(result as {batchId?:string})?.batchId??row.kitchenOrderId,
   restaurantOrderId:(result as {id?:string})?.id??row.restaurantOrderId,confirmedAt:result?now:null}).where(actionWhere(c,actionId))
 await db.update(posOfflineReviews).set({state:'resolved',revision,updatedAt:now,resolvedBy:userId,resolvedAt:now,resolution:choice,resolutionReason:input.reason}).where(clause)
 await db.insert(posOfflineActionEvents).values({tenantId,branchId,actionId,reviewId,actorUserId:userId,decisionId:input.decisionId,
   eventType:'decision',decisionHash:hash,decisionResult:output,reviewRevision:revision,details:{choice,reason:input.reason,targetOpeningId:input.targetOpeningId}})
 await audit(c,row.deviceId,{reviewId,actionId,revision,choice,reason:input.reason})
 return NextResponse.json(output)
}

type Review=typeof reviews.$inferSelect
type MoneyChoice='still_uncertain'|'cash_received'|'no_cash'|'refund'|'original_settlement'|'reject'|'approve'
type MoneyDecision={decisionId:string,expectedReviewVersion:string,reason:string,actionId?:string,amount?:string,currency?:string,
 evidence?:string,referenceId?:string,chainDigest?:string}

async function financial(c:Context,review:Review,row:Action,input:MoneyDecision,choice:MoneyChoice,hash:string){
 const {db,tenantId,userId}=c
 const {id:reviewId,branchId,actionId}=review
 requireBranchAccess(scopeOf(c.session),branchId)
 const cmd=archivedCommand(row)
 if(row.operation!=='sale.create'||!row.amount||!row.currency||!review.unresolvedAmount)return fail(409)
 const {currency}=row
 if(choice!=='reject'&&choice!=='approve'&&(input.actionId!==actionId||input.currency!==currency||!input.evidence||!input.amount||
    compareMoneyExact(input.amount,'0')<=0||compareMoneyExact(input.amount,review.unresolvedAmount)>0))return fail(409)
 const parent=await parentOf(c,row)
 const [opening]=await db.select().from(posOpeningEntries).where(and(eq(posOpeningEntries.tenantId,tenantId),
   eq(posOpeningEntries.id,row.posOpeningEntryId),eq(posOpeningEntries.branchId,branchId),eq(posOpeningEntries.userId,row.userId),
   eq(posOpeningEntries.posProfileId,row.posProfileId),eq(posOpeningEntries.warehouseId,row.warehouseId))).for('no key update')
 if(!opening)return fail(409)
 await lockBranchTableBills(db,tenantId,branchId)
 const where=and(eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.branchId,branchId),
   parent?.id?eq(restaurantOrders.id,parent.id):eq(restaurantOrders.clientOrderId,row.clientOrderId))
 const [before]=await db.select({type:restaurantOrders.orderType}).from(restaurantOrders).where(where)
 if(before?.type==='delivery'||(cmd.body as {request?:{orderType?:string}}).request?.orderType==='delivery')
   await lockDeliveryPolicy(db,tenantId,branchId,'share')
 await lockKitchenRouting(db,tenantId,scopeOf(c.session),[branchId],'shared')
 const [order]=await db.select().from(restaurantOrders).where(where).for('update')
 if(order&&(order.clientOrderId??order.id)!==row.clientOrderId)return fail(409)
 const uncertain=cmd.body.status==='prepared_uncertain'&&!cmd.collection&&
   !(review.confirmedSnapshot as {cashReceived?:boolean}|null)?.cashReceived
 let remaining=review.unresolvedAmount
 let result:Record<string,unknown>|undefined
 let reference:string|undefined
 let state=choice==='reject'?'awaiting_money_disposition':review.state
 let late=false
 const match=and(where,eq(restaurantOrders.pendingOfflineActionId,row.id))
 if(row.allocationId&&choice==='reject'){
   // No cash changed hands. Retain the historical debit until the register
   // reconciles its complete sequence. A revoked grant already released it.
   await db.insert(posOfflineCreditDecisions).values({tenantId,branchId,deviceId:row.deviceId,
     allocationId:row.allocationId,actorId:userId,decisionId:'reject:'+row.id,outcome:'released',
     amount:'0.000',reason:input.reason})
   remaining='0.000'
 }else if(choice==='approve'||choice==='cash_received'||choice==='still_uncertain'||choice==='no_cash'){
   if(choice==='approve'){
     if(uncertain||(!row.allocationId&&review.category!=='quarantine')||review.chainDigest!==input.chainDigest)return fail(409)
   }else if(!uncertain||compareMoneyExact(row.amount,input.amount!)!==0)return fail(409)
   if(choice==='no_cash')remaining='0.000'
   if(choice==='cash_received'||choice==='approve'){
     if(opening.status==='closed'){
       if(choice==='approve')return fail(409,'LATE_REVIEW_REQUIRED')
       // Closure may have prevented creation of the historical bill. Record
       // the cash evidence now. Only M1 may replay the still-unpaid prefix.
       late=true
     }else{
       if(opening.status!=='open'||!parent?.id||!order||!parent.version||order.saleId||order.pendingOfflineActionId!==row.id)return fail(409)
       await db.update(restaurantOrders).set({pendingOfflineActionId:null}).where(match)
       const response=await settlement(c,cmd,parent.id,parent.version,undefined,{historicalCashier:row.userId,decisionId:input.decisionId})
       if(!response.ok)throw new AbortWrite(response)
       result=await response.json()
       if(!result?.id)return fail(409)
       reference='sale:'+result.id
       remaining='0.000'
     }
   }
 }else if(choice==='refund'||choice==='original_settlement'){
   if(!input.referenceId||!order||!order.saleId||uncertain)return fail(409)
   if(choice==='refund'){
     if(requirePermission(c.session,'processReturns'))return fail()
     const [refund]=await db.select().from(refunds).where(and(eq(refunds.tenantId,tenantId),eq(refunds.branchId,branchId),
       eq(refunds.id,input.referenceId),eq(refunds.originalSaleId,order.saleId),eq(refunds.method,'cash'),gte(refunds.createdAt,row.capturedAt))).for('update')
     if(!refund||compareMoneyExact(refund.amount,input.amount!)!==0)return fail(409)
     reference='refund:'+refund.id
   }else{
     const [sale]=await db.select().from(sales).where(and(eq(sales.tenantId,tenantId),eq(sales.id,input.referenceId),
       eq(sales.branchId,branchId),eq(sales.restaurantOrderId,order.id),eq(sales.posOpeningEntryId,row.posOpeningEntryId),
       eq(sales.createdBy,row.userId),eq(sales.offlineReceiptNo,row.offlineReceiptNo!),eq(sales.status,'completed'))).for('update')
     if(!sale||sale.id!==order.saleId||compareMoneyExact(sale.total,input.amount!)!==0)return fail(409)
     reference='sale:'+sale.id
     result={...sale,restaurantOrderUpdatedAt:order.updatedAt}
   }
   const [prior]=await db.select({id:events.id}).from(events).where(and(eq(events.tenantId,tenantId),
     sql`${events.details}->>'reference'=${reference}`)).limit(1)
   if(prior)return fail(409,'REFERENCE_USED')
   remaining=toDbAmount(subMoney(remaining,input.amount!,currency),currency,{integerDigits:11})
 }else if(choice!=='reject')return fail(409)
 const resolved=compareMoneyExact(remaining,'0')===0
 if(resolved)state='resolved'
 const revision=review.revision+1,now=new Date()
 const output={reviewId,actionId,revision,decision:choice,decisionId:input.decisionId,state,originalAmount:row.amount,
   remainingAmount:remaining,disposedAmount:subMoney(row.amount,remaining,currency),currency,reference,result}
 if(resolved){
   await db.update(posOfflineActions).set({state:result?'confirmed':'resolved',updatedAt:now,confirmedAt:result?now:null,
     reasonCode:null,saleId:result?.id as string|undefined,restaurantOrderId:order?.id,kitchenOrderId:result?cmd.frozen?.batchId:undefined,
     result:result??output}).where(actionWhere(c,row.id))
   if(result&&cmd.frozen)await recordFrozenHandoffEvents({db,tenantId,userId:row.userId},row,cmd.frozen,reviewId)
   if(order?.pendingOfflineActionId===row.id&&!result){
     const [next]=await db.select().from(actions).where(and(eq(actions.tenantId,tenantId),eq(actions.branchId,branchId),
       eq(actions.clientOrderId,row.clientOrderId),inArray(actions.operation,['sale.create','payment.verify']),
       inArray(actions.state,['prepared_uncertain','conflict','quarantined','blocked']))).orderBy(asc(actions.receivedAt)).limit(1)
     if(next)await db.update(posOfflineActions).set({restaurantOrderId:order.id}).where(actionWhere(c,next.id))
     await db.update(restaurantOrders).set({pendingOfflineActionId:next?.id??null}).where(match)
   }
 }
 await db.update(posOfflineReviews).set({revision,state,updatedAt:now,unresolvedAmount:remaining,
   reconciliationReference:reference,resultSaleId:result?.id as string|undefined,
   ...(late&&{confirmedSnapshot:{cashReceived:true}}),
   ...(resolved&&{resolvedAt:now,resolvedBy:userId,resolution:choice,resolutionReason:input.reason})})
   .where(and(eq(reviews.tenantId,tenantId),eq(reviews.id,reviewId)))
 await db.insert(posOfflineActionEvents).values({tenantId,branchId,actionId,reviewId,actorUserId:userId,decisionId:input.decisionId,
   eventType:late?'late_sale_pending':'financial_decision',decisionHash:hash,decisionResult:output,reviewRevision:revision,
   details:{choice,reason:input.reason,reference,evidence:input.evidence,amount:input.amount,currency,historicalCashier:row.userId}})
 await audit(c,row.deviceId,{reviewId,actionId,revision,choice,reason:input.reason})
 return NextResponse.json(output)
}

export async function verifyTerminal(c:Context,request:Request,params:Record<string,string>){
  manager(c)
  const path=validateParams(params,reviewParams,request)
  if(!path.success)return path.response
  const body=await validateBody(request,terminalDecision)
  if(!body.success)return body.response
  const input=body.data
  const {reviewId}=path.data
  const {db,tenantId,userId}=c
  if(!await lockReviewIdentity(db,tenantId,reviewId))return fail(404)
  const where=and(eq(reviews.tenantId,tenantId),eq(reviews.id,reviewId))
  const [review]=await db.select().from(reviews).where(where).for('update')
  if(!review)return fail(404)
  const {actionId,branchId}=review
  requireBranchAccess(scopeOf(c.session),branchId)
  const hash=digest(canonical({reviewId,tenantId,branchId,userId,input,operation:'verify_payment'}))
  const [prior]=await db.select().from(events).where(and(eq(events.tenantId,tenantId),eq(events.branchId,branchId),
    eq(events.decisionId,input.decisionId)))
  if(prior)return prior.decisionHash===hash?NextResponse.json(prior.decisionResult):fail(422)
  if(review.state!=='open'||String(review.revision)!==input.expectedReviewVersion)return fail(409)
  const [action]=await db.select().from(actions).where(and(actionWhere(c,actionId),eq(actions.branchId,branchId))).for('update')
  if(!action||action.operation!=='payment.verify'||!action.amount||action.saleId||
    action.terminalReportEventId!==input.reportEventId||action.terminalMatchState!=='matched_'+input.outcome||
    action.terminalReferenceNormalized!==input.reference||action.terminalMethod!==input.method||
    action.currency!==input.currency||compareMoneyExact(action.amount,input.amount)!==0)return fail(409)
  const [report]=await db.select().from(events).where(and(eq(events.tenantId,tenantId),eq(events.branchId,branchId),
    eq(events.id,input.reportEventId),eq(events.eventType,'terminal_report')))
  if(!report||report.reportTerminalId!==action.terminalId||report.reportBusinessDate!==action.terminalBusinessDate||
    !report.coverageFrom||!report.coverageTo||!report.reportBusinessDate)return fail(409)
  const {classifyAttempt}=await import('./terminal')
  const entries=(report.details as import('@/lib/validation/schemas/offline-pos').TerminalReport).entries
  if(classifyAttempt(action,{entries,businessDate:report.reportBusinessDate,coverageFrom:report.coverageFrom.toISOString(),
    coverageTo:report.coverageTo.toISOString()},review.confirmedSnapshot)!==action.terminalMatchState)return fail(409)
  const approved=input.outcome==='approved'
  const cmd=archivedCommand(action)
  const parent=await parentOf(c,action)
  if(approved){
    const [opening]=await db.select().from(posOpeningEntries).where(and(eq(posOpeningEntries.tenantId,tenantId),
      eq(posOpeningEntries.branchId,branchId),eq(posOpeningEntries.id,action.posOpeningEntryId),
      eq(posOpeningEntries.userId,action.userId),eq(posOpeningEntries.posProfileId,action.posProfileId),
      eq(posOpeningEntries.warehouseId,action.warehouseId))).for('no key update')
    if(opening?.status!=='open')return fail(409,'LATE_REVIEW_REQUIRED')
    if(!parent?.id||!parent.version||!cmd.body.request||action.state==='quarantined')return fail(409,'FINANCIAL_REVIEW_REQUIRED')
  }
  await lockBranchTableBills(db,tenantId,branchId)
  const billWhere=and(eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.branchId,branchId),
    action.restaurantOrderId?eq(restaurantOrders.id,action.restaurantOrderId):eq(restaurantOrders.clientOrderId,action.clientOrderId))
  const [before]=await db.select({type:restaurantOrders.orderType}).from(restaurantOrders).where(billWhere)
  if(before?.type==='delivery'||(cmd.body as {request?:{orderType?:string}}).request?.orderType==='delivery')
    await lockDeliveryPolicy(db,tenantId,branchId,'share')
  await lockKitchenRouting(db,tenantId,scopeOf(c.session),[branchId],'shared')
  const [order]=await db.select().from(restaurantOrders).where(billWhere).for('update')
  if(order&&(order.clientOrderId??order.id)!==action.clientOrderId)return fail(409)
  const revision=review.revision+1
  let saleId:string|undefined
  let invoiceNo:string|undefined
  let restaurantOrderUpdatedAt:string|undefined
  if(approved){
    if(!order||order.saleId||order.id!==parent?.id||order.pendingOfflineActionId!==actionId)return fail(409)
    await db.update(restaurantOrders).set({pendingOfflineActionId:null}).where(billWhere)
    const response=await settlement(c,cmd,parent.id,parent.version,undefined,{
      historicalCashier:action.userId,decisionId:input.decisionId,verifiedTerminal:action,
    })
    if(!response.ok)throw new AbortWrite(response)
    const sale=await response.json()
    if(!sale.id||!sale.restaurantOrderUpdatedAt)return fail(409,'UNPROVEN_SALE')
    saleId=sale.id
    invoiceNo=sale.invoiceNo
    restaurantOrderUpdatedAt=sale.restaurantOrderUpdatedAt
  }
  const result={reviewId,actionId,revision,outcome:input.outcome,reportEventId:report.id,saleId,invoiceNo,restaurantOrderUpdatedAt}
  const now=new Date()
  await db.update(posOfflineActions).set({state:approved?'confirmed':'resolved',saleId,restaurantOrderId:order?.id,
    confirmedAt:approved?now:null,kitchenOrderId:approved?cmd.frozen?.batchId:undefined,reasonCode:null,updatedAt:now,result}).where(actionWhere(c,actionId))
  if(approved&&cmd.frozen){
    // The cashier attested the frozen history. The manager signs the separate approval below.
    await recordFrozenHandoffEvents({db,tenantId,userId:action.userId},action,cmd.frozen,reviewId)
  }
  if(!approved&&order?.pendingOfflineActionId===actionId){
    const [next]=await db.select().from(actions).where(and(eq(actions.tenantId,tenantId),eq(actions.branchId,branchId),
      eq(actions.clientOrderId,action.clientOrderId),inArray(actions.operation,['sale.create','payment.verify']),
      inArray(actions.state,['prepared_uncertain','conflict','quarantined','blocked']))).orderBy(asc(actions.receivedAt),asc(actions.id)).limit(1)
    if(next)await db.update(posOfflineActions).set({restaurantOrderId:order.id}).where(actionWhere(c,next.id))
    await db.update(restaurantOrders).set({pendingOfflineActionId:next?.id??null}).where(billWhere)
  }
  await db.update(posOfflineReviews).set({revision,state:'resolved',resolvedAt:now,resolvedBy:userId,updatedAt:now,
    unresolvedAmount:'0.000',resultSaleId:saleId,resolution:approved?'terminal_approved':'terminal_declined',resolutionReason:input.reason}).where(where)
  await db.insert(posOfflineActionEvents).values({tenantId,branchId,reviewId,actionId,actorUserId:userId,eventType:approved?'terminal_approved':'terminal_declined',
    decisionId:input.decisionId,decisionHash:hash,decisionResult:result,reviewRevision:revision,details:{reason:input.reason,reportEventId:report.id}})
  return NextResponse.json(result)
}

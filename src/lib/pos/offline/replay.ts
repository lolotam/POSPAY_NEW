import {lockBranchTableBills} from '../open-table-bills'
import {chainFor} from './late-chain'
import {posOpeningEntries,posOfflineCreditAllocations as allocations} from '@/lib/db/schema'
import {cashOnly,singleTender} from './authority'
import {compareMoneyExact} from '@/lib/money'
import {settlement} from './settlement'
import {lockTerminal,retainedReport,storeTerminalMatch} from './terminal'
import {cashBody,terminalBody} from '@/lib/validation/schemas/offline-pos'
import {bindCashGuard,lockCashIdentity} from './cash-guard'
import {createSaleSchema} from '@/lib/validation/schemas/sales'
import {saleFingerprint} from './sale-fingerprint'
import {kitchenOrders,kitchenStationPortions,kitchenStations} from '@/lib/db/schema'
import {assertUnpaid,lockBill,priceBill,refuse} from '../restaurant-bill'
import {canActOnStoredOrderType} from '../restaurant-order-type-access'
import {allowedOrderTypesFor,ORDER_TYPE_NOT_ALLOWED,type RestaurantOrderType} from '../restaurant-order-type-policy'
import {submitHeld,kitchenProjection,type OfflineRoutedSubmission,type OfflineRoutedPortionSubmission} from '../restaurant-kitchen'
import {z} from 'zod'
import {createPublicKey,verify} from 'node:crypto'
import {and,asc,desc,eq,or,inArray,isNull,sql,lt} from 'drizzle-orm'
import {NextResponse} from 'next/server'
import {posOfflineActions,posOfflineActionEvents,posOfflineReviews,posOfflineGrants as grants,posOfflineDevices as devices,restaurantOrders as serviceOrders,users} from '@/lib/db/schema'
import {AbortWrite,hashRequest,runIdempotentWrite} from '@/lib/idempotency'
import {requireBranchAccess,scopeOf} from '@/lib/branches/scope'
import {validateBody} from '@/lib/validation/helpers'
import {preparedBody,directBody,type PreparedCommand} from '@/lib/validation/schemas/offline-pos'
import {withDeferredEffects,deferIfCollecting,flushEffects} from '@/lib/effects/scope'
import {broadcastChange,logAndBroadcast} from '@/lib/websocket/broadcast'
import {canonical} from './queue'
import {authenticated,deviceWhere,fail,locked,digest,orderingAccess,profile,sellingAccess,type Context,type Device} from './device'
import {historical,verifyRoutingProvenance} from './pricing'
import {resolveOfflineShift,writeOrder} from './orders'
import {requireFreshPermission} from '@/lib/auth/require-fresh-permission'
import {removeServiceCharge,type LateRemovalLocks} from '../restaurant-service-removal'
import {parseOfflineServiceRemoveBody} from '@/lib/validation/schemas/service-charge'
import type {OfflineRemovalEvidence} from './service-evidence'
import {acceptedPublicOrderNumber} from '@/lib/restaurant/customer-display/contracts'
import {ensureLegacyOrderReadiness,syncOrderReadiness} from '@/lib/restaurant/customer-display/readiness'
import {lockKitchenRouting} from '../kitchen-stations'
import {canTransitionReceipt,deriveBatchAggregateDisposition,immutableBatchEnvelope,validateReceiptHistory,validateStationPartition,type OfflineKitchenRoutingSnapshot,type StationBatchLike} from './station-receipts'

/**
 * The operations of the register that take the money of a sale. They ask the
 * permission to create a sale, the orders and the kitchen ask the permission
 * to take the orders only.
 */
const MONEY_OPERATIONS=new Set<string>(['sale.create','payment.verify','order.complete'])

export function signature(d:Device,message:string,signature:string){
 const key=createPublicKey({key:d.publicKey as import('node:crypto').JsonWebKey,format:'jwk'})
 if(!verify('sha256',Buffer.from(message),{key,dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64url')))fail(403,'INVALID_PROOF')
}
export function verifyOriginal(d:Device,command:PreparedCommand){
 const {commandDigest,deviceProof,frozen,collection,capture,...original}=command
 if(capture){
   if(command.operation!=='payment.verify')return fail(409,'COMMAND_CHANGED')
   const {signature:proof,...facts}=capture
   signature(d,digest(canonical({commandDigest,...facts})),proof)
 }
 if(collection){
   if(command.operation!=='sale.create')return fail(409,'COMMAND_CHANGED')
   signature(d,digest(canonical({commandDigest,receivedAt:collection.receivedAt})),collection.signature)
 }
 if(frozen&&command.operation!=='kitchen.send'&&!((command.operation==='sale.create'||command.operation==='payment.verify')&&command.body.automatic))fail(409)
 const scope=original.scope
 if(d.id!==original.deviceId||d.id!==scope.deviceId||d.installationId!==original.installationId||
   d.tenantId!==scope.tenantId||d.branchId!==scope.branchId||d.posProfileId!==scope.posProfileId||d.activityId!==scope.activityId||
   digest(canonical(original))!==commandDigest)fail(409,'COMMAND_CHANGED')
 signature(d,commandDigest,deviceProof)
}
type EvidenceContext=Pick<Context,'db'|'userId'|'tenantId'>
type Row=typeof posOfflineActions.$inferSelect
// Replay and sealed intake authenticate the submitting key before reserve.
// The history trigger makes the accepted body immutable. Review uses its
// tenant-scoped provenance without consulting the register's current state.
export function archivedCommand(row:Row){
 const cmd=row.requestBody as PreparedCommand
 const {commandDigest,deviceProof,frozen,collection,capture,...original}=cmd
 const {scope}=cmd
 if(!deviceProof||cmd.actionId!==row.id||cmd.operation!==row.operation||cmd.clientOrderId!==row.clientOrderId||
    cmd.grantId!==row.grantId||scope.tenantId!==row.tenantId||scope.branchId!==row.branchId||
    scope.posProfileId!==row.posProfileId||scope.openingId!==row.posOpeningEntryId||scope.warehouseId!==row.warehouseId||
    scope.userId!==row.userId||scope.membershipId!==row.membershipId||commandDigest!==row.commandDigest||
    digest(canonical(original))!==commandDigest||capture&&cmd.operation!=='payment.verify'||collection&&cmd.operation!=='sale.create')return fail(409,'COMMAND_CHANGED')
 if(cmd.operation==='kitchen.send'||(cmd.operation==='sale.create'||cmd.operation==='payment.verify')&&cmd.body.automatic){
   if(!frozen)return fail(409,'HANDOFF_REQUIRED')
   frozenEvidence(cmd)
 }
 return cmd
}

export function outcome(row:Row,replayed=false){
 const result=row.result as {serviceRemoval?:OfflineRemovalEvidence,restaurantOrderUpdatedAt?:string,updatedAt?:string,orderNo?:string,
   serviceCharge?:{removalId?:string,percentage?:string,base?:string,amount?:string},total?:string,
   removal?:{removedAmount?:string,beforeTotal?:string,afterTotal?:string,policyRevision?:string|null,currency?:string}}|null
 const acceptedOrderNo=row.state==='confirmed'?acceptedPublicOrderNumber(result?.orderNo):undefined
 const evidence:OfflineRemovalEvidence|null=row.operation==='service.remove'&&row.state==='confirmed'&&result?.serviceCharge?{
   reasonCode:null,confirmed:true,removalId:result.serviceCharge.removalId,
   removedAmount:result.removal?.removedAmount,currency:result.removal?.currency,
   beforeTotal:result.removal?.beforeTotal,afterTotal:result.removal?.afterTotal,
   policyRevision:result.removal?.policyRevision??null,updatedAt:result.updatedAt,total:result.total,
 }:result?.serviceRemoval?structuredClone(result.serviceRemoval):null
 // Older results may still contain the operator's private note.
 if(evidence?.attempted)delete evidence.attempted.reason
 return {actionId:row.id,deviceSequence:String(row.deviceSequence),terminalMatchState:row.terminalMatchState??undefined,outcome:replayed&&row.state==='confirmed'?'replayed':row.state,
   restaurantOrderId:row.restaurantOrderId,saleId:row.saleId??undefined,updatedAt:result?.restaurantOrderUpdatedAt??result?.updatedAt,reason:row.reasonCode,
   ...(acceptedOrderNo?{orderNo:acceptedOrderNo}:{}),
   ...(evidence?{serviceRemoval:evidence}:{})}
}
export const actionWhere=(c:EvidenceContext,id:string)=>and(eq(posOfflineActions.tenantId,c.tenantId),eq(posOfflineActions.id,id))

export async function reserve(c:EvidenceContext,d:Device,command:PreparedCommand){
 const {scope,actionId,idempotencyKey,commandDigest,operation,clientOrderId,baseVersion,capturedAt,snapshotId,origin,grantId,dependsOn}=command
 if(operation==='kitchen.send'||(operation==='sale.create'||operation==='payment.verify')&&command.body.automatic)verifyFreeze(d,command)
 const deviceSequence=Number(command.deviceSequence)
 const {tenantId,db}=c
 const [existing]=await db.select().from(posOfflineActions).where(and(eq(posOfflineActions.tenantId,tenantId),
   or(eq(posOfflineActions.id,actionId),eq(posOfflineActions.idempotencyKey,idempotencyKey),
     and(eq(posOfflineActions.deviceId,d.id),eq(posOfflineActions.deviceSequence,deviceSequence))))).for('update')
 if(existing){
   if(canonical(command.capture??null)!==canonical((existing.requestBody as PreparedCommand).capture??null))return fail(409,'COMMAND_CHANGED')
   if(canonical(command.collection??null)!==canonical((existing.requestBody as PreparedCommand).collection??null))return fail(409,'COMMAND_CHANGED')
   if(existing.id!==actionId||existing.commandDigest!==commandDigest||existing.deviceId!==d.id||existing.userId!==scope.userId)return fail(409,'COMMAND_CHANGED')
   return {row:existing,replayed:true}
 }
 const terminal=operation==='payment.verify'?terminalBody.parse(command.body):null
 const cash=operation==='sale.create'?cashBody.parse(command.body):null
 if(cash?.allocationId){
   const {customerId,payments}=cash.request
   if(!cash.generationId||typeof customerId!=='string'||!Array.isArray(payments)||!singleTender(cash.request,'credit')||
     payments[0]?.amount!==cash.amount||command.collection||cash.status!=='received'||
     [cash.cashRetained,cash.cashTendered,cash.change].some(v=>compareMoneyExact(v,'0')!==0)||
     compareMoneyExact(cash.amount,'0')<=0)return fail(409,'CREDIT_MISMATCH')
   const [owner]=await db.select({customerId:allocations.customerId}).from(allocations).where(and(
     eq(allocations.tenantId,tenantId),eq(allocations.branchId,d.branchId),eq(allocations.deviceId,d.id),
     eq(allocations.id,cash.allocationId),eq(allocations.generationId,cash.generationId),eq(allocations.currency,cash.currency)))
   if(owner?.customerId!==customerId)return fail(409,'CREDIT_MISMATCH')
 }else if(cash&&(cash.generationId||!cashOnly(cash.request)))return fail(403,'CASH_ONLY')
 if(cash&&!cash.offlineReceiptNo.startsWith('OFF-'+d.receiptPrefix+'-'))return fail(409,'INVALID_RECEIPT')
 if(cash){
   if(compareMoneyExact(cash.cashRetained,cash.amount)>0)return fail(409,'CASH_MISMATCH')
   const receipt=Number(cash.offlineReceiptNo.split('-')[2])
   if(!Number.isSafeInteger(receipt)||receipt<1)return fail(409,'INVALID_RECEIPT')
   const [used]=await db.select({id:posOfflineActions.id}).from(posOfflineActions).where(and(
     eq(posOfflineActions.tenantId,tenantId),eq(posOfflineActions.offlineReceiptNo,cash.offlineReceiptNo)))
   if(used)return fail(409,'RECEIPT_CONFLICT')
   await db.update(devices).set({lastReceiptSequence:BigInt(receipt)}).where(and(deviceWhere(c,d.id),lt(devices.lastReceiptSequence,BigInt(receipt))))
 }
 const parsed=cash&&createSaleSchema.safeParse(cash.request)
 const [row]=await db.insert(posOfflineActions).values({id:actionId,tenantId,branchId:d.branchId,deviceId:d.id,grantId,userId:scope.userId,
   membershipId:scope.membershipId,posProfileId:d.posProfileId,posOpeningEntryId:scope.openingId,warehouseId:scope.warehouseId,clientOrderId,
   allocationId:cash?.allocationId,offlineReceiptNo:cash?.offlineReceiptNo,amount:terminal?.amount??cash?.amount,cashRetained:terminal?'0':cash?.cashRetained,currency:terminal?.currency??cash?.currency,
   terminalId:terminal?.terminalId,terminalBusinessDate:terminal?.businessDate,terminalMethod:terminal?.method,
   terminalReference:command.capture?.reference,terminalReferenceNormalized:command.capture?.reference.toUpperCase(),
   terminalMatchState:terminal?'awaiting_report':undefined,
   deviceSequence,idempotencyKey,operation,origin,commandDigest,requestHash:parsed?.success?saleFingerprint(parsed.data):hashRequest(operation,{clientOrderId},command.body),
   requestBody:command,dependsOn,snapshotId,baseVersion:baseVersion?new Date(baseVersion):null,capturedAt:new Date(capturedAt),state:'queued'}).returning()
 if(deviceSequence>d.lastReceivedSequence)await db.update(devices).set({lastReceivedSequence:BigInt(deviceSequence)}).where(and(deviceWhere(c,d.id),lt(devices.lastReceivedSequence,BigInt(deviceSequence))))
 await event(c,row,'received')
 if(command.capture)await event(c,row,'terminal_capture',{...command.capture,
   suspectedClockSkew:Date.parse(command.capture.capturedAt)>row.receivedAt.getTime()+300000})
 return {row,replayed:false}
}
export async function event(c:EvidenceContext,row:Row,eventType:string,details:object={},reviewId?:string){
 await c.db.insert(posOfflineActionEvents).values({tenantId:c.tenantId,branchId:row.branchId,actionId:row.id,eventType,actorUserId:c.userId,details,reviewId})
}
export async function hold(c:EvidenceContext,row:Row,reasonCode:string,state='conflict'){
 const [saved]=await c.db.update(posOfflineActions).set({state,reasonCode,updatedAt:new Date()}).where(actionWhere(c,row.id)).returning()
 if(state!=='blocked'){
   const chainDigest=['sale.create','payment.verify'].includes(row.operation)?(await chainFor(c,row)).hash:row.commandDigest
   const terminal=row.operation==='payment.verify'
   const previous=terminal?await retainedReport(c,row):null
   if(previous)previous.state=await storeTerminalMatch(c.db,previous.state,previous.report.id,previous.report.actorUserId!,fields=>
     c.db.update(posOfflineActions).set(fields).where(and(actionWhere(c,row.id),eq(posOfflineActions.branchId,row.branchId))))
   const flagged=previous?.state==='unmatched'||previous?.state==='inconsistent'
   const [review]=await c.db.insert(posOfflineReviews).values({tenantId:c.tenantId,branchId:row.branchId,actionId:row.id,
     originalAmount:row.amount,unresolvedAmount:row.amount,currency:row.currency,flaggedAt:flagged?new Date():null,category:terminal?'terminal':reasonCode==='SHIFT_CLOSED'?'late_sale':state==='quarantined'?'quarantine':/stock/i.test(reasonCode)?'stock':'conflict',reasonCode,state:'open',chainDigest}).returning()
   await event(c,row,state,{reasonCode},review.id)
   if(previous)await event(c,row,'terminal_match',{reportEventId:previous.report.id,state:previous.state},review.id)
   if(terminal||row.operation==='sale.create')await bindCashGuard(c.db,c.tenantId,row.branchId,row.clientOrderId)
   if(terminal){
     // Matching and parent binding can both change the initial registration.
     const [current]=await c.db.select().from(posOfflineActions).where(and(actionWhere(c,row.id),eq(posOfflineActions.branchId,row.branchId)))
     return current
   }
 }
 return saved
}
// Terminal unpaid decisions dispose only descendants, never unrelated bills or payments.
export async function resolveDependent(c:EvidenceContext,row:Row,parentId:string,decisionId?:string){
 if(row.operation==="payment.verify")return row
 if(row.operation==="sale.create"||row.operation==="order.complete")return hold(c,row,"PARENT_REJECTED")
 const details={parentId,decisionId,reason:'PARENT_REJECTED'}
 if(row.operation==='service.remove'){
   const [saved]=await c.db.update(posOfflineActions).set({state:'rejected',reasonCode:details.reason,
     result:{serviceRemoval:{reasonCode:details.reason,parentId}},updatedAt:new Date()}).where(actionWhere(c,row.id)).returning()
   await event(c,row,'parent_rejected',details)
   return saved
 }
 const [saved]=await c.db.update(posOfflineActions).set({state:'resolved',reasonCode:details.reason,
   result:details,updatedAt:new Date()}).where(actionWhere(c,row.id)).returning()
 await event(c,row,'parent_rejected',details)
 return saved
}

const SERVICE_TERMINAL_REJECTIONS=new Set([
 'SERVICE_CHARGE_REASON_REQUIRED','SERVICE_CHARGE_REASON_INVALID','SERVICE_CHARGE_OFFLINE_UNAVAILABLE',
 'SERVICE_CHARGE_INELIGIBLE','SERVICE_CHARGE_NOT_APPLIED','SERVICE_CHARGE_PAYMENT_STARTED',
 'PAYMENT_VERIFICATION_PENDING','SERVICE_CHARGE_BILL_CLOSED','SERVICE_CHARGE_SPLIT_ACTIVE',
 'SERVICE_CHARGE_ALREADY_REMOVED','SERVICE_CHARGE_BILL_CHANGED',
])
const SERVICE_AUTHORIZATION_DENIALS=new Set(['SERVICE_CHARGE_REMOVAL_FORBIDDEN','ORDER_TYPE_NOT_ALLOWED'])

type RemovalAuthority={role:string,types:readonly RestaurantOrderType[]}

// Fresh role, overrides, membership and module of the original register
// operator. Missing rows fail closed.
async function freshRemovalAuthority(c:Context,userId:string):Promise<RemovalAuthority|null>{
 const [actor]=await c.db.select({accountId:users.accountId}).from(users).where(and(
   eq(users.tenantId,c.tenantId),eq(users.id,userId))).limit(1)
 if(!actor)return null
 const decision=await requireFreshPermission(c.db,{userId,accountId:actor.accountId,permission:'removeServiceCharge'})
 if(decision.kind!=='granted')return null
 const ordering=await requireFreshPermission(c.db,{userId,accountId:actor.accountId,permission:'takeRestaurantOrders'})
 return {role:decision.role,types:allowedOrderTypesFor(decision.role,ordering.kind==='granted')}
}

function restrictedRemoval(reasonCode:string|null){
 return {reasonCode,serviceRemoval:{reasonCode,restricted:true}}
}

async function rejectRemoval(c:Context,row:Row,reasonCode:string){
 const result=restrictedRemoval(reasonCode)
 const [saved]=await c.db.update(posOfflineActions).set({state:'rejected',reasonCode,result,updatedAt:new Date()})
   .where(actionWhere(c,row.id)).returning()
 await event(c,saved,'rejected',result)
 return {row:saved,replayed:false}
}

// Recheck stored results against the current order, including conflicts and
// rejections. A register refresh may span a whole page of unrelated orders.
export async function scopedActions(c:Context,rows:Row[],authority?:RemovalAuthority|null):Promise<Row[]>{
 const removals=rows.filter(r=>r.operation==='service.remove'&&r.result)
 if(!removals.length)return rows
 const access=authority===undefined?await freshRemovalAuthority(c,c.userId):authority
 const ids=removals.flatMap(r=>r.restaurantOrderId?[r.restaurantOrderId]:[])
 const orders=access?.types.length&&ids.length?await c.db.select({
   id:serviceOrders.id,branchId:serviceOrders.branchId,clientOrderId:serviceOrders.clientOrderId,
 }).from(serviceOrders).where(and(eq(serviceOrders.tenantId,c.tenantId),inArray(serviceOrders.id,ids),
   inArray(serviceOrders.orderType,[...access.types]))):[]
 return rows.map(row=>{
   if(row.operation!=='service.remove'||!row.result)return row
   if(row.userId===c.userId&&orders.some(o=>o.id===row.restaurantOrderId&&o.branchId===row.branchId&&
      (o.clientOrderId??o.id)===row.clientOrderId))return row
   return {...row,restaurantOrderId:null,result:restrictedRemoval(row.reasonCode)}
 })
}

// Scoped outcome evidence for a refused offline removal. Restricted resources
// never disclose financial state; accessible bills carry the authoritative
// current service and payable for the cashier comparison.
async function serviceConflictEvidence(c:Context,row:Row,command:PreparedCommand,reasonCode:string,
  types:readonly RestaurantOrderType[],orderId:string|undefined){
 const parsed=parseOfflineServiceRemoveBody(command.body)
 const attempted=parsed.ok?{removedAmount:parsed.value.removedAmount,currency:parsed.value.currency,
   serviceBase:parsed.value.serviceBase,serviceRateBps:parsed.value.serviceRateBps,policyRevision:parsed.value.policyRevision,
   beforeTotal:parsed.value.beforeTotal,afterTotal:parsed.value.afterTotal}:undefined
 if(!orderId)return restrictedRemoval(reasonCode)
 const [order]=await c.db.select().from(serviceOrders).where(and(
   eq(serviceOrders.tenantId,c.tenantId),eq(serviceOrders.id,orderId))).limit(1)
 if(!order||order.branchId!==row.branchId||(order.clientOrderId??order.id)!==command.clientOrderId||
    !types.some(type=>type===order.orderType))
   return {reasonCode,serviceRemoval:{reasonCode,restricted:true}}
 try{
   const priced=await priceBill(c.db,order)
   const policyRevision=priced.service.policyRevision
   return {reasonCode,serviceRemoval:{reasonCode,...(attempted?{attempted}:{}),
     current:{serviceAmount:priced.service.amount,serviceBase:priced.service.base,
       serviceRateBps:priced.service.rateBps,percentage:priced.service.percentage,
       policyRevision:policyRevision===null?null:String(policyRevision),
       removed:priced.service.removed,removalId:priced.service.removalId,
       total:priced.header.total,currency:priced.currency,updatedAt:order.updatedAt.toISOString(),
       orderType:order.orderType,status:order.status,splitMode:order.splitMode,
       protectedPayment:reasonCode==='PAYMENT_VERIFICATION_PENDING'||!!order.pendingOfflineActionId},
     updatedAt:order.updatedAt.toISOString()}}
 }catch{
   return {reasonCode,serviceRemoval:{reasonCode,...(attempted?{attempted}:{})}}
 }
}

// Shared locked removal transition of an offline command. Replay and late
// reconciliation both call it with the original actor and register evidence.
export async function offlineRemoval(c:Context,command:PreparedCommand,actionId:string,deviceId:string,
  restaurantOrderId:string|undefined,version:string|undefined,
  context:{authority:RemovalAuthority|null}|{lateLocks:LateRemovalLocks}){
 const parsed=parseOfflineServiceRemoveBody(command.body)
 if(!parsed.ok)throw new AbortWrite(NextResponse.json({error:parsed.error,...(parsed.code?{code:parsed.code}:{})},{status:parsed.status}))
 const current='authority' in context?context.authority:await freshRemovalAuthority(c,command.scope.userId)
 if(!current)return fail(403,'SERVICE_CHARGE_REMOVAL_FORBIDDEN')
 if(!restaurantOrderId||!version)throw new AbortWrite(NextResponse.json({error:'Missing predecessor',code:'DEPENDENCY'},{status:409}))
 const body=parsed.value
 return removeServiceCharge(c.db,{tenantId:c.tenantId,actorId:command.scope.userId,orderId:restaurantOrderId,
   scope:scopeOf(c.session),expectedUpdatedAt:version,reason:body.reason,mode:'offline',
   origin:{actionId,deviceId,capturedAt:command.capturedAt},
   expected:{removedAmount:body.removedAmount,currency:body.currency,serviceBase:body.serviceBase,
     serviceRateBps:body.serviceRateBps,policyRevision:body.policyRevision,beforeTotal:body.beforeTotal,
     afterTotal:body.afterTotal},
   billEvidenceDigest:body.billEvidenceDigest,
   expectedBranchId:command.scope.branchId,expectedClientOrderId:command.clientOrderId,
   assertOrderAccess:(orderType)=>{
     if(!current.types.some(type=>type===orderType))throw new AbortWrite(NextResponse.json(
       {error:'Order type not allowed',code:ORDER_TYPE_NOT_ALLOWED},{status:403}))
   }},'lateLocks' in context?context.lateLocks:undefined)
}

async function serviceRemovalWrite(c:Context,command:PreparedCommand,row:Row,d:Device,
  restaurantOrderId:string|undefined,version:string|undefined,authority:RemovalAuthority|null){
 const removed=await offlineRemoval(c,command,row.id,d.id,restaurantOrderId,version,{authority})
 if(restaurantOrderId)deferIfCollecting(()=>logAndBroadcast(c.tenantId,'restaurant-order','updated',restaurantOrderId,{branchIds:[d.branchId]}))
 return NextResponse.json({...removed.result,removal:{removedAmount:removed.removedAmount,beforeTotal:removed.beforeTotal,
   afterTotal:removed.afterTotal,policyRevision:removed.policyRevision,currency:removed.currency}})
}

export async function replay(c:Context,command:PreparedCommand,releaseExpired=false,source:'direct'|'sync'='direct'){
 const {db,tenantId,userId}=c
 orderingAccess(c)
 await lockCashIdentity(db,tenantId,command.clientOrderId)
 const d=await locked(c,command.deviceId)
 requireBranchAccess(scopeOf(c.session),d.branchId)
 verifyOriginal(d,command)
 await profile(c,d.branchId,d.posProfileId,true)
 if(d.storageGap||userId!==command.scope.userId||command.scope.membershipId!==c.membershipId) return fail()
 const [grant]=await db.select().from(grants).where(and(eq(grants.tenantId,tenantId),eq(grants.id,command.grantId),
   eq(grants.branchId,d.branchId),eq(grants.userId,userId),eq(grants.deviceId,d.id),eq(grants.grantVersion,d.grantVersion),isNull(grants.revokedAt)))
 if(!grant||grant.membershipId!==c.membershipId||!(grant.permissions as string[]).includes(command.operation))return fail()
 // The money of the register is the money of the sale: the sale and the
 // settlement of an order ask the permission to create a sale on top of the
 // permission to take the orders.
 if(MONEY_OPERATIONS.has(command.operation))sellingAccess(c)
 // Removal authority is read fresh, before any outcome of an existing command
 // is disclosed or a new removal is reserved.
 let removalAuthority:RemovalAuthority|null=null
 if(command.operation==='service.remove'){
   removalAuthority=await freshRemovalAuthority(c,command.scope.userId)
   if(!removalAuthority&&source!=='sync')return fail(403,'SERVICE_CHARGE_REMOVAL_FORBIDDEN')
 }
 if(command.operation==='payment.verify')await lockTerminal(c,terminalBody.parse(command.body).terminalId)
 const reserved=await reserve(c,d,command)
 if(command.frozen&&reserved.replayed&&canonical((reserved.row.requestBody as PreparedCommand).frozen??null)!==canonical(command.frozen))return fail(409,'COMMAND_CHANGED')
 const {row}=reserved
 if(releaseExpired&&(!reserved.replayed||row.state!=='quarantined'||row.reasonCode!=='EXPIRED'))return fail(409)
 if(!releaseExpired&&reserved.replayed){
   await event(c,row,row.state==='confirmed'?'recovered':'retry',{state:row.state})
   if(row.state!=='blocked'){
     if(row.operation!=='service.remove')return reserved
     const [visible]=await scopedActions(c,[row],removalAuthority)
     if(source!=='sync'&&row.result&&!visible.restaurantOrderId)return fail(403,'SERVICE_CHARGE_REMOVAL_FORBIDDEN')
     return {row:visible,replayed:true}
   }
 }
 if(!releaseExpired&&grant.expiresAt.getTime()<=Date.now())return {row:await hold(c,row,'EXPIRED','quarantined'),replayed:false}
 if(row.operation==='service.remove'&&!removalAuthority)
   return rejectRemoval(c,row,'SERVICE_CHARGE_REMOVAL_FORBIDDEN')
 if(command.operation==='payment.verify')return {row:await hold(c,row,'PAYMENT_VERIFICATION_PENDING',command.capture?'conflict':'prepared_uncertain'),replayed:false}
 if(command.operation==='sale.create'&&command.body.status==='prepared_uncertain'&&!command.collection)
   return {row:await hold(c,row,'PAYMENT_VERIFICATION_PENDING','prepared_uncertain'),replayed:false}
 if(command.operation==='sale.create'&&!releaseExpired){
   const [opening]=await db.select({status:posOpeningEntries.status}).from(posOpeningEntries).where(and(
     eq(posOpeningEntries.tenantId,tenantId),eq(posOpeningEntries.branchId,row.branchId),eq(posOpeningEntries.userId,row.userId),
     eq(posOpeningEntries.id,row.posOpeningEntryId))).for('no key update')
   if(opening?.status==='closed')return {row:await hold(c,row,'SHIFT_CLOSED'),replayed:false}
 }
 const ids=command.dependsOn
 const previous=ids.length?await db.select().from(posOfflineActions).where(and(eq(posOfflineActions.tenantId,tenantId),eq(posOfflineActions.deviceId,d.id),
   eq(posOfflineActions.userId,userId),eq(posOfflineActions.clientOrderId,command.clientOrderId),inArray(posOfflineActions.id,ids))):[]
 const tail=previous.find(p=>p.id===ids.at(-1))
 let fallback:Row|undefined
 if(command.operation==='kitchen.handoff'&&typeof command.body.batchId==='string'&&tail?.state==='resolved'&&!tail.saleId&&tail.restaurantOrderId&&
    tail.deviceSequence<row.deviceSequence){
   const result=tail.result as {outcome?:string;decision?:string}|null
   if((tail.operation==='payment.verify'&&result?.outcome==='declined')||
      (tail.operation==='sale.create'&&result?.decision==='no_cash')){
     const orderHistory=and(eq(posOfflineActions.tenantId,tenantId),eq(posOfflineActions.branchId,d.branchId),
       eq(posOfflineActions.deviceId,d.id),eq(posOfflineActions.userId,userId),
       eq(posOfflineActions.clientOrderId,row.clientOrderId),eq(posOfflineActions.restaurantOrderId,tail.restaurantOrderId),
       eq(posOfflineActions.state,'confirmed'),lt(posOfflineActions.deviceSequence,tail.deviceSequence))
     const [send]=await db.select({id:posOfflineActions.id}).from(posOfflineActions).where(and(orderHistory,
       eq(posOfflineActions.operation,'kitchen.send'),eq(posOfflineActions.kitchenOrderId,command.body.batchId))).limit(1)
     if(send){
       [fallback]=await db.select().from(posOfflineActions).where(orderHistory)
         .orderBy(desc(posOfflineActions.deviceSequence)).limit(1)
     }
   }
 }
 const terminal=previous.find(p=>(p.state==='resolved'||p.state==='rejected')&&p.deviceSequence<row.deviceSequence&&!(fallback&&p.id===tail?.id))
 if(terminal)return {row:await resolveDependent(c,row,terminal.id,(terminal.result as {decisionId?:string})?.decisionId),replayed:false}
 if(previous.length!==ids.length||previous.some(p=>(p.state!=='confirmed'&&!(fallback&&p.id===tail?.id))||p.deviceSequence>=row.deviceSequence))
   return {row:await hold(c,row,'DEPENDENCY','blocked'),replayed:false}
 const parent=fallback??tail
 const version=(parent?.result as {restaurantOrderUpdatedAt?:string})?.restaurantOrderUpdatedAt??(parent?.result as {updatedAt?:string})?.updatedAt??command.baseVersion
 const restaurantOrderId=parent?.restaurantOrderId??command.restaurantOrderId
 if(command.operation==='service.remove'&&(!restaurantOrderId||!version))
   return {row:await hold(c,row,'DEPENDENCY','blocked'),replayed:false}
 const scope=scopeOf(c.session)
 await db.execute(sql`SAVEPOINT offline_write`)
 try{
   const {value,effects}=await withDeferredEffects(async()=>{
     const res=await runIdempotentWrite(db,{tenantId,scope:'offline.'+row.operation,key:row.idempotencyKey,userId,
       membershipId:c.membershipId,membershipActive:true,routeResources:{clientOrderId:row.clientOrderId},requestHash:row.requestHash!},
       async()=>{
         if(command.operation==='sale.create'||command.operation==='order.complete')return settlement(c,command,restaurantOrderId,version,parent)
         if(command.body.orderType==='delivery'&&['order.create','order.update','kitchen.send'].includes(command.operation))
           refuse('DELIVERY_REQUIRES_ONLINE',409)
         const proof=await historical(c,command)
         for(const change of proof.changes)await event(c,row,'price',change)
         if(command.operation==='service.remove')return serviceRemovalWrite(c,command,row,d,restaurantOrderId,version,removalAuthority)
         if(command.operation==='kitchen.send'||command.operation==='kitchen.handoff'){
           const result=await kitchenWrite(c,command,row,restaurantOrderId,version,undefined,proof.kitchenRouting)
           const stations='stations' in result?result.stations:undefined
           const action=command.operation==='kitchen.send'&&(Array.isArray(stations)
             ?stations.some((station:{dispatched?:boolean})=>station.dispatched)
             :command.frozen?.disposition==='not_handed')?'created':'updated'
           deferIfCollecting(()=>logAndBroadcast(tenantId,'kitchen-order',action,result.batchId,
             {branchIds:[d.branchId]},{restaurantOrderId:result.id}))
           return NextResponse.json(result)
         }
         const result=await writeOrder(c,{...command.scope,clientOrderId:command.clientOrderId,operation:command.operation,
           body:command.body,baseVersion:version,restaurantOrderId},proof.links,proof.service)
         broadcastChange(tenantId,'restaurant-order',command.operation==='order.create'?'created':'updated',result.id,undefined,{branchIds:[d.branchId]})
         return NextResponse.json(result)
       },{scope,operationBranch:()=>d.branchId})
     if(!res.ok)throw new AbortWrite(res)
     const result=await res.json()
     const [saved]=await db.update(posOfflineActions).set({state:'confirmed',confirmedAt:new Date(),updatedAt:new Date(),
       result,saleId:row.operation==='sale.create'?result.id:row.operation==='order.complete'?parent?.saleId:null,
       restaurantOrderId:row.operation==='sale.create'||row.operation==='service.remove'?restaurantOrderId:result.id,kitchenOrderId:result.batchId??command.frozen?.batchId??null,reasonCode:null}).where(actionWhere(c,row.id)).returning()
     if(row.operation==='sale.create'&&command.frozen)
       await recordFrozenHandoffEvents({db,tenantId,userId:row.userId},saved,command.frozen)
     await event(c,saved,'confirmed',{restaurantOrderId:saved.restaurantOrderId})
     return saved
   })
   await db.execute(sql`RELEASE SAVEPOINT offline_write`)
   deferIfCollecting(()=>flushEffects(effects))
   return {row:value,replayed:false}
 }catch(error){
   await db.execute(sql`ROLLBACK TO SAVEPOINT offline_write`)
   await db.execute(sql`RELEASE SAVEPOINT offline_write`)
   // A database failure must abort the outer transaction, even if a writer
   // attached it to an HTTP error. A retry must see the original command.
   const cause=(error as {cause?:{code?:string}}).cause
   const code=cause?.code
   if(error instanceof AbortWrite && cause && code && /^[0-9A-Z]{5}$/.test(code))throw cause
   if(!(error instanceof AbortWrite)&&!['23505','23503','23514'].includes(code??''))throw error
   if(releaseExpired)return fail(409)
   let stableCode:string|null=null
   let reason='ORDER_CONFLICT'
   if(error instanceof AbortWrite){
     const payload: {error?:unknown,code?:unknown}=await error.response.clone().json().catch(()=>({}))
     if(typeof payload.code==='string')stableCode=payload.code
     if(typeof payload.error==='string')reason=payload.error
     else if(stableCode)reason=stableCode
   }
   if(row.operation==='service.remove'){
     // Direct denials abort without persisting a command. Sync must settle
     // the dependency without disclosing the bill or posting a payment.
     if(stableCode&&SERVICE_AUTHORIZATION_DENIALS.has(stableCode)){
       if(source!=='sync')throw error
       return rejectRemoval(c,row,stableCode)
     }
     if(stableCode==='DEPENDENCY')return {row:await hold(c,row,'DEPENDENCY','blocked'),replayed:false}
     if(stableCode&&SERVICE_TERMINAL_REJECTIONS.has(stableCode)){
       const evidence=await serviceConflictEvidence(c,row,command,stableCode,removalAuthority?.types??[],restaurantOrderId)
       const [saved]=await db.update(posOfflineActions).set({state:'rejected',reasonCode:stableCode,result:evidence,
         updatedAt:new Date(),restaurantOrderId:'restricted' in evidence.serviceRemoval?null:restaurantOrderId})
         .where(actionWhere(c,row.id)).returning()
       if(!saved)return {row:await hold(c,row,stableCode),replayed:false}
       await event(c,saved,'rejected',{reasonCode:stableCode,serviceRemoval:evidence.serviceRemoval})
       return {row:saved,replayed:false}
     }
     if(stableCode==='SERVICE_CHARGE_MISMATCH'){
       const held=await hold(c,row,stableCode)
       const evidence=await serviceConflictEvidence(c,row,command,stableCode,removalAuthority?.types??[],restaurantOrderId)
       const [saved]=await db.update(posOfflineActions).set({result:evidence,updatedAt:new Date(),
         restaurantOrderId:'restricted' in evidence.serviceRemoval?null:restaurantOrderId})
         .where(actionWhere(c,row.id)).returning()
       return {row:saved??held,replayed:false}
     }
   }
   const keepLegacyReason=row.operation!=='service.remove'&&(
     (stableCode==='SHIFT_NOT_OPEN'&&reason==='Shift closed')||
     (stableCode==='INSUFFICIENT_STOCK'&&/^Insufficient stock/i.test(reason))
   )
   const heldReason=keepLegacyReason?reason:(stableCode??reason)
   return {row:await hold(c,row,String(heldReason).slice(0,80)),replayed:false}
 }
}

export async function direct(request:Request,operation:string,id?:string,lineId?:string){
 return authenticated(request,requireBranchAccess,async c=>{
   // The permission of the money comes BEFORE the shape of the body: a person
   // who may not sell never learns what a sale body must look like. The
   // answer is the refusal of the register, not the details of a schema.
   let requested: unknown
   try{
     const peeked=await request.clone().json() as {prepared?:{operation?:unknown}}
     requested=peeked?.prepared?.operation
   }catch{requested=undefined}
   if(typeof requested==='string'&&MONEY_OPERATIONS.has(requested))sellingAccess(c)
   const parsed=await validateBody(request,directBody,{keepNulls:true,preserveBlankFields:['reason']})
   if(!parsed.success)return parsed.response
   const action=parsed.data.prepared
   if((action.operation!==operation&&!(operation==='order.update'&&action.operation==='order.complete'))||request.headers.get('Idempotency-Key')!==action.idempotencyKey||
      (id&&id!==action.restaurantOrderId)||(lineId&&lineId!==action.body.id))return fail(409)
   const {row}=await replay(c,action)
   return row.state==='confirmed'?NextResponse.json(row.result):NextResponse.json(outcome(row),{status:409})
 })
}

export async function isPrepared(request:Request){
 if(request.headers.has('X-Pos-Prepared'))return true
 const parsed=await validateBody(request.clone(),z.unknown(),{keepNulls:true})
 const body=parsed.success?parsed.data:null
 return !!body&&typeof body==='object'&&['prepared','deviceProof','actionId','grantId','clientOrderId','deviceSequence','commandDigest','deviceId','installationId','snapshotId','formatVersion'].some(k=>Object.hasOwn(body,k))
}

export function verifyFreeze(device:Device,command:PreparedCommand){
 const proof=frozenEvidence(command)
 signature(device,proof.evidenceDigest,proof.deviceSignature)
}
function frozenEvidence(command:PreparedCommand){
 const parsed=preparedBody.parse(command.operation==='sale.create'||command.operation==='payment.verify'?{operation:'kitchen.send',body:command.body.automatic}:command)
 const proof=command.frozen
 if(parsed.operation!=='kitchen.send'||!proof)return fail(409,'HANDOFF_REQUIRED')
 const body=parsed.body
 if(body.routingVersion===1||proof.routingVersion===1){
  const bodyPortions=body.portions,frozenPortions=proof.portions
  if(body.routingVersion!==1||proof.routingVersion!==1||body.routingRevision!==proof.routingRevision||
     proof.batchId!==body.batchId||body.clientOrderId!==command.clientOrderId||
     !Array.isArray(bodyPortions)||!Array.isArray(frozenPortions))return fail(409,'HANDOFF_CHANGED')
  const batchLike:StationBatchLike={...body,tableName:body.tableName as string|undefined,serverName:body.serverName as string|undefined}
  if(!validateStationPartition(batchLike).ok||canonical(body.history)!==canonical(proof.history))return fail(409,'HANDOFF_CHANGED')
  const sortedBodyPortions=[...bodyPortions].sort((a,b)=>(a.stationId<b.stationId?-1:a.stationId>b.stationId?1:0))
  if(frozenPortions.length!==sortedBodyPortions.length)return fail(409,'HANDOFF_CHANGED')
  for(let i=0;i<sortedBodyPortions.length;i++){
   const bp=sortedBodyPortions[i],fp=frozenPortions[i]
   if(fp.stationId!==bp.stationId||fp.stationName!==bp.stationName||fp.stationNameAr!==bp.stationNameAr||
      fp.isGeneral!==bp.isGeneral||fp.routingSourceVersion!==1||fp.routingRevision!==body.routingRevision||
      canonical(fp.itemIds)!==canonical(bp.items.map(item=>item.restaurantOrderItemId))||
      !validateReceiptHistory(fp.history,body.submittedAt))return fail(409,'HANDOFF_CHANGED')
   const lastEntry=fp.history.at(-1)!
   if(fp.frozenRevision!==lastEntry.revision||fp.disposition!==lastEntry.disposition||
      digest(canonical(fp.history))!==fp.historyDigest)return fail(409,'HANDOFF_CHANGED')
  }
  if(proof.frozenRevision!==Math.max(...frozenPortions.map(portion=>portion.frozenRevision))||
     proof.disposition!==deriveBatchAggregateDisposition(frozenPortions)||
     proof.historyDigest!==digest(canonical(frozenPortions.map(portion=>({stationId:portion.stationId,historyDigest:portion.historyDigest,print:portion.print}))))||
     proof.evidenceDigest!==digest(canonical({original:immutableBatchEnvelope(batchLike),historyDigest:proof.historyDigest})))
    return fail(409,'HANDOFF_CHANGED')
  return proof
 }
 const {history,...original}=body
 const last=proof.history.at(-1)!
 if(history.length!==1||history[0].disposition!=='unspecified'||history[0].reportedAt!==original.submittedAt||
    canonical(history[0])!==canonical(proof.history[0])||proof.batchId!==original.batchId||original.clientOrderId!==command.clientOrderId||
    proof.history.some((entry,i)=>entry.revision!==i+1||(i>0&&entry.disposition==='unspecified'))||
    proof.frozenRevision!==last.revision||proof.disposition!==last.disposition||
    digest(canonical(proof.history))!==proof.historyDigest||
    digest(canonical({original,historyDigest:proof.historyDigest}))!==proof.evidenceDigest)return fail(409,'HANDOFF_CHANGED')
 return proof
}
export async function recordFrozenHandoffEvents(c:EvidenceContext,row:Row,frozen:NonNullable<PreparedCommand['frozen']>,
 reviewId?:string,portionByStation?:ReadonlyMap<string,string>,reviewReasonsByStation?:ReadonlyMap<string,string>){
 if(frozen.routingVersion===1&&frozen.portions){
  let portions=portionByStation
  let reviewReasons=reviewReasonsByStation
  if(!portions||!reviewReasons){
   const rows=await c.db.select({id:kitchenStationPortions.id,stationId:kitchenStationPortions.stationId,
     deliveryRequired:kitchenStationPortions.deliveryRequired,isActive:kitchenStations.isActive}).from(kitchenStationPortions)
     .innerJoin(kitchenStations,and(eq(kitchenStations.id,kitchenStationPortions.stationId),
       eq(kitchenStations.tenantId,c.tenantId),eq(kitchenStations.branchId,row.branchId)))
     .where(and(eq(kitchenStationPortions.tenantId,c.tenantId),eq(kitchenStationPortions.branchId,row.branchId),
       eq(kitchenStationPortions.kitchenOrderId,frozen.batchId)))
   portions??=new Map(rows.map(portion=>[portion.stationId.toLowerCase(),portion.id]))
   reviewReasons??=new Map(rows.filter(portion=>portion.deliveryRequired&&!portion.isActive)
     .map(portion=>[portion.stationId.toLowerCase(),'KITCHEN_ROUTING_REVIEW_REQUIRED']))
  }
  for(const portion of frozen.portions){
   const portionId=portions.get(portion.stationId.toLowerCase())
   const reasonCode=reviewReasons.get(portion.stationId.toLowerCase())
   for(let i=0;i<portion.history.length;i++){
    const entry=portion.history[i]
    await event(c,row,'handoff',{batchId:frozen.batchId,stationId:portion.stationId,
      ...(portionId?{portionId}:{}),routingVersion:1,...entry,
      ...(i===portion.history.length-1&&reasonCode?{reasonCode}:{})},reviewId)
   }
  }
  return
 }
 for(const entry of frozen.history)await event(c,row,'handoff',{batchId:frozen.batchId,...entry},reviewId)
}
export async function kitchenWrite(c:Context,command:PreparedCommand,row:Row,id?:string|null,version?:string,reviewed?:{historicalCashier:string},routingProof?:OfflineKitchenRoutingSnapshot){
 const {db,tenantId}=c
 const userId=reviewed?.historicalCashier??c.userId
 const {branchId,openingId,posProfileId,warehouseId}=command.scope
 const parsed=preparedBody.parse(command)
 if(!id||!version)return fail(409)
 if(!reviewed){
 const shift=await resolveOfflineShift(db,tenantId,userId,openingId)
 if(shift.kind!=='shift'||shift.branchId!==branchId||shift.posProfileId!==posProfileId||shift.warehouseId!==warehouseId)refuse('Register mismatch',409)
 }
 await lockBranchTableBills(db,tenantId,branchId)
 await lockKitchenRouting(db,tenantId,scopeOf(c.session),[branchId],'shared')
 const order=await lockBill(db,tenantId,scopeOf(c.session),id,version)
 if(order.branchId!==branchId||(order.clientOrderId??order.id)!==command.clientOrderId)refuse('Order conflict',409)
 // The type of the STORED order is the one that counts: the kitchen of the
 // waiter never carries an order of a type his role does not take.
 if(!canActOnStoredOrderType(c.session,order.orderType))refuse('Order type not allowed',403,ORDER_TYPE_NOT_ALLOWED)
 if(parsed.operation==='kitchen.send'&&order.orderType==='delivery')refuse('DELIVERY_REQUIRES_ONLINE',409)
 if(parsed.operation==='kitchen.handoff'){
   const change=parsed.body
   const where=and(eq(kitchenOrders.tenantId,tenantId),eq(kitchenOrders.restaurantOrderId,id),eq(kitchenOrders.id,change.batchId))
   const [batch]=await db.select().from(kitchenOrders).where(where).for('update')
   if(batch?.routingVersion===1){
     if(change.routingVersion!==1||typeof change.stationId!=='string')
       refuse('Station context required',409,'KITCHEN_STATION_MISMATCH')
     const portions=await db.select().from(kitchenStationPortions).where(and(
       eq(kitchenStationPortions.tenantId,tenantId),eq(kitchenStationPortions.branchId,branchId),
       eq(kitchenStationPortions.restaurantOrderId,id),eq(kitchenStationPortions.kitchenOrderId,batch.id)))
       .orderBy(asc(kitchenStationPortions.id)).for('update')
     const portion=portions.find(candidate=>candidate.stationId.toLowerCase()===change.stationId!.toLowerCase())
     if(!portion||!portion.handoffRevision||portion.handoffBy!==userId||change.disposition==='unspecified')
       refuse('Invalid disposition',409)
     if(change.revision<=portion.handoffRevision){
       const [source]=await db.select().from(posOfflineActions).where(and(eq(posOfflineActions.tenantId,tenantId),
         eq(posOfflineActions.branchId,branchId),eq(posOfflineActions.deviceId,row.deviceId),
         eq(posOfflineActions.kitchenOrderId,change.batchId),inArray(posOfflineActions.operation,['kitchen.send','sale.create','payment.verify'])))
         .orderBy(sql`case ${posOfflineActions.operation} when 'kitchen.send' then 0 when 'sale.create' then 1 else 2 end`, asc(posOfflineActions.receivedAt), asc(posOfflineActions.id)).limit(1)
       const frozen=(source?.requestBody as PreparedCommand|undefined)?.frozen
       const frozenPortion=frozen&&frozen.routingVersion===1&&frozen.batchId===change.batchId
         ?frozen.portions?.find(candidate=>candidate.stationId.toLowerCase()===portion.stationId.toLowerCase())
         :undefined
       if(!source||!frozenPortion)refuse('Revision changed',409)
       const entry=frozenPortion.history[change.revision-1]
       if(entry){
         if(canonical({...entry,batchId:change.batchId,stationId:portion.stationId,routingVersion:1})!==
            canonical({...change,stationId:portion.stationId}))refuse('Revision changed',409)
       }else{
         const logs=await db.select({details:posOfflineActionEvents.details}).from(posOfflineActionEvents).where(and(
           eq(posOfflineActionEvents.tenantId,tenantId),eq(posOfflineActionEvents.branchId,branchId),
           eq(posOfflineActionEvents.eventType,'handoff'),
           sql`${posOfflineActionEvents.details}->>'batchId' = ${change.batchId}`,
           sql`lower(${posOfflineActionEvents.details}->>'stationId') = ${portion.stationId.toLowerCase()}`))
         const recorded=logs.some(log=>{
           const details=log.details as {batchId?:unknown,stationId?:unknown,revision?:unknown,disposition?:unknown,reportedAt?:unknown}|null
           return !!details&&details.batchId===change.batchId&&
             typeof details.stationId==='string'&&details.stationId.toLowerCase()===portion.stationId.toLowerCase()&&
             details.revision===change.revision&&details.disposition===change.disposition&&
             details.reportedAt===change.reportedAt
         })
         if(!recorded)refuse('Revision changed',409)
       }
       return {id,batchId:batch.id,stationId:portion.stationId,portionId:portion.id,orderNo:order.orderNo,
         updatedAt:order.updatedAt,revision:change.revision,disposition:portion.handoffState,
         dispatched:portion.dispatchedAt!==null,deliveryRequired:portion.deliveryRequired}
     }
     if(change.revision!==portion.handoffRevision+1||portion.handoffState===null||
        portion.handoffState==='resolved'||portion.handoffState==='handed'||portion.dispatchedAt!==null||
        !canTransitionReceipt(portion.handoffState as 'unspecified'|'handed'|'not_handed'|'uncertain',change.disposition))
       refuse('Manager verification required',409)
     const [stationRow]=await db.select({isActive:kitchenStations.isActive}).from(kitchenStations).where(and(
       eq(kitchenStations.tenantId,tenantId),eq(kitchenStations.branchId,branchId),
       eq(kitchenStations.id,portion.stationId)))
     const stationActive=!!stationRow?.isActive
     const shouldDispatch=change.disposition==='not_handed'&&stationActive
     const deliveryRequired=change.disposition==='uncertain'||(change.disposition==='not_handed'&&!shouldDispatch)
     const reviewRequired=!stationActive&&(change.disposition==='not_handed'||change.disposition==='uncertain')
     const now=new Date()
     await ensureLegacyOrderReadiness(db,tenantId,branchId,order.id)
     const [saved]=await db.update(kitchenStationPortions).set({
       handoffState:change.disposition,handoffRevision:change.revision,handoffDigest:command.commandDigest,
       handoffAt:new Date(change.reportedAt),deliveryRequired,
       ...(shouldDispatch?{dispatchedAt:now,dispatchSource:'recovery'}:{}),updatedAt:now,
     }).where(and(eq(kitchenStationPortions.tenantId,tenantId),eq(kitchenStationPortions.branchId,branchId),
       eq(kitchenStationPortions.restaurantOrderId,id),eq(kitchenStationPortions.kitchenOrderId,batch.id),
       eq(kitchenStationPortions.id,portion.id),eq(kitchenStationPortions.handoffRevision,portion.handoffRevision),
       isNull(kitchenStationPortions.dispatchedAt))).returning()
     if(!saved)refuse('Delivery changed',409)
     await syncOrderReadiness(db,tenantId,branchId,order.id)
     await event(c,row,'handoff',{...change,stationId:portion.stationId,portionId:portion.id,routingVersion:1,
       ...(reviewRequired?{reasonCode:'KITCHEN_ROUTING_REVIEW_REQUIRED'}:{})})
     return {id,batchId:batch.id,stationId:portion.stationId,portionId:portion.id,orderNo:order.orderNo,
       updatedAt:order.updatedAt,revision:change.revision,disposition:change.disposition,
       dispatched:shouldDispatch,deliveryRequired,stationActive,
       ...(reviewRequired?{reviewRequired:true,reasonCode:'KITCHEN_ROUTING_REVIEW_REQUIRED'}:{})}
   }
   if(change.routingVersion===1||change.stationId!==undefined)refuse('Kitchen station mismatch',409,'KITCHEN_STATION_MISMATCH')
   if(!batch?.offlineHandoffRevision||batch.offlineHandoffBy!==userId||change.disposition==='unspecified')refuse('Invalid disposition',409)
   if(change.revision<=batch.offlineHandoffRevision){
     const [source]=await db.select().from(posOfflineActions).where(and(eq(posOfflineActions.tenantId,tenantId),
       eq(posOfflineActions.branchId,branchId),eq(posOfflineActions.deviceId,row.deviceId),
       eq(posOfflineActions.kitchenOrderId,change.batchId),inArray(posOfflineActions.operation,['kitchen.send','sale.create','payment.verify'])))
       .orderBy(sql`case ${posOfflineActions.operation} when 'kitchen.send' then 0 when 'sale.create' then 1 else 2 end`, asc(posOfflineActions.receivedAt), asc(posOfflineActions.id)).limit(1)
     const entry=(source?.requestBody as PreparedCommand)?.frozen?.history[change.revision-1]
     if(!entry||canonical({...entry,batchId:change.batchId})!==canonical(change))refuse('Revision changed',409)
   }else{
     if(change.revision!==batch.offlineHandoffRevision+1||batch.offlineHandoff==='resolved'||batch.offlineHandoff==='handed'||
       batch.offlineHandoff==='uncertain'&&change.disposition==='not_handed')refuse('Manager verification required',409)
     await ensureLegacyOrderReadiness(db,tenantId,branchId,order.id)
     await db.update(kitchenOrders).set({offlineHandoff:change.disposition,offlineHandoffRevision:change.revision,
       offlineHandoffDigest:command.commandDigest,offlineDeliveryRequired:change.disposition!=='handed',
       offlineHandoffAt:new Date(change.reportedAt),updatedAt:new Date()}).where(where)
     await syncOrderReadiness(db,tenantId,branchId,order.id)
     await event(c,row,'handoff',change)
   }
   return {id,batchId:batch.id,orderNo:order.orderNo,updatedAt:order.updatedAt,revision:change.revision}
 }
 if(parsed.operation!=='kitchen.send'||!command.frozen)return fail(409)
 await assertUnpaid(db,order)
 const body=parsed.body,proof=command.frozen
 if(order.status!=='open'||order.saleId||order.orderType!==body.orderType||order.orderType==='dine_in'&&!order.tableId)refuse('Order conflict',409)
 if(body.routingVersion===1||proof.routingVersion===1){
   const routingSnapshot=routingProof??await verifyRoutingProvenance(c,command)
   const built=await buildRoutedOfflineSubmission(db,tenantId,branchId,order,body,proof,routingSnapshot,userId)
   const result=await submitHeld(db,order,built.submission)
   if(!result.batch)refuse('Empty batch',409)
   const portionByStation=new Map(result.batch.portions.map(portion=>[portion.stationId.toLowerCase(),portion.id]))
   const reviewReasonsByStation=new Map(built.stationOutcomes.filter(outcome=>outcome.reasonCode).map(outcome=>[outcome.stationId.toLowerCase(),outcome.reasonCode!]))
   await recordFrozenHandoffEvents({db,tenantId,userId},row,proof,undefined,portionByStation,reviewReasonsByStation)
   return {id,batchId:body.batchId,batchNo:result.batch.batchNo,sentQuantity:result.sentQuantity,
     orderNo:result.order.orderNo,updatedAt:result.order.updatedAt,routingVersion:1,
     routingRevision:body.routingRevision,frozenRevision:proof.frozenRevision,disposition:proof.disposition,
     deliveryRequired:built.submission.offlineDeliveryRequired,
     stations:built.stationOutcomes.map(outcome=>({...outcome,portionId:portionByStation.get(outcome.stationId.toLowerCase())}))}
 }
 await validatePortions(db,order,body)
 const deliveryRequired=proof.disposition!=='handed'
 const result=await submitHeld(db,order,{id:body.batchId,offlineSubmittedAt:new Date(body.submittedAt),offlineHandoffBy:userId,
   offlineHandoff:proof.disposition,offlineHandoffRevision:proof.frozenRevision,offlineHandoffDigest:proof.evidenceDigest,
   offlineHandoffAt:new Date(proof.history.at(-1)!.reportedAt),offlineDeliveryRequired:deliveryRequired})
 if(!result.batch)refuse('Empty batch',409)
 for(const entry of proof.history)await event(c,row,'handoff',{batchId:body.batchId,...entry})
 return {id,batchId:body.batchId,batchNo:result.batch.batchNo,sentQuantity:result.sentQuantity,orderNo:result.order.orderNo,updatedAt:result.order.updatedAt,
   frozenRevision:proof.frozenRevision,disposition:proof.disposition,deliveryRequired}
}

export async function validatePortions(db:Context['db'],order:import('../restaurant-bill').Bill,body:Pick<import('./queue').LocalBatch,'orderType'|'items'>){
 if(order.orderType!==body.orderType)refuse('Service changed',409)
 const current=await kitchenProjection(db,order,true,true,true)
 const held=current.items.filter(i=>i.unsentQuantity>0)
 if(held.length!==body.items.length||!held.length)refuse('Portions changed',409)
 for(const line of held){
   const item=body.items.find(i=>i.restaurantOrderItemId===line.id)
   const mods=(line.modifiers??[]) as {id:string}[]
   if(!item||line.unsentQuantity!==item.quantity||line.itemName!==item.itemName||(line.notes??null)!==(item.notes??null)||
     canonical(mods.map(m=>m.id).sort())!==canonical(item.modifiers.map(m=>m.id).sort()))refuse('Portions changed',409)
 }
 return held
}

export async function buildRoutedOfflineSubmission(
 db:Context['db'],
 tenantId:string,
 branchId:string,
 order:import('../restaurant-bill').Bill,
 body:Extract<ReturnType<typeof preparedBody.parse>,{operation:'kitchen.send'}>['body'],
 proof:NonNullable<PreparedCommand['frozen']>,
 routingSnapshot:OfflineKitchenRoutingSnapshot|undefined,
 userId:string,
){
 const frozenPortions=proof.portions
 if(body.routingVersion!==1||proof.routingVersion!==1||!frozenPortions||!frozenPortions.length||
    !routingSnapshot||!routingSnapshot.enabled||routingSnapshot.branchId.toLowerCase()!==branchId.toLowerCase())
  refuse('KITCHEN_ROUTING_UNPROVEN',409,'KITCHEN_ROUTING_UNPROVEN')
 const held=await validatePortions(db,order,body)
 const itemIdByOrderItemId=new Map<string,string>(held.flatMap(line=>line.itemId?[[line.id,line.itemId] as [string,string]]:[]))
 if(!validateStationPartition({...body,tableName:body.tableName as string|undefined,serverName:body.serverName as string|undefined},
   routingSnapshot,itemIdByOrderItemId).ok)
  refuse('KITCHEN_ROUTING_UNPROVEN',409,'KITCHEN_ROUTING_UNPROVEN')
 const stationRows=await db.select({id:kitchenStations.id,isActive:kitchenStations.isActive}).from(kitchenStations)
  .where(and(eq(kitchenStations.tenantId,tenantId),eq(kitchenStations.branchId,branchId),
    inArray(kitchenStations.id,frozenPortions.map(portion=>portion.stationId))))
 const stationById=new Map(stationRows.map(station=>[station.id.toLowerCase(),station]))
 for(const portion of frozenPortions)
  if(!stationById.has(portion.stationId.toLowerCase()))
   refuse('KITCHEN_ROUTING_UNPROVEN',409,'KITCHEN_ROUTING_UNPROVEN')
 const now=new Date()
 const portions:OfflineRoutedPortionSubmission[]=[]
 const stationOutcomes:{
  stationId:string
  stationName:string
  stationNameAr:string
  disposition:'unspecified'|'handed'|'not_handed'|'uncertain'
  revision:number
  dispatched:boolean
  deliveryRequired:boolean
  stationActive:boolean
  reviewRequired?:true
  reasonCode?:'KITCHEN_ROUTING_REVIEW_REQUIRED'
 }[]=[]
 for(const fp of frozenPortions){
  const stationRow=stationById.get(fp.stationId.toLowerCase())!
  const isActive=stationRow.isActive
  const lastEntry=fp.history.at(-1)!
  const shouldDispatch=fp.disposition==='not_handed'&&isActive
  const deliveryRequired=fp.disposition==='unspecified'||fp.disposition==='uncertain'||(fp.disposition==='not_handed'&&!shouldDispatch)
  const reviewRequired=!isActive&&(fp.disposition==='not_handed'||fp.disposition==='uncertain'||fp.disposition==='unspecified')
  const offlinePrinted=fp.print.status==='claimed'||fp.print.status==='reserved'
  const printedAt=offlinePrinted?new Date(fp.print.updatedAt??lastEntry.reportedAt):null
  const printedBy=offlinePrinted?userId:null
  const printOrigin=offlinePrinted?'offline':null
  portions.push({
   stationId:stationRow.id,
   stationName:fp.stationName,
   stationNameAr:fp.stationNameAr,
   routingRevision:fp.routingRevision,
   routingSourceVersion:1,
   handoffState:fp.disposition,
   handoffRevision:fp.frozenRevision,
   handoffAt:new Date(lastEntry.reportedAt),
   handoffBy:userId,
   handoffDigest:fp.historyDigest,
   deliveryRequired,
   dispatchedAt:shouldDispatch?now:null,
   dispatchSource:shouldDispatch?'recovery':null,
   printedAt,
   printedBy,
   printOrigin,
   itemIds:fp.itemIds,
  })
  stationOutcomes.push({
   stationId:stationRow.id,
   stationName:fp.stationName,
   stationNameAr:fp.stationNameAr,
   disposition:fp.disposition,
   revision:fp.frozenRevision,
   dispatched:shouldDispatch,
   deliveryRequired,
   stationActive:isActive,
   ...(reviewRequired?{reviewRequired:true as const,reasonCode:'KITCHEN_ROUTING_REVIEW_REQUIRED' as const}:{}),
  })
 }
 const submission:OfflineRoutedSubmission={
  routingVersion:1,
  id:body.batchId,
  offlineSubmittedAt:new Date(body.submittedAt),
  offlineDeliveryRequired:portions.some(portion=>portion.deliveryRequired),
  portions,
 }
 return {submission,stationOutcomes}
}

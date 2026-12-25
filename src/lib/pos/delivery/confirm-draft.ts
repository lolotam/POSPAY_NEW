import {randomUUID} from 'node:crypto'
import {and,eq,inArray,isNull} from 'drizzle-orm'
import {NextResponse} from 'next/server'
import type {z} from 'zod'
import {requireFreshPermission} from '@/lib/auth/require-fresh-permission'
import {restaurantOrderInsert} from '@/lib/branches/inserts'
import {scopeOf} from '@/lib/branches/scope'
import {nextCounterNumber} from '@/lib/db/document-number'
import {customers,items,restaurantDeliveryAreas,posProfileItemGroups,posOfflineActions,restaurantOrders as orders,restaurantOrderItems} from '@/lib/db/schema'
import {deferIfCollecting} from '@/lib/effects/scope'
import {AbortWrite} from '@/lib/idempotency'
import {compareMoneyExact,roundMoney} from '@/lib/money'
import type {draftEnvelope} from '@/lib/validation/schemas/offline-pos'
import type {deliveryDraftConfirmationRequestSchema} from '@/lib/validation/schemas/restaurant-delivery'
import {broadcastChange,logAndBroadcast} from '@/lib/websocket/broadcast'
import {lockCashIdentity} from '../offline/cash-guard'
import {consume,digest,fail,type Context} from '../offline/device'
import {resolveOfflineShift} from '../offline/orders'
import {canonical} from '../offline/queue'
import {preparedRegister} from '../offline/snapshot'
import {lockBranchTableBills} from '../open-table-bills'
import {resolveSalePosProfileRules} from '../profile-rules'
import {acceptedLine,priceBill,refuse} from '../restaurant-bill'
import {submitHeld} from '../restaurant-kitchen'
import {allowedOrderTypesFor} from '../restaurant-order-type-policy'
import {commitDeliveryAcceptance,reviewDeliveryDecision} from './acceptance'
import {canTakeDelivery,freshDeliveryOverrideAuthority} from './access'
import {addDeliveryChargeToTotal} from './calc'
import {evaluateDeliveryQuotation,loadDeliveryDecisionSource} from './decision'
import {lockDeliveryPolicy} from './locks'
import {lockKitchenRouting} from '../kitchen-stations'
import {loadDeliveryBranchContext} from './policy'
import type {DeliveryDraftConfirmation} from './types'

type Input=z.output<ReturnType<typeof deliveryDraftConfirmationRequestSchema>>
type Proof=Omit<z.output<typeof draftEnvelope>,'currency'|'draft'>

function reply(d:Input,value:object){
 return NextResponse.json(value,{headers:{'X-Draft-Key':d.clientOrderId,'X-Draft-Revision':String(d.localRevision)}})
}
function confirmed(d:Input,r:DeliveryDraftConfirmation){
 const {orderId,orderNo,clientOrderId,currency,deliveryFee,amountDue,confirmedAt,acceptedOrderVersion,kitchen}=r
 return reply(d,{outcome:'CONFIRMED',orderId,orderNo,clientOrderId,currency,deliveryFee:roundMoney(deliveryFee,currency),amountDue:roundMoney(amountDue,currency),
   acceptedAt:confirmedAt,updatedAt:new Date(acceptedOrderVersion).toISOString(),
   kitchen:{state:'sent',batchId:kitchen.batchId,sentQuantity:kitchen.sentQuantity}})
}

export async function confirmDraft(c:Context,auth:Proof,d:Input,currency:string){
 const {db,tenantId,userId,session}=c
 const {branchId,deviceId,posProfileId,clientOrderId}=d
 await lockCashIdentity(db,tenantId,clientOrderId)
 const {d:device,registered,grant}=await preparedRegister(c,{...auth,deviceId})
 await consume(c,auth,'sync',device)
 const permission=await requireFreshPermission(db,{permission:'takeRestaurantOrders',userId,accountId:session.user.accountId})
 if(device.branchId!==branchId||device.posProfileId!==posProfileId||device.activityId!==registered.activityId||
   !canTakeDelivery(session)||permission.kind!=='granted'||!allowedOrderTypesFor(permission.role,true).includes('delivery')||
   !['order.create','kitchen.send'].every(op=>Array.isArray(grant.permissions)&&grant.permissions.includes(op)))return fail()
 const fingerprint=digest(canonical({tenantId,userId,currency,d}))
 const [old]=await db.select().from(orders).where(and(eq(orders.tenantId,tenantId),eq(orders.clientOrderId,clientOrderId)))
 if(old){
   const r=old.deliveryDraftConfirmation
   if(!r||old.branchId!==branchId||old.createdBy!==userId||old.originDeviceId!==deviceId||r.posProfileId!==posProfileId||
     r.requestFingerprint!==fingerprint||r.draftKey!==clientOrderId||r.orderId!==old.id)return fail(409,'COMMAND_CHANGED')
   return confirmed(d,r)
 }
 try{
   return await create(c,d,currency,fingerprint,registered.warehouseId)
 }catch(error){
   if(!(error instanceof AbortWrite)||error.response.status>=500)throw error
   const result=await error.response.clone().json()
   if('cause' in error&&error.cause)throw error
   if(result.outcome)throw new AbortWrite(reply(d,result))
   throw new AbortWrite(reply(d,{outcome:'REJECTED',code:result.code??result.error}))
 }
}

async function create(c:Context,d:Input,currency:string,requestFingerprint:string,warehouse:string|null){
 const {db,tenantId,userId,session}=c
 const {branchId,deviceId,posProfileId,clientOrderId,posOpeningEntryId,destination}=d
 const shift=await resolveOfflineShift(db,tenantId,userId,posOpeningEntryId)
 if(shift.kind!=='shift'||shift.branchId!==branchId||shift.posProfileId!==posProfileId||
    shift.warehouseId!==d.warehouseId||warehouse!==d.warehouseId)refuse('INVALID_OPENING',409)
 await lockBranchTableBills(db,tenantId,branchId)
 const lock=await lockDeliveryPolicy(db,tenantId,branchId,'share')
 const routingStates=await lockKitchenRouting(db,tenantId,scopeOf(session),[branchId],'shared')
 const routingState=routingStates.get(branchId.toLowerCase())
 if(!routingState)refuse('KITCHEN_ROUTING_FAILED',409,'KITCHEN_ROUTING_FAILED')
 const routing=routingState.enabled?{branchId,revision:routingState.revision}:undefined
 const context=await loadDeliveryBranchContext(db,tenantId,branchId)
 if(!lock.branchFound||!context||currency!==context.currency)refuse('CURRENCY_MISMATCH',409)
 const [prior]=await db.select({id:posOfflineActions.id}).from(posOfflineActions).where(and(
   eq(posOfflineActions.tenantId,tenantId),eq(posOfflineActions.branchId,branchId),
   eq(posOfflineActions.clientOrderId,clientOrderId))).limit(1)
 if(prior)refuse('PAYMENT_VERIFICATION_PENDING',409)
 const rules=await resolveSalePosProfileRules(db,{tenantId,userId,branchId,posOpeningEntryId,scope:scopeOf(session)})
 if(!rules||rules.profileId!==posProfileId)refuse('REGISTER_UNAVAILABLE',409)
 if(d.customerId){
   const [customer]=await db.select({id:customers.id}).from(customers).where(and(eq(customers.tenantId,tenantId),
     eq(customers.id,d.customerId),isNull(customers.archivedAt)))
   if(!customer)refuse('Invalid customer',409)
 }
 const groups=await db.select().from(posProfileItemGroups).where(and(eq(posProfileItemGroups.tenantId,tenantId),
   eq(posProfileItemGroups.posProfileId,posProfileId)))
 const ids=[...new Set(d.items.map(i=>i.itemId))]
 const menu=await db.select({id:items.id}).from(items).where(and(eq(items.tenantId,tenantId),inArray(items.id,ids),
   eq(items.isActive,true),eq(items.isGiftCard,false),groups.length?inArray(items.categoryId,groups.map(g=>g.categoryId)):undefined))
 if(menu.length!==ids.length)refuse('Item not found',409)
 const source=await loadDeliveryDecisionSource(db,tenantId,branchId,{policyOverride:{policy:lock.policy}})
 if(!source.policy?.isActive&&destination.areaId&&d.manualFee!==null){
   const a=restaurantDeliveryAreas
   const [area]=await db.select({id:a.id}).from(a).where(and(eq(a.tenantId,tenantId),eq(a.branchId,branchId),eq(a.id,destination.areaId)))
   if(!area)refuse('DELIVERY_OUT_OF_ZONE',409)
 }
 const orderNo=await nextCounterNumber(db,tenantId,'RO')
 const [order]=await db.insert(orders).values(restaurantOrderInsert({tenantId,branchId,orderNo,clientOrderId,
   originDeviceId:deviceId,createdBy:userId,customerId:d.customerId,orderType:'delivery',deliveryPolicyState:'draft',
   deliveryFee:null,subtotal:'0',total:'0',tipAmount:d.tipAmount??'0',discountType:d.discountType,
   discountValue:d.discountValue,discountReason:d.discountReason})).returning()
 const lines:(Awaited<ReturnType<typeof acceptedLine>>&{id:string})[]=[]
 const lineIds=d.items.map(()=>randomUUID()).sort()
 for(const [i,item] of d.items.entries())lines.push({id:lineIds[i],...await acceptedLine(db,order,item,rules,true)})
 await db.insert(restaurantOrderItems).values(lines)
 const priced=await priceBill(db,order,rules)
 if(priced.currency!==currency||priced.lines.length!==lines.length)throw Error('Incomplete draft pricing')
 const where=and(eq(orders.tenantId,tenantId),eq(orders.branchId,branchId),eq(orders.id,order.id))
 const [pricedOrder]=await db.update(orders).set(priced.header).where(where).returning()
 const basketDigest=digest(canonical({deviceId,posOpeningEntryId,posProfileId,userId,items:d.items.map((item,i)=>({...item,unitPrice:lines[i].unitPrice})),
   total:priced.header.total,tax:priced.header.taxAmount,discount:priced.header.discountAmount,tip:order.tipAmount,customer:d.customerId}))
 if(d.items.reduce((sum,item)=>sum+item.quantity,0)>2147483647)refuse('INVALID_QUANTITY',409)
 const now=new Date(Date.now())
 const q=evaluateDeliveryQuotation({tenantId,branchId,surface:'pos',draftId:clientOrderId,basketDigest,currency,...source,
   eligibleAmount:priced.eligibleAmount,totalBeforeDelivery:priced.header.total,destination,manualFee:d.manualFee,
   timeZone:context.timeZone,now})
 const previousFee=d.feeProvenance==='unknown'||d.provisionalFee===null?null:roundMoney(d.provisionalFee,currency)
 const previousTotal=d.provisionalTotal?roundMoney(d.provisionalTotal,currency):null
 const missing=q.policyMode==='manual'&&d.manualFee===null
 const reviewed=d.reviewedQuotationFingerprint===q.quoteFingerprint
 const fee=q.deliveryFee===null?null:roundMoney(q.deliveryFee,currency)
 const due=fee===null?null:roundMoney(addDeliveryChargeToTotal(priced.header.total,fee,currency),currency)
 const changes=[]
 if(missing||d.feeProvenance!==q.policyMode||previousFee!==fee)changes.push('deliveryFee')
 if(lines.some((l,i)=>compareMoneyExact(l.unitPrice,d.items[i].unitPrice)!==0))changes.push('merchandise')
 if(previousTotal!==due)changes.push('total')
 if((d.reviewedQuotationFingerprint||d.exception)&&!reviewed)changes.push('quotation')
 if(q.outcome==='REJECTED'&&!(d.exception&&reviewed)){
   const authorized=q.exceptionReview&&(await freshDeliveryOverrideAuthority(db,session,{userId})).kind==='granted'
   throw new AbortWrite(reply(d,{...q,outcome:'REJECTED',exceptionReview:authorized?q.exceptionReview:undefined}))
 }
 if(missing||(!reviewed&&(changes.length||d.exception))){
   throw new AbortWrite(reply(d,{outcome:'FEE_CHANGED',currency,previousFee,previousTotal,
     deliveryFee:missing?null:fee,amountDue:missing?null:due,quoteFingerprint:q.quoteFingerprint,changedComponents:changes}))
 }
 const quotation=await reviewDeliveryDecision(db,{tenantId,actorUserId:userId,session,exception:d.exception,
   quotationFingerprint:q.quoteFingerprint,reviewedDeliveryFee:d.exception?.newFee??q.ordinaryFee??fee??''},q,basketDigest)
 if(quotation.deliveryFee===null)throw Error('Missing fee')
 quotation.amountDue=addDeliveryChargeToTotal(priced.header.total,quotation.deliveryFee,currency)
 const accepted=await commitDeliveryAcceptance(db,{tenantId,actorUserId:userId,order:pricedOrder,quotation,currency,
   contextTimeZone:context.timeZone,address:destination.address,phone:destination.phone,notes:destination.notes,
   uncoveredDestination:destination.areaName,exceptionReason:d.exception?.reason,confirmationId:clientOrderId,now})
 const sent=await submitHeld(db,accepted.order,undefined,true,routing)
 const batch=sent.batch
 if(!batch||sent.order.unsentQuantity||batch.items.length!==lines.length||
   sent.sentQuantity!==lines.reduce((sum,l)=>sum+l.quantity,0)||sent.order.updatedAt<=accepted.order.updatedAt||
   lines.some(l=>!batch.items.some(i=>i.restaurantOrderItemId===l.id&&i.submittedQuantity===l.quantity)))
   throw Error('Incomplete kitchen submission')
 const result:DeliveryDraftConfirmation={schemaVersion:1,operationId:randomUUID(),draftKey:clientOrderId,clientOrderId,
   deviceId,posProfileId,localRevision:d.localRevision,requestFingerprint,orderId:order.id,orderNo,
   acceptedOrderVersion:sent.order.updatedAt.getTime(),currency,eligibleAmount:quotation.eligibleAmount,
   deliveryFee:accepted.deliveryFee,amountDue:quotation.amountDue,decisionRevision:accepted.decisionRevision,
   policyRevision:quotation.policyRevision,exceptions:quotation.exceptions,confirmedAt:now.toISOString(),
   submittedAt:now.toISOString(),outcome:'CONFIRMED',kitchen:{state:'sent',batchId:batch.id,sentQuantity:sent.sentQuantity,
     lines:lines.map(l=>({lineId:l.id,itemId:l.itemId,submittedQuantity:l.quantity}))}}
 const [saved]=await db.update(orders).set({deliveryDraftConfirmation:result}).where(and(where,
   isNull(orders.deliveryDraftConfirmation),eq(orders.updatedAt,sent.order.updatedAt))).returning()
 if(!saved?.deliveryDraftConfirmation)throw Error('Missing delivery confirmation')
 deferIfCollecting(()=>logAndBroadcast(tenantId,'kitchen-order','created',batch.id,{branchIds:[branchId]},{restaurantOrderId:order.id}))
 deferIfCollecting(()=>broadcastChange(tenantId,'restaurant-order','created',order.id,undefined,{branchIds:[branchId]}))
 return confirmed(d,result)
}

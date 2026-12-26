import {lockDeliveryPolicy} from '../delivery/locks'
import {assertTerminalDelivery} from './terminal'
import {lockBranchTableBills} from '../open-table-bills'
import {lockKitchenRouting} from '../kitchen-stations'
import {getTenantCurrency} from '@/lib/utils/tenant-currency'
import {signedPayload} from './credential'
import {keyRing} from './signing'
import type {CreditSnapshot} from './credit'
import {exactCash} from './cash'
import {requireBranchAccess,scopeOf} from '@/lib/branches/scope'
import {NextRequest,NextResponse} from 'next/server'
import {and,eq,isNull} from 'drizzle-orm'
import {posProfiles,posProfilePaymentMethods as methods,posOpeningEntries as openings,restaurantOrders as orders,sales,warehouses,type posOfflineActions} from '@/lib/db/schema'
import {terminalBody,cashBody,completionBody,type PreparedCommand} from '@/lib/validation/schemas/offline-pos'
import {compareMoneyExact,toMinor} from '@/lib/money'
import {priceBill,refuse} from '../restaurant-bill'
import {canActOnStoredOrderType} from '../restaurant-order-type-access'
import {ORDER_TYPE_NOT_ALLOWED} from '../restaurant-order-type-policy'
import type {Context} from './device'
import type {KitchenRoutingState,OfflineSubmission} from '../restaurant-kitchen'
import {verifyRoutingProvenance} from './pricing'

// Only in-process requests can inherit this tenant transaction. Never read a binding from headers.
export type LatePosting={tender?:string|null,amount?:string,closingEntryId:string,cashAlreadyCounted:string,previouslyCounted:string,decisionId:string,
 result?:{autoPostSales:boolean,adjustmentVoucherId:string|null}}
export type ReservedCredit={allocationId:string,generationId:string,actionId:string,deviceId:string,branchId:string,
  customerId:string,amount:string,currency:string}
const transactions=new WeakMap<Request,Context & {credit?:ReservedCredit,automatic?:OfflineSubmission,kitchenRouting?:KitchenRoutingState,reviewerId?:string,approvedShift?:{kind:"shift",branchId:string,warehouseId:string},late?:LatePosting}>()
export const settlementContext=(request:Request)=>transactions.get(request)
type Row=typeof posOfflineActions.$inferSelect
export async function settlement(c:Context,cmd:PreparedCommand,id:string|undefined,version:string|undefined,parent?:Row,approval?:{decisionId:string,historicalCashier:string,late?:LatePosting,verifiedTerminal?:Row}){
 const {db,tenantId}=c
 const userId=approval?.historicalCashier??c.userId
 const {openingId,branchId,posProfileId,warehouseId}=cmd.scope
 if(!id||!version||cmd.restaurantOrderId&&id!==cmd.restaurantOrderId)refuse('MISSING_PARENT',409)
 requireBranchAccess(scopeOf(c.session),branchId)
 const [opening]=await db.select().from(openings).where(and(eq(openings.tenantId,tenantId),eq(openings.id,openingId),
   eq(openings.userId,userId),eq(openings.branchId,branchId),eq(openings.posProfileId,posProfileId),eq(openings.warehouseId,warehouseId))).for('no key update')
 if(!opening)refuse('INVALID_OPENING',409)
 await lockBranchTableBills(db,tenantId,branchId)
 const [before]=await db.select({type:orders.orderType}).from(orders).where(and(
   eq(orders.tenantId,tenantId),eq(orders.branchId,branchId),eq(orders.id,id)))
 if(before?.type==='delivery')await lockDeliveryPolicy(db,tenantId,branchId,'share')
 const routingStates=await lockKitchenRouting(db,tenantId,scopeOf(c.session),[branchId],'shared')
 const routingState=routingStates.get(branchId.toLowerCase())
 const kitchenRouting:KitchenRoutingState|undefined=routingState?.enabled
  ?{branchId,revision:routingState.revision}
  :undefined
 const [order]=await db.select().from(orders).where(and(eq(orders.tenantId,tenantId),eq(orders.branchId,branchId),eq(orders.id,id))).for('update')
 if(!order||(order.clientOrderId??order.id)!==cmd.clientOrderId)refuse('ORDER_CONFLICT',409)
 // The type of the STORED order is the one that counts: the waiter never
 // settles, offline or online, an order of a type his role does not take.
 if(!canActOnStoredOrderType(c.session,order.orderType))refuse('Order type not allowed',403,ORDER_TYPE_NOT_ALLOWED)
 const terminal=cmd.operation==='payment.verify'?terminalBody.parse(cmd.body):null
 const pay=cmd.operation==='sale.create'||!!terminal
 const payment=cmd.operation==='sale.create'?cashBody.parse(cmd.body):null
 const checkout=terminal?.request??payment?.request
 if(pay&&(order.orderType==='delivery'||checkout?.orderType==='delivery')){
   if(terminal)assertTerminalDelivery(terminal.request,id,version)
   if(before?.type!=='delivery'||order.orderType!=='delivery'||order.splitMode||
     !['accepted','manual'].includes(order.deliveryPolicyState??'')||!order.deliveryAcceptedAt||
     order.deliveryDecisionRevision<1||!order.deliveryFee||compareMoneyExact(order.deliveryFee,'0')!==0||
     order.updatedAt.toISOString()!==version||checkout?.orderType!=='delivery'||checkout.restaurantOrderId!==id||
     checkout.expectedUpdatedAt!==version)refuse('DELIVERY_SETTLEMENT_REQUIRES_ONLINE',409)
 }
 let credit:ReservedCredit|undefined
 let automatic:OfflineSubmission|undefined
 let body:object
 if(terminal){
   const verified=approval?.verifiedTerminal
   if(!verified||verified.id!==cmd.actionId||verified.tenantId!==tenantId||verified.branchId!==branchId||
      verified.terminalMatchState!=='matched_approved'||!verified.terminalReference||!verified.terminalReportEventId||
      verified.terminalMethod!==terminal.method||!terminal.request||opening.status!==(approval?.late?'closed':'open'))
     refuse('FINANCIAL_REVIEW_REQUIRED',409)
   const {request,amount,currency,method}=terminal
   await db.select({id:warehouses.id}).from(warehouses).where(and(
     eq(warehouses.tenantId,tenantId),eq(warehouses.id,warehouseId))).for('share')
   const [profile]=await db.select({id:posProfiles.id}).from(posProfiles).where(and(
     eq(posProfiles.tenantId,tenantId),eq(posProfiles.id,posProfileId))).for('share')
   const [enabled]=profile?await db.select({method:methods.paymentMethod}).from(methods).where(and(
     eq(methods.tenantId,tenantId),eq(methods.posProfileId,posProfileId),eq(methods.paymentMethod,method))):[]
   if((request.customerId??null)!==order.customerId||!enabled||await getTenantCurrency(db,tenantId)!==currency||request.posOpeningEntryId!==openingId||
     request.warehouseId!==warehouseId||request.restaurantOrderId&&request.restaurantOrderId!==id||
     compareMoneyExact(request.total,amount)!==0)refuse('TERMINAL_MISMATCH',409)
   for(const value of [amount,request.total,request.tax,request.subtotal,request.tipAmount,request.discount,
     ...request.cartItems.flatMap(item=>[item.unitPrice,item.total,item.discount,item.taxAmount])]){
     try{exactCash(value,currency)}catch{refuse('TERMINAL_MISMATCH',409)}
   }
   body={...request,customerId:order.customerId??undefined,restaurantOrderId:id,expectedUpdatedAt:version,payments:[{method,amount,reference:verified.terminalReference}]}
 }else if(payment?.allocationId){
   const {request,amount,currency,allocationId,generationId}=payment
   if(!generationId||!order.customerId||request.customerId!==order.customerId||request.warehouseId!==warehouseId||
      request.posOpeningEntryId!==openingId||request.restaurantOrderId&&request.restaurantOrderId!==id||
      request.total!==amount||await getTenantCurrency(db,tenantId)!==currency||
      opening.status!==(approval?.late?'closed':'open'))refuse('CREDIT_MISMATCH',409)
   const proof=await signedPayload<{tenantId:string,posProfileId:string,snapshotId:string,grantId:string,credit?:CreditSnapshot}>(
     cmd.evidence.prices,keyRing().publicKeys,'pos-prices',c.origin).catch(()=>refuse('CREDIT_NOT_AUTHORIZED',409))
   const assignment=proof.credit?.assignments.find(a=>a.allocationId===allocationId&&a.customerId===order.customerId)
   if(proof.tenantId!==tenantId||proof.snapshotId!==cmd.snapshotId||proof.posProfileId!==posProfileId||
      proof.grantId!==cmd.grantId||proof.credit?.generationId!==generationId||proof.credit.currency!==currency||
      !assignment||compareMoneyExact(assignment.amount,amount)<0)refuse('CREDIT_NOT_AUTHORIZED',409)
   credit={allocationId,generationId,actionId:cmd.actionId,deviceId:cmd.deviceId,branchId,
     customerId:order.customerId,amount,currency}
   body={...request,restaurantOrderId:id,expectedUpdatedAt:version,payments:[{method:'credit',amount}]}
 }else if(payment){
   await db.select({id:warehouses.id}).from(warehouses).where(and(
     eq(warehouses.tenantId,tenantId),eq(warehouses.id,warehouseId))).for('share')
   const [profile]=await db.select({id:posProfiles.id}).from(posProfiles).where(and(
     eq(posProfiles.tenantId,tenantId),eq(posProfiles.id,posProfileId))).for('share')
   const [cash]=profile?await db.select({id:methods.posProfileId}).from(methods).where(and(eq(methods.tenantId,tenantId),
     eq(methods.posProfileId,posProfileId),eq(methods.paymentMethod,'cash'))):[]
   if(!cash)refuse('CASH_DISABLED',409)
   if(opening.status!==(approval?.late?'closed':'open'))refuse('SHIFT_CLOSED',409)
   const {request,currency,amount,cashTendered,cashRetained,change}=payment
   if(await getTenantCurrency(db,tenantId)!==currency)refuse('CURRENCY_MISMATCH',409)
   try{
     for(const value of [amount,cashTendered,cashRetained,change,request.total,request.tax,request.subtotal,request.tipAmount,request.discount])
       exactCash(value,currency)
     for(const item of request.cartItems as Record<string,unknown>[])for(const key of ['unitPrice','total','discount','taxAmount'])
       exactCash(item[key],currency)
   }catch{refuse('CASH_MISMATCH',409)}
   const tenders=request.payments as {method:string,amount:string}[]
   if(payment.status!=='received'&&!cmd.collection&&!approval)refuse('PAYMENT_VERIFICATION_PENDING',409)
   if(order.orderType==='dine_in'&&order.servicePolicyRevision!==null&&
      typeof request.total==='string'&&compareMoneyExact(request.total,amount)!==0){
     const priced=await priceBill(db,order)
     if(compareMoneyExact(request.total,priced.header.total)!==0)
       refuse('Service charge mismatch',409,'SERVICE_CHARGE_MISMATCH')
   }
   if(request.restaurantOrderId&&request.restaurantOrderId!==id||!parent&&!cmd.dependsOn.length&&request.expectedUpdatedAt!==version||request.posOpeningEntryId!==openingId||
      request.warehouseId!==warehouseId||(request.customerId??null)!==order.customerId||request.isReturn||request.loyaltyPointsRedeemed||
      !Array.isArray(tenders)||tenders.length!==1||tenders[0]?.method!=='cash'||typeof tenders[0].amount!=='string'||
      typeof request.total!=='string'||compareMoneyExact(request.total,amount)!==0||compareMoneyExact(cashRetained,amount)!==0||
      compareMoneyExact(cashTendered,tenders[0].amount)!==0||toMinor(cashTendered,currency)-toMinor(amount,currency)!==toMinor(change,currency))
     refuse('CASH_MISMATCH',409)
   body={...request,restaurantOrderId:id,expectedUpdatedAt:version}
 }else{
   const completion=completionBody.parse(cmd.body)
   if(!parent||parent.saleId!==completion.saleId||order.saleId!==parent.saleId||completion.expectedUpdatedAt!==version)refuse('SALE_MISMATCH',409)
   body=completion
 }
 if(pay){
   const batch=payment?.automatic??terminal?.automatic
   if(batch){
     const {buildRoutedOfflineSubmission,validatePortions}=await import('./replay')
     const proof=cmd.frozen
     if(batch.routingVersion===1||proof?.routingVersion===1){
       if(!proof)refuse('HANDOFF_REQUIRED',409)
       const routingProof=await verifyRoutingProvenance(c,cmd)
       const built=await buildRoutedOfflineSubmission(db,tenantId,branchId,order,batch,proof,routingProof,userId)
       automatic=built.submission
     }else{
       await validatePortions(db,order,batch)
       if(!proof)refuse('HANDOFF_REQUIRED',409)
       automatic={id:batch.batchId,offlineSubmittedAt:new Date(batch.submittedAt),offlineHandoffBy:userId,
         offlineHandoff:proof.disposition,offlineHandoffRevision:proof.frozenRevision,offlineHandoffDigest:proof.evidenceDigest,
         offlineHandoffAt:new Date(proof.history.at(-1)!.reportedAt),offlineDeliveryRequired:proof.disposition!=='handed'}
     }
   }else if(cmd.origin==='offline'){
     const {kitchenProjection}=await import('../restaurant-kitchen')
     if((await kitchenProjection(db,order,true,true,true)).unsentQuantity)refuse('HANDOFF_REQUIRED',409)
   }
 }
 const request=new NextRequest(c.origin+(pay?'/api/sales':'/api/restaurant-orders/'+id),{method:pay?'POST':'PUT',
   headers:{'Content-Type':'application/json','Idempotency-Key':approval?.decisionId??cmd.idempotencyKey},body:JSON.stringify(body)})
 transactions.set(request,{...c,credit,userId,reviewerId:approval?c.userId:undefined,automatic,kitchenRouting,
   approvedShift:approval?{kind:'shift',branchId,warehouseId}:undefined,late:approval?.late})
 try{
   const result=pay?await (await import('@/app/api/sales/route')).POST(request):
     await (await import('@/app/api/restaurant-orders/[id]/route')).PUT(request,{params:Promise.resolve({id})})
   // A nested server failure must roll back the reservation as well as the write.
   if(result.status>=500)throw new Error('Offline settlement failed with HTTP '+result.status)
   if(!payment||!result.ok)return NextResponse.json(await result.json(),{status:result.status})
   const sale=await result.json()
   if(!sale.id||!sale.restaurantOrderUpdatedAt)refuse('UNPROVEN_SALE',409)
   const [linked]=await db.update(sales).set({offlineReceiptNo:payment.offlineReceiptNo}).where(and(
     eq(sales.tenantId,tenantId),eq(sales.branchId,branchId),eq(sales.restaurantOrderId,id),eq(sales.id,sale.id),isNull(sales.offlineReceiptNo))).returning({id:sales.id})
   if(!linked)refuse('SALE_MISMATCH',409)
   return NextResponse.json({...sale,restaurantOrderId:id,offlineReceiptNo:payment.offlineReceiptNo,
     ...(credit&&{customerId:credit.customerId,receivable:credit.amount,allocationId:credit.allocationId,consumed:credit.amount})})
 }finally{transactions.delete(request)}
}

import {bindCashGuard,lockCashIdentity} from './cash-guard'
import {and,eq,isNull} from 'drizzle-orm'
import {restaurantOrders,restaurantOrderItems,restaurantTables,customers} from '@/lib/db/schema'
import {restaurantOrderInsert} from '@/lib/branches/inserts'
import {scopeOf,requireCompanyScreen,requireBranchAccess} from '@/lib/branches/scope'
import {BranchAccessError,HierarchyConflictError} from '@/lib/branches/errors'
import {resolveBranch} from '@/lib/branches/operations'
import {nextCounterNumber} from '@/lib/db/document-number'
import {preparedBody,writableOrder} from '@/lib/validation/schemas/offline-pos'
import {lockBranchTableBills} from '../open-table-bills'
import {acceptedLine,assertUnpaid,lockBill,lockDiningTables,releaseTable,nextBillVersion,priceBill,refuse,type Bill} from '../restaurant-bill'
import {kitchenProjection} from '../restaurant-kitchen'
import {resolveSalePosProfileRules} from '../profile-rules'
import {locked,orderingAccess,profile,type Context} from './device'
import {ORDER_TYPE_NOT_ALLOWED} from '../restaurant-order-type-policy'
import {canActOnStoredOrderType,canTakeOrderType} from '../restaurant-order-type-access'
import {captureServicePolicy} from '../restaurant-service-charge'
import {ensureLegacyOrderReadiness,syncOrderReadiness} from '@/lib/restaurant/customer-display/readiness'
import type {OfflineServicePolicy} from './service-evidence'

export interface OrderInput {
 tenantId:string,branchId:string,deviceId:string,openingId:string,posProfileId:string,warehouseId:string,
 operation:string,clientOrderId:string,restaurantOrderId?:string,baseVersion?:string,body:object
}
export async function resolveOfflineShift(db:Context['db'],tenantId:string,userId:string,openingId:string){
 try{
   return await resolveBranch(db,tenantId,{kind:'shift',openingLock:'no key update',actorUserId:userId,openingEntryId:openingId})
 }catch(error){
   if(error instanceof HierarchyConflictError||error instanceof BranchAccessError)refuse('Shift closed',409)
   throw error
 }
}

export async function writeOrder(c:Context,input:OrderInput,prices?:{id:string,itemId:string,price:string}[],service?:OfflineServicePolicy|null){
 const {db,userId,tenantId}=c
 const {branchId,openingId,posProfileId,deviceId}=input
 orderingAccess(c)
 await lockCashIdentity(db,tenantId,input.clientOrderId)
 const d=await locked(c,deviceId)
 const scope=scopeOf(c.session)
 requireBranchAccess(scope,branchId)
 if(d.storageGap||d.branchId!==branchId||d.posProfileId!==posProfileId||tenantId!==input.tenantId)refuse('Register mismatch',409)
 await profile(c,branchId,posProfileId,true)
 // Creation can bind a pending payment. The resolver takes the same exclusive
 // opening lock on the first access for all operations, including line edits.
 const shift=await resolveOfflineShift(db,tenantId,userId,openingId)
 if(shift.kind!=='shift'||shift.branchId!==branchId||shift.posProfileId!==posProfileId||shift.warehouseId!==input.warehouseId)refuse('Register mismatch',409)
 return applyOrder(c,input,userId,prices,service)
}

// Only after the caller has locked and authorized the original register and opening.
export async function applyOrder(c:Context,input:OrderInput,userId:string,prices?:{id:string,itemId:string,price:string}[],service?:OfflineServicePolicy|null){
 const {db,tenantId}=c
 const {branchId,openingId,clientOrderId,deviceId}=input
 const scope=scopeOf(c.session)
 const rules=await resolveSalePosProfileRules(db,{tenantId,userId,branchId,scope,posOpeningEntryId:openingId})
 const parsed=preparedBody.safeParse({operation:input.operation,body:input.body})
 if(!parsed.success)refuse('Invalid order')
 if(!writableOrder.safeParse(parsed.data).success)refuse('DELIVERY_REQUIRES_ONLINE',409)
 const cmd=parsed.data
 // The order type the role of the person may not take, offline as online.
 if((cmd.operation==='order.create'||cmd.operation==='order.update')&&cmd.body.orderType!==undefined&&
   !canTakeOrderType(c.session,cmd.body.orderType))refuse('Order type not allowed',403,ORDER_TYPE_NOT_ALLOWED)
 if(cmd.operation==='kitchen.send'||cmd.operation==='kitchen.handoff')refuse('Kitchen operation requires verified evidence',409)
 await lockBranchTableBills(db,tenantId,branchId)
 let order:Bill
 let linkingCustomer=false
 if(cmd.operation==='order.create'){
   if(input.restaurantOrderId||input.baseVersion)refuse('Invalid creation')
   const {items, ...header}=cmd.body
   const orderNo=await nextCounterNumber(db,tenantId,'RO')
   // Ring-time service policy comes from the signed historical evidence, never
   // from the current restaurant configuration (plan section 6.4).
   const serviceFields=service&&service.eligible?captureServicePolicy({enabled:service.enabled,rateBps:service.rateBps,
     revision:service.revision,currency:service.currency}):null
   ;[order]=await db.insert(restaurantOrders).values(restaurantOrderInsert({tenantId,branchId,orderNo,createdBy:userId,
     clientOrderId,originDeviceId:deviceId,subtotal:'0',total:'0',...(serviceFields??{}),...header})).returning()
   const values=[]
   for(const item of items)values.push({id:item.id,...await acceptedLine(db,order,item,rules,false,prices)})
   await db.insert(restaurantOrderItems).values(values)
   await bindCashGuard(db,tenantId,branchId,clientOrderId)
 }else{
   if(!input.restaurantOrderId||!input.baseVersion)refuse('Missing version',409)
   order=await lockBill(db,tenantId,scope,input.restaurantOrderId,input.baseVersion)
   if(order.branchId!==branchId||(order.clientOrderId??order.id)!==clientOrderId||order.status!=='open')refuse('Order conflict',409)
   // The type of the STORED order is the one that counts: the waiter never
   // acts on an order of a type his role does not take, whatever the request
   // carries.
   if(!canActOnStoredOrderType(c.session,order.orderType))refuse('Order type not allowed',403,ORDER_TYPE_NOT_ALLOWED)
   if(order.orderType==='delivery')refuse('DELIVERY_REQUIRES_ONLINE',409)
   await assertUnpaid(db,order)
   await ensureLegacyOrderReadiness(db,tenantId,branchId,order.id)
   if(cmd.operation==='order.update'){
     const prior=order
     order={...order,...cmd.body}
     linkingCustomer=order.customerId!==prior.customerId
     if(order.orderType!=='dine_in')order.tableId=null
     if(prior.tableId!==order.tableId && prior.tableId){requireCompanyScreen(scope);await releaseTable(db,prior)}
   }else if(cmd.operation==='line.add'){
     await db.insert(restaurantOrderItems).values({id:cmd.body.id,...await acceptedLine(db,order,cmd.body,rules,false,prices)})
   }else if(cmd.operation==='line.update'||cmd.operation==='line.remove'){
     const current=await kitchenProjection(db,order,true)
     const line=current.items.find(i=>i.id===cmd.body.id)
     const quantity=cmd.operation==='line.remove'?0:cmd.body.quantity
     if(!line||line.sentQuantity>quantity)refuse('Submitted portion protected',409)
     await db.update(restaurantOrderItems).set({quantity}).where(and(eq(restaurantOrderItems.tenantId,tenantId),
       eq(restaurantOrderItems.orderId,order.id),eq(restaurantOrderItems.id,line.id)))
   }else{
     refuse('Unsupported offline operation',409)
   }
 }
 if(order.customerId){
   const [customer]=await db.select({id:customers.id}).from(customers).where(and(eq(customers.tenantId,tenantId),eq(customers.id,order.customerId),isNull(customers.archivedAt)))
   if(!customer)refuse('Invalid customer',409)
 }
 if(order.tableId){
   requireCompanyScreen(scope)
   const [table]=await lockDiningTables(db,tenantId,[order.tableId])
   if(order.orderType!=='dine_in'||!table?.isActive||(table.currentOrderId!==order.id &&
     (table.currentOrderId||!['available','reserved'].includes(table.status))))refuse('Table unavailable',409)
   if(table.currentOrderId!==order.id)await db.update(restaurantTables).set({currentOrderId:order.id,status:'occupied',occupiedAt:new Date()})
     .where(and(eq(restaurantTables.tenantId,tenantId),eq(restaurantTables.id,order.tableId)))
 }
 const {header,lines}=await priceBill(db,order,rules,{linkingCustomer})
 if(!lines.length)refuse('Empty bill',409)
 const {customerId,orderType,tableId,deliveryAddress,deliveryPhone,deliveryNotes}=order
 const [saved]=await db.update(restaurantOrders).set({...header,customerId,orderType,tableId,deliveryAddress,deliveryPhone,deliveryNotes,updatedAt:nextBillVersion})
   .where(and(eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.branchId,branchId),eq(restaurantOrders.id,order.id))).returning()
 if(cmd.operation!=='order.create')await syncOrderReadiness(db,tenantId,branchId,order.id)
 return kitchenProjection(db,saved)
}

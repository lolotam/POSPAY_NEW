import {and,asc,eq,gt} from 'drizzle-orm'
import {kitchenOrders,kitchenStationPortions,posOfflineReviews,type posOfflineActions} from '@/lib/db/schema'
import type {TenantDb} from '@/lib/db/tenant-context'

export async function disposable(db:TenantDb,record:typeof posOfflineActions.$inferSelect){
 if(!['confirmed','resolved'].includes(record.state))return false
 if(record.operation==='payment.verify'&&record.state==='confirmed'&&!record.saleId)return false
 const {tenantId,branchId,kitchenOrderId}=record
 if(record.operation==='sale.create'){
   const [pending]=await db.select({id:posOfflineReviews.id}).from(posOfflineReviews).where(and(
     eq(posOfflineReviews.tenantId,tenantId),eq(posOfflineReviews.branchId,branchId),eq(posOfflineReviews.actionId,record.id),
     gt(posOfflineReviews.unresolvedAmount,'0'))).limit(1)
   if(pending||record.state==='confirmed'&&!record.saleId)return false
 }
 if(kitchenOrderId){
   if(!record.restaurantOrderId)return false
   const [ticket]=await db.select({required:kitchenOrders.offlineDeliveryRequired,routingVersion:kitchenOrders.routingVersion}).from(kitchenOrders).where(and(
     eq(kitchenOrders.tenantId,tenantId),eq(kitchenOrders.id,kitchenOrderId),
     eq(kitchenOrders.restaurantOrderId,record.restaurantOrderId))).for('share')
   if(!ticket||ticket.required)return false
   if(ticket.routingVersion===1){
     const portions=await db.select({deliveryRequired:kitchenStationPortions.deliveryRequired}).from(kitchenStationPortions).where(and(
       eq(kitchenStationPortions.tenantId,tenantId),eq(kitchenStationPortions.branchId,branchId),
       eq(kitchenStationPortions.restaurantOrderId,record.restaurantOrderId),
       eq(kitchenStationPortions.kitchenOrderId,kitchenOrderId))).orderBy(asc(kitchenStationPortions.id)).for('share')
     if(!portions.length||portions.some(portion=>portion.deliveryRequired))return false
   }
 }
 return true
}

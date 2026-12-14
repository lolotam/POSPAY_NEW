import {and,eq,gt} from 'drizzle-orm'
import {kitchenOrders,posOfflineReviews,type posOfflineActions} from '@/lib/db/schema'
import type {TenantDb} from '@/lib/db/tenant-context'

export async function disposable(db:TenantDb,record:typeof posOfflineActions.$inferSelect){
 if(!['confirmed','resolved'].includes(record.state))return false
 const {tenantId,branchId,kitchenOrderId}=record
 if(record.operation==='sale.create'){
   const [pending]=await db.select({id:posOfflineReviews.id}).from(posOfflineReviews).where(and(
     eq(posOfflineReviews.tenantId,tenantId),eq(posOfflineReviews.branchId,branchId),eq(posOfflineReviews.actionId,record.id),
     gt(posOfflineReviews.unresolvedAmount,'0'))).limit(1)
   if(pending||record.state==='confirmed'&&!record.saleId)return false
 }
 if(kitchenOrderId){
   const [ticket]=await db.select({required:kitchenOrders.offlineDeliveryRequired}).from(kitchenOrders).where(and(
     eq(kitchenOrders.tenantId,tenantId),eq(kitchenOrders.id,kitchenOrderId),
     eq(kitchenOrders.restaurantOrderId,record.restaurantOrderId!))).for('share')
   if(!ticket||ticket.required)return false
 }
 return true
}

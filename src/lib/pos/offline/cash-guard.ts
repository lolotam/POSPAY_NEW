import {and,eq,inArray,isNull,sql,asc} from 'drizzle-orm'
import {posOfflineActions,restaurantOrders,posOpeningEntries} from '@/lib/db/schema'
import {requireBranchAccess} from '@/lib/branches/scope'
import type {TenantDb} from '@/lib/db/tenant-context'
import type {PreparedCommand} from '@/lib/validation/schemas/offline-pos'
import {refuse} from '../restaurant-bill'

export async function lockCashIdentity(db:TenantDb,tenantId:string,clientOrderId:string){
 await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${tenantId+':offline-cash:'+clientOrderId},0))`)
}
// Caller already authenticated the branch of the installation, including protected intake.
export async function bindCashGuard(db:TenantDb,tenantId:string,branchId:string,clientOrderId:string){
 await lockCashIdentity(db,tenantId,clientOrderId)
 const [row]=await db.select().from(posOfflineActions).where(and(eq(posOfflineActions.tenantId,tenantId),
   eq(posOfflineActions.branchId,branchId),eq(posOfflineActions.clientOrderId,clientOrderId),eq(posOfflineActions.operation,'sale.create'),
   inArray(posOfflineActions.state,['prepared_uncertain','conflict','quarantined']))).orderBy(asc(posOfflineActions.receivedAt)).limit(1)
 if(!row)return
 const cmd=row.requestBody as PreparedCommand
 const [opening]=await db.select({branchId:posOpeningEntries.branchId}).from(posOpeningEntries).where(and(
   eq(posOpeningEntries.tenantId,tenantId),eq(posOpeningEntries.branchId,branchId),eq(posOpeningEntries.id,row.posOpeningEntryId),
   eq(posOpeningEntries.posProfileId,row.posProfileId),eq(posOpeningEntries.userId,row.userId),
   eq(posOpeningEntries.warehouseId,row.warehouseId))).for('update')
 if(!opening)refuse('INVALID_OPENING',409)
 const [order]=await db.select().from(restaurantOrders).where(and(eq(restaurantOrders.tenantId,tenantId),
    eq(restaurantOrders.branchId,branchId),cmd.restaurantOrderId?eq(restaurantOrders.id,cmd.restaurantOrderId):
      eq(restaurantOrders.clientOrderId,clientOrderId))).for('update')
 if(!order||(order.clientOrderId??order.id)!==clientOrderId)return
 requireBranchAccess({mode:'scoped',branchIds:[branchId]},order.branchId)
 await db.update(posOfflineActions).set({restaurantOrderId:order.id}).where(and(
   eq(posOfflineActions.tenantId,tenantId),eq(posOfflineActions.branchId,branchId),eq(posOfflineActions.id,row.id)))
 if(!order.saleId&&!order.pendingOfflineActionId)await db.update(restaurantOrders).set({pendingOfflineActionId:row.id}).where(and(
   eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.branchId,branchId),eq(restaurantOrders.id,order.id),
   isNull(restaurantOrders.saleId),isNull(restaurantOrders.pendingOfflineActionId)))
}

import {lockBranchTableBills} from '../open-table-bills'
import {and,eq,inArray,isNull,sql,asc} from 'drizzle-orm'
import {posOfflineActions,posOfflineReviews,restaurantOrders,posOpeningEntries} from '@/lib/db/schema'
import {requireBranchAccess} from '@/lib/branches/scope'
import type {TenantDb} from '@/lib/db/tenant-context'
import type {PreparedCommand} from '@/lib/validation/schemas/offline-pos'
import {refuse} from '../restaurant-bill'

export async function lockCashIdentity(db:TenantDb,tenantId:string,clientOrderId:string){
 await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${tenantId.toLowerCase()+':offline-cash:'+clientOrderId.toLowerCase()},0))`)
}
// Take every affected bill identity in stable order before locking any device
// or business row. A bill can reference a different originating installation.
export async function lockCashIdentities(db:TenantDb,tenantId:string,ids:string[]){
 for(const id of [...new Set(ids.map(id=>id.toLowerCase()))].sort())await lockCashIdentity(db,tenantId,id)
}
// Sort in PostgreSQL so reverse upload order cannot reverse the lock order.
export async function lockBatchOpenings(db:TenantDb,tenantId:string,branchId:string,ids:string[]){
 const unique=[...new Set(ids)]
 if(!unique.length)return
 await db.select({id:posOpeningEntries.id}).from(posOpeningEntries).where(and(
   eq(posOpeningEntries.tenantId,tenantId),eq(posOpeningEntries.branchId,branchId),
   inArray(posOpeningEntries.id,unique))).orderBy(asc(posOpeningEntries.id)).for('no key update')
}
// Discover the immutable bill key without taking a row lock. Callers re-read
// and validate the review revision FOR UPDATE after acquiring the bill lock.
export async function lockReviewIdentity(db:TenantDb,tenantId:string,reviewId:string){
 const [bill]=await db.select({key:posOfflineActions.clientOrderId}).from(posOfflineReviews)
   .innerJoin(posOfflineActions,and(eq(posOfflineActions.tenantId,tenantId),
     eq(posOfflineActions.branchId,posOfflineReviews.branchId),eq(posOfflineActions.id,posOfflineReviews.actionId)))
   .where(and(eq(posOfflineReviews.tenantId,tenantId),eq(posOfflineReviews.id,reviewId)))
 if(!bill)return false
 await lockCashIdentity(db,tenantId,bill.key)
 return true
}
// Caller already authenticated the branch of the installation, including protected intake.
export async function bindCashGuard(db:TenantDb,tenantId:string,branchId:string,clientOrderId:string){
 const [row]=await db.select().from(posOfflineActions).where(and(eq(posOfflineActions.tenantId,tenantId),
   eq(posOfflineActions.branchId,branchId),eq(posOfflineActions.clientOrderId,clientOrderId),inArray(posOfflineActions.operation,['sale.create','payment.verify']),
   inArray(posOfflineActions.state,['prepared_uncertain','conflict','quarantined']))).orderBy(asc(posOfflineActions.receivedAt)).limit(1)
 if(!row)return
 const cmd=row.requestBody as PreparedCommand
 const [opening]=await db.select({branchId:posOpeningEntries.branchId}).from(posOpeningEntries).where(and(
   eq(posOpeningEntries.tenantId,tenantId),eq(posOpeningEntries.branchId,branchId),eq(posOpeningEntries.id,row.posOpeningEntryId),
   eq(posOpeningEntries.posProfileId,row.posProfileId),eq(posOpeningEntries.userId,row.userId),
   eq(posOpeningEntries.warehouseId,row.warehouseId))).for('no key update')
 if(!opening)refuse('INVALID_OPENING',409)
 await lockBranchTableBills(db,tenantId,branchId)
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

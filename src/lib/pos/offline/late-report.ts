import {and,eq,inArray} from 'drizzle-orm'
import {posOfflineActions as actions,posOfflineActionEvents as events,posClosingEntries as closings,sales} from '@/lib/db/schema'
import {requirePermission} from '@/lib/auth/roles'
import {scopeOf} from '@/lib/branches/scope'
import type {Context} from './device'

// Only immutable, approved events for the caller's already scoped closings.
// Keep this projection separate from the submitted drawer calculations.
export async function lateSales(db:Context['db'],session:Context['session'],closingIds:string[]){
 if(!closingIds.length)return []
 const tenantId=session.user.tenantId
 const canViewLedger=scopeOf(session).mode==='company'&&!requirePermission(session,'manageAccounting')
 const rows=await db.select({
   saleId:sales.id,invoiceNo:sales.invoiceNo,offlineReceiptNo:sales.offlineReceiptNo,
   openingEntryId:closings.openingEntryId,closingEntryId:closings.id,branchId:closings.branchId,
   amount:events.saleAmount,currency:events.currency,cashAlreadyCounted:events.cashAlreadyCounted,
   cashReceivedSeparately:events.cashReceivedSeparately,adjustmentVoucherId:events.adjustmentVoucherId,
   capturedAt:actions.capturedAt,receivedAt:actions.receivedAt,decidedAt:events.recordedAt,decidedBy:events.actorUserId,autoPostSales:events.autoPostSales,details:events.details,
 }).from(events).innerJoin(actions,and(eq(actions.tenantId,tenantId),eq(actions.id,events.actionId),
      eq(actions.branchId,events.branchId),eq(actions.saleId,events.saleId)))
   .innerJoin(closings,and(eq(closings.tenantId,tenantId),eq(closings.id,events.closingEntryId),
      eq(closings.branchId,events.branchId),eq(closings.openingEntryId,events.openingEntryId)))
   .innerJoin(sales,and(eq(sales.tenantId,tenantId),eq(sales.id,events.saleId),eq(sales.branchId,events.branchId),
      eq(sales.posOpeningEntryId,events.openingEntryId)))
   .where(and(eq(events.tenantId,tenantId),eq(events.eventType,'late_sale_reconciled'),inArray(closings.id,closingIds)))
   .orderBy(closings.id,sales.invoiceNo)
 return rows.map(({details,...row})=>({...row,canViewLedger,tender:(details as {tender:string}).tender,
   terminalReference:(details as {terminalReference?:string}).terminalReference,
   historicalCashier:(details as {historicalCashier:string}).historicalCashier,evidenceReference:(details as {evidenceReference:string}).evidenceReference}))
}

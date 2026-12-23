import {sumMoney} from '@/lib/money'
import {and,eq,inArray,sql} from 'drizzle-orm'
import {activityLogs as logs,posOfflineActions as actions,posOfflineActionEvents as events,posClosingEntries as closings,sales} from '@/lib/db/schema'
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
   serviceAmount:sales.serviceAmount,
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
 // Split reviews are recorded under the order lock. A later collection
 // belongs to the receipt opening even when its invoice is from another day.
 const reviewed=await db.select({
   saleId:sales.id,invoiceNo:sales.invoiceNo,offlineReceiptNo:sales.offlineReceiptNo,
   serviceAmount:sales.serviceAmount,
   openingEntryId:closings.openingEntryId,closingEntryId:closings.id,branchId:closings.branchId,
   decidedAt:logs.createdAt,decidedBy:logs.userId,metadata:logs.metadata,
 }).from(logs).innerJoin(closings,and(eq(closings.tenantId,tenantId),inArray(closings.id,closingIds),
   sql`${closings.id}::text=${logs.metadata}->'late'->>'closingEntryId'
    and ${closings.branchId}::text=${logs.metadata}->>'branchId'
    and ${closings.openingEntryId}::text=${logs.metadata}->'late'->>'openingEntryId'`))
   .innerJoin(sales,and(eq(sales.tenantId,tenantId),eq(sales.branchId,closings.branchId),
     eq(sales.restaurantOrderId,logs.entityId),sql`${sales.id}::text=${logs.metadata}->'closed'->>'saleId'`))
   .where(and(eq(logs.tenantId,tenantId),eq(logs.entityType,'restaurant_order'),
     sql`${logs.metadata}->'closed'->>'state'='applied' and ${logs.metadata} ? 'late'`))
 const split=reviewed.map(({metadata,...row})=>{
   const {late,attempt,command,closed}=metadata as {
     late:{amount:string;cashAlreadyCounted:string;cashReceivedSeparately:string;autoPostSales:boolean;adjustmentVoucherId:string|null}
     attempt:{actor:string;terms:{currency:string;operation?:string;payments:{method:string}[]}}
     command:{evidenceReference:string;terminalResults:{reference:string}[]};closed:{paymentId?:string|null}}
   const isLaterCollection=Boolean(closed.paymentId)||attempt.terms.operation==='later_collection'
   return {...row,...late,canViewLedger,currency:attempt.terms.currency,historicalCashier:attempt.actor,
     serviceAmount:isLaterCollection?null:row.serviceAmount,
     paymentId:closed.paymentId||undefined,tender:attempt.terms.payments.map(p=>p.method).join(' + '),
     terminalReference:command.terminalResults.map(p=>p.reference).join(', '),evidenceReference:command.evidenceReference}
 })
 return [...split,...rows.map(({details,...row})=>({...row,canViewLedger,tender:(details as {tender:string}).tender,
   terminalReference:(details as {terminalReference?:string}).terminalReference,
   historicalCashier:(details as {historicalCashier:string}).historicalCashier,evidenceReference:(details as {evidenceReference:string}).evidenceReference}))]
}

export async function priorLateCash(db:Context['db'],tenantId:string,branchId:string,closingEntryId:string,currency:string){
 const [offline]=await db.select({used:sql<string>`coalesce(sum(${events.cashAlreadyCounted}),0)::text`}).from(events)
   .where(and(eq(events.tenantId,tenantId),eq(events.branchId,branchId),
     eq(events.closingEntryId,closingEntryId),eq(events.eventType,'late_sale_reconciled')))
 const [split]=await db.select({used:sql<string>`coalesce(sum((${logs.metadata}->'late'->>'cashAlreadyCounted')::numeric),0)::text`})
   .from(logs).where(and(eq(logs.tenantId,tenantId),eq(logs.entityType,'restaurant_order'),
     sql`${logs.metadata}->>'branchId'=${branchId} and ${logs.metadata}->'late'->>'closingEntryId'=${closingEntryId}`))
 return sumMoney([offline.used,split.used],currency)
}

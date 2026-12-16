import {and,eq,gte,lt,inArray,sql} from 'drizzle-orm'
import type {TenantDb} from '@/lib/db/tenant-context'
import {restaurantOrderItemVoids as facts,users,posClosingEntries} from '@/lib/db/schema'
import {addMoney,sumMoney,roundMoney} from '@/lib/money'

type Audience={openingId:string;actor:string;branchId:string;closingId?:string} |
  {branchIds?:readonly string[]|null;from:Date;untilExclusive:Date}

export async function restaurantVoidSummary(db:TenantDb,tenantId:string,currency:string,scope:Audience){
 const membership='openingId' in scope ?
   and(eq(facts.posOpeningEntryId,scope.openingId),eq(facts.branchId,scope.branchId),eq(facts.voidedBy,scope.actor)) :
   and(gte(facts.voidedAt,scope.from),scope.branchIds?inArray(facts.branchId,[...scope.branchIds]):undefined)
 // The closing column stores a UTC wall time and withdrawal facts store instants.
 // Compare in PostgreSQL to avoid a local-time conversion or loss of precision in the driver.
 const cutoff='openingId' in scope ? scope.closingId ? sql`${facts.voidedAt} <= (
    select ${posClosingEntries.closingTime} at time zone 'UTC' from ${posClosingEntries}
    where ${posClosingEntries.id}=${scope.closingId} and ${posClosingEntries.tenantId}=${tenantId}
      and ${posClosingEntries.openingEntryId}=${scope.openingId}
      and ${posClosingEntries.branchId}=${scope.branchId} and ${posClosingEntries.status}<>'cancelled'
 )` : undefined : lt(facts.voidedAt,scope.untilExclusive)
 const groups=await db.select({
   userId:facts.voidedBy,userName:users.fullName,value:sql<string>`sum(${facts.value})::text`,
   portions:sql<string>`sum(${facts.quantity})::text`,
 }).from(facts).innerJoin(users,and(eq(users.tenantId,tenantId),eq(users.id,facts.voidedBy)))
   .where(and(eq(facts.tenantId,tenantId),membership,cutoff))
   .groupBy(facts.correctionId,facts.restaurantOrderItemId,facts.voidedBy,users.fullName)
   .orderBy(users.fullName,facts.voidedBy)
 const actors=new Map<string,{userId:string;userName:string;count:number;value:string}>()
 for(const group of groups){
   const row=actors.get(group.userId)??{userId:group.userId,userName:group.userName,count:0,value:roundMoney('0',currency)}
   row.count++
   row.value=addMoney(row.value,group.value,currency)
   actors.set(group.userId,row)
 }
 const sentItemVoidsByUser=[...actors.values()]
 return {sentItemVoidsByUser,sentItemVoidCount:groups.length,
   sentItemVoidValue:sumMoney(sentItemVoidsByUser.map(row=>row.value),currency)}
}

import {and,eq,asc,lte} from 'drizzle-orm'
import {posOfflineActions} from '@/lib/db/schema'
import type {Context} from './device'
import {digest} from './device'
import {canonical} from './queue'
type Row=typeof posOfflineActions.$inferSelect

export async function chainFor(c:Pick<Context,'db'|'tenantId'>,row:Row){
 const rows=await c.db.select().from(posOfflineActions).where(and(eq(posOfflineActions.tenantId,c.tenantId),
   eq(posOfflineActions.deviceId,row.deviceId),eq(posOfflineActions.userId,row.userId),eq(posOfflineActions.branchId,row.branchId),
   eq(posOfflineActions.clientOrderId,row.clientOrderId),eq(posOfflineActions.posOpeningEntryId,row.posOpeningEntryId),
   lte(posOfflineActions.deviceSequence,row.deviceSequence))).orderBy(asc(posOfflineActions.deviceSequence))
 const required=new Set([row.id])
 for(const item of [...rows].reverse()){
   if(required.has(item.id))for(const dependency of item.dependsOn as string[])required.add(dependency)
 }
 const selected=rows.filter(item=>required.has(item.id))
 const complete=required.size===selected.length&&selected.every((item,i)=>{
   const parents=item.dependsOn as string[]
   return (i===0?!parents.length:parents.at(-1)===selected[i-1].id)&&parents.every(id=>selected.slice(0,i).some(p=>p.id===id))
 })
 const entries=selected.map(a=>({actionId:a.id,deviceSequence:String(a.deviceSequence),commandDigest:a.commandDigest,dependsOn:a.dependsOn}))
 return {rows:selected,complete,hash:digest(canonical(entries))}
}

import {and,eq} from 'drizzle-orm'
import {items,modifiers} from '@/lib/db/schema'
import {addMoney,compareMoney,sumMoney} from '@/lib/money'
import type {PreparedCommand} from '@/lib/validation/schemas/offline-pos'
import {preparedBody} from '@/lib/validation/schemas/offline-pos'
import type {Context} from './device'
import {keyRing} from './signing'
import {signedPayload} from './credential'
import {refuse} from '../restaurant-bill'

type Price={id:string,price:string,taxTemplateId:string|null,taxInclusive:boolean|null}
type Link={id:string,price:string,itemId:string}
export async function historical(c:Context,cmd:PreparedCommand){
 const {publicKeys}=keyRing()
 const invalid=()=>refuse('PRICE_UNPROVEN',409)
 const manifest=await signedPayload<{grantId:string,snapshotId:string,deviceId:string,openingId:string,currency:string}>(
   cmd.evidence.manifest,publicKeys,'pos-snapshot',c.origin).catch(invalid)
 const proof=await signedPayload<{snapshotId:string,grantId:string,tenantId:string,posProfileId:string,currency:string,
   prices:Price[],links:Link[]}>(cmd.evidence.prices,publicKeys,'pos-prices',c.origin).catch(invalid)
 if(manifest.snapshotId!==cmd.snapshotId||manifest.deviceId!==cmd.deviceId||manifest.grantId!==cmd.grantId||
  manifest.openingId!==cmd.scope.openingId||proof.snapshotId!==cmd.snapshotId||proof.grantId!==cmd.grantId||
  proof.tenantId!==c.tenantId||proof.posProfileId!==cmd.scope.posProfileId||proof.currency!==manifest.currency)invalid()
 const parsed=preparedBody.parse(cmd)
 const lines=parsed.operation==='order.create'?parsed.body.items:parsed.operation==='line.add'?[parsed.body]:[]
 // The signed snapshot fixes the price. Current catalog values are point-in-time
 // eligibility checks and audit comparisons. Stock is locked by settlement.
 const changes=[]
 for(const line of lines){
   const prior=proof.prices.find(p=>p.id===line.itemId)
   const [item]=await c.db.select().from(items).where(and(eq(items.tenantId,c.tenantId),eq(items.id,line.itemId),eq(items.isActive,true)))
   if(!prior||!item||item.taxTemplateId!==prior.taxTemplateId||prior.taxInclusive!==item.taxInclusive)return invalid()
   const selected=[],current=[]
   for(const mod of line.modifiers??[]){
     const old=proof.links.find(m=>m.itemId===line.itemId&&m.id===mod.id)
     const [now]=await c.db.select().from(modifiers).where(and(eq(modifiers.tenantId,c.tenantId),eq(modifiers.id,mod.id),eq(modifiers.isActive,true)))
     if(!old||!now)return invalid()
     selected.push(old.price);current.push(now.price)
   }
   const price=addMoney(prior.price,sumMoney(selected,proof.currency),proof.currency)
   if(compareMoney(price,line.unitPrice,proof.currency)!==0)invalid()
   changes.push({captured:price,current:addMoney(item.sellingPrice,sumMoney(current,proof.currency),proof.currency),quantity:line.quantity,
     itemId:line.itemId,lineId:line.id,deviceId:cmd.deviceId,userId:cmd.scope.userId,capturedAt:cmd.capturedAt,modifiers:selected})
 }
 return {changes,links:proof.links}
}

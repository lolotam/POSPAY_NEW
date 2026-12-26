import {and,eq} from 'drizzle-orm'
import {items,modifiers,tenants,posOfflineActionEvents} from '@/lib/db/schema'
import {addMoney,compareMoney,sumMoney} from '@/lib/money'
import {requireBranchAccess,scopeOf} from '@/lib/branches/scope'
import type {PreparedCommand} from '@/lib/validation/schemas/offline-pos'
import {preparedBody} from '@/lib/validation/schemas/offline-pos'
import type {Context} from './device'
import {keyRing} from './signing'
import {signedPayload} from './credential'
import {refuse} from '../restaurant-bill'
import {buildOfflineServicePolicy,parseOfflineServicePolicy} from './service-evidence'
import {parseOfflineKitchenRouting,type OfflineKitchenRoutingSnapshot} from './station-receipts'

type Price={id:string,price:string,taxTemplateId:string|null,taxInclusive:boolean|null}
type Link={id:string,price:string,itemId:string}
type RoutingProof={snapshotId:string,grantId:string,tenantId:string,posProfileId:string,currency:string,
  prices:Price[],kitchenRouting?:unknown}
function routingFromProof(proof:Pick<RoutingProof,'prices'|'kitchenRouting'>,branchId:string):OfflineKitchenRoutingSnapshot|undefined{
  if(proof.kitchenRouting===undefined)return undefined
  const parsed=parseOfflineKitchenRouting(proof.kitchenRouting)
  const unproven=()=>refuse('KITCHEN_ROUTING_UNPROVEN',409,'KITCHEN_ROUTING_UNPROVEN')
  if(!parsed||parsed.branchId!==branchId)return unproven()
  if(parsed.enabled){
    if(!Array.isArray(proof.prices))return unproven()
    if(!proof.prices.every(item=>parsed.routes.some(route=>route.itemId===item.id)))return unproven()
  }
  return parsed
}
export async function verifyRoutingProvenance(c:Context,cmd:PreparedCommand):Promise<OfflineKitchenRoutingSnapshot|undefined>{
  const {publicKeys}=keyRing()
  const invalid=()=>refuse('PRICE_UNPROVEN',409)
  const manifest=await signedPayload<{grantId:string,snapshotId:string,deviceId:string,openingId:string,currency:string}>(
    cmd.evidence.manifest,publicKeys,'pos-snapshot',c.origin).catch(invalid)
  const proof=await signedPayload<RoutingProof>(cmd.evidence.prices,publicKeys,'pos-prices',c.origin).catch(invalid)
  if(manifest.snapshotId!==cmd.snapshotId||manifest.deviceId!==cmd.deviceId||manifest.grantId!==cmd.grantId||
    manifest.openingId!==cmd.scope.openingId||proof.snapshotId!==cmd.snapshotId||proof.grantId!==cmd.grantId||
    proof.tenantId!==c.tenantId||proof.posProfileId!==cmd.scope.posProfileId||proof.currency!==manifest.currency)invalid()
  return routingFromProof(proof,cmd.scope.branchId)
}
export async function historical(c:Context,cmd:PreparedCommand){
 const {publicKeys}=keyRing()
 const invalid=()=>refuse('PRICE_UNPROVEN',409)
 const manifest=await signedPayload<{grantId:string,snapshotId:string,deviceId:string,openingId:string,currency:string}>(
   cmd.evidence.manifest,publicKeys,'pos-snapshot',c.origin).catch(invalid)
 const proof=await signedPayload<RoutingProof & {links:Link[],service?:unknown}>(cmd.evidence.prices,publicKeys,'pos-prices',c.origin).catch(invalid)
 const service=proof.service===undefined?undefined:parseOfflineServicePolicy(proof.service)
 if(service===null || service && service.currency!==proof.currency)
   refuse('SERVICE_CHARGE_OFFLINE_UNAVAILABLE',409,'SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
 if(manifest.snapshotId!==cmd.snapshotId||manifest.deviceId!==cmd.deviceId||manifest.grantId!==cmd.grantId||
  manifest.openingId!==cmd.scope.openingId||proof.snapshotId!==cmd.snapshotId||proof.grantId!==cmd.grantId||
  proof.tenantId!==c.tenantId||proof.posProfileId!==cmd.scope.posProfileId||proof.currency!==manifest.currency)invalid()
 const kitchenRouting=routingFromProof(proof,cmd.scope.branchId)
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
 // The action and its audit commit together, including when a reviewer applies it.
 if(parsed.operation==='order.create'&&service){
   const [tenant]=await c.db.select({businessType:tenants.businessType,currency:tenants.currency,
     enabled:tenants.serviceChargeEnabled,rateBps:tenants.serviceChargeRateBps,revision:tenants.serviceChargeRevision})
     .from(tenants).where(eq(tenants.id,c.tenantId))
   if(!tenant)return invalid()
   const current=buildOfflineServicePolicy(tenant)
   if(!current||current.enabled!==service.enabled||current.rateBps!==service.rateBps||
      current.revision!==service.revision||current.eligible!==service.eligible||current.currency!==service.currency){
     requireBranchAccess(scopeOf(c.session),cmd.scope.branchId)
     await c.db.insert(posOfflineActionEvents).values({tenantId:c.tenantId,branchId:cmd.scope.branchId,
       actionId:cmd.actionId,actorUserId:c.userId,eventType:'service_policy_diff',
       details:{captured:service,current:current??tenant,snapshotId:cmd.snapshotId}})
   }
 }
 return {changes,links:proof.links,service,kitchenRouting}
}

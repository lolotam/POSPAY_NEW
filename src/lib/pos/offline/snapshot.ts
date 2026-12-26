import {loadDeliveryDecisionSource} from '../delivery/decision'
import {loadDeliveryBranchContext} from '../delivery/policy'
import {creditCapacity} from '@/lib/customers/credit-limit'
import {compareMoney,subMoney,roundMoney} from '@/lib/money'
import {posOfflineCreditAllocations as allocations} from '@/lib/db/schema'
import {revokeBindings} from './device'
import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { and,eq,inArray,isNull } from 'drizzle-orm'
import type { z } from 'zod'
import { resolveBranch } from '@/lib/branches/operations'
import { scopeOf } from '@/lib/branches/scope'
import { requirePermission } from '@/lib/auth/roles'
import { orderTypeAccess } from '@/lib/pos/restaurant-order-type-access'
import { amount } from '@/lib/pos/restaurant-bill'
import { items, tenants, warehouses, posOpeningEntries, posProfiles, posProfilePaymentMethods, posProfileItemGroups, customers,
  modifierGroups, modifiers, modifierGroupItems, taxTemplates, taxTemplateItems, restaurantOrders, restaurantTables,
  posOfflineGrants as grants, posOfflineCredentials as credentials, posOfflineDevices as devices } from '@/lib/db/schema'
import { projectOrders } from '../restaurant-kitchen'
import { lockKitchenRouting } from '../kitchen-stations'
import { KitchenRoutingError, loadRoutingContext } from '../kitchen-routing'
import { OFFLINE_KITCHEN_ROUTING_VERSION, buildDisabledOfflineKitchenRouting, buildOfflineKitchenRouting,
  type OfflineKitchenRoutingSnapshot } from './station-receipts'
import type { downloadRequest, readyRequest, gapRequest } from '@/lib/validation/schemas/offline-pos'
import { audit, consume, type Context, deviceWhere, digest, fail, locked, orderingAccess, profile, retry } from './device'
import { signedPayload } from './credential'
import { keyRing, signed } from './signing'
import { buildOfflineServicePolicy, OFFLINE_SERVICE_EVIDENCE_VERSION } from './service-evidence'

export async function preparedRegister(c:Context,input:Pick<z.infer<typeof downloadRequest>,'deviceId'|'grantId'|'grant'>){
  const {db,tenantId,userId}=c
  orderingAccess(c)
  const d=await locked(c,input.deviceId)
  const {branchId,posProfileId}=d
  if(d.storageGap)return fail(409,'RECONCILIATION_REQUIRED')
  const [grant]=await db.select().from(grants).where(and(eq(grants.tenantId,tenantId),eq(grants.branchId,branchId),
    eq(grants.id,input.grantId),eq(grants.deviceId,d.id),eq(grants.userId,userId),isNull(grants.revokedAt))).for('share')
  if(!grant || grant.membershipId!==c.membershipId || grant.grantVersion!==d.grantVersion ||
    grant.expiresAt.getTime()<=Date.now() || digest(input.grant)!==grant.grantDigest)return fail()
  const keys=keyRing()
  const claims=await signedPayload<{jti:string}>(input.grant,keys.publicKeys,'offline-pos',c.origin).catch(()=>fail())
  if(claims.jti!==grant.id)return fail()
  const [binding]=await db.select({id:credentials.id}).from(credentials).where(and(eq(credentials.tenantId,tenantId),
    eq(credentials.id,grant.credentialId),eq(credentials.userId,userId),eq(credentials.deviceId,d.id),
    eq(credentials.version,grant.credentialVersion),isNull(credentials.revokedAt))).for('share')
  if(!binding)return fail()
  const registered=await profile(c,branchId,posProfileId,true)
  return {d,grant,registered}
}

async function facts(c:Context,input:z.infer<typeof downloadRequest>){
  const {db,tenantId,userId}=c
  const {d,grant,registered}=await preparedRegister(c,input)
  const {branchId,posProfileId}=d
  const shift=await resolveBranch(db,tenantId,{kind:'shift',actorUserId:userId,openingEntryId:input.openingId})
    .catch(()=>fail(409,'OPEN_SHIFT_REQUIRED'))
  if(shift.kind!=='shift' || shift.branchId!==branchId || shift.posProfileId!==posProfileId ||
    shift.warehouseId!==registered.warehouseId || registered.activityId!==d.activityId)return fail(409,'REGISTER_MISMATCH')
  const [warehouse]=await db.select({entryNumber:posOpeningEntries.entryNumber}).from(warehouses)
    .innerJoin(posOpeningEntries,and(eq(posOpeningEntries.tenantId,tenantId),eq(posOpeningEntries.branchId,branchId),
      eq(posOpeningEntries.id,shift.openingEntryId),eq(posOpeningEntries.warehouseId,warehouses.id)))
    .where(and(eq(warehouses.tenantId,tenantId),
    eq(warehouses.id,shift.warehouseId),eq(warehouses.branchId,branchId),eq(warehouses.isActive,true)))
  const [company]=await db.select({slug:tenants.slug,name:tenants.name,currency:tenants.currency,dateFormat:tenants.dateFormat,
    timeFormat:tenants.timeFormat,timezone:tenants.timezone,taxRate:tenants.taxRate,taxInclusive:tenants.taxInclusive,
    revision:tenants.posOfflineSettingsRevision,businessType:tenants.businessType,
    serviceChargeEnabled:tenants.serviceChargeEnabled,serviceChargeRateBps:tenants.serviceChargeRateBps,
    serviceChargeRevision:tenants.serviceChargeRevision}).from(tenants).where(eq(tenants.id,tenantId))
  if(!warehouse || !company || !['KWD','BHD','OMR','SAR','AED','QAR'].includes(company.currency))return fail(409,'SNAPSHOT_INCOMPLETE')
  return {d,grant,shift:{...shift,entryNumber:warehouse.entryNumber},company}
}

export async function download(c:Context,input:z.infer<typeof downloadRequest>){
  const {db,tenantId,userId}=c
  const {d,grant,shift,company}=await facts(c,input)
  await consume(c,input,'prepare',d)
  const {branchId,posProfileId}=d
  const routingStates=await lockKitchenRouting(db,tenantId,scopeOf(c.session),[branchId],'shared')
  const routingState=routingStates.get(branchId.toLowerCase())
  if(!routingState)return fail(409,'SNAPSHOT_INCOMPLETE')
  const [rules]=await db.select().from(posProfiles).where(and(eq(posProfiles.tenantId,tenantId),eq(posProfiles.branchId,branchId),eq(posProfiles.id,posProfileId)))
  const payments=await db.select({method:posProfilePaymentMethods.paymentMethod}).from(posProfilePaymentMethods)
    .where(and(eq(posProfilePaymentMethods.tenantId,tenantId),eq(posProfilePaymentMethods.posProfileId,posProfileId)))
  const groups=await db.select({id:posProfileItemGroups.categoryId}).from(posProfileItemGroups)
    .where(and(eq(posProfileItemGroups.tenantId,tenantId),eq(posProfileItemGroups.posProfileId,posProfileId)))
  const menu=await db.select({id:items.id,name:items.name,sku:items.sku,price:items.sellingPrice,group:items.categoryId,
    taxTemplateId:items.taxTemplateId,taxInclusive:items.taxInclusive,version:items.updatedAt}).from(items)
    .where(and(eq(items.tenantId,tenantId),eq(items.isActive,true),eq(items.isGiftCard,false),
      groups.length?inArray(items.categoryId,groups.map(g=>g.id)):undefined))
  if(!payments.length || !menu.length)return fail(409,'SNAPSHOT_INCOMPLETE')
  let kitchenRouting: OfflineKitchenRoutingSnapshot | null
  if(company.businessType==='restaurant' && routingState.enabled){
    const routing=await loadRoutingContext(db,tenantId,branchId,menu.map(item=>item.id)).catch(error=>{
      if(error instanceof KitchenRoutingError)return fail(409,'SNAPSHOT_INCOMPLETE')
      throw error
    })
    kitchenRouting=buildOfflineKitchenRouting({branchId,enabled:true,revision:routingState.revision,
      stations:routing.stations,routes:routing.routes,itemIds:menu.map(item=>item.id)})
  }else{
    kitchenRouting=buildDisabledOfflineKitchenRouting(branchId,routingState.revision)
  }
  if(!kitchenRouting)return fail(409,'SNAPSHOT_INCOMPLETE')
  const taxes=await db.select({id:taxTemplates.id,name:taxTemplateItems.taxName,rate:taxTemplateItems.rate,included:taxTemplateItems.includedInPrice})
    .from(taxTemplates).innerJoin(taxTemplateItems,and(eq(taxTemplateItems.taxTemplateId,taxTemplates.id),eq(taxTemplateItems.tenantId,tenantId)))
    .where(and(eq(taxTemplates.tenantId,tenantId),eq(taxTemplates.isActive,true)))
  const snapshotId=randomUUID()
  const prices=menu.map(item=>{
    if(!item.price || (item.taxTemplateId && !taxes.some(t=>t.id===item.taxTemplateId)))return fail(409,'SNAPSHOT_INCOMPLETE')
    amount(item.price,company.currency)
    return {...item,snapshotId,tenantId,branchId,currency:company.currency}
  })
  const links=await db.select({itemId:modifierGroupItems.itemId,groupId:modifierGroups.id,group:modifierGroups.name,
    id:modifiers.id,name:modifiers.name,price:modifiers.price}).from(modifierGroupItems)
    .innerJoin(modifierGroups,and(eq(modifierGroups.tenantId,tenantId),eq(modifierGroups.id,modifierGroupItems.modifierGroupId),eq(modifierGroups.isActive,true)))
    .innerJoin(modifiers,and(eq(modifiers.tenantId,tenantId),eq(modifiers.groupId,modifierGroups.id),eq(modifiers.isActive,true)))
    .where(and(eq(modifierGroupItems.tenantId,tenantId),inArray(modifierGroupItems.itemId,menu.map(i=>i.id))))
  const orders=await db.select().from(restaurantOrders).where(and(eq(restaurantOrders.tenantId,tenantId),
    eq(restaurantOrders.branchId,branchId),isNull(restaurantOrders.saleId),inArray(restaurantOrders.status,['open','closed'])))
  // The bills of the snapshot are the bills of the order types the person may
  // take: the waiter never opens the takeaway of the counter, and the counter
  // never opens the table of the waiter. The rule fails closed: a person who
  // may take no order type at all gets no bill.
  const allowedTypes=orderTypeAccess(c.session).types
  const permittedOrders=allowedTypes.length?orders.filter(order=>allowedTypes.includes(order.orderType)):[]
  const bills=(await projectOrders(db,tenantId,permittedOrders)).map(order=>{
    const {deliveryDecision,...bill}=order
    void deliveryDecision
    const confirmed=order.orderType==='delivery'&&!order.splitMode&&order.deliveryAcceptedAt&&
      (order.deliveryPolicyState==='manual'||order.deliveryPolicyState==='accepted')&&order.deliveryDecisionRevision>0
    return {...bill,deliveryEvidence:confirmed?{version:order.updatedAt.toISOString(),fee:order.deliveryFee}:undefined}
  })
  const source=allowedTypes.includes('delivery')?await loadDeliveryDecisionSource(db,tenantId,branchId):null
  const delivery=source&&{
    mode:source.policy?.isActive?'governed':'manual',revision:source.policy?.revision??null,
    timeZone:(await loadDeliveryBranchContext(db,tenantId,branchId))?.timeZone,
    areas:source.policy?.isActive?source.areas.filter(a=>a.isActive).map(({id,nameAr,nameEn,fee,minimumOrder,freeDeliveryFrom})=>
      ({id,nameAr,nameEn,fee,minimumOrder,freeDeliveryFrom})):[],
  }
  const tables=scopeOf(c.session).mode==='company' ? await db.select({id:restaurantTables.id,name:restaurantTables.name,status:restaurantTables.status})
    .from(restaurantTables).where(and(eq(restaurantTables.tenantId,tenantId),eq(restaurantTables.isActive,true))) : []
  const buyerIds=new Set(permittedOrders.flatMap(order=>order.customerId?[order.customerId]:[]))
  if(rules.defaultCustomerId)buyerIds.add(rules.defaultCustomerId)
  const permitted=buyerIds.size?await db.select({id:customers.id,name:customers.name,taxExempt:customers.taxExempt})
    .from(customers).where(and(eq(customers.tenantId,tenantId),inArray(customers.id,[...buyerIds]),isNull(customers.archivedAt))):[]
  if(rules.defaultCustomerId&&!permitted.some(buyer=>buyer.id===rules.defaultCustomerId))return fail(409,'SNAPSHOT_INCOMPLETE')
  const assigned=d.activeGenerationId?await db.select().from(allocations).where(and(
    eq(allocations.tenantId,tenantId),eq(allocations.branchId,branchId),eq(allocations.deviceId,d.id),
    eq(allocations.generationId,d.activeGenerationId),eq(allocations.currency,company.currency),
    eq(allocations.settingsRevision,BigInt(company.revision)),isNull(allocations.reconciledAt))):[]
  const assignedBuyers=assigned.length?await db.select({id:customers.id,name:customers.name,taxExempt:customers.taxExempt,
    limit:customers.creditLimit})
    .from(customers).where(and(eq(customers.tenantId,tenantId),inArray(customers.id,assigned.map(row=>row.customerId)),
      isNull(customers.archivedAt))).orderBy(customers.id).for('share'):[]
  // Do not renew authority after a reduction. Keep the original reservation for replay.
  const eligible=new Set<string>()
  for(const {limit,...buyer} of assignedBuyers){
    if(!limit||compareMoney(limit,'0',company.currency)<=0||
       !await creditCapacity(db,{tenantId,customerId:buyer.id,currency:company.currency,limit,increase:'0',mode:'sale'}))continue
    eligible.add(buyer.id)
    if(!permitted.some(row=>row.id===buyer.id))permitted.push(buyer)
  }
  const credit=eligible.size&&d.activeDeviceCap?{
    generationId:d.activeGenerationId,currency:company.currency,deviceCap:roundMoney(d.activeDeviceCap,company.currency),
    assignments:assigned.filter(row=>eligible.has(row.customerId)).map(row=>({customerId:row.customerId,allocationId:row.id,
      amount:subMoney(row.assignedAmount,row.consumedAmount,company.currency)})),
  }:undefined
  const service=buildOfflineServicePolicy({businessType:company.businessType,enabled:company.serviceChargeEnabled,
    rateBps:company.serviceChargeRateBps,revision:company.serviceChargeRevision,currency:company.currency})
  if(!service)return fail(409,'SNAPSHOT_INCOMPLETE')
  const {businessType:tenantBusinessType,serviceChargeEnabled:tenantServiceEnabled,serviceChargeRateBps:tenantServiceRate,
    serviceChargeRevision:tenantServiceRevision,...companyFacts}=company
  void tenantBusinessType;void tenantServiceEnabled;void tenantServiceRate;void tenantServiceRevision
  const content={credit,receiptPrefix:d.receiptPrefix,format:1,snapshotId,tenantId,userId,branchId,activityId:d.activityId,installationId:d.installationId,
    deviceId:d.id,membershipId:c.membershipId,grantId:grant.id,expiresAt:grant.expiresAt,shift,company:companyFacts,rules,payments,groups,
    menu,links,taxes,bills,tables,customers:permitted,allowedActions:grant.permissions,
    // The order types the person may take, as the server decided them: the
    // register works without a connection, so it cannot ask the server.
    allowedOrderTypes:allowedTypes,delivery,
    serviceEvidenceVersion:OFFLINE_SERVICE_EVIDENCE_VERSION,servicePolicy:service,
    kitchenRoutingVersion:OFFLINE_KITCHEN_ROUTING_VERSION,kitchenRouting,
    prices:signed(c.origin,'pos-prices',{credit,snapshotId,tenantId,posProfileId,grantId:grant.id,currency:company.currency,prices,taxes,links,service,kitchenRouting}).token}
  const manifest=signed(c.origin,'pos-snapshot',{snapshotId,deviceId:d.id,grantId:grant.id,openingId:input.openingId,
    revision:company.revision,currency:company.currency,contentDigest:digest(JSON.stringify(content))}).token
  return NextResponse.json({snapshotId,content,manifest,serverTime:new Date()})
}

export async function ready(c:Context,request:Request,input:z.infer<typeof readyRequest>){
  const {d,company}=await facts(c,input)
  return retry(c,request,'offline.ready',d.branchId,input,async()=>{
    const manifest=await signedPayload<{snapshotId:string,deviceId:string,grantId:string,openingId:string,revision:number,currency:string}>(
      input.manifest,keyRing().publicKeys,'pos-snapshot',c.origin).catch(()=>fail())
    if(manifest.deviceId!==d.id || manifest.snapshotId!==input.snapshotId || manifest.grantId!==input.grantId ||
      manifest.openingId!==input.openingId || manifest.currency!==company.currency || manifest.revision!==company.revision)return fail(409)
    await consume(c,input,'sync',d)
    const server={device:Number(d.lastReceivedSequence),receipt:Number(d.lastReceiptSequence)}
    if(input.counters.device!==server.device || input.counters.receipt!==server.receipt){
      const storageGap={gapId:randomUUID(),server,observed:input.counters,detectedAt:new Date(),reason:'COUNTER_MISMATCH',branchId:d.branchId}
      await c.db.update(devices).set({storageGap}).where(deviceWhere(c,d.id))
      await audit(c,d.id,{storageGap})
      return NextResponse.json({ready:false,storageGap})
    }
    const lastSyncAt=new Date()
    await c.db.update(devices).set({lastSyncAt}).where(deviceWhere(c,d.id))
    return NextResponse.json({ready:true,snapshotId:input.snapshotId,lastSyncAt})
  }).then(async response=>{
    if(response.ok && (await response.clone().json()).ready===false)return NextResponse.json({error:'RECONCILIATION_REQUIRED'},{status:409})
    return response
  })
}

export async function resolveGap(c:Context,request:Request,id:string,input:z.infer<typeof gapRequest>){
  if(requirePermission(c.session,'manageSales'))return fail()
  const d=await locked(c,id,true)
  return retry(c,new Request(request.url,{headers:{'Idempotency-Key':input.decisionId}}),'offline.gap',d.branchId,{id,input},async()=>{
    const gap=d.storageGap as {gapId:string,server:{device:number,receipt:number}}|null
    if(!gap || gap.gapId!==input.gapId || d.revokedAt)return fail(409)
    if(input.decision==='restore'){
      if(!input.proof || !input.counters || gap.server.device!==input.counters.device || gap.server.receipt!==input.counters.receipt)return fail(409)
      await consume(c,input.proof,'prepare',d)
    }
    const retire=input.decision==='retire'?{revokedAt:new Date(),revokedBy:c.userId,revocationReason:input.reason}:{}
    await c.db.update(devices).set({...retire,grantVersion:d.grantVersion+1,storageGap:null,lastSyncAt:null}).where(deviceWhere(c,id))
    if(retire.revokedAt)await revokeBindings(c,id,retire.revokedAt,input.reason)
    await audit(c,id,{gap,decision:input.decision,reason:input.reason,evidence:input.evidence,decisionId:input.decisionId})
    return NextResponse.json({deviceId:id,decision:input.decision,requiresPreparation:true})
  })
}

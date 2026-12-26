import { terminalBody, terminalPreparation, terminalCapture, type TerminalPreparation, type TerminalCapture, type CaptureProof } from '@/lib/validation/schemas/offline-pos'
import {spendAllowance,type Allowance,type CreditSnapshot} from './credit'
import {sumMoney,roundMoney,compareMoney,subMoney} from '@/lib/money'
import {cashOnly} from './authority'
import {partitionKey,read,seal,type Partition,type Envelope} from './crypto'
import {encode} from './credential'
import {creditScope,openingMarker,checkBudget,requestValue,completed,matchesInstallationWriteGuard,matchesBillWriteGuard} from './store'
import {billEvidenceDigest,billEvidenceFromBill,type OfflineServicePolicy,type OfflineRemovalEvidence} from './service-evidence'
import {parseOfflineServiceRemoveBody} from '@/lib/validation/schemas/service-charge'
import {canonicalValue,canPresentStation,canTransitionReceipt,computeStationFreezeDigests,immutableBatchEnvelope,partitionBatchForRouting,
  reserveStationPrint,transitionStationReceipt,validateStationPartition,type FrozenStationPortion,type Handoff,type HandoffState,type History,
  type LocalStationItem,type LocalStationPortion,type OfflineKitchenRoutingSnapshot} from './station-receipts'
export type {Handoff,History} from './station-receipts'

import {guardCollection} from './cash'
export type LocalLine={itemName?:string,id:string,itemId:string,unitPrice:string,quantity:number,notes?:string|null,modifiers?:{id:string,name?:string}[],sentQuantity?:number}
export type LocalServiceRemoval={
 actionId?:string,reason?:string,removedAmount?:string,currency?:string,beforeTotal?:string,afterTotal?:string,capturedAt?:string,
 pending?:boolean,confirmed?:boolean,removalId?:string,
 rejection?:{reasonCode?:string,attemptedAmount?:string,currentService?:string,currentTotal?:string,currentCurrency?:string,
   currentRateBps?:number|null,currentServiceBase?:string,currentPolicyRevision?:string|null,updatedAt?:string,
   capturedAmount?:string,reviewRequired?:boolean,restricted?:boolean}
}
export type LocalBill={
 deliveryEvidence?:{fee:string|null,version:string},splitMode?:string|null,
 discountType?:'fixed'|'percentage'|null,discountValue?:string|null,discountReason?:string|null,
 discountAmount?:string,tipAmount?:string,deliveryFee?:string|null,batches?:LocalBatch[],tableName?:string,serverName?:string,
 clientOrderId:string,restaurantOrderId?:string,confirmedVersion?:string,localRevision:number,
 orderType:'dine_in'|'takeaway'|'delivery'|'drive_through',items:LocalLine[],protectedAttempt?:boolean,paymentId?:string,tail?:string,tableId?:string,customerId?:string,
 subtotal?:string,total?:string,taxAmount?:string,
 serviceState?:'applied'|'pending_removal'|'removed'|'removal_conflict',serviceRateBps?:number|null,
 servicePolicyRevision?:string|null,serviceCurrency?:string|null,serviceBase?:string,serviceAmount?:string,
 serviceRemovalId?:string|null,serviceRemoval?:LocalServiceRemoval
}
export interface QueueContext {
 deliveryAllowed?:boolean,takeawayAllowed?:boolean,
 customerIds?:string[],credit?:CreditSnapshot,receiptPrefix?:string,cashEnabled?:boolean,terminalMethods?:string[],
 scope:Partition,installationId:string,grantId:string,snapshotId:string,openingId:string,warehouseId:string,
 membershipId:string|null,grant:string,key:CryptoKey,signingKey:CryptoKey,recovery:JsonWebKey,recoveryId:string,
 snapshotBills?:ReadonlyMap<string,LocalBill>
 evidence:object,check:()=>Promise<number>,allowedActions:string[],service?:OfflineServicePolicy|null
 kitchenRouting?:OfflineKitchenRoutingSnapshot|null
}
export function canonical(input:unknown):string{
 return canonicalValue(input)
}
const bytes=(v:string)=>new TextEncoder().encode(v)
export async function hashRecord(data:unknown){
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes(canonical(data)))),v=>v.toString(16).padStart(2,'0')).join('')
}
export async function signRecord(key:CryptoKey,value:string){
 return encode(new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,bytes(value))))
}
export async function sealCommand(q:QueueContext,command:object){
 const raw=crypto.getRandomValues(new Uint8Array(32))
 const iv=crypto.getRandomValues(new Uint8Array(12))
 try{
   const rsa=await crypto.subtle.importKey('jwk',q.recovery,{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt'])
   const wrapped=await crypto.subtle.encrypt({name:'RSA-OAEP'},rsa,raw)
   const aes=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt'])
   const routing={keyId:q.recoveryId,grant:q.grant,deviceId:q.scope.deviceId}
   const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:bytes(canonical(routing))},aes,bytes(canonical(command)))
   const box={...routing,iv:encode(iv),wrapped:encode(new Uint8Array(wrapped)),ciphertext:encode(new Uint8Array(ciphertext))}
   return {...box,signature:await signRecord(q.signingKey,await hashRecord(box))}
 }finally{raw.fill(0)}
}
export type Command={
 capture?:CaptureProof, collection?:{receivedAt:string,signature:string},frozen?:FrozenBatch,
 formatVersion:number,actionId:string,idempotencyKey:string,deviceSequence:string,deviceId:string,installationId:string,
 scope:Partition & {openingId:string,warehouseId:string,membershipId:string|null},grantId:string,snapshotId:string,
 clientOrderId:string,restaurantOrderId?:string,baseVersion?:string,origin:string,operation:string,dependsOn:string[],capturedAt:string,
 body:object,evidence:object,commandDigest:string,deviceProof:string
}
export type Stored={settledSnapshot?:string,manifest?:Envelope,id:string,record:Envelope,state:string,reason?:string,serviceRemoval?:OfflineRemovalEvidence,recoveryEnvelope:Awaited<ReturnType<typeof sealCommand>>}
export const range=(scope:Partition)=>IDBKeyRange.bound(partitionKey(scope),[...partitionKey(scope),[]])
export async function restore(db:IDBDatabase,q:QueueContext){
 const tx=db.transaction(['actions','bills'])
 const [a,b]=await Promise.all(['actions','bills'].map(name=>requestValue<Stored[]>(tx.objectStore(name).getAll(range(q.scope)))))
 const actions=await Promise.all(a.map(async row=>{
   const command:Command=JSON.parse(await read(q.scope,'action:'+row.id,q.key,row.record))
   const manifest:string|undefined=row.manifest?await read(q.scope,'manifest:'+command.clientOrderId,q.key,row.manifest):undefined
   return {...command,manifest,settledSnapshot:row.settledSnapshot,state:row.state,reason:row.reason,
     ...(row.serviceRemoval?{serviceRemoval:row.serviceRemoval}:{})}
 }))
 const bills:LocalBill[]=await Promise.all(b.map(async row=>JSON.parse(await read(q.scope,'bill:'+row.id,q.key,row.record))))
 return {actions:actions.sort((x,y)=>Number(x.deviceSequence)-Number(y.deviceSequence)),bills}
}
const reservation=Symbol('cash')

// Only the installation owns this key. Cashier vault keys must never reset a generation.
async function allowance(db:IDBDatabase,q:QueueContext){
 const credit=q.credit
 if(!credit)throw Error('Unavailable')
 const id=[q.scope.tenantId,q.installationId,q.scope.deviceId,credit.generationId]
 const scope=creditScope(q.scope.tenantId,q.installationId,q.scope.deviceId,credit.generationId)
 const installed=await requestValue(db.transaction('installation').objectStore('installation').get(id.slice(0,2)))
 if(installed?.deviceId!==q.scope.deviceId||installed.closedGenerations?.includes(credit.generationId)||installed.creditClosure?.generationId===credit.generationId)
   throw Error('CREDIT_RECONCILIATION_REQUIRED')
 const stored=await requestValue(db.transaction('allowances').objectStore('allowances').get(id))
 if(stored){
   const {confirmedActions,...balance}:Allowance & {confirmedActions:string[]}=JSON.parse(await read(scope,'allowance',stored.key,stored.record))
   return {scope,id,key:stored.key as CryptoKey,balance,confirmedActions}
 }
 if(installed.debitedGeneration===credit.generationId)throw Error('EXPOSURE_UNRESOLVED')
 const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
 const balance={remaining:sumMoney(credit.assignments.map(a=>a.amount),credit.currency),
   customers:Object.fromEntries(credit.assignments.map(a=>[a.customerId,a.amount]))}
 return {scope,id,key,balance,confirmedActions:[] as string[]}
}
export async function availableCredit(db:IDBDatabase,q:QueueContext){
 return (await allowance(db,q)).balance
}
export async function chargeAccount(db:IDBDatabase,q:QueueContext,input:LocalBill,quote:ReturnType<typeof import('./cash').quoteBill>){
 guardCollection(input)
 const assignment=q.credit?.assignments.find(a=>a.customerId===input.customerId)
 if(!q.credit||!assignment||!input.customerId||quote.currency!==q.credit.currency||!q.receiptPrefix||
    !q.allowedActions.includes('order.complete')||!input.items.length||input.protectedAttempt)throw Error('Unavailable')
 const zero=roundMoney('0',quote.currency)
 const request={...quote.request,customerId:input.customerId,warehouseId:q.warehouseId,posOpeningEntryId:q.openingId,
    payments:[{method:'credit',amount:quote.amount}]}
 return accept(db,q,input,'sale.create',{currency:quote.currency,amount:quote.amount,request,
   allocationId:assignment.allocationId,generationId:q.credit.generationId,
   cashRetained:zero,cashTendered:zero,change:zero,automatic:automaticBatch(input,q.kitchenRouting),status:'received',method:'POST',
   endpoint:'/api/sales',startedAt:Date.now(),checkoutId:crypto.randomUUID()},undefined,reservation)
}
// The immutable offline removal command, its recovery envelope and the
// zero-service projection commit together. No receipt number, tender
// reservation or credit allowance is consumed by the removal itself.
async function acceptServiceRemoval(db:IDBDatabase,q:QueueContext,input:LocalBill,rawBody:object){
 if(!q.allowedActions.includes('service.remove'))throw Error('SERVICE_CHARGE_REMOVAL_FORBIDDEN')
 const policy=q.service
 if(!policy||policy.version!==1)throw Error('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
 const parsed=parseOfflineServiceRemoveBody(rawBody)
 if(!parsed.ok)throw Error(parsed.code??'SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
 const body=parsed.value
 if(!policy.eligible)throw Error('SERVICE_CHARGE_INELIGIBLE')
 if(input.orderType!=='dine_in')throw Error('SERVICE_CHARGE_INELIGIBLE')
 if(input.protectedAttempt)throw Error('PAYMENT_VERIFICATION_PENDING')
 if(input.serviceState==='removed'||input.serviceState==='pending_removal')throw Error('SERVICE_CHARGE_ALREADY_REMOVED')
 if(input.serviceState==='removal_conflict')throw Error('SERVICE_CHARGE_BILL_CHANGED')
 if(input.serviceState!=='applied')throw Error('SERVICE_CHARGE_NOT_APPLIED')
 if(!Number.isSafeInteger(body.localRevision)||body.localRevision!==input.localRevision)throw Error('SERVICE_CHARGE_BILL_CHANGED')
 const acceptedRate=input.serviceRateBps
 const revision=input.servicePolicyRevision??String(policy.revision)
 const currency=input.serviceCurrency??policy.currency
 if(acceptedRate===null||acceptedRate===undefined||acceptedRate<=0)throw Error('SERVICE_CHARGE_NOT_APPLIED')
 if(currency!==policy.currency)throw Error('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
 if(body.serviceRateBps!==acceptedRate||body.policyRevision!==revision||body.currency!==currency)
   throw Error('SERVICE_CHARGE_MISMATCH')
 if(compareMoney(body.removedAmount,'0',currency)<=0)throw Error('SERVICE_CHARGE_NOT_APPLIED')
 if(compareMoney(subMoney(body.beforeTotal,body.removedAmount,currency),body.afterTotal,currency)!==0)
   throw Error('SERVICE_CHARGE_MISMATCH')
 if(compareMoney(body.afterTotal,'0',currency)<0)throw Error('SERVICE_CHARGE_MISMATCH')
 if(input.serviceAmount!==undefined&&compareMoney(input.serviceAmount,body.removedAmount,currency)!==0)
   throw Error('SERVICE_CHARGE_MISMATCH')
 if(input.serviceBase!==undefined&&compareMoney(input.serviceBase,body.serviceBase,currency)!==0)
   throw Error('SERVICE_CHARGE_MISMATCH')
 if(input.serviceCurrency&&input.serviceCurrency!==currency)throw Error('SERVICE_CHARGE_MISMATCH')
 if(input.servicePolicyRevision&&input.servicePolicyRevision!==revision)throw Error('SERVICE_CHARGE_MISMATCH')
 const evidence=billEvidenceFromBill(input,{base:body.serviceBase,rateBps:body.serviceRateBps,
   policyRevision:body.policyRevision,currency:body.currency})
 if(await billEvidenceDigest(evidence)!==body.billEvidenceDigest)throw Error('SERVICE_CHARGE_MISMATCH')
 if(!await q.check())throw Error('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
 const partition=partitionKey(q.scope),installation=[q.scope.tenantId,q.installationId]
 const billId=[...partition,input.clientOrderId]
 const tx=db.transaction(['installation','bills','actions','authority'])
 const [prior,bill,dependency,authority]=await Promise.all([
   requestValue(tx.objectStore('installation').get(installation)),
   requestValue(tx.objectStore('bills').get(billId)),
   input.tail?requestValue<Stored|undefined>(tx.objectStore('actions').get([...partition,input.tail])):undefined,
   requestValue(tx.objectStore('authority').get(partition)),
 ])
 if(prior?.deviceId!==q.scope.deviceId||!Number.isSafeInteger(prior?.counters?.device+1))
   throw Error('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
 if(!authority||authority.snapshotId!==q.snapshotId||authority.suspended)
   throw Error('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
 let storedBill:LocalBill|undefined
 if(!bill){
   storedBill=q.snapshotBills?.get(input.clientOrderId)
   if(!storedBill||input.localRevision!==0||input.tail!==undefined||!input.restaurantOrderId||
      !input.confirmedVersion||canonical(storedBill)!==canonical(input))throw Error('SERVICE_CHARGE_BILL_CHANGED')
 }else if(bill.tail!==input.tail){
   const previous:Stored|undefined=bill.tail
     ?await requestValue<Stored|undefined>(db.transaction('actions').objectStore('actions').get([...partition,bill.tail]))
     :undefined
   const snapshot=q.snapshotBills?.get(input.clientOrderId)
   if(input.tail!==undefined||!input.restaurantOrderId||!input.confirmedVersion||
      !previous?.settledSnapshot||previous.settledSnapshot===q.snapshotId||
      !['confirmed','resolved','rejected'].includes(previous.state)||!snapshot||bill.revision!==input.localRevision)
     throw Error('SERVICE_CHARGE_BILL_CHANGED')
   const refreshed:LocalBill={...snapshot,localRevision:bill.revision}
   if(canonical(refreshed)!==canonical(input))throw Error('SERVICE_CHARGE_BILL_CHANGED')
   storedBill=refreshed
 }else{
   if(dependency?.settledSnapshot&&dependency.settledSnapshot!==q.snapshotId&&
     ['confirmed','resolved','rejected'].includes(dependency.state))
     throw Error('SERVICE_CHARGE_BILL_CHANGED')
   storedBill=JSON.parse(await read(q.scope,'bill:'+input.clientOrderId,q.key,bill.record))
 }
 if(!storedBill||storedBill.clientOrderId!==input.clientOrderId||
    (bill?.revision??0)!==input.localRevision||storedBill.localRevision!==input.localRevision||
    storedBill.tail!==input.tail||(input.tail&&!dependency))
   throw Error('SERVICE_CHARGE_BILL_CHANGED')
 if(storedBill.protectedAttempt||storedBill.serviceState==='removed'||storedBill.serviceState==='pending_removal'||
    storedBill.serviceState==='removal_conflict'||storedBill.serviceState!=='applied')
   throw Error(storedBill.protectedAttempt?'PAYMENT_VERIFICATION_PENDING':
     storedBill.serviceState==='removed'||storedBill.serviceState==='pending_removal'?'SERVICE_CHARGE_ALREADY_REMOVED':
     storedBill.serviceState==='removal_conflict'?'SERVICE_CHARGE_BILL_CHANGED':'SERVICE_CHARGE_NOT_APPLIED')
 const actionId=crypto.randomUUID(),sequence=prior.counters.device+1
 const draft={formatVersion:1,actionId,idempotencyKey:crypto.randomUUID(),deviceSequence:String(sequence),
   deviceId:q.scope.deviceId,installationId:q.installationId,scope:{...q.scope,openingId:q.openingId,warehouseId:q.warehouseId,membershipId:q.membershipId},
   grantId:q.grantId,snapshotId:q.snapshotId,clientOrderId:input.clientOrderId,restaurantOrderId:input.restaurantOrderId,
   baseVersion:input.confirmedVersion,origin:globalThis.navigator?.onLine?'online':'offline',operation:'service.remove',
   dependsOn:input.tail?[input.tail]:[],capturedAt:new Date().toISOString(),body,evidence:q.evidence}
 const commandDigest=await hashRecord(draft)
 const command={...draft,commandDigest,deviceProof:await signRecord(q.signingKey,commandDigest)}
 const removal={actionId,reason:body.reason,removedAmount:body.removedAmount,currency:body.currency,
   beforeTotal:body.beforeTotal,afterTotal:body.afterTotal,capturedAt:draft.capturedAt,pending:true}
 const next={...storedBill,serviceState:'pending_removal',serviceBase:body.serviceBase,
   serviceRateBps:body.serviceRateBps,servicePolicyRevision:body.policyRevision,serviceCurrency:body.currency,
   serviceAmount:roundMoney('0',body.currency),serviceRemoval:removal,localRevision:storedBill.localRevision+1,tail:actionId} satisfies LocalBill
 const [record,projection,recoveryEnvelope]=await Promise.all([
   seal(q.scope,'action:'+actionId,q.key,JSON.stringify(command)),
   seal(q.scope,'bill:'+input.clientOrderId,q.key,JSON.stringify(next)),
   sealCommand(q,command)])
 const size=record.bytes.byteLength+projection.bytes.byteLength+bytes(JSON.stringify(recoveryEnvelope)).length
 try{
  const estimate=await globalThis.navigator?.storage?.estimate()
  const free=estimate?Math.floor((estimate.quota??0)-(estimate.usage??0)):Number.MAX_SAFE_INTEGER
  checkBudget(0,(prior.bytes??0)+size,record.bytes.byteLength,free,(prior.count??0)+1)
 }catch{throw Error('SERVICE_CHARGE_REMOVAL_NOT_SAVED')}
 if(!await q.check())throw Error('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
 const write=db.transaction(['installation','actions','bills','authority'],'readwrite',{durability:'strict'})
 const done=completed(write)
 let abortReason=''
 const current=write.objectStore('installation').get(installation)
 const authorityRow=write.objectStore('authority').get(partition)
 const guard=write.objectStore('bills').get(billId)
 guard.onsuccess=()=>{
   const row=current.result
   if(!row||row.revision!==prior.revision||row.writerLease?.until>Date.now()||
      authorityRow.result?.snapshotId!==q.snapshotId||authorityRow.result.suspended){
     abortReason='SERVICE_CHARGE_BILL_CHANGED';return write.abort()
   }
   if(bill ? guard.result?.revision!==bill.revision||guard.result.tail!==bill.tail : guard.result!==undefined){
     abortReason='SERVICE_CHARGE_BILL_CHANGED';return write.abort()
   }
   try{
     write.objectStore('actions').add({record,recoveryEnvelope,id:actionId,state:'queued'},[...partition,actionId])
     write.objectStore('bills').put({record:projection,id:input.clientOrderId,revision:next.localRevision,tail:actionId},billId)
     write.objectStore('installation').put({...row,revision:row.revision+1,
       counters:{...row.counters,device:sequence,receipt:row.counters.receipt},bytes:(row.bytes??0)+size,count:(row.count??0)+1},installation)
   }catch{return write.abort()}
 }
 try{await done}catch{
   if(abortReason)throw Error(abortReason)
   throw Error('SERVICE_CHARGE_REMOVAL_NOT_SAVED')
 }
 return next
}

export async function accept(db:IDBDatabase,q:QueueContext,input:LocalBill,operation:string,body:object,
 confirmation?:string,token?:typeof reservation,convert?:{id:string,revision:number}){
 if(input.splitMode||q.snapshotBills?.get(input.clientOrderId)?.splitMode){
   if(operation==='service.remove')throw Error('SERVICE_CHARGE_SPLIT_ACTIVE')
   if(operation==='sale.create'||operation==='payment.verify')throw Error('SPLIT_ALLOCATION_ACTIVE')
 }
 if(operation==='service.remove')return acceptServiceRemoval(db,q,input,body)
 if(input.orderType==='delivery'&&!input.restaurantOrderId&&
   !(operation==='kitchen.handoff'&&input.tail&&input.batches?.some(b=>b.batchId===Reflect.get(body,'batchId'))))
   throw Error('DELIVERY_REQUIRES_ONLINE')
 if(operation!=='kitchen.handoff'&&operation!=='order.complete'){
   if(operation==='sale.create'||operation==='payment.verify')guardCollection(input)
   else if(input.orderType==='delivery'||Reflect.get(body,'orderType')==='delivery')throw Error('DELIVERY_REQUIRES_ONLINE')
 }
 if(operation==='order.create'&&q.service===null)throw Error('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
 const cash=operation==='sale.create'
 const protectedPayment=cash||operation==='payment.verify'
 if(protectedPayment&&token!==reservation)throw Error('Cash preparation required')
 const linked=operation==='order.complete'&&!!confirmation&&confirmation===(input.paymentId??input.tail)
 if(!q.allowedActions.includes(operation)||(input.protectedAttempt&&!linked&&operation!=='kitchen.handoff')||!await q.check())throw Error('Unavailable')
 const partition=partitionKey(q.scope),installation=[q.scope.tenantId,q.installationId]
 const billId=[...partition,input.clientOrderId]
 const tx=db.transaction(['installation','bills','actions'])
 const [prior,bill,dependency]=await Promise.all([
   requestValue(tx.objectStore('installation').get(installation)),requestValue(tx.objectStore('bills').get(billId)),
   input.tail?requestValue(tx.objectStore('actions').get([...partition,confirmation??input.tail])):undefined])
 if(bill?.tail!==input.tail){
   const previous:Stored|undefined=bill?.tail?await requestValue(db.transaction('actions').objectStore('actions').get([...partition,bill.tail])):undefined
   if(input.tail||!input.restaurantOrderId||!input.confirmedVersion||!previous?.settledSnapshot||
     previous.settledSnapshot===q.snapshotId||!['confirmed','resolved','rejected'].includes(previous.state))throw Error('Stale bill')
 }
 if(prior?.deviceId!==q.scope.deviceId || (bill?.revision??0)!==input.localRevision ||
   (input.tail&&!dependency) || !Number.isSafeInteger(prior.counters.device+1))throw Error('Stale bill')
 // The persisted projection owns the payment lock, including across tabs.
 if(bill&&bill.tail===input.tail){
   const stored:LocalBill=JSON.parse(await read(q.scope,'bill:'+input.clientOrderId,q.key,bill.record))
   if(stored.orderType==='delivery'&&input.orderType!=='delivery')throw Error('DELIVERY_REQUIRES_ONLINE')
   if(stored.protectedAttempt&&(!input.protectedAttempt||stored.paymentId!==input.paymentId||
      (linked?stored.paymentId!==confirmation:operation!=='kitchen.handoff')))throw Error('Unavailable')
 }
 if(operation==='kitchen.handoff'){
  const change=body as {batchId?:unknown,stationId?:unknown,routingVersion?:unknown,revision?:unknown,disposition?:unknown,reportedAt?:unknown}
  if(change.stationId!==undefined||change.routingVersion===1){
   const rawBatchId=change.batchId,rawStationId=change.stationId,rawRevision=change.revision,rawDisposition=change.disposition
   if(typeof rawBatchId!=='string'||typeof rawStationId!=='string'||change.routingVersion!==1||
      typeof rawRevision!=='number'||!Number.isSafeInteger(rawRevision)||!isHandoffState(rawDisposition)||
      typeof change.reportedAt!=='string')
     throw Error('Invalid receipt transition')
   const batchId=rawBatchId,stationId=rawStationId,revision=rawRevision
   const disposition:HandoffState=rawDisposition
   const reportedAt=change.reportedAt
   const inputBatch=input.batches?.find(candidate=>candidate.batchId===batchId)
   if(!inputBatch||inputBatch.routingVersion!==1)throw Error('Invalid receipt transition')
   if(!validateStationPartition(inputBatch).ok)throw Error('Invalid station partition')
   const inputPortion=inputBatch.portions?.find(portion=>portion.stationId===stationId)
   if(!inputPortion)throw Error('Invalid receipt transition')
   if(bill){
    const persistedBill:LocalBill=JSON.parse(await read(q.scope,'bill:'+input.clientOrderId,q.key,bill.record))
    const storedBatch=persistedBill.batches?.find(candidate=>candidate.batchId===batchId)
    if(!storedBatch||storedBatch.routingVersion!==1)throw Error('Invalid receipt transition')
    if(!validateStationPartition(storedBatch).ok)throw Error('Invalid station partition')
    const storedPortion=storedBatch.portions?.find(portion=>portion.stationId===stationId)
    const storedLast=storedPortion?.history.at(-1)
    if(!storedPortion||!storedLast)throw Error('Invalid receipt transition')
    if(revision!==storedLast.revision+1)throw Error('Delivery changed')
    if(!canTransitionReceipt(storedLast.disposition,disposition))throw Error('Invalid receipt transition')
    if(canonicalValue(immutableBatchEnvelope(inputBatch))!==canonicalValue(immutableBatchEnvelope(storedBatch)))
      throw Error('Invalid receipt transition')
    if(canonicalValue(inputPortion.history.slice(0,-1))!==canonicalValue(storedPortion.history))
      throw Error('Invalid receipt transition')
    const printUnchanged=canonicalValue(inputPortion.print)===canonicalValue(storedPortion.print)
    const printReserved=storedPortion.print.status==='unclaimed'&&inputPortion.print.status==='reserved'&&
      storedLast.disposition==='unspecified'&&disposition==='uncertain'&&inputPortion.print.updatedAt===reportedAt
    if(!printUnchanged&&!printReserved)throw Error('Invalid receipt transition')
    if(inputBatch.portions?.length!==storedBatch.portions?.length)throw Error('Invalid receipt transition')
    for(const portion of inputBatch.portions??[]){
      if(portion.stationId===stationId)continue
      const storedSibling=storedBatch.portions?.find(candidate=>candidate.stationId===portion.stationId)
      if(!storedSibling||canonicalValue(portion)!==canonicalValue(storedSibling))throw Error('Invalid receipt transition')
    }
   }else{
    const previous=inputPortion.history.at(-2)
    if(!previous||previous.revision+1!==revision||!canTransitionReceipt(previous.disposition,disposition))
      throw Error('Invalid receipt transition')
   }
   const inputLast=inputPortion.history.at(-1)
   if(!inputLast||inputLast.revision!==revision||inputLast.disposition!==disposition||
      inputLast.reportedAt!==reportedAt)throw Error('Invalid receipt transition')
  }
 }
 const actionId=crypto.randomUUID(),sequence=prior.counters.device+1
 const receipt=cash?prior.counters.receipt+1:prior.counters.receipt
 if(cash)body={...body,offlineReceiptNo:receiptReference(q.receiptPrefix!,receipt)}
 const draft={formatVersion:1,actionId,idempotencyKey:crypto.randomUUID(),deviceSequence:String(sequence),
   deviceId:q.scope.deviceId,installationId:q.installationId,scope:{...q.scope,openingId:q.openingId,warehouseId:q.warehouseId,membershipId:q.membershipId},
   grantId:q.grantId,snapshotId:q.snapshotId,clientOrderId:input.clientOrderId,restaurantOrderId:input.restaurantOrderId,
   baseVersion:input.confirmedVersion,origin:globalThis.navigator?.onLine?'online':'offline',operation,
   dependsOn:input.tail?[confirmation??input.tail]:[],capturedAt:new Date().toISOString(),body,evidence:q.evidence}
 const commandDigest=await hashRecord(draft)
 const batch=operation==='kitchen.send'?body as LocalBatch:protectedPayment?(body as CashPreparation).automatic:undefined
 if(batch?.routingVersion===1&&(operation==='kitchen.send'||protectedPayment)){
   const itemIdByOrderItemId=new Map(input.items.map(item=>[item.id,item.itemId]))
   if(q.kitchenRouting?.enabled!==true||!validateStationPartition(batch,q.kitchenRouting,itemIdByOrderItemId).ok)
     throw Error('Invalid station partition')
 }
 const command={...draft,...(batch?{frozen:await freezeBatch(batch,q.signingKey)}:{}),commandDigest,deviceProof:await signRecord(q.signingKey,commandDigest)}
 const credit=cash&&'allocationId' in body?await allowance(db,q):undefined
 const ref=credit?(body as CashPreparation).offlineReceiptNo:undefined
 const updated=credit?spendAllowance(credit.balance,input.customerId!,(body as CashPreparation).amount,q.credit!.currency,input):undefined
 const balance=credit?await seal(credit.scope,'allowance',credit.key,JSON.stringify({...updated,confirmedActions:[...credit.confirmedActions,actionId]})):undefined
 const document=credit?await seal(q.scope,'receipt:'+ref,q.key,JSON.stringify({...body,actionId,receiptReference:ref,
   capturedAt:draft.capturedAt,clientOrderId:input.clientOrderId})):undefined
 const serviceStamp=operation==='order.create'&&q.service?.eligible? {
   ...(input.orderType==='dine_in'?{serviceState:'applied' as const}:{}),
   serviceRateBps: q.service.rateBps,servicePolicyRevision:String(q.service.revision),serviceCurrency:q.service.currency,
 }: {}
 const next:LocalBill & {tail:string}={...(credit&&batch?withBatch(input,batch):input),...serviceStamp,...(protectedPayment?{paymentId:actionId}:{}),...(linked||protectedPayment?{protectedAttempt:true}:{}),localRevision:input.localRevision+1,tail:actionId}
 if((operation==='line.add'||operation==='line.update'||operation==='line.remove'||operation==='order.update')&&
   next.serviceState!=='pending_removal'&&next.serviceState!=='removed'){
   delete next.serviceAmount
   delete next.serviceBase
 }
 if(operation==='order.update'&&next.serviceState!=='pending_removal'&&next.serviceState!=='removed'&&
   next.serviceState!=='removal_conflict'&&next.serviceRateBps!=null&&q.service?.eligible){
   if(next.orderType==='dine_in')next.serviceState='applied'
   else delete next.serviceState
 }
 const [record,projection,recoveryEnvelope]=await Promise.all([seal(q.scope,'action:'+actionId,q.key,JSON.stringify(command)),
   seal(q.scope,'bill:'+input.clientOrderId,q.key,JSON.stringify(next)),sealCommand(q,command)])
 const size=record.bytes.byteLength+projection.bytes.byteLength+(balance?.bytes.byteLength??0)+(document?.bytes.byteLength??0)+bytes(JSON.stringify(recoveryEnvelope)).length
 const estimate=await globalThis.navigator?.storage?.estimate()
 const free=estimate?Math.floor((estimate.quota??0)-(estimate.usage??0)):Number.MAX_SAFE_INTEGER
 checkBudget(0,(prior.bytes??0)+size,record.bytes.byteLength,free,(prior.count??0)+1)
 if(!await q.check())throw Error('Expired')
 const moneyOpening=protectedPayment?await openingMarker(q.openingId):undefined
 const stores=['installation','actions','bills','authority','deliveryDrafts']
 if(credit)stores.push('allowances','receipts')
 const write=db.transaction(stores,'readwrite',{durability:'strict'})
 const done=completed(write)
 const current=write.objectStore('installation').get(installation)
 const drafts=write.objectStore('deliveryDrafts')
 const draftRecord=drafts.get([...partition,convert?.id??input.clientOrderId])
 const authority=write.objectStore('authority').get(partition)
 const billGuard=write.objectStore('bills').get(billId)
 billGuard.onsuccess=()=>{
   const row=current.result
   if(!matchesInstallationWriteGuard(row,prior.revision) || authority.result?.snapshotId!==q.snapshotId || authority.result.suspended)return write.abort()
   if(!matchesBillWriteGuard(billGuard.result,bill?{revision:bill.revision,tail:bill.tail}:undefined))return write.abort()
   try{
     const saved=draftRecord.result
     if(convert){
       if(operation!=='order.create'||input.orderType!=='takeaway'||saved?.revision!==convert.revision||
          !saved.editable)return write.abort()
       row.bytes-=saved.record.bytes.byteLength+saved.record.iv.byteLength
       row.count--
       drafts.delete([...partition,convert.id])
     }else if(saved&&(!saved.sent||input.orderType!=='delivery'||!input.restaurantOrderId))return write.abort()
     if(credit&&balance&&document&&ref){
       write.objectStore('allowances').put({key:credit.key,record:balance},credit.id)
       write.objectStore('receipts').add({id:ref,record:document,state:'original'},[...partition,ref])
     }
     if(linked)write.objectStore('actions').put({...dependency,state:'confirmed',settledSnapshot:q.snapshotId},[...partition,confirmation!])
     write.objectStore('actions').add({record,recoveryEnvelope,moneyOpening,id:actionId,state:protectedPayment&&!credit?'prepared_uncertain':'queued'},[...partition,actionId])
     write.objectStore('bills').put({record:projection,id:input.clientOrderId,revision:next.localRevision,tail:actionId},billId)
     write.objectStore('installation').put({...row,...(credit&&{debitedGeneration:q.credit!.generationId}),revision:row.revision+1,counters:{...row.counters,device:sequence,receipt},bytes:(row.bytes??0)+size,count:(row.count??0)+1},installation)
   }catch{write.abort()}
 }
 await done
 return next
}

type BillOutcome=Pick<Command,'actionId'|'clientOrderId'|'snapshotId'> & {state:string,settledSnapshot?:string}
export function mergeBills(confirmed:LocalBill[],local:LocalBill[],actions:BillOutcome[],snapshotId:string){
 const merged=new Map(confirmed.map(b=>[b.clientOrderId,b]))
 const pending=new Set(actions.filter(a=>!['confirmed','resolved','rejected'].includes(a.state)).map(a=>a.clientOrderId))
 const tails=new Map(actions.map(a=>[a.actionId,a]))
 for(const bill of local){
   if(bill.splitMode||merged.get(bill.clientOrderId)?.splitMode)continue
   const id=bill.clientOrderId
   const tail=bill.tail&&tails.get(bill.tail)
   const fresh=merged.get(id)
   if(!tail||pending.has(id)||(tail.settledSnapshot??tail.snapshotId)===snapshotId)merged.set(id,bill)
   else if(fresh)merged.set(id,{...fresh,localRevision:bill.localRevision})
 }
 return [...merged.values()].filter(bill=>!bill.splitMode)
}

export interface LocalBatch {
 batchId:string
 clientOrderId:string
 orderType:string
 submittedAt:string
 tableName?:string
 serverName?:string
 history:History[]
 items:LocalStationItem[]
 routingVersion?:1
 routingRevision?:number
 portions?:LocalStationPortion[]
}
export function submitPortions(bill:LocalBill,routing?:OfflineKitchenRoutingSnapshot|null){
 guardCollection(bill)
 const items:LocalStationItem[]=bill.items.filter(i=>i.quantity>(i.sentQuantity??0)).map(i=>({
   restaurantOrderItemId:i.id,itemName:i.itemName??i.itemId,quantity:i.quantity-(i.sentQuantity??0),
   notes:i.notes??null,modifiers:(i.modifiers??[]).map(({id,name})=>({id,name}))
 }))
 if(!items.length||bill.protectedAttempt||bill.orderType==='dine_in'&&!bill.tableId)throw Error('No eligible portions')
 const submittedAt=new Date().toISOString()
 const batchId=crypto.randomUUID()
 const history:History[]=[{revision:1,disposition:'unspecified',reportedAt:submittedAt}]
 const base={batchId,clientOrderId:bill.clientOrderId,orderType:bill.orderType,submittedAt,
   tableName:bill.tableName,serverName:bill.serverName,items}
 const batch:LocalBatch=routing?.enabled
   ?{...base,...partitionBatchForRouting(base,bill.items.map(i=>({id:i.id,itemId:i.itemId})),routing),history}
   :{...base,history}
 return {batch,bill:withBatch(bill,batch)}
}
function withBatch(bill:LocalBill,batch:LocalBatch):LocalBill{
 return {...bill,items:bill.items.map(i=>({...i,sentQuantity:i.quantity})),batches:[...bill.batches??[],batch]}
}
function isHandoffState(value:unknown):value is HandoffState{
 return value==='unspecified'||value==='handed'||value==='not_handed'||value==='uncertain'
}
export function disposition(batch:LocalBatch,state:Handoff,stationId?:string):LocalBatch{
 if(batch.routingVersion===1){
   if(!stationId)throw Error('Station required')
   return transitionStationReceipt(batch,stationId,state)
 }
 return {...batch,history:[...batch.history,{revision:batch.history.length+1,reportedAt:new Date().toISOString(),disposition:state}]}
}
export function canPresent(batch:LocalBatch,inFlight:boolean,stationId?:string){
 if(batch.routingVersion===1){
   if(!stationId)return false
   return canPresentStation(batch,stationId,inFlight)
 }
 return !inFlight&&batch.history.at(-1)?.disposition==='unspecified'
}
export interface FrozenBatch {
 batchId:string
 frozenRevision:number
 disposition:HandoffState
 history:History[]
 historyDigest:string
 evidenceDigest:string
 deviceSignature:string
 routingVersion?:1
 routingRevision?:number
 portions?:FrozenStationPortion[]
}
export async function freezeBatch(batch:LocalBatch,key:CryptoKey):Promise<FrozenBatch>{
 if(batch.routingVersion===1){
   const {historyDigest,evidenceDigest,frozenRevision,disposition,portions}=await computeStationFreezeDigests(batch)
   return {batchId:batch.batchId,routingVersion:1 as const,routingRevision:batch.routingRevision!,frozenRevision,disposition,
     history:batch.history,historyDigest,evidenceDigest,portions,deviceSignature:await signRecord(key,evidenceDigest)}
 }
 const {history,...original}=batch
 const last=history.at(-1)
 if(!last||history[0].disposition!=='unspecified'||history.some((h,i)=>h.revision!==i+1))throw Error('Incomplete handoff history')
 const historyDigest=await hashRecord(history)
 const evidenceDigest=await hashRecord({original,historyDigest})
 return {batchId:batch.batchId,frozenRevision:last.revision,disposition:last.disposition,history,historyDigest,evidenceDigest,
   deviceSignature:await signRecord(key,evidenceDigest)}
}
export async function recordStationHandoff(db:IDBDatabase,q:QueueContext,input:LocalBill,batchId:string,stationId:string,
 state:Handoff,expectedRevision?:number):Promise<LocalBill>{
 const batches=input.batches
 const batch=batches?.find(candidate=>candidate.batchId===batchId)
 if(!batches||!batch||batch.routingVersion!==1)throw Error('Invalid receipt transition')
 const next=transitionStationReceipt(batch,stationId,state,{expectedRevision})
 const newEntry=next.portions?.find(portion=>portion.stationId===stationId)?.history.at(-1)
 if(!newEntry)throw Error('Invalid receipt transition')
 const updatedBill:LocalBill={...input,batches:batches.map(candidate=>candidate.batchId===batchId?next:candidate)}
 return accept(db,q,updatedBill,'kitchen.handoff',{batchId,stationId,routingVersion:1,...newEntry})
}
export async function reserveStationOriginal(db:IDBDatabase,q:QueueContext,input:LocalBill,batchId:string,
 stationId:string):Promise<LocalBill>{
 const batches=input.batches
 const batch=batches?.find(candidate=>candidate.batchId===batchId)
 if(!batches||!batch||batch.routingVersion!==1)throw Error('Invalid receipt transition')
 const next=reserveStationPrint(batch,stationId)
 const newEntry=next.portions?.find(portion=>portion.stationId===stationId)?.history.at(-1)
 if(!newEntry)throw Error('Invalid receipt transition')
 const updatedBill:LocalBill={...input,batches:batches.map(candidate=>candidate.batchId===batchId?next:candidate)}
 return accept(db,q,updatedBill,'kitchen.handoff',{batchId,stationId,routingVersion:1,...newEntry})
}

export function checkoutRecovery(attempt:import('../checkout-intent').CheckoutAttempt,value:unknown){
 const sale=value as {id?:string,restaurantOrderId?:string,restaurantOrderUpdatedAt?:string}|null
 const id=(attempt.body as {restaurantOrderId?:string}|null)?.restaurantOrderId
 if(!id||attempt.kind!=='sale'||(attempt.method??'POST')!=='POST'||attempt.endpoint!=='/api/sales'||
    (attempt.billId&&attempt.billId!==id)||sale?.restaurantOrderId!==id||!sale?.id||!sale.restaurantOrderUpdatedAt||
    !Number.isFinite(Date.parse(sale.restaurantOrderUpdatedAt)))return {state:'review' as const,attempt}
 return {state:'complete' as const,attempt,completion:{method:'PUT' as const,endpoint:'/api/restaurant-orders/'+id,
   body:{saleId:sale.id,status:'completed' as const,skipSaleCreation:true as const,expectedUpdatedAt:sale.restaurantOrderUpdatedAt}}}
}

export function receiptReference(prefix:string,sequence:number){
 if(!/^[A-F0-9]{8}$/.test(prefix)||!Number.isSafeInteger(sequence)||sequence<=0)throw Error('Invalid receipt')
 return 'OFF-'+prefix+'-'+String(sequence).padStart(8,'0')
}
export interface CashQuote{
 request:{cartItems:object[],payments:{method:string,amount:string}[],total:string,subtotal?:string,discount?:string,
  tax?:string,tipAmount?:string,serviceAmount?:string,serviceBase?:string,serviceRateBps?:number,
  servicePolicyRevision?:string,serviceRemovalId?:string,serviceRemovalActionId?:string},
 amount:string,currency:string,cashTendered:string,cashRetained:string,change:string
}
type CashPreparation=CashQuote & {offlineReceiptNo:string,status:string,automatic?:LocalBatch}
export interface Receipt extends CashQuote{
 receiptReference:string,clientOrderId:string,capturedAt:string,actionId:string,printOwnership:'original'|'copy'
}
const collecting=new WeakMap<QueueContext,Set<string>>()
export function activePreparation(q:QueueContext,id:string){return collecting.get(q)?.has(id)}
export function interruptCash(q:QueueContext,id:string){collecting.get(q)?.delete(id)}
export function automaticBatch(bill:LocalBill,routing?:OfflineKitchenRoutingSnapshot|null){
 if(bill.items.some(i=>i.quantity>(i.sentQuantity??0)))return submitPortions(bill,routing).batch
}
export async function prepareTerminal(db:IDBDatabase,q:QueueContext,input:LocalBill,facts:TerminalPreparation,
 checkout?:ReturnType<typeof import('./cash').quoteBill>['request']){
 guardCollection(input)
 if(input.customerId&&!q.customerIds?.includes(input.customerId))throw Error('Unavailable')
 const prepared=terminalPreparation.parse(facts)
 if(!input.items.length||input.protectedAttempt||!q.terminalMethods?.includes(facts.method)||
    !q.allowedActions.includes('order.complete')||!await q.check())throw Error('Unavailable')
 const request=checkout?{...checkout,customerId:input.customerId??undefined,payments:[],warehouseId:q.warehouseId,posOpeningEntryId:q.openingId}:undefined
 const body=terminalBody.parse({...prepared,request,automatic:automaticBatch(input,q.kitchenRouting)})
 if(request&&request.total!==prepared.amount)throw Error('Invalid terminal total')
 const bill=await accept(db,q,input,'payment.verify',body,undefined,reservation)
 const active=collecting.get(q)??new Set<string>()
 active.add(bill.tail!)
 collecting.set(q,active)
 return bill
}

export async function confirmTerminal(db:IDBDatabase,q:QueueContext,id:string,input:TerminalCapture){
 const facts=terminalCapture.parse(input)
 if(!activePreparation(q,id)||!q.allowedActions.includes('payment.verify')||!await q.check())throw Error('Unavailable')
 const partition=partitionKey(q.scope),installation=[q.scope.tenantId,q.installationId],key=[...partition,id]
 const tx=db.transaction(['installation','actions'])
 const [prior,old]=await Promise.all([requestValue(tx.objectStore('installation').get(installation)),
   requestValue<Stored>(tx.objectStore('actions').get(key))])
 if(old?.state!=='prepared_uncertain'||old.manifest)throw Error('Unavailable')
 const command:Command=JSON.parse(await read(q.scope,'action:'+id,q.key,old.record))
 if(command.actionId!==id||command.operation!=='payment.verify'||command.scope.openingId!==q.openingId||
    command.grantId!==q.grantId||command.snapshotId!==q.snapshotId)throw Error('Register changed')
 const evidence={...facts,capturedAt:new Date().toISOString()}
 const signature=await signRecord(q.signingKey,await hashRecord({commandDigest:command.commandDigest,...evidence}))
 const confirmed={...command,capture:{...evidence,signature}}
 await commitPayment(db,q,prior,confirmed)
 return confirmed
}

export async function prepareCash(db:IDBDatabase,q:QueueContext,input:LocalBill,quote:CashQuote){
 guardCollection(input)
 if(input.customerId&&!q.customerIds?.includes(input.customerId))throw Error('Unavailable')
 if(!q.allowedActions.includes('order.complete')||!cashOnly(quote.request)||!q.receiptPrefix||!q.cashEnabled||!input.items.length||input.protectedAttempt||!await q.check())throw Error('Unavailable')
 const request={...quote.request,customerId:input.customerId??undefined,warehouseId:q.warehouseId,posOpeningEntryId:q.openingId}
 const body={currency:quote.currency,amount:quote.amount,cashTendered:quote.cashTendered,cashRetained:quote.cashRetained,
   change:quote.change,request,automatic:automaticBatch(input,q.kitchenRouting),status:'prepared_uncertain',method:'POST',endpoint:'/api/sales',
   startedAt:Date.now(),checkoutId:crypto.randomUUID()}
 const bill=await accept(db,q,input,'sale.create',body,undefined,reservation)
 const active=collecting.get(q)??new Set<string>()
 active.add(bill.tail!)
 collecting.set(q,active)
 return bill
}

export async function receipts(db:IDBDatabase,q:QueueContext):Promise<Receipt[]>{
 const all=await requestValue<Stored[]>(db.transaction('receipts').objectStore('receipts').getAll(range(q.scope)))
 return Promise.all(all.filter(row=>row.id?.startsWith('OFF-')).map(async row=>({...JSON.parse(await read(q.scope,'receipt:'+row.id,q.key,row.record)),printOwnership:row.state})))
}

export async function confirmCash(db:IDBDatabase,q:QueueContext,id:string){
 if(!activePreparation(q,id)||!q.cashEnabled||!await q.check())throw Error('Unavailable')
 const partition=partitionKey(q.scope),installation=[q.scope.tenantId,q.installationId],actionKey=[...partition,id]
 const tx=db.transaction(['installation','actions'])
 const [prior,old]=await Promise.all([requestValue(tx.objectStore('installation').get(installation)),
   requestValue<Stored>(tx.objectStore('actions').get(actionKey))])
 if(old?.state!=='prepared_uncertain'||old.manifest)throw Error('Unavailable')
 const command:Command=JSON.parse(await read(q.scope,'action:'+id,q.key,old.record))
 if(command.actionId!==id||command.operation!=='sale.create'||command.scope.openingId!==q.openingId||command.grantId!==q.grantId)throw Error('Register changed')
 const body=command.body as CashPreparation
 const receivedAt=new Date().toISOString()
 const signature=await signRecord(q.signingKey,await hashRecord({commandDigest:command.commandDigest,receivedAt}))
 const confirmed={...command,collection:{receivedAt,signature}}
 const receipt={...body,actionId:id,receiptReference:body.offlineReceiptNo,capturedAt:receivedAt,clientOrderId:command.clientOrderId,status:'received'}
 return commitPayment(db,q,prior,confirmed,receipt)
}

// Commit the signed evidence and the exact reserved ticket as one local change.
// Only a cash collection also owns a paid receipt.
async function commitPayment(db:IDBDatabase,q:QueueContext,prior:{revision:number,bytes?:number,count:number},
 confirmed:Command,receipt?:{receiptReference:string}){
 const {actionId:id,clientOrderId}=confirmed
 const partition=partitionKey(q.scope),installation=[q.scope.tenantId,q.installationId],actionKey=[...partition,id]
 const billKey=[...partition,clientOrderId]
 const saved=await requestValue(db.transaction('bills').objectStore('bills').get(billKey))
 if(saved?.tail!==id)throw Error('Stale payment')
 const bill:LocalBill=JSON.parse(await read(q.scope,'bill:'+clientOrderId,q.key,saved.record))
 const {automatic}=confirmed.body as {automatic?:LocalBatch}
 const next={...(automatic?withBatch(bill,automatic):bill),localRevision:bill.localRevision+1}
 const ref=receipt?.receiptReference
 const [record,projection,document,recoveryEnvelope]=await Promise.all([
   seal(q.scope,'action:'+id,q.key,JSON.stringify(confirmed)),seal(q.scope,'bill:'+bill.clientOrderId,q.key,JSON.stringify(next)),
   receipt?seal(q.scope,'receipt:'+ref,q.key,JSON.stringify(receipt)):undefined,sealCommand(q,confirmed)])
 const size=record.bytes.byteLength+projection.bytes.byteLength+(document?.bytes.byteLength??0)+bytes(JSON.stringify(recoveryEnvelope)).length
 const estimate=await globalThis.navigator?.storage?.estimate()
 checkBudget(0,(prior.bytes??0)+size,record.bytes.byteLength,estimate?Math.floor((estimate.quota??0)-(estimate.usage??0)):Number.MAX_SAFE_INTEGER,prior.count)
 if(!activePreparation(q,id)||!await q.check())throw Error('Expired')
 const stores=['installation','actions','bills','authority']
 if(receipt)stores.push('receipts')
 const write=db.transaction(stores,'readwrite',{durability:'strict'})
 const done=completed(write)
 const current=write.objectStore('installation').get(installation)
 const action=write.objectStore('actions').get(actionKey)
 const guard=write.objectStore('bills').get(billKey)
 const exists=ref?write.objectStore('receipts').get([...partition,ref]):undefined
 const authority=write.objectStore('authority').get(partition)
 authority.onsuccess=()=>{
   const row=current.result
   if(!matchesInstallationWriteGuard(row,prior.revision)||action.result?.state!=='prepared_uncertain'||action.result.manifest||exists?.result||
      guard.result?.revision!==saved.revision||authority.result?.snapshotId!==q.snapshotId||authority.result.suspended)return write.abort()
   try{
     write.objectStore('actions').put({...action.result,id,state:'queued',record,recoveryEnvelope},actionKey)
     write.objectStore('bills').put({...saved,revision:next.localRevision,record:projection},billKey)
     if(ref&&document)write.objectStore('receipts').put({id:ref,record:document,state:'original'},[...partition,ref])
     write.objectStore('installation').put({...row,revision:row.revision+1,bytes:(row.bytes??0)+size},installation)
   }catch{write.abort()}
 }
 await done
 interruptCash(q,id)
 return next
}

// Persist presentation ownership before opening the browser print dialog.
export async function claimReceipt(db:IDBDatabase,q:QueueContext,reference:string){
 if(!await q.check())throw Error('Expired')
 const key=[...partitionKey(q.scope),reference]
 const tx=db.transaction('receipts','readwrite',{durability:'strict'})
 const done=completed(tx)
 const store=tx.objectStore('receipts')
 const get=store.get(key)
 let ownership='copy'
 get.onsuccess=()=>{
   if(!get.result||get.result.id!==reference)return tx.abort()
   if(get.result.state==='original')ownership='original'
   store.put({...get.result,state:'copy'},key)
 }
 await done
 return ownership
}

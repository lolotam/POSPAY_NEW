import {restaurantAttempts} from '../checkout-intent'
import {preserveLegacy} from './store'
import {mergeBills} from './queue'
import {accept,restore,type LocalBill,type LocalServiceRemoval,type QueueContext} from './queue'
import type {RegisterMenu,SaveBill} from '@/components/pos/OfflineBills'
export type Unlocked={data:RegisterMenu,save:SaveBill,db:IDBDatabase,q:QueueContext}
import { decode, encode, verifyLocal, signedPayload, type Descriptor } from './credential'
import { personalKey, unlock, partitionKey, type Envelope, type Partition } from './crypto'
import { checkpointAuthority, loadSnapshot, openStore } from './store'
import { parseOfflineServicePolicy, OFFLINE_SERVICE_EVIDENCE_VERSION, type OfflineServicePolicy } from './service-evidence'
import { OFFLINE_KITCHEN_ROUTING_VERSION, parseOfflineKitchenRouting, type OfflineKitchenRoutingSnapshot } from './station-receipts'

export interface Prepared extends Partition {
  grantId:string
  descriptor:string
  publicKeys:Record<string,JsonWebKey>
  wrappedDataKey:Envelope
  snapshotId:string
  installationId:string
  installationPublicKey:JsonWebKey
  idleMinutes:number
  timeZone?:string
  lastCompleteSync:number
  issuedAt:number
  grantVersion:number
}

export function clock(){
  return {wall:Date.now(),epoch:String(performance.timeOrigin),mono:performance.now()}
}

export async function assertion(d:Descriptor,challenge:string){
  const start=performance.now()
  const salt=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(d.userHandle))
  const request=await navigator.credentials.get({publicKey:{challenge:decode(challenge),rpId:d.rpId,
    allowCredentials:[{type:'public-key',id:decode(d.credentialId)}],userVerification:'required',timeout:60000,
    extensions:{prf:{eval:{first:salt}}} as AuthenticationExtensionsClientInputs}})
  if(!(request instanceof PublicKeyCredential) || performance.now()-start>=60000)throw Error('Assertion expired')
  const r=request.response as AuthenticatorAssertionResponse
  const raw=(request.getClientExtensionResults() as {prf?:{results?:{first:ArrayBuffer}}}).prf?.results?.first
  if(!raw || raw.byteLength!==32)throw Error('PRF unavailable')
  const response={id:request.id,rawId:encode(new Uint8Array(request.rawId)),type:'public-key',clientExtensionResults:{},
    response:{userHandle:r.userHandle?encode(new Uint8Array(r.userHandle)):null,authenticatorData:encode(new Uint8Array(r.authenticatorData)),
      signature:encode(new Uint8Array(r.signature)),clientDataJSON:encode(new Uint8Array(r.clientDataJSON))}}
  const counter=await verifyLocal(d,response,challenge)
  return {response,counter,prf:new Uint8Array(raw)}
}

export async function unlockPrepared(row:Prepared){
  const d=await signedPayload<Descriptor & Partition & {installationId:string,bindingId:string,version:number}>(row.descriptor,row.publicKeys,'pos-unlock',location.origin)
  if(d.installationId!==row.installationId || JSON.stringify(partitionKey(d))!==JSON.stringify(partitionKey(row)))throw Error('Partition changed')
  const challenge=encode(crypto.getRandomValues(new Uint8Array(32)))
  const {prf,counter}=await assertion(d,challenge)
  const wrapping=await personalKey(row,prf)
  prf.fill(0)
  const key=await unlock(row,wrapping,row.wrappedDataKey)
  const db=await openStore()
  try{
    const data=JSON.parse(await loadSnapshot(db,row,row.snapshotId,key))
    // Only the authenticated snapshot can bind the key ring and unlock descriptor.
    if(data.descriptor!==row.descriptor||JSON.stringify(data.publicKeys)!==JSON.stringify(row.publicKeys))throw Error('Register trust changed')
    const grant=await signedPayload<Partition & {jti:string,allowedActions:string[],membershipId:string|null,installationId:string,credentialId:string,deviceKeyThumbprint:string,credentialVersion:number,grantVersion:number,iat:number,exp:number,idleMinutes:number}>(data.grant,row.publicKeys,'offline-pos',location.origin)
    const {crv,kty,x,y}=row.installationPublicKey
    const material=new TextEncoder().encode(JSON.stringify({crv,kty,x,y}))
    const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',material)),b=>b.toString(16).padStart(2,'0')).join('')
    if(grant.jti!==row.grantId || fingerprint!==grant.deviceKeyThumbprint || grant.credentialVersion!==d.version || grant.grantVersion!==row.grantVersion ||
      grant.iat*1000!==row.issuedAt || grant.installationId!==row.installationId || grant.credentialId!==d.bindingId || grant.idleMinutes!==row.idleMinutes ||
      JSON.stringify(partitionKey(grant))!==JSON.stringify(partitionKey(row)) || data.snapshotId!==row.snapshotId)throw Error('Invalid grant')
    const stored=await new Promise<CryptoKey>((resolve,reject)=>{
      const request=db.transaction('installation').objectStore('installation').get([row.tenantId,row.installationId])
      request.onsuccess=()=>resolve(request.result?.signingKey)
      request.onerror=()=>reject(request.error)
    })
    if(!stored || stored.extractable)throw Error('Installation unavailable')
    const publicKey=await crypto.subtle.importKey('jwk',{crv,kty,x,y},{name:'ECDSA',namedCurve:'P-256'},false,['verify'])
    const nonce=crypto.getRandomValues(new Uint8Array(32))
    const algorithm={name:'ECDSA',hash:'SHA-256'}
    const proof=await crypto.subtle.sign(algorithm,stored,nonce)
    if(!await crypto.subtle.verify(algorithm,publicKey,proof,nonce))throw Error('Installation changed')
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(['authority','installation'],'readwrite')
      const store=tx.objectStore('authority')
      const id=partitionKey(row)
      const installation=tx.objectStore('installation').get([row.tenantId,row.installationId])
      const get=store.get(id)
      get.onsuccess=()=>{
        const prior=get.result
        if(!prior || prior.suspended || prior.snapshotId!==row.snapshotId || installation.result?.deviceId!==row.deviceId ||
          !installation.result.signingKey || (prior.counter && counter<=prior.counter))return tx.abort()
        store.put({...prior,counter},id)
      }
      tx.onabort=()=>reject(Error('Invalid installation'))
      tx.oncomplete=()=>resolve()
    })
    const authority={issuedAt:grant.iat*1000,expiresAt:grant.exp*1000,lastCompleteSync:data.lastCompleteSync}
    const check=async()=> (await checkpointAuthority(db,row,authority,clock())).remaining
    if(!await check())throw Error('Authority expired')
    let register:Unlocked|undefined
    if(grant.allowedActions?.includes('order.create')){
      const {tenantId,userId,deviceId,activityId,branchId,posProfileId,installationId,snapshotId,grantId}=row
      const {shift,company,bills,menu,links,tables,prices,rules}=data.content
      const service:OfflineServicePolicy|null|undefined=
        data.content.serviceEvidenceVersion===OFFLINE_SERVICE_EVIDENCE_VERSION
          ? parseOfflineServicePolicy(data.content.servicePolicy)??null
          : data.content.servicePolicy?parseOfflineServicePolicy(data.content.servicePolicy)??null:undefined
      let kitchenRouting:OfflineKitchenRoutingSnapshot|null|undefined
      if(data.content.kitchenRoutingVersion!==undefined || data.content.kitchenRouting!==undefined){
        if(data.content.kitchenRoutingVersion!==OFFLINE_KITCHEN_ROUTING_VERSION)throw Error('Snapshot invalid')
        const parsed=parseOfflineKitchenRouting(data.content.kitchenRouting)
        if(!parsed || parsed.branchId!==branchId)throw Error('Snapshot invalid')
        kitchenRouting=parsed
      }
      const q:QueueContext={customerIds:data.content.customers?.map((c:{id:string})=>c.id),credit:data.content.credit,terminalMethods:data.content.payments?.map((p:{method:string})=>p.method),
        receiptPrefix:data.content.receiptPrefix,cashEnabled:data.content.payments?.some((p:{method:string})=>p.method==='cash'),scope:{tenantId,userId,deviceId,activityId,branchId,posProfileId},installationId,snapshotId,grantId,
        deliveryAllowed:data.content.allowedOrderTypes?.includes('delivery')===true&&grant.allowedActions.includes('kitchen.send'),
        takeawayAllowed:data.content.allowedOrderTypes?.includes('takeaway')===true,
        grant:data.grant,check,key,signingKey:stored,recovery:data.recovery,recoveryId:data.recoveryId,
        evidence:{prices,manifest:data.manifest},openingId:shift.openingEntryId,warehouseId:shift.warehouseId,
        allowedActions:grant.allowedActions,membershipId:grant.membershipId,service,kitchenRouting}
      const local=await restore(db,q)
      const all=new Map<string,LocalBill>()
      for(const bill of bills){
        const id=bill.clientOrderId??bill.id
        if(bill.status==='open'&&!bill.saleId){
          const legacy={...bill}
          delete legacy.servicePolicyRevision;delete legacy.serviceRateBps;delete legacy.serviceBase;delete legacy.serviceAmount;delete legacy.serviceCurrency;delete legacy.serviceRemovedAt;delete legacy.serviceRemovedAmount;delete legacy.serviceRemovalId
          const tracked=bill.servicePolicyRevision!==null&&bill.servicePolicyRevision!==undefined&&
            bill.serviceRateBps!==null&&bill.serviceRateBps!==undefined&&
            bill.serviceBase!==null&&bill.serviceBase!==undefined&&
            bill.serviceAmount!==null&&bill.serviceAmount!==undefined&&
            bill.serviceCurrency!==null&&bill.serviceCurrency!==undefined
          const removed=!!bill.serviceRemovedAt&&bill.serviceRemovalId!==null&&bill.serviceRemovalId!==undefined
          const removal:LocalServiceRemoval|undefined=removed?{
            ...(bill.serviceRemovedAmount!==null&&bill.serviceRemovedAmount!==undefined?{removedAmount:bill.serviceRemovedAmount}:{}),
            ...(bill.serviceCurrency!==null&&bill.serviceCurrency!==undefined?{currency:bill.serviceCurrency}:{}),
            removalId:bill.serviceRemovalId??undefined,confirmed:true,
            ...(typeof bill.serviceRemovedAt==='string'?{capturedAt:bill.serviceRemovedAt}:{}),
          }:undefined
          all.set(id,{...legacy,protectedAttempt:!!bill.pendingOfflineActionId,clientOrderId:id,restaurantOrderId:bill.id,
            confirmedVersion:bill.updatedAt,localRevision:0,
            ...(tracked?{serviceState:removed?'removed' as const:'applied' as const,
              serviceRateBps:bill.serviceRateBps,servicePolicyRevision:String(bill.servicePolicyRevision),
              serviceCurrency:bill.serviceCurrency,serviceBase:bill.serviceBase,serviceAmount:bill.serviceAmount,
              serviceRemovalId:bill.serviceRemovalId??null}:{}),
            ...(removal?{serviceRemoval:removal}:{})})
        }
      }
      q.snapshotBills=all
      const visible=mergeBills([...all.values()],local.bills,local.actions,snapshotId)
      if(typeof sessionStorage!=='undefined'){
        const attempts=restaurantAttempts({tenantId,userId,kind:'sale'},sessionStorage,bills.map((b:{id:string})=>b.id))
        const legacy=await preserveLegacy(db,q.scope,key,attempts)
        for(const bill of visible){
          if(legacy.some(a=>(a.body as {restaurantOrderId:string}).restaurantOrderId===bill.restaurantOrderId))bill.protectedAttempt=true
        }
      }
      register={data:{slug:company.slug,timeZone:data.content.delivery?.timeZone??company.timezone,customers:data.content.customers,allowDiscountChange:rules?.allowDiscountChange,maxDiscountPercent:rules?.maxDiscountPercent,
        taxes:data.content.taxes,kitchen:grant.allowedActions.includes('kitchen.send'),currency:company.currency,bills:visible,menu,links,tables,
        allowedOrderTypes:data.content.allowedOrderTypes,service,delivery:data.content.delivery},db,q,
        save:(bill,operation,body)=>accept(db,q,bill,operation,body)}
    }
    return {title:String(data.title),entryNumber:data.content.shift?.entryNumber,register,check,release:()=>db.close()}
  } catch(error){db.close();throw error}
}

// Online verification may restore clock continuity. It never changes the signed deadline.
export async function verifyContinuity(row:Prepared) {
  const response=await fetch('/api/pos/offline/devices/'+encodeURIComponent(row.deviceId)+'/access',
    {headers:{'X-Offline-Grant':row.grantId},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4000)})
  if(response.status>=500)return
  const current=response.ok?await response.json():null
  const authorized=current && current.userId===row.userId && current.tenantId===row.tenantId &&
    current.deviceId===row.deviceId && current.installationId===row.installationId && current.grantVersion===row.grantVersion
  const db=await openStore()
  try{
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction('authority','readwrite',{durability:'strict'})
      const store=tx.objectStore('authority')
      const id=partitionKey(row)
      const read=store.get(id)
      read.onsuccess=()=>{
        const prior=read.result
        if(!prior || prior.snapshotId!==row.snapshotId)return tx.abort()
        const now=clock()
        const checkpoint=prior.elapsedCheckpoints
        if(!authorized){
          store.put({...prior,lockState:'locked',suspended:true},id)
        }else if(!prior.suspended && Number.isSafeInteger(current.serverTime) &&
          (!checkpoint || checkpoint.epoch!==now.epoch || checkpoint.uncertain)){
          const elapsed=Math.max(checkpoint?.elapsed ?? 0,current.serverTime-prior.issuedAt)
          store.put({...prior,elapsedCheckpoints:{...now,elapsed}},id)
        }
      }
      tx.oncomplete=()=>resolve()
      tx.onabort=()=>reject(Error('Register changed'))
    })
  }finally{db.close()}
  if(!authorized)throw Error('Authority withdrawn')
}

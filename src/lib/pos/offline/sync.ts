import {syncDrafts} from './delivery-drafts'
// Connectivity is independent of identity, grant validity and snapshot age.
export function monitorService(report: (reachable: boolean) => void, request = fetch) {
  let active: AbortController | undefined
  let timeout: ReturnType<typeof setTimeout>
  function probe() {
    const controller = new AbortController()
    active = controller
    function finish(reachable: boolean) {
      if (active !== controller) return
      active = undefined
      clearTimeout(timeout)
      report(reachable)
    }
    timeout = setTimeout(() => {
      controller.abort()
      finish(false)
    }, 4500)
    request('/api/health', { cache: 'no-store', redirect: 'error', signal: controller.signal })
      .then(async response => {
        if (!response.ok) return finish(false)
        const data = await response.json()
        finish(data?.status === 'ok' && typeof data.timestamp === 'string'
          && Number.isFinite(Date.parse(data.timestamp)) && typeof data.version === 'string' && data.version.length > 0)
      })
      .catch(() => finish(false))
  }

  probe()
  const interval = setInterval(probe, 5000)
  return () => {
    clearInterval(interval)
    clearTimeout(timeout)
    active?.abort()
    active = undefined
  }
}

import type {Command} from './queue'

export function boundary(group:Command[]){
 const {scope,deviceId,installationId,clientOrderId,deviceSequence}=group[0]
 return {clientOrderId,deviceId,installationId,openingId:scope.openingId,tenantId:scope.tenantId,userId:scope.userId,branchId:scope.branchId,
   firstSequence:deviceSequence,lastSequence:group[group.length-1].deviceSequence,
   entries:group.map(a=>({id:a.actionId,digest:a.commandDigest,dependsOn:a.dependsOn}))}
}
export function retryDelay(attempt:number,retryAfter=0,jitter=Math.random()){
 return Math.max(1000*retryAfter,Math.round(Math.min(30,2**attempt)*1000*(1+jitter*.15)))
}
export async function sendBatch(ids:string[],send:()=>Promise<{actionId:string,outcome:string}[]>){
 const responses=await send().catch(()=>[])
 return Object.fromEntries(ids.map(id=>[id,responses.find(row=>row.actionId===id)?.outcome??'unknown']))
}

import {activePreparation,accept,freezeBatch,type LocalBatch,type LocalBill,type LocalServiceRemoval,hashRecord,restore,signRecord,type QueueContext,type Stored} from './queue'
import {partitionKey,seal,type Envelope} from './crypto'
import {completed} from './store'
import {roundMoney} from '@/lib/money'
import type {OfflineRemovalEvidence} from './service-evidence'
import {canonicalValue,immutableBatchEnvelope,validateStationPartition} from './station-receipts'

type Pending=Command & {settledSnapshot?:string,manifest?:string,state:string,reason?:string,serviceRemoval?:OfflineRemovalEvidence}
type Result={saleId?:string,restaurantOrderId?:string,updatedAt?:string,actionId:string,outcome:string,reason?:string,serviceRemoval?:OfflineRemovalEvidence}
const retryable=new Set(['queued','uploading','unknown','retry','blocked'])
function isRecord(value:unknown):value is Record<string,unknown>{
 return !!value&&typeof value==='object'&&!Array.isArray(value)
}
function evidenceObject(value:unknown){
 return isRecord(value)?value:undefined
}

export function pendingBatch(actions:Pending[]){
 const blocked=new Set<string>()
 const settled=new Set(actions.filter(a=>['confirmed','resolved','rejected'].includes(a.state)).map(a=>a.actionId))
 const ready:Command[]=[]
 let size=0
 for(const row of actions){
   // A rejected parent still needs its descendants uploaded for server review.
   if(settled.has(row.actionId))continue
   const waitForParent=row.operation==='kitchen.handoff'||(row.operation==='service.remove'&&row.state==='blocked')
   if(!retryable.has(row.state)||row.dependsOn.some(id=>blocked.has(id)||
      (waitForParent&&!settled.has(id)))){
     blocked.add(row.actionId);continue
   }
   const item:Partial<Pending>={...row}
   delete item.settledSnapshot
   delete item.manifest
   delete item.state
   delete item.reason
   delete item.serviceRemoval
   size+=new TextEncoder().encode(JSON.stringify(item)).length+1024
   if(size>2000000||ready.length===50)break
   ready.push(item as Command)
 }
 return ready
}

type RemovalPatch={key:IDBValidKey,expected:number,nextRevision:number,record:Envelope}

async function removalBillPatches(db:IDBDatabase,q:QueueContext,rows:Result[]){
 const patches=new Map<string,RemovalPatch>()
 const seenBills=new Set<string>()
 if(!rows.some(r=>r.serviceRemoval))return patches
 const saved=await restore(db,q)
 for(const r of rows){
   if(!r.serviceRemoval)continue
   const action=saved.actions.find(a=>a.actionId===r.actionId)
   if(!action||action.operation!=='service.remove'||seenBills.has(action.clientOrderId))continue
   const bill=saved.bills.find(b=>b.clientOrderId===action.clientOrderId)
   if(!bill)continue
   const evidence=evidenceObject(r.serviceRemoval)??{}
   const evidenceReason=typeof evidence.reasonCode==='string'?evidence.reasonCode:undefined
   const evidenceCurrency=typeof evidence.currency==='string'?evidence.currency:undefined
   const evidenceUpdated=typeof evidence.updatedAt==='string'?evidence.updatedAt:undefined
   const confirmed=['confirmed','replayed'].includes(r.outcome)&&evidence.confirmed===true
   const reasonCode=r.reason??evidenceReason
   if(confirmed){
     const removalId=typeof evidence.removalId==='string'?evidence.removalId:bill.serviceRemovalId
     if(bill.serviceState==='removed'&&(!removalId||bill.serviceRemovalId===removalId)&&bill.serviceRemoval?.confirmed)continue
     const currency=bill.serviceCurrency??evidenceCurrency
     const next:LocalBill={...bill,serviceState:'removed',
       serviceAmount:currency?roundMoney('0',currency):bill.serviceAmount??'0.000',
       serviceRemovalId:removalId??null,
       ...(evidenceUpdated?{confirmedVersion:evidenceUpdated}:{}),
       serviceRemoval:{...bill.serviceRemoval,
         ...(typeof evidence.removedAmount==='string'?{removedAmount:evidence.removedAmount}:{}),
         ...(evidenceCurrency?{currency:evidenceCurrency}:{}),
         ...(typeof evidence.beforeTotal==='string'?{beforeTotal:evidence.beforeTotal}:{}),
         ...(typeof evidence.afterTotal==='string'?{afterTotal:evidence.afterTotal}:{}),
         ...(removalId?{removalId}:{}),confirmed:true,rejection:undefined},
       localRevision:bill.localRevision+1}
     seenBills.add(action.clientOrderId)
     patches.set(r.actionId,{key:[...partitionKey(q.scope),bill.clientOrderId],expected:bill.localRevision,
       nextRevision:next.localRevision,
       record:await seal(q.scope,'bill:'+bill.clientOrderId,q.key,JSON.stringify(next))})
     continue
   }
   const attempted=evidenceObject(evidence.attempted)
   const current=evidenceObject(evidence.current)
   const removedElsewhere=reasonCode==='SERVICE_CHARGE_ALREADY_REMOVED'
   const restricted=evidence.restricted===true
   if(bill.serviceRemoval?.rejection?.reasonCode===reasonCode&&
      (removedElsewhere?bill.serviceState==='removed':bill.serviceState==='removal_conflict'))continue
   const currency=bill.serviceCurrency??evidenceCurrency
   const attemptedAmount=attempted&&typeof attempted.removedAmount==='string'?attempted.removedAmount:undefined
   const attemptedReason=attempted&&typeof attempted.reason==='string'?attempted.reason:undefined
   const attemptedBefore=attempted&&typeof attempted.beforeTotal==='string'?attempted.beforeTotal:undefined
   const attemptedAfter=attempted&&typeof attempted.afterTotal==='string'?attempted.afterTotal:undefined
   const attemptedCurrency=attempted&&typeof attempted.currency==='string'?attempted.currency:undefined
   const currentService=current&&typeof current.serviceAmount==='string'?current.serviceAmount:undefined
   const currentTotal=current&&typeof current.total==='string'?current.total:undefined
   const currentRate=current&&typeof current.serviceRateBps==='number'?current.serviceRateBps:undefined
   const currentBase=current&&typeof current.serviceBase==='string'?current.serviceBase:undefined
   const currentCurrency=current&&typeof current.currency==='string'?current.currency:undefined
   const currentUpdated=current&&typeof current.updatedAt==='string'?current.updatedAt:undefined
   const currentRemovalId=current&&typeof current.removalId==='string'?current.removalId:undefined
   const rawRevision=current?current.policyRevision:undefined
   const currentRevision=typeof rawRevision==='string'?rawRevision:rawRevision===null?null:undefined
   const payment=bill.paymentId?saved.actions.find(a=>a.actionId===bill.paymentId):undefined
   const paymentBody=payment?evidenceObject(payment.body):undefined
   const paymentAmount=paymentBody&&typeof paymentBody.amount==='string'?paymentBody.amount:undefined
   const capturedAmount=bill.protectedAttempt&&payment&&['sale.create','payment.verify'].includes(payment.operation)
     ?paymentAmount:undefined
   const rejection:LocalServiceRemoval['rejection']={
     ...(reasonCode?{reasonCode}:{}),
     ...(attemptedAmount?{attemptedAmount}:bill.serviceRemoval?.removedAmount?{attemptedAmount:bill.serviceRemoval.removedAmount}:{}),
     ...(currentService!==undefined?{currentService}:removedElsewhere?{currentService:'0.000'}:{}),
     ...(currentTotal!==undefined?{currentTotal}:{}),
     ...(attemptedCurrency?{currentCurrency:attemptedCurrency}:
       evidenceCurrency?{currentCurrency:evidenceCurrency}:currency?{currentCurrency:currency}:{}),
     ...(currentRate!==undefined?{currentRateBps:currentRate}:{}),
     ...(currentBase!==undefined?{currentServiceBase:currentBase}:{}),
     ...(currentRevision!==undefined?{currentPolicyRevision:currentRevision}:{}),
     ...(currentUpdated?{updatedAt:currentUpdated}:{}),
     ...(capturedAmount?{capturedAmount}:{}),
     ...(restricted?{restricted:true}:{}),
     reviewRequired:reasonCode==='SERVICE_CHARGE_MISMATCH'||(!!capturedAmount&&!removedElsewhere),
   }
   const next:LocalBill={...bill,
     serviceState:removedElsewhere?'removed':'removal_conflict',
     serviceRemoval:{...bill.serviceRemoval,
       ...(attemptedAmount?{removedAmount:attemptedAmount}:{}),
       ...(attemptedReason?{reason:attemptedReason}:{}),
       ...(attemptedBefore?{beforeTotal:attemptedBefore}:{}),
       ...(attemptedAfter?{afterTotal:attemptedAfter}:{}),
       ...(attemptedCurrency?{currency:attemptedCurrency}:{}),
       rejection},
     ...(removedElsewhere?{
       serviceAmount:currency?roundMoney('0',currency):bill.serviceAmount??'0.000',
       serviceRemovalId:currentRemovalId??bill.serviceRemovalId,
     }:(current?{
       ...(currentRate!==undefined?{serviceRateBps:currentRate}:{}),
       ...(currentBase!==undefined?{serviceBase:currentBase}:{}),
       ...(currentService!==undefined?{serviceAmount:currentService}:{}),
       ...(currentRevision!==undefined?{servicePolicyRevision:currentRevision}:{}),
       ...(currentCurrency?{serviceCurrency:currentCurrency}:{}),
       ...(currentTotal!==undefined?{total:currentTotal}:{}),
       ...(currentUpdated?{confirmedVersion:currentUpdated}:{}),
     }: {})),
     localRevision:bill.localRevision+1}
   seenBills.add(action.clientOrderId)
   patches.set(r.actionId,{key:[...partitionKey(q.scope),bill.clientOrderId],expected:bill.localRevision,
     nextRevision:next.localRevision,
     record:await seal(q.scope,'bill:'+bill.clientOrderId,q.key,JSON.stringify(next))})
 }
 return patches
}
export async function record(db:IDBDatabase,q:QueueContext,rows:Result[],manifests?:Map<string,Envelope>,revisions?:Map<string,number>){
 const releases=new Map<string,{id:string,revision:number,record:Envelope}>()
 if(rows.some(r=>['confirmed','replayed','resolved'].includes(r.outcome))){
   const saved=await restore(db,q)
   for(const r of rows){
     const payment=saved.actions.find(a=>a.actionId===r.actionId&&(a.operation==='sale.create'||a.operation==='payment.verify')&&a.state!=='confirmed')
     if(!payment)continue
     const bill=saved.bills.find(b=>(b.paymentId??b.tail)===payment.actionId)
     // A terminal decline resolves the action without posting a sale or its
     // automatic batch. Undo only that reservation, never a prior kitchen send.
     if(r.outcome==='resolved'&&!r.saleId&&payment.operation==='payment.verify'){
       const batch=bill?.batches?.find(b=>b.batchId===payment.frozen?.batchId)
       if(!bill||!batch)continue
       const reserved=new Map(batch.items.map(i=>[i.restaurantOrderItemId,i.quantity]))
       const next={...bill,localRevision:bill.localRevision+1,batches:bill.batches!.filter(b=>b!==batch),
         items:bill.items.map(i=>reserved.has(i.id)?{...i,sentQuantity:i.quantity-reserved.get(i.id)!}:i)}
       releases.set(payment.actionId,{id:bill.clientOrderId,revision:bill.localRevision,
         record:await seal(q.scope,'bill:'+bill.clientOrderId,q.key,JSON.stringify(next))})
       continue
     }
     if(!['confirmed','replayed'].includes(r.outcome))continue
     if(!bill||!r.saleId||!r.restaurantOrderId||!r.updatedAt||!Number.isFinite(Date.parse(r.updatedAt))||
        (bill.restaurantOrderId&&bill.restaurantOrderId!==r.restaurantOrderId))throw Error('Unproven settlement')
     await accept(db,q,{...bill,restaurantOrderId:r.restaurantOrderId,confirmedVersion:r.updatedAt},'order.complete',
       {saleId:r.saleId,status:'completed',skipSaleCreation:true,expectedUpdatedAt:r.updatedAt},payment.actionId)
   }
 }
 const billPatches=await removalBillPatches(db,q,rows)
 const tx=db.transaction(revisions||releases.size||billPatches.size?['actions','bills']:['actions'],'readwrite',{durability:'strict'})
 // A new handoff between signing and publication invalidates the whole freeze.
 for(const [id,revision] of revisions??[]){
   const check=tx.objectStore('bills').get([...partitionKey(q.scope),id])
   check.onsuccess=()=>{if(check.result?.revision!==revision)tx.abort()}
 }
 const store=tx.objectStore('actions')
 for(const row of rows){
   const key=[...partitionKey(q.scope),row.actionId]
   const get=store.get(key)
   get.onsuccess=()=>{
     const old:Stored=get.result
     if(!old)return
     if(manifests?.has(row.actionId)&&(old.manifest||old.state==='uploading'))return tx.abort()
     if(old.state==='confirmed'||old.state==='resolved'||old.state==='rejected')return
     const release=releases.get(row.actionId)
     if(release){
       const bills=tx.objectStore('bills')
       const billKey=[...partitionKey(q.scope),release.id]
       const bill=bills.get(billKey)
       bill.onsuccess=()=>{
         if(bill.result?.revision!==release.revision)return tx.abort()
         bills.put({...bill.result,revision:release.revision+1,record:release.record},billKey)
       }
     }
     const patch=billPatches.get(row.actionId)
     if(patch){
       const bills=tx.objectStore('bills')
       const bill=bills.get(patch.key)
       bill.onsuccess=()=>{
         if(bill.result?.revision!==patch.expected)return tx.abort()
         bills.put({...bill.result,revision:patch.nextRevision,record:patch.record},patch.key)
       }
     }
     store.put({...old,settledSnapshot:['confirmed','resolved','replayed','rejected'].includes(row.outcome)?q.snapshotId:undefined,
       manifest:old.manifest??manifests?.get(row.actionId),state:row.outcome==='replayed'?'confirmed':row.outcome,
       reason:row.reason??undefined,...(row.serviceRemoval?{serviceRemoval:row.serviceRemoval}:{})},key)
   }
 }
 await completed(tx)
}
export async function syncOnce(db:IDBDatabase,q:QueueContext,signal:AbortSignal,changed?:()=>void|Promise<void>){
 try{return await syncCommands(db,q,signal,changed)}
 finally{if(!signal.aborted)await syncDrafts(db,q,signal,changed)}
}
async function syncCommands(db:IDBDatabase,q:QueueContext,signal:AbortSignal,changed?:()=>void|Promise<void>){
 const interrupted=(await restore(db,q)).actions.filter(a=>a.state==='uploading')
 if(interrupted.length){
   await record(db,q,interrupted.map(a=>({actionId:a.actionId,outcome:'unknown'})))
   await changed?.()
 }
 const session=await (await fetch('/api/auth/session',{cache:'no-store',signal})).json()
 const matches=()=>session.user?.tenantId===q.scope.tenantId&&session.user?.id===q.scope.userId&&
   localStorage.getItem('pospay-register-partition')===JSON.stringify(partitionKey(q.scope))&&!signal.aborted
 if(!matches()||!await q.check())throw Error('Register changed')
 const saved=await restore(db,q)
 const ready=pendingBatch(saved.actions.map(a=>a.state==='prepared_uncertain'&&!a.reason&&!activePreparation(q,a.actionId)?{...a,state:'queued'}:a))
 // Fetch every page before applying any server change. Never replace local evidence.
 async function refresh(){
   const outcomes:Result[]=[]
   let cursor=''
   do{
     if(!matches())throw Error('Scope changed')
     const query=new URLSearchParams({deviceId:q.scope.deviceId})
     if(cursor)query.set('cursor',cursor)
     const res=await fetch('/api/pos/offline/actions?'+query,{signal,cache:'no-store',redirect:'error'})
     if(!res.ok)throw Error('Refresh failed')
     const page=await res.json()
     outcomes.push(...page.results)
     if(cursor&&Number(page.nextCursor)<=Number(cursor)&&page.nextCursor)throw Error('Invalid cursor')
     cursor=page.nextCursor
   }while(cursor)
   if(!matches()||!await q.check())throw Error('Register changed')
   const pending=new Set(saved.actions.filter(a=>!['confirmed','resolved','rejected'].includes(a.state)).map(a=>a.actionId))
   const updates=outcomes.filter(row=>pending.has(row.actionId))
   await record(db,q,updates)
 }
 if(!ready.length){
   if(saved.actions.some(a=>!['resolved','confirmed','rejected'].includes(a.state)))await refresh()
   return false
 }
 const stored=new Map(saved.actions.map(a=>[a.actionId,a.manifest]))
 const selected=new Map<string,string|undefined>()
 const actions=ready.filter(a=>{
   if(a.grantId!==ready[0].grantId)return false
   if(!selected.has(a.clientOrderId))selected.set(a.clientOrderId,stored.get(a.actionId))
   return selected.get(a.clientOrderId)===stored.get(a.actionId)
 })
 const chains=[]
 const manifests=new Map<string,Envelope>()
 for(const [id,existing] of selected){
   const group=actions.filter(a=>a.clientOrderId===id)
   if(existing){
     const prior=JSON.parse(existing)
     chains.push(prior.chain??prior)
     for(const item of group)if(prior.frozen?.[item.actionId])item.frozen=prior.frozen[item.actionId]
     continue
   }
   const frozen:Record<string,Command['frozen']>={}
   for(const item of group){
     const source=item.operation==='kitchen.send'?item.body as LocalBatch:(item.body as {automatic?:LocalBatch}).automatic
     if(!source)continue
     let batch:LocalBatch|undefined
     if(source.routingVersion===1){
       const persisted=saved.bills.find(b=>b.clientOrderId===id)?.batches?.find(b=>b.batchId===source.batchId)
       if(persisted){
         if(persisted.routingVersion!==1||persisted.routingRevision!==source.routingRevision||
            !validateStationPartition(persisted).ok||
            canonicalValue(immutableBatchEnvelope(persisted))!==canonicalValue(immutableBatchEnvelope(source)))
           throw Error('Incomplete handoff history')
         batch=persisted
       }else if(item.operation==='sale.create'||item.operation==='payment.verify'){
         if(!validateStationPartition(source).ok)throw Error('Incomplete handoff history')
         batch=source
       }else{
         throw Error('Incomplete handoff history')
       }
     }else{
       batch=saved.bills.find(b=>b.clientOrderId===id)?.batches?.find(b=>b.batchId===source.batchId)??source
     }
     if(!batch)throw Error('Incomplete handoff history')
     item.frozen=await freezeBatch(batch,q.signingKey)
     frozen[item.actionId]=item.frozen
   }
   const chain=boundary(group)
   const digest=await hashRecord(chain)
   const signed={...chain,digest,signature:await signRecord(q.signingKey,digest)}
   chains.push(signed)
   const box=await seal(q.scope,'manifest:'+id,q.key,JSON.stringify({chain:signed,frozen}))
   for(const a of group)manifests.set(a.actionId,box)
 }
 async function post(path:string,body:object){
   if(!matches())throw Error('Scope changed')
   const response=await fetch('/api/pos/offline/'+path,{method:'POST',signal,cache:'no-store',redirect:'error',
     headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
   if(!response.ok)throw Object.assign(Error('Retry'),{retryAfter:Number(response.headers.get('Retry-After'))||0})
   return response.json()
 }
 if(new TextEncoder().encode(JSON.stringify({chains,actions})).length>2096000)throw Error('Batch too large')
 const {deviceId}=q.scope
 const {challenge,challengeId}=await post('challenges',{deviceId,purpose:'sync'})
 const deviceProof=await signRecord(q.signingKey,challenge)
 await record(db,q,actions.map(a=>({actionId:a.actionId,outcome:'uploading'})),manifests,
   new Map(saved.bills.filter(b=>selected.has(b.clientOrderId)&&!selected.get(b.clientOrderId)).map(b=>[b.clientOrderId,b.localRevision])))
 let durable=false
 try{
   await changed?.()
   const {results}=await post('sync',{formatVersion:1,deviceId,challenge,challengeId,deviceProof,currentGrantId:ready[0].grantId,chains,actions})
   if(!matches())throw Error('Register changed')
   const rows:Result[]=actions.map(a=>results.find((r:Result)=>r.actionId===a.actionId)??{actionId:a.actionId,outcome:'unknown'})
   await refresh()
   await record(db,q,rows)
   durable=true
   if(rows.some(r=>['unknown','retry','blocked'].includes(r.outcome)))throw Error('Incomplete')
   return true
 }catch(error){
   if(!durable)await record(db,q,actions.map(a=>({actionId:a.actionId,outcome:'unknown'})))
   throw error
 }
}
export function uploader(db:IDBDatabase,q:QueueContext,notify:(failed?:boolean)=>void|Promise<void>){
 let busy=false,attempt=0,until=0
 const controller=new AbortController()
 let timer:ReturnType<typeof setTimeout>
 const run=async()=>{
   if(busy||controller.signal.aborted)return
   clearTimeout(timer)
   if(Date.now()<until){timer=setTimeout(run,until-Date.now());return}
   busy=true
   try{
     await navigator.locks.request('offline:'+q.installationId,{ifAvailable:true},async lock=>{
       if(lock)await syncOnce(db,q,controller.signal,()=>notify(false))
     })
     attempt=0
     until=0
   }catch(error){
     until=Date.now()+retryDelay(attempt++,(error as {retryAfter?:number}).retryAfter)
   }finally{
     busy=false
     if(!controller.signal.aborted){void notify(attempt>0);timer=setTimeout(run,until?Math.max(1,until-Date.now()):5000)}
   }
 }
 window.addEventListener('online',run)
 window.addEventListener('offline-draft-retry',run)
 window.addEventListener('focus',run)
 void run()
 return {run,stop(){
   controller.abort()
   clearTimeout(timer)
   window.removeEventListener('online',run)
   window.removeEventListener('focus',run)
   window.removeEventListener('offline-draft-retry',run)
 }}
}

// Only persisted kitchen projections establish delivery. Event copies may
// race a newer revision returned by a reconnect read.
export function deliveryQueueKey(row:{id:string;kitchenOrderId?:string|null;batchId?:string|null;portionId?:string|null;stationId?:string|null}):string{
 if(row.portionId)return 'portion:'+row.portionId
 if(row.stationId)return 'batch:'+(row.kitchenOrderId??row.batchId??row.id)+':station:'+row.stationId
 return row.id
}
export function deliveryQueue<T extends {id:string,offlineDeliveryRequired:boolean,offlineHandoffRevision:number,kitchenOrderId?:string|null,batchId?:string|null,portionId?:string|null,stationId?:string|null}>(rows:T[]){
 const unique=new Map<string,T>()
 for(const row of rows){
   const key=deliveryQueueKey(row)
   const old=unique.get(key)
   if(!old||row.offlineHandoffRevision>old.offlineHandoffRevision||
     (row.offlineHandoffRevision===old.offlineHandoffRevision&&!row.offlineDeliveryRequired&&old.offlineDeliveryRequired))
     unique.set(key,row)
 }
 const all=[...unique.values()]
 return {outstanding:all.filter(row=>row.offlineDeliveryRequired),history:all.filter(row=>!row.offlineDeliveryRequired)}
}

export type Presentations=Record<string,'original'|'copy'|'uploading'|'confirmed'>
export function presentationState(actions:{operation:string,body:object,state:string,manifest?:string}[]){
 const result:Presentations={}
 for(const action of actions){
   const source=action.operation==='kitchen.send'?action.body as LocalBatch:(action.body as {automatic?:LocalBatch}).automatic
   if(!source)continue
   result[source.batchId]=action.state==='confirmed'?'confirmed':
     action.state==='uploading'?'uploading':action.manifest||action.state!=='queued'?'copy':'original'
 }
 return result
}
export type StationPresentations=Record<string,Record<string,'original'|'reserved'|'copy'|'uploading'|'confirmed'>>
export function stationPresentationState(actions:{operation:string,body:object,state:string,manifest?:string}[],bills?:readonly LocalBill[]):StationPresentations{
 const result:StationPresentations={}
 const persisted=new Map<string,LocalBatch>()
 for(const bill of bills??[])for(const batch of bill.batches??[])persisted.set(batch.batchId,batch)
 const handoffs=new Map<string,Set<string>>()
 for(const action of actions){
   if(action.operation!=='kitchen.handoff')continue
   const body=action.body as {routingVersion?:unknown,batchId?:unknown,stationId?:unknown}
   if(body.routingVersion!==1||typeof body.batchId!=='string'||typeof body.stationId!=='string')continue
   const stations=handoffs.get(body.batchId)??new Set<string>()
   stations.add(body.stationId)
   handoffs.set(body.batchId,stations)
 }
 for(const action of actions){
   const source=action.operation==='kitchen.send'?action.body as LocalBatch:(action.body as {automatic?:LocalBatch}).automatic
   if(!source||source.routingVersion!==1)continue
   const portions=persisted.get(source.batchId)?.portions??source.portions
   if(!Array.isArray(portions))continue
   const settled=action.state==='confirmed'?'confirmed':
     action.state==='uploading'?'uploading':action.manifest||action.state!=='queued'?'copy':undefined
   const current=result[source.batchId]??{}
   for(const portion of portions){
     current[portion.stationId]=settled??(portion.print?.status==='claimed'?'copy':
       portion.print?.status==='reserved'?'reserved':
       handoffs.get(source.batchId)?.has(portion.stationId)||
       (portion.history.at(-1)?.disposition??'unspecified')!=='unspecified'?'copy':'original')
   }
   result[source.batchId]=current
 }
 return result
}

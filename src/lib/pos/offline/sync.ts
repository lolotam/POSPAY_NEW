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

import {activePreparation,accept,freezeBatch,type LocalBatch,hashRecord,restore,signRecord,type QueueContext,type Stored} from './queue'
import {partitionKey,seal,type Envelope} from './crypto'
import {completed} from './store'

type Pending=Command & {settledSnapshot?:string,manifest?:string,state:string,reason?:string}
type Result={saleId?:string,restaurantOrderId?:string,updatedAt?:string,actionId:string,outcome:string,reason?:string}
const retryable=new Set(['queued','uploading','unknown','retry','blocked'])

// Review confirms accepted writes. A resolved parent produced no usable result.
// Walk device sequence so a local-only send can also settle its handoffs.
export function supersededKitchen(actions:Pending[]){
 const rejected=new Set<string>()
 const decisions:Result[]=[]
 for(const row of actions){
   if(row.state==='resolved')rejected.add(row.actionId)
   if(!retryable.has(row.state)||!row.dependsOn.some(id=>rejected.has(id)))continue
   if(row.operation!=='kitchen.send'&&row.operation!=='kitchen.handoff')continue
   decisions.push({actionId:row.actionId,outcome:'resolved',
     reason:row.operation==='kitchen.handoff'?'HANDOFF_SUPERSEDED':'PARENT_REJECTED'})
   rejected.add(row.actionId)
 }
 return decisions
}
export function pendingBatch(actions:Pending[]){
 const blocked=new Set<string>()
 const confirmed=new Set(actions.filter(a=>a.state==='confirmed').map(a=>a.actionId))
 const ready:Command[]=[]
 let size=0
 for(const row of actions){
   if(row.state==='confirmed')continue
   if(!retryable.has(row.state)||row.dependsOn.some(id=>blocked.has(id)||
      (row.operation==='kitchen.handoff'&&!confirmed.has(id)))){
     blocked.add(row.actionId);continue
   }
   const item:Partial<Pending>={...row}
   delete item.settledSnapshot
   delete item.manifest
   delete item.state
   delete item.reason
   size+=new TextEncoder().encode(JSON.stringify(item)).length+1024
   if(size>2000000||ready.length===50)break
   ready.push(item as Command)
 }
 return ready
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
 const tx=db.transaction(revisions||releases.size?['actions','bills']:['actions'],'readwrite',{durability:'strict'})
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
     if(!old||old.state==='confirmed'||old.state==='resolved')return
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
     store.put({...old,settledSnapshot:['confirmed','resolved','replayed'].includes(row.outcome)?q.snapshotId:undefined,manifest:old.manifest??manifests?.get(row.actionId),state:row.outcome==='replayed'?'confirmed':row.outcome,reason:row.reason??undefined},key)
   }
 }
 await completed(tx)
}
export async function syncOnce(db:IDBDatabase,q:QueueContext,signal:AbortSignal,changed?:()=>void|Promise<void>){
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
   const pending=new Set(saved.actions.filter(a=>!['confirmed','resolved'].includes(a.state)).map(a=>a.actionId))
   const updates=outcomes.filter(row=>pending.has(row.actionId))
   const states=new Map(updates.map(row=>[row.actionId,row.outcome]))
   const local=supersededKitchen(saved.actions.map(a=>{
     const state=states.get(a.actionId)
     return state?{...a,state}:a
   }))
   const replaced=new Set(local.map(row=>row.actionId))
   await record(db,q,[...updates.filter(row=>!replaced.has(row.actionId)),...local])
 }
 if(!ready.length){
   if(saved.actions.some(a=>!['resolved','confirmed'].includes(a.state)))await refresh()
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
     const batch=saved.bills.find(b=>b.clientOrderId===id)?.batches?.find(b=>b.batchId===source.batchId)??source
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
 window.addEventListener('focus',run)
 void run()
 return {run,stop(){controller.abort();clearTimeout(timer);window.removeEventListener('online',run);window.removeEventListener('focus',run)}}
}

// Only persisted kitchen projections establish delivery. Event copies may
// race a newer revision returned by a reconnect read.
export function deliveryQueue<T extends {id:string,offlineDeliveryRequired:boolean,offlineHandoffRevision:number}>(rows:T[]){
 const unique=new Map<string,T>()
 for(const row of rows){
   const old=unique.get(row.id)
   if(!old||old.offlineHandoffRevision<=row.offlineHandoffRevision)unique.set(row.id,row)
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

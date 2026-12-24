import type {z} from 'zod'
import {roundMoney} from '@/lib/money'
import {deliveryDraftConfirmationRequestSchema,deliveryConfirmedOutcomeSchema,deliveryFeeChangedOutcomeSchema} from '@/lib/validation/schemas/restaurant-delivery'
import type {DeliveryConfirmedOutcome,DeliveryDraftState,DeliveryExceptionRequest,DeliveryFeeChangedOutcome,DeliveryQuotation} from '../delivery/types'
import {partitionKey,read,seal,type Envelope} from './crypto'
import {accept,range,signRecord,type QueueContext} from './queue'
import {checkBudget,completed,requestValue} from './store'

type RequestData=z.output<ReturnType<typeof deliveryDraftConfirmationRequestSchema>>
type Contents=Omit<RequestData,'clientOrderId'|'localRevision'|'deviceId'|'posProfileId'|'branchId'|'posOpeningEntryId'|
 'warehouseId'|'destination'|'items'|'manualFee'|'customerId'|'reviewedQuotationFingerprint'|'exception'> & {
 destination:Partial<RequestData['destination']>,items:(Omit<RequestData['items'][number],'notes'>&{notes?:string|null})[],
 manualFee?:string|null,customerId?:string|null
}
export type Draft={
 id:string,revision:number,currency:string,state:DeliveryDraftState,paused?:boolean,auth?:boolean,
 request?:RequestData,review?:DeliveryFeeChangedOutcome,sent?:DeliveryConfirmedOutcome,
 rejection?:Partial<Omit<DeliveryQuotation,'code'>>&{code:string}
}
type Stored={id:string,revision:number,editable:boolean,sent:boolean,record:Envelope}
const editable=(row:Draft)=>['DRAFT_LOCAL','REJECTED','AWAITING_FEE_CONFIRMATION'].includes(row.state)
const binding=(id:string,revision:number)=>'delivery:'+id+':'+revision

async function authorized(q:QueueContext){
 if(!q.deliveryAllowed||!q.allowedActions.includes('order.create')||!q.allowedActions.includes('kitchen.send')||
   !await q.check())throw Error('REGISTER_UNAVAILABLE')
}
export async function listDrafts(db:IDBDatabase,q:QueueContext){
 await authorized(q)
 const rows=await requestValue<Stored[]>(db.transaction('deliveryDrafts').objectStore('deliveryDrafts').getAll(range(q.scope)))
 return Promise.all(rows.map(async s=>{
   const row:Draft=JSON.parse(await read(q.scope,binding(s.id,s.revision),q.key,s.record))
   if(row.id!==s.id||row.revision!==s.revision)throw Error('Draft changed')
   return row
 }))
}

async function write(db:IDBDatabase,q:QueueContext,old:Draft|undefined,next:Draft){
 const {id}=next,revision=(old?.revision??0)+1
 const row={...next,revision}
 const record=await seal(q.scope,binding(id,revision),q.key,JSON.stringify(row))
 const free=await globalThis.navigator?.storage?.estimate()
 await authorized(q)
 const partition=partitionKey(q.scope),key=[...partition,id],installation=[q.scope.tenantId,q.installationId]
 const tx=db.transaction(['installation','authority','deliveryDrafts','bills'],'readwrite',{durability:'strict'})
 const done=completed(tx)
 const installs=tx.objectStore('installation'),drafts=tx.objectStore('deliveryDrafts')
 const current=installs.get(installation),authority=tx.objectStore('authority').get(partition)
 const bill=tx.objectStore('bills').get(key),prior=drafts.get(key)
 prior.onsuccess=()=>{
   const device=current.result,previous:Stored|undefined=prior.result
   if(device?.deviceId!==q.scope.deviceId||device.writerLease?.until>Date.now()||
     authority.result?.snapshotId!==q.snapshotId||authority.result.suspended||bill.result||
     previous?.revision!==old?.revision||previous&&(!old||previous.editable!==editable(old)||previous.sent))return tx.abort()
   try{
     const size=row.state==='DISCARDED'?0:record.bytes.byteLength+record.iv.byteLength
     const bytes=(device.bytes??0)+size-(previous?previous.record.bytes.byteLength+previous.record.iv.byteLength:0)
     const count=(device.count??0)+(previous?0:1)-(size?0:1)
     checkBudget(0,bytes,size,free?Math.floor((free.quota??0)-(free.usage??0)):Number.MAX_SAFE_INTEGER,count)
     if(size)drafts.put({id,revision,editable:editable(row),sent:row.state==='CONFIRMED_SENT',record},key)
     else drafts.delete(key)
     installs.put({...device,bytes,count,revision:device.revision+1},installation)
   }catch{tx.abort()}
 }
 await done
 return row
}

export async function saveDraft(db:IDBDatabase,q:QueueContext,currency:string,input:Contents,old?:Draft){
 if(old&&(!editable(old)||old.auth))throw Error('Confirmation pending')
 const id=old?.id??crypto.randomUUID()
 const {deviceId,posProfileId,branchId}=q.scope
 const request=deliveryDraftConfirmationRequestSchema(currency).parse({...input,clientOrderId:id,localRevision:(old?.revision??0)+1,
   deviceId,posProfileId,branchId,posOpeningEntryId:q.openingId,warehouseId:q.warehouseId})
 const money=(v:string|null)=>v===null?null:roundMoney(v,currency)
 request.manualFee=money(request.manualFee)
 request.provisionalFee=money(request.provisionalFee)
 request.provisionalTotal=money(request.provisionalTotal??null)
 if(request.tipAmount)request.tipAmount=roundMoney(request.tipAmount,currency)
 if(request.discountValue)request.discountValue=roundMoney(request.discountValue,currency)
 for(const item of request.items)item.unitPrice=roundMoney(item.unitPrice,currency)
 return write(db,q,old,{id,revision:0,currency,state:'DRAFT_LOCAL',request})
}
export async function discardDraft(db:IDBDatabase,q:QueueContext,row:Draft){
 if(!editable(row)||row.auth)throw Error('Confirmation pending')
 await write(db,q,row,{...row,state:'DISCARDED'})
}
export async function changeDraft(db:IDBDatabase,q:QueueContext,row:Draft,action:'edit'|'approve'|'retry'|'takeaway',exception?:DeliveryExceptionRequest){
 const d=row.request
 if(!editable(row)||!d||row.auth)throw Error('Confirmation pending')
 if(action==='edit')return write(db,q,row,{...row,paused:true})
 if(action==='takeaway'){
   if(!q.takeawayAllowed)throw Error('ORDER_TYPE_NOT_ALLOWED')
   await authorized(q)
   const items=d.items.map(({itemId,unitPrice,quantity,notes,modifiers})=>({id:crypto.randomUUID(),itemId,unitPrice,quantity,notes,modifiers}))
   const body={orderType:'takeaway' as const,customerId:d.customerId??undefined,items}
   await accept(db,q,{...body,clientOrderId:crypto.randomUUID(),localRevision:0},'order.create',body,undefined,undefined,row)
   return
 }
 const fingerprint=exception?row.rejection?.quoteFingerprint:action==='approve'?row.review?.quoteFingerprint:null
 if((exception||action==='approve')&&(!fingerprint||!navigator.onLine))throw Error('Review required')
 return write(db,q,row,{id:row.id,revision:0,currency:row.currency,state:'DRAFT_LOCAL',
   request:{...d,localRevision:row.revision+1,reviewedQuotationFingerprint:fingerprint??null,exception}})
}

export async function syncDrafts(db:IDBDatabase,q:QueueContext,signal:AbortSignal,changed?:()=>void|Promise<void>){
 if(!q.deliveryAllowed)return
 const matches=()=>!signal.aborted&&localStorage.getItem('pospay-register-partition')===JSON.stringify(partitionKey(q.scope))
 async function session(){
   if(!matches())throw Error('Register changed')
   const res=await fetch('/api/auth/session',{signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),cache:'no-store',redirect:'error'})
   const user=(await res.json()).user
   if(!res.ok||user?.id!==q.scope.userId||user.tenantId!==q.scope.tenantId||!matches())throw Error('REGISTER_UNAVAILABLE')
 }
 for(const row of await listDrafts(db,q)){
   const {request,currency,id}=row
   if(!request||row.paused||!['DRAFT_LOCAL','REVALIDATING','RETRY_PENDING'].includes(row.state))continue
   const post=(path:string,body:object)=>fetch('/api/pos/offline/'+path,{method:'POST',cache:'no-store',redirect:'error',
     signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),headers:{'Content-Type':'application/json','Idempotency-Key':id},
     body:JSON.stringify(body)})
   let pending:Draft|undefined
   try{
     await session()
     const proof=await post('challenges',{purpose:'sync',deviceId:q.scope.deviceId})
     if(!proof.ok)throw Error(proof.status===403||proof.status===401?'REGISTER_UNAVAILABLE':'Connection')
     const {challenge,challengeId}=await proof.json()
     const deviceProof=await signRecord(q.signingKey,challenge)
     pending=await write(db,q,row,{...row,state:'REVALIDATING',auth:false})
     await changed?.()
     if(!matches()||!await q.check())return
     const res=await post('delivery-drafts/confirm',{challenge,challengeId,deviceProof,grantId:q.grantId,grant:q.grant,currency,draft:request})
     if(res.status===401||res.status===403)throw Error('REGISTER_UNAVAILABLE')
     if(!res.ok||res.headers.get('X-Draft-Key')!==id||res.headers.get('X-Draft-Revision')!==String(request.localRevision))throw Error('Unknown')
     const result=await res.json()
     await session()
     if(result.outcome==='CONFIRMED'){
       const sent=deliveryConfirmedOutcomeSchema(currency).parse(result)
       if(sent.clientOrderId!==id||sent.kitchen.sentQuantity!==request.items.reduce((n,i)=>n+i.quantity,0))throw Error('Incomplete')
       await write(db,q,pending,{id,currency,revision:0,state:'CONFIRMED_SENT',sent})
     }else if(result.outcome==='FEE_CHANGED'){
       const review=deliveryFeeChangedOutcomeSchema(currency).parse(result)
       if((review.deliveryFee===null)!==(review.amountDue===null))throw Error('Incomplete')
       await write(db,q,pending,{...pending,state:'AWAITING_FEE_CONFIRMATION',review})
     }else if(result.outcome==='REJECTED'&&typeof result.code==='string'&&result.code){
       await write(db,q,pending,{...pending,state:'REJECTED',rejection:result})
     }else throw Error('Unknown')
   }catch(error){
     if(!matches())return
     const auth=error instanceof Error&&error.message==='REGISTER_UNAVAILABLE'
     if(!pending&&!auth&&row.state==='DRAFT_LOCAL'&&error instanceof DOMException&&error.name!=='TimeoutError')throw error
     if(pending||row.state==='REVALIDATING'||auth)await write(db,q,pending??row,{...row,auth,
       state:pending||row.state!=='DRAFT_LOCAL'?'RETRY_PENDING':'DRAFT_LOCAL'})
   }
 }
}

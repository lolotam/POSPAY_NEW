import {partitionKey,read,seal,type Partition,type Envelope} from './crypto'
import {encode} from './credential'
import {checkBudget,requestValue,completed} from './store'

export type LocalLine={itemName?:string,id:string,itemId:string,unitPrice:string,quantity:number,notes?:string|null,modifiers?:{id:string,name?:string}[],sentQuantity?:number}
export type LocalBill={
 batches?:LocalBatch[],tableName?:string,serverName?:string,
 clientOrderId:string,restaurantOrderId?:string,confirmedVersion?:string,localRevision:number,
 orderType:'dine_in'|'takeaway'|'delivery',items:LocalLine[],protectedAttempt?:boolean,tail?:string,tableId?:string,customerId?:string
}
export interface QueueContext {
 scope:Partition,installationId:string,grantId:string,snapshotId:string,openingId:string,warehouseId:string,
 membershipId:string|null,grant:string,key:CryptoKey,signingKey:CryptoKey,recovery:JsonWebKey,recoveryId:string,
 evidence:object,check:()=>Promise<number>,allowedActions:string[]
}
export function canonical(input:unknown):string{
 if(Array.isArray(input))return '['+input.map(canonical).join(',')+']'
 if(input && typeof input==='object'){
   const row=input as Record<string,unknown>
   return '{'+Object.keys(row).sort().filter(k=>row[k]!==undefined).map(k=>JSON.stringify(k)+':'+canonical(row[k])).join(',')+'}'
 }
 if(input===undefined || typeof input==='number'&&!Number.isSafeInteger(input))throw Error('Invalid immutable field')
 return JSON.stringify(input)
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
 frozen?:FrozenBatch,
 formatVersion:number,actionId:string,idempotencyKey:string,deviceSequence:string,deviceId:string,installationId:string,
 scope:Partition & {openingId:string,warehouseId:string,membershipId:string|null},grantId:string,snapshotId:string,
 clientOrderId:string,restaurantOrderId?:string,baseVersion?:string,origin:string,operation:string,dependsOn:string[],capturedAt:string,
 body:object,evidence:object,commandDigest:string,deviceProof:string
}
export type Stored={settledSnapshot?:string,manifest?:Envelope,id:string,record:Envelope,state:string,reason?:string,recoveryEnvelope:Awaited<ReturnType<typeof sealCommand>>}
export const range=(scope:Partition)=>IDBKeyRange.bound(partitionKey(scope),[...partitionKey(scope),[]])
export async function restore(db:IDBDatabase,q:QueueContext){
 const tx=db.transaction(['actions','bills'])
 const [a,b]=await Promise.all(['actions','bills'].map(name=>requestValue<Stored[]>(tx.objectStore(name).getAll(range(q.scope)))))
 const actions=await Promise.all(a.map(async row=>{
   const command:Command=JSON.parse(await read(q.scope,'action:'+row.id,q.key,row.record))
   const manifest:string|undefined=row.manifest?await read(q.scope,'manifest:'+command.clientOrderId,q.key,row.manifest):undefined
   return {...command,manifest,settledSnapshot:row.settledSnapshot,state:row.state,reason:row.reason}
 }))
 const bills:LocalBill[]=await Promise.all(b.map(async row=>JSON.parse(await read(q.scope,'bill:'+row.id,q.key,row.record))))
 return {actions:actions.sort((x,y)=>Number(x.deviceSequence)-Number(y.deviceSequence)),bills}
}
export async function accept(db:IDBDatabase,q:QueueContext,input:LocalBill,operation:string,body:object){
 if(!q.allowedActions.includes(operation)||input.protectedAttempt||!await q.check())throw Error('Unavailable')
 const partition=partitionKey(q.scope),installation=[q.scope.tenantId,q.installationId]
 const billId=[...partition,input.clientOrderId]
 const tx=db.transaction(['installation','bills','actions'])
 const [prior,bill,dependency]=await Promise.all([
   requestValue(tx.objectStore('installation').get(installation)),requestValue(tx.objectStore('bills').get(billId)),
   input.tail?requestValue(tx.objectStore('actions').get([...partition,input.tail])):undefined])
 if(bill?.tail!==input.tail){
   const previous:Stored|undefined=bill?.tail?await requestValue(db.transaction('actions').objectStore('actions').get([...partition,bill.tail])):undefined
   if(input.tail||!input.restaurantOrderId||!input.confirmedVersion||!previous?.settledSnapshot||
     previous.settledSnapshot===q.snapshotId||!['confirmed','resolved'].includes(previous.state))throw Error('Stale bill')
 }
 if(prior?.deviceId!==q.scope.deviceId || (bill?.revision??0)!==input.localRevision ||
   (input.tail&&!dependency) || !Number.isSafeInteger(prior.counters.device+1))throw Error('Stale bill')
 const actionId=crypto.randomUUID(),sequence=prior.counters.device+1
 const draft={formatVersion:1,actionId,idempotencyKey:crypto.randomUUID(),deviceSequence:String(sequence),
   deviceId:q.scope.deviceId,installationId:q.installationId,scope:{...q.scope,openingId:q.openingId,warehouseId:q.warehouseId,membershipId:q.membershipId},
   grantId:q.grantId,snapshotId:q.snapshotId,clientOrderId:input.clientOrderId,restaurantOrderId:input.restaurantOrderId,
   baseVersion:input.confirmedVersion,origin:globalThis.navigator?.onLine?'online':'offline',operation,
   dependsOn:input.tail?[input.tail]:[],capturedAt:new Date().toISOString(),body,evidence:q.evidence}
 const commandDigest=await hashRecord(draft)
 const command={...draft,commandDigest,deviceProof:await signRecord(q.signingKey,commandDigest)}
 const next={...input,localRevision:input.localRevision+1,tail:actionId}
 const [record,projection,recoveryEnvelope]=await Promise.all([seal(q.scope,'action:'+actionId,q.key,JSON.stringify(command)),
   seal(q.scope,'bill:'+input.clientOrderId,q.key,JSON.stringify(next)),sealCommand(q,command)])
 const size=record.bytes.byteLength+projection.bytes.byteLength+bytes(JSON.stringify(recoveryEnvelope)).length
 const estimate=await globalThis.navigator?.storage?.estimate()
 const free=estimate?Math.floor((estimate.quota??0)-(estimate.usage??0)):Number.MAX_SAFE_INTEGER
 checkBudget(0,(prior.bytes??0)+size,record.bytes.byteLength,free,(prior.count??0)+1)
 if(!await q.check())throw Error('Expired')
 const write=db.transaction(['installation','actions','bills','authority'],'readwrite',{durability:'strict'})
 const done=completed(write)
 const current=write.objectStore('installation').get(installation)
 const authority=write.objectStore('authority').get(partition)
 authority.onsuccess=()=>{
   const row=current.result
   if(row?.revision!==prior.revision || row.writerLease?.until>Date.now() || authority.result?.snapshotId!==q.snapshotId || authority.result.suspended)return write.abort()
   try{
     write.objectStore('actions').add({record,recoveryEnvelope,id:actionId,state:'queued'},[...partition,actionId])
     write.objectStore('bills').put({record:projection,id:input.clientOrderId,revision:next.localRevision,tail:actionId},billId)
     write.objectStore('installation').put({...row,revision:row.revision+1,counters:{...row.counters,device:sequence},bytes:(row.bytes??0)+size,count:(row.count??0)+1},installation)
   }catch{write.abort()}
 }
 await done
 return next
}

type BillOutcome=Pick<Command,'actionId'|'clientOrderId'|'snapshotId'> & {state:string,settledSnapshot?:string}
export function mergeBills(confirmed:LocalBill[],local:LocalBill[],actions:BillOutcome[],snapshotId:string){
 const merged=new Map(confirmed.map(b=>[b.clientOrderId,b]))
 const pending=new Set(actions.filter(a=>!['confirmed','resolved'].includes(a.state)).map(a=>a.clientOrderId))
 const tails=new Map(actions.map(a=>[a.actionId,a]))
 for(const bill of local){
   const id=bill.clientOrderId
   const tail=bill.tail&&tails.get(bill.tail)
   const fresh=merged.get(id)
   if(!tail||pending.has(id)||(tail.settledSnapshot??tail.snapshotId)===snapshotId)merged.set(id,bill)
   else if(fresh)merged.set(id,{...fresh,localRevision:bill.localRevision})
 }
 return [...merged.values()]
}

export type Handoff='handed'|'not_handed'|'uncertain'
export interface History {
 revision:number
 disposition:Handoff|'unspecified'
 reportedAt:string
}
export interface LocalBatch {
 batchId:string
 clientOrderId:string
 orderType:string
 submittedAt:string
 tableName?:string
 serverName?:string
 history:History[]
 items:{restaurantOrderItemId:string,itemName:string,quantity:number,notes?:string|null,modifiers:{id:string,name?:string}[]}[]
}
export function submitPortions(bill:LocalBill){
 const items=bill.items.filter(i=>i.quantity>(i.sentQuantity??0)).map(i=>({
   restaurantOrderItemId:i.id,itemName:i.itemName??i.itemId,quantity:i.quantity-(i.sentQuantity??0),
   notes:i.notes??null,modifiers:(i.modifiers??[]).map(({id,name})=>({id,name}))
 }))
 if(!items.length||bill.protectedAttempt||bill.orderType==='dine_in'&&!bill.tableId)throw Error('No eligible portions')
 const submittedAt=new Date().toISOString()
 const batch:LocalBatch={batchId:crypto.randomUUID(),clientOrderId:bill.clientOrderId,orderType:bill.orderType,submittedAt,
   tableName:bill.tableName,serverName:bill.serverName,items,history:[{revision:1,disposition:'unspecified',reportedAt:submittedAt}]}
 return {batch,bill:{...bill,items:bill.items.map(i=>({...i,sentQuantity:i.quantity})),batches:[...bill.batches??[],batch]}}
}
export function disposition(batch:LocalBatch,state:Handoff):LocalBatch{
 return {...batch,history:[...batch.history,{revision:batch.history.length+1,reportedAt:new Date().toISOString(),disposition:state}]}
}
export function canPresent(batch:LocalBatch,inFlight:boolean){
 return !inFlight&&batch.history.at(-1)?.disposition==='unspecified'
}
export type FrozenBatch=Awaited<ReturnType<typeof freezeBatch>>
export async function freezeBatch(batch:LocalBatch,key:CryptoKey){
 const {history,...original}=batch
 const last=history.at(-1)
 if(!last||history[0].disposition!=='unspecified'||history.some((h,i)=>h.revision!==i+1))throw Error('Incomplete handoff history')
 const historyDigest=await hashRecord(history)
 const evidenceDigest=await hashRecord({original,historyDigest})
 return {batchId:batch.batchId,frozenRevision:last.revision,disposition:last.disposition,history,historyDigest,evidenceDigest,
   deviceSignature:await signRecord(key,evidenceDigest)}
}

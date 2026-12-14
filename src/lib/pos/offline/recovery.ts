import {type Partition,partitionKey} from './crypto'
import {canonical,hashRecord,signRecord,range,type Stored} from './queue'
import {completed,requestValue} from './store'
import {signedPayload} from './credential'

type Locked=Partition & {installationId:string,publicKeys:Record<string,JsonWebKey>}
type Ack={actionId:string,state:string,ack:string}
export async function identity(){
 const response=await fetch('/api/auth/session',{cache:'no-store',redirect:'error'})
 if(!response.ok)throw Error('Session unavailable')
 return (await response.json())?.user??null
}
async function send(path:string,body:object){
 const response=await fetch('/api/pos/offline/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',cache:'no-store'})
 if(!response.ok)throw Error('Transfer unavailable')
 return response.json()
}
export async function transfer(db:IDBDatabase,row:Locked,session=identity,post=send){
 let authenticated:boolean|undefined
 const guard=async()=>{
   const user=await session()
   authenticated??=!!user
   if(authenticated!==!!user)throw Error('Register changed')
   if(user&&(user.tenantId!==row.tenantId||user.id!==row.userId))throw Error('Register changed')
 }
 await guard()
 const installation=await requestValue(db.transaction('installation').objectStore('installation').get([row.tenantId,row.installationId]))
 if(!installation?.signingKey||installation.signingKey.extractable)throw Error('Missing installation')
 const records:Stored[]=await requestValue(db.transaction('actions').objectStore('actions').getAll(range(row)))
 const results:Ack[]=[]
 for(const record of records){
   const box=record.recoveryEnvelope
   async function prove(items:object[],purpose:string){
     await guard()
     const routing={deviceId:row.deviceId,grant:box.grant}
     const requestDigest=await hashRecord(items)
     const {challenge,challengeId}=await post('quarantine/challenges',{...routing,purpose,requestDigest})
     const deviceProof=await signRecord(installation.signingKey,canonical({challenge,purpose,requestDigest}))
     await guard()
     return {...routing,items,challenge,challengeId,deviceProof}
   }
   const {receipts}=await post('quarantine',await prove([box],'quarantine_upload'))
   if(receipts[0]?.actionId!==record.id)throw Error('Receipt mismatch')
   const status=await post('quarantine/status',await prove(receipts,'quarantine_ack'))
   const ack:Ack=status.results[0]
   const verified=await signedPayload<Ack & {deviceId:string,tenantId:string}>(ack.ack,status.publicKeys,'offline-ack',location.origin)
   if(verified.tenantId!==row.tenantId||verified.deviceId!==row.deviceId||verified.actionId!==record.id||verified.state!==ack.state)
     throw Error('Acknowledgement mismatch')
   await guard()
   const tx=db.transaction(['actions','receipts'],'readwrite',{durability:'strict'})
   const id=[...partitionKey(row),record.id]
   tx.objectStore('receipts').put({receipt:receipts[0],...ack},id)
   const read=tx.objectStore('actions').get(id)
   read.onsuccess=()=>{
     if(!read.result)return tx.abort()
     tx.objectStore('actions').put({...read.result,state:ack.state==='final_disposition_confirmed'?'resolved':'quarantined'},id)
   }
   await completed(tx)
   results.push(ack)
 }
 return results
}

export async function clearPartition(db:IDBDatabase,row:Locked,acks:Ack[],token:string,verifiedKeys?:Record<string,JsonWebKey>){
 if(!acks.length||acks.some(a=>a.state!=='final_disposition_confirmed'))throw Error('Pending obligations')
 if(!verifiedKeys)throw Error("Missing reset keys")
 const proof=await signedPayload<{tenantId:string,deviceId:string,userId:string,expires:number,digest:string}>(token,verifiedKeys,'offline-reset',location.origin)
 if(proof.userId!==row.userId||proof.deviceId!==row.deviceId||proof.tenantId!==row.tenantId||proof.expires<=Date.now()||
   proof.digest!==await hashRecord(acks.map(a=>a.ack)))throw Error('Reset refused')
 const names=['actions','bills','snapshots','receipts','authority','installation']
 const tx=db.transaction(names,'readwrite',{durability:'strict'})
 const rows=tx.objectStore('actions').getAll(range(row))
 rows.onsuccess=()=>{
   if(rows.result.length!==acks.length||rows.result.some(a=>!acks.some(v=>v.actionId===a.id)))return tx.abort()
   for(const name of names)tx.objectStore(name).delete(name==='authority'?partitionKey(row):range(row))
 }
 await completed(tx)
}
export async function managerReset(db:IDBDatabase,row:Locked){
 const acks:Ack[]=await requestValue(db.transaction('receipts').objectStore('receipts').getAll(range(row)))
 const verified=acks.filter(a=>a.actionId&&a.ack)
 if(!verified.length||verified.some(a=>a.state!=='final_disposition_confirmed'))throw Error('Pending obligations')
 const {token,publicKeys}=await send('devices/'+row.deviceId+'/reset',{userId:row.userId,acks:verified.map(a=>a.ack)})
 await clearPartition(db,row,verified,token,publicKeys)
}

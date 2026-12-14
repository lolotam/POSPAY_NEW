/** @jest-environment node */
import {commands,submit} from '@/lib/db/test-support/offline-commands'
import {freezeBatch,submitPortions,disposition} from '@/lib/pos/offline/queue'
import {login} from '@/lib/db/test-support/offline-fixture'
it('preserves the first offline kitchen allocation and actor across retries and tenant changes',async()=>{
 const f=await commands()
 try{
   const parent=f.make()
   const order=await (await submit(parent)).json()
   const {batch}=submitPortions({...order,localRevision:0})
   const handed=disposition(batch,'handed')
   const signingKey=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const kitchen=f.make(2,{operation:'kitchen.send',body:batch,clientOrderId:parent.clientOrderId,dependsOn:[parent.actionId]})
   const frozen=await freezeBatch(handed,signingKey)
   const cmd={...kitchen,frozen}
   const missing=await submit(kitchen)
   expect([missing.status,await missing.json()]).toEqual([409,{error:'HANDOFF_REQUIRED'}])
   const changed=await submit({...cmd,frozen:{...frozen,historyDigest:'a'.repeat(64)}})
   expect([changed.status,await changed.json()]).toEqual([409,{error:'HANDOFF_CHANGED'}])
   const res=await submit(cmd)
   expect(res.status).toBe(200)
   const result=await res.json()
   expect(result).toMatchObject({batchId:batch.batchId,batchNo:1,sentQuantity:2,disposition:'handed',deliveryRequired:false,frozenRevision:2})
   await f.pg.query('delete from idempotency_keys where tenant_id=$1',[f.scope.tenantId])
   expect(await (await submit(cmd)).json()).toEqual(result)
   const rows=await f.pg.query('select k.offline_submitted_at,k.offline_handoff_by,i.submitted_quantity from kitchen_orders k join kitchen_order_items i on i.tenant_id=k.tenant_id and k.id=i.kitchen_order_id where k.tenant_id=$1 and k.id=$2',[f.scope.tenantId,batch.batchId])
   expect(rows.rows).toEqual([{offline_submitted_at:new Date(batch.submittedAt),offline_handoff_by:f.cashier,submitted_quantity:2}])
   login(f.foreign,f.b.tenantId)
   expect((await submit(cmd)).status).toBe(403)
 }finally{await f.pg.close()}
},120000)

import {GET as readKitchen} from '../kitchen-orders/route'
import {NextRequest} from 'next/server'

it('reconciles 30 explicit batches from persisted reads after duplicate sends and missed notifications',async()=>{
 const f=await commands()
 try{
   const key=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const ids:string[]=[]
   const pending:string[]=[]
   const active:string[]=[]
   for(let i=0;i<30;i++){
     const parent=f.make(2*i+1)
     const res=await submit(parent)
     expect(res.status).toBe(200)
     const order=await res.json()
     const {batch}=submitPortions({...order,localRevision:0})
     const state=(['handed','not_handed','uncertain'] as const)[i%3]
     ids.push(batch.batchId)
     if(state!=='handed')pending.push(batch.batchId)
     if(state==='not_handed')active.push(batch.batchId)
     const command=f.make(2*i+2,{operation:'kitchen.send',body:batch,clientOrderId:parent.clientOrderId,dependsOn:[parent.actionId]})
     const input={...command,frozen:await freezeBatch(disposition(batch,state),key)}
     for(let attempt=0;attempt<2;attempt++){
       const reply=await submit(input)
       expect([reply.status,await reply.json()]).toEqual([200,expect.objectContaining({batchId:batch.batchId,batchNo:1})])
     }
   }
   async function read(query:string){
     const reply=await readKitchen(new NextRequest('https://kitchen-a.test/api/kitchen-orders?'+query))
     expect(reply.status).toBe(200)
     const rows:{id:string}[]=await reply.json()
     return rows.map(row=>row.id).filter(id=>ids.includes(id)).sort()
   }
   expect(await read('activeOnly=false')).toEqual([...ids].sort())
   expect(await read('offlineDeliveryRequired=true')).toEqual(pending.sort())
   expect(await read('activeOnly=true')).toEqual(active.sort())
   login(f.foreign,f.b.tenantId)
   expect(await read('activeOnly=false')).toEqual([])
 }finally{await f.pg.close()}
},180000)

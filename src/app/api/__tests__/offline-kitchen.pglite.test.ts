/** @jest-environment node */
// Keep fire-and-forget logging off the fixture's single transaction connection.
jest.mock('@/lib/ai/error-logger',()=>({...jest.requireActual('@/lib/ai/error-logger'),logError:jest.fn()}))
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

it.each([false,true])('verifies frozen handoff history before accepting the next revision (declined payment tail: %s)',async declined=>{
 const f=await commands()
 try{
   const parent=f.make()
   const order=await (await submit(parent)).json()
   const {batch}=submitPortions({...order,localRevision:0})
   const key=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const original=disposition(batch,'uncertain')
   const send={...f.make(2,{operation:'kitchen.send',body:batch,clientOrderId:parent.clientOrderId,dependsOn:[parent.actionId]}),frozen:await freezeBatch(original,key)}
   expect((await submit(send)).status).toBe(200)
   function change(n:number,revision:number,state:string,dependency=send.actionId){
     return f.make(n,{operation:'kitchen.handoff',body:{...original.history[1],revision,disposition:state,batchId:batch.batchId},
       clientOrderId:parent.clientOrderId,dependsOn:[dependency]})
   }
   for(const [cmd,reason] of [[change(3,2,'handed'),'Revision changed'],[change(4,3,'not_handed'),'Manager verification required']] as const){
     const response=await submit(cmd)
     expect([response.status,await response.json()]).toEqual([409,expect.objectContaining({outcome:'conflict',reason})])
   }
   let accepted=change(5,3,'handed')
   if(declined){
     const payment=f.make(5,{operation:'payment.verify',clientOrderId:parent.clientOrderId,dependsOn:[send.actionId],
       body:{terminalId:'TERM1',businessDate:'2026-01-01',method:'card',currency:'KWD',amount:'2.500'}})
     expect(await (await submit(payment)).json()).toMatchObject({reason:'PAYMENT_VERIFICATION_PENDING'})
     await f.pg.query("update pos_offline_actions set state='resolved' where tenant_id=$1 and id=$2",[f.scope.tenantId,payment.actionId])
     accepted=change(6,3,'handed',payment.actionId)
   }
   const ok=await submit(accepted)
   expect([ok.status,await ok.json()]).toEqual([200,expect.objectContaining({batchId:batch.batchId,revision:3})])
   expect((await submit(accepted)).status).toBe(200)
   expect((await f.pg.query('select offline_delivery_required from kitchen_orders where tenant_id=$1 and id=$2',[f.a.tenantId,batch.batchId])).rows).toEqual([{offline_delivery_required:false}])
 }finally{await f.pg.close()}
},120000)

import {POST as approve} from '../pos/offline/reviews/[reviewId]/approve/route'
import {call} from '@/lib/db/test-support/offline-fixture'
it('approves frozen kitchen work from a confirmed offline parent without substituting the reviewer',async()=>{
 const f=await commands()
 try{
   const parent=f.make()
   const order=await (await submit(parent)).json()
   const {batch}=submitPortions({...order,localRevision:0})
   const key=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const send={...f.make(2,{operation:'kitchen.send',body:batch,clientOrderId:parent.clientOrderId,dependsOn:[parent.actionId]}),frozen:await freezeBatch(disposition(batch,'handed'),key)}
   const {tenantId}=f.scope
   await f.pg.query("update pos_offline_grants set issued_at=now()-interval '25 hours',expires_at=now()-interval '1 hour' where tenant_id=$1 and id=$2",[tenantId,f.grantId])
   expect((await submit(send)).status).toBe(409)
   login(f.colleague,tenantId,'manager')
   const [review]=(await f.pg.query<{id:string,chain_digest:string}>('select id,chain_digest from pos_offline_reviews where tenant_id=$1 and action_id=$2',[tenantId,send.actionId])).rows
   const result=await call(approve,{decisionId:crypto.randomUUID(),expectedReviewVersion:'1',chainDigest:review.chain_digest,reason:'Verified handoff'},{reviewId:review.id})
   expect([result.status,await result.json()]).toEqual([200,expect.objectContaining({result:expect.objectContaining({batchId:batch.batchId,id:order.id})})])
   expect((await f.pg.query('select offline_handoff_by from kitchen_orders where tenant_id=$1 and id=$2',[tenantId,batch.batchId])).rows).toEqual([{offline_handoff_by:f.cashier}])
 }finally{await f.pg.close()}
},120000)

import {cashBill,attempt} from '@/lib/db/test-support/offline-cash'
it('rolls automatic preparation and sale back together on wrong quantities or invoice failure',async()=>{
 const f=await commands()
 try{
   const key=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   for(const i of [1,3]){
     const {order,body,common}=await cashBill(f,i)
     const {batch}=submitPortions({...order,localRevision:0})
     if(i===1)batch.items[0].quantity++
     else await f.pg.exec("alter table sales add constraint force_failure check (invoice_no is null) not valid")
     const pay=f.make(i+1,{...common,operation:'sale.create',body:{...body,automatic:batch}})
     const cmd={...pay,frozen:await freezeBatch(batch,key)}
     if(i===1){
       expect((await attempt(cmd)).status).toBe(409)
     }else{
       await expect(attempt(cmd)).rejects.toThrow('Offline settlement failed with HTTP 500')
       expect((await f.pg.query('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,pay.actionId])).rows).toEqual([])
       expect((await f.pg.query('select pending_offline_action_id from restaurant_orders where tenant_id=$1 and id=$2',[f.a.tenantId,order.id])).rows).toEqual([{pending_offline_action_id:null}])
     }
     for(const tenant of [f.a,f.b])for(const table of ['kitchen_orders','sales','payments'])
       expect((await f.pg.query('select id from '+table+' where tenant_id=$1',[tenant.tenantId])).rows).toEqual([])
     if(i===3){
       await f.pg.exec('alter table sales drop constraint force_failure')
       expect((await attempt(cmd)).status).toBe(200)
       for(const table of ['kitchen_orders','sales','payments'])
         expect((await f.pg.query('select id from '+table+' where tenant_id=$1',[f.a.tenantId])).rows).toHaveLength(1)
     }
   }
 }finally{await f.pg.close()}
},120000)

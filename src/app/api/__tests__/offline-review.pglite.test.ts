/** @jest-environment node */
import {commands,submit} from '@/lib/db/test-support/offline-commands'
import {expectEventLabels} from '@/lib/db/test-support/offline-event-labels'
import {login,call,origin} from '@/lib/db/test-support/offline-fixture'
import {GET} from '../pos/offline/reviews/route'
import {POST} from '../pos/offline/reviews/[reviewId]/reject/route'
import {POST as resolve} from '../pos/offline/reviews/[reviewId]/resolve/route'
it('scopes stale-order review, persists one manager decision and refuses a changed retry',async()=>{
 const f=await commands()
 async function refused(res:Response,status:number,error='REGISTER_UNAVAILABLE'){
   expect([res.status,(await res.json()).error]).toEqual([status,error])
 }
 try{
   const cmd=f.make(1,{operation:'line.remove',restaurantOrderId:f.a1.order.id,clientOrderId:f.a1.order.id,baseVersion:new Date(0).toISOString(),body:{id:f.a1.line.id}})
   expect((await submit(cmd)).status).toBe(409)
   const list=()=>GET(new Request(origin+'/api/pos/offline/reviews?branchId='+f.scope.branchId,{headers:{host:'kitchen-a.test'}}))
   const row=(await (await list()).json()).results[0]
   expect(row).toMatchObject({actionId:cmd.actionId,revision:1})
   const params={reviewId:row.id}
   const body={decisionId:crypto.randomUUID(),reason:'Wrong bill',expectedReviewVersion:'1'}
   login(f.foreign,f.b.tenantId)
   await refused(await call(POST,body,params),403)
   login(f.waiter,f.a.tenantId,'cashier')
   expect((await list()).status).toBe(403)
   login(f.cashier,f.a.tenantId)
   await refused(await call(POST,{...body,reason:''},params),400,"Validation failed")
   expect((await call(POST,{...body,expectedReviewVersion:'2'},params)).status).toBe(409)
   const first=await call(POST,body,params)
   expect(first.status).toBe(200)
   expect(await (await call(POST,body,params)).json()).toEqual(await first.json())
   expect((await call(POST,{...body,reason:'changed'},params)).status).toBe(422)
   await f.pg.query("update pos_opening_entries set status='closed' where tenant_id=$1 and id=$2",[f.scope.tenantId,f.scope.openingId])
   const late=f.make(2)
   expect((await submit(late)).status).toBe(409)
   const review=(await (await list()).json()).results.find((x:{actionId:string})=>x.actionId===late.actionId)
   expect((await call(resolve,{...body,decisionId:crypto.randomUUID(),chainDigest:review.chainDigest,decision:'keep'},{reviewId:review.id})).status).toBe(200)
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.scope.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)

async function findReview(f:Awaited<ReturnType<typeof commands>>,actionId:string){
 const response=await GET(new Request(origin+'/api/pos/offline/reviews?branchId='+f.scope.branchId,{headers:{host:'kitchen-a.test'}}))
 expect(response.status).toBe(200)
 const review=(await response.json()).results.find((item:{actionId:string})=>item.actionId===actionId)
 expect(review).toBeDefined()
 return review
}
const decision=()=>({reason:'Verified original bill',decisionId:crypto.randomUUID(),expectedReviewVersion:'1'})
it('resolves unavailable stock and modifier names and translates events emitted by replay',async()=>{
 const f=await commands()
 try{
   const {tenantId,warehouseId}=f.scope
   const {common,body}=await cashBill(f)
   const uncertain=f.make(2,{...common,operation:'sale.create',body:{...body,status:'prepared_uncertain'}})
   expect((await attempt(uncertain)).status).toBe(409)
   await f.pg.query("update items set name='Sold out tea',track_stock=true where tenant_id=$1 and id=$2",[tenantId,f.line.itemId])
   await f.pg.query('insert into warehouse_stock(tenant_id,item_id,warehouse_id,current_stock) values($1,$2,$3,0)',[tenantId,f.line.itemId,warehouseId])
   const id=crypto.randomUUID()
   await f.pg.query(`with g as (insert into modifier_groups(tenant_id,name) values($1,'Extras') returning id)
     insert into modifiers(tenant_id,id,group_id,name) select $1,$2,id,'Fresh mint' from g`,[tenantId,id])
   // The new modifier was absent from the signed price snapshot.
   const changed=f.make(3,{body:{orderType:'takeaway',items:[{...f.line,modifiers:[{id}]}]}})
   expect((await submit(changed)).status).toBe(409)
   const review=await findReview(f,changed.actionId)
   expect(review.catalog).toMatchObject({menu:[{id:f.line.itemId,name:'Sold out tea'}],links:[{id,name:'Fresh mint'}]})
   await expectEventLabels(f,changed.actionId,'conflict')
   await expectEventLabels(f,uncertain.actionId,'prepared_uncertain')
 }finally{await f.pg.close()}
},120000)
it('reconciles a retired register for a separate manager without its assignment and keeps the original cashier',async()=>{
 const f=await commands()
 try{
   const {tenantId}=f.scope
   const active=(flag:boolean)=>f.pg.query('update items set is_active=$3 where tenant_id=$1 and id=$2',[tenantId,f.line.itemId,flag])
   await active(false)
   const cmd=f.make()
   expect((await submit(cmd)).status).toBe(409)
   await active(true)
   await f.pg.query("update pos_offline_devices set revoked_at=now(),revocation_reason='retired',revoked_by=enrolled_by where tenant_id=$1 and id=$2",[tenantId,f.deviceId])
   login(f.colleague,tenantId,'manager')
   const review=await findReview(f,cmd.actionId)
   const input={...decision(),decision:'accept_valid_action'}
   const accept=()=>call(resolve,input,{reviewId:review.id})
   const response=await accept()
   expect([response.status,await response.json()]).toEqual([200,expect.objectContaining({result:expect.objectContaining({createdBy:f.cashier})})])
   expect((await accept()).status).toBe(200)
   expect((await f.pg.query("select actor_user_id from pos_offline_action_events where tenant_id=$1 and action_id=$2 and event_type='decision'",[tenantId,cmd.actionId])).rows).toEqual([{actor_user_id:f.colleague}])
   expect((await f.pg.query('select created_by from restaurant_orders where tenant_id=$1 and client_order_id=$2',[tenantId,cmd.clientOrderId])).rows).toEqual([{created_by:f.cashier}])
   login(f.foreign,f.b.tenantId)
   const foreign=await accept()
   expect([foreign.status,await foreign.json()]).toEqual([403,{error:'REGISTER_UNAVAILABLE'}])
 }finally{await f.pg.close()}
},120000)

import {submitPortions,freezeBatch} from '@/lib/pos/offline/queue'
it('SC-008 resolves the rejected bill dependency chain and preserves independent work',async()=>{
 const f=await commands()
 try{
   const {tenantId}=f.scope
   const parent=f.make(),clientOrderId=parent.clientOrderId
   const child=f.make(2,{clientOrderId,operation:'line.add',body:f.line,dependsOn:[parent.actionId]})
   const {batch}=submitPortions({clientOrderId,localRevision:2,orderType:'takeaway',items:[{...f.line,itemName:'Tea'}]})
   const key=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const send={...f.make(3,{clientOrderId,operation:'kitchen.send',body:batch,dependsOn:[child.actionId]}),frozen:await freezeBatch(batch,key)}
   await f.pg.query('update items set is_active=false where tenant_id=$1 and id=$2',[tenantId,f.line.itemId])
   expect((await submit(parent)).status).toBe(409)
   for(const cmd of [child,send]){
     const res=await submit(cmd)
     expect([res.status,await res.json()]).toEqual([409,expect.objectContaining({outcome:'blocked',reason:'DEPENDENCY'})])
   }
   login(f.colleague,tenantId,'manager')
   const review=await findReview(f,parent.actionId)
   expect((await call(POST,decision(),{reviewId:review.id})).status).toBe(200)
   const rows=await f.pg.query('select state,reason_code from pos_offline_actions where tenant_id=$1 and client_order_id=$2 order by device_sequence',[tenantId,clientOrderId])
   expect(rows.rows.slice(1)).toEqual([child,send].map(()=>({state:'resolved',reason_code:'PARENT_REJECTED'})))
   expect((await f.pg.query("select id from pos_offline_action_events where tenant_id=$1 and event_type='parent_rejected'",[tenantId])).rows).toHaveLength(2)
   expect((await f.pg.query("select id from pos_offline_action_events where tenant_id=$1 and event_type='parent_rejected'",[f.b.tenantId])).rows).toHaveLength(0)
 }finally{await f.pg.close()}
},120000)

it('corrects an association and transfers or cancels closed-opening work using the confirmed dependency',async()=>{
 const f=await commands()
 try{
   const {tenantId,openingId,posProfileId}=f.scope
   const manager=()=>login(f.colleague,tenantId,'manager')
   const cashier=()=>login(f.cashier,tenantId)
   await f.pg.query('insert into pos_profile_users (tenant_id,pos_profile_id,user_id) values ($1,$2,$3)',[tenantId,posProfileId,f.colleague])
   const bad=f.make()
   const invalid=f.make(1,{body:{...bad.body,customerId:crypto.randomUUID()}})
   expect((await submit(invalid)).status).toBe(409)
   manager()
   const correction=await findReview(f,invalid.actionId)
   const archived=crypto.randomUUID()
   await f.pg.query("insert into customers(id,tenant_id,name,archived_at,archived_by) values($1,$2,'Former buyer',now(),$3)",[archived,tenantId,f.cashier])
   const refused=await call(resolve,{...decision(),decision:'correct_association',association:{customerId:archived}},{reviewId:correction.id})
   expect(refused.status).toBe(409)
   const corrected=await call(resolve,{...decision(),decision:'correct_association',association:{customerId:null}},{reviewId:correction.id})
   expect([corrected.status,await corrected.json()]).toEqual([200,expect.objectContaining({result:expect.objectContaining({customerId:null,createdBy:f.cashier})})])
   cashier()
   const parent=f.make(2)
   const order=await (await submit(parent)).json()
   const child=f.make(3,{clientOrderId:parent.clientOrderId,operation:'line.add',body:f.line,dependsOn:[parent.actionId]})
   await f.pg.query("update pos_opening_entries set status='closed' where tenant_id=$1 and id=$2",[tenantId,openingId])
   expect((await submit(child)).status).toBe(409)
   const transfer=f.make(4)
   expect((await submit(transfer)).status).toBe(409)
   manager()
   const cancel=await findReview(f,child.actionId)
   const cancelled=await call(resolve,{...decision(),chainDigest:cancel.chainDigest,decision:'cancel'},{reviewId:cancel.id})
   expect([cancelled.status,await cancelled.json()]).toEqual([200,expect.objectContaining({decision:'cancel'})])
   expect((await f.pg.query('select status from restaurant_orders where tenant_id=$1 and id=$2',[tenantId,order.id])).rows).toEqual([{status:'cancelled'}])
   const next=await findReview(f,transfer.actionId)
   await f.pg.query('update pos_opening_entries set pos_profile_id=$3 where tenant_id=$1 and id=$2',[tenantId,f.openings[1].id,posProfileId])
   const moved=await call(resolve,{...decision(),decision:'transfer',targetOpeningId:f.openings[1].id,chainDigest:next.chainDigest},{reviewId:next.id})
   expect([moved.status,await moved.json()]).toEqual([200,expect.objectContaining({result:expect.objectContaining({createdBy:f.cashier})})])
 }finally{await f.pg.close()}
},120000)

import {commandsFor} from '@/lib/db/test-support/offline-commands'
import {cashBill,attempt} from '@/lib/db/test-support/offline-cash'
it('SC-009 covers four price, inactive, table, competing edit and competing payment conflicts each',async()=>{
 const f=await commands('2.500')
 try{
   const other=await commandsFor(f,'2.500',f.server)
   const set=(active:boolean)=>f.pg.query("update items set is_active=$1,selling_price='2.750' where tenant_id=$2 and id=$3",[active,f.a.tenantId,f.line.itemId])
   await set(true)
   for(let i=1;i<=4;i++){
     const order=await (await submit(f.make(i))).json()
     expect(order.items[0].unitPrice).toBe('2.500')
     const stale=f.make(i+4,{operation:'line.remove',clientOrderId:order.clientOrderId,restaurantOrderId:order.id,baseVersion:new Date(0).toISOString(),body:{id:order.items[0].id}})
     expect((await submit(stale)).status).toBe(409)
   }
   await set(false)
   for(let i=9;i<=12;i++)expect((await submit(f.make(i))).status).toBe(409)
   await set(true)
   for(let i=13;i<=16;i++){
     const {id}=(await f.pg.query<{id:string}>("insert into restaurant_tables(tenant_id,name) values ($1,$2) returning id",[f.a.tenantId,'T7-'+i])).rows[0]
     const body={orderType:'dine_in',tableId:id,items:[{...f.line,id:crypto.randomUUID()}]}
     expect((await submit(f.make(i,{body}))).status).toBe(200)
     expect((await submit(other.make(i,{body:{...body,items:[{...other.line,id:crypto.randomUUID()}]}}))).status).toBe(409)
   }
   const cash=await commandsFor(f,'1.250',f.server)
   for(let i=17;i<29;i+=3){
     const {pay,common,body}=await cashBill(cash,i)
     expect((await attempt(pay)).status).toBe(200)
     const second=cash.make(i+2,{...common,operation:'sale.create',origin:'online',body:{...body,offlineReceiptNo:body.offlineReceiptNo.slice(0,-2)+String(i+1)}})
     expect((await attempt(second)).status).toBe(409)
   }
   const result=await GET(new Request(origin+'/api/pos/offline/reviews?branchId='+f.scope.branchId,{headers:{host:'kitchen-a.test'}}))
   const rows=(await result.json()).results
   expect(rows).toHaveLength(16)
   expect(rows.filter((r:{unresolvedAmount:string})=>r.unresolvedAmount==='2.500')).toHaveLength(4)
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.b.tenantId])).rows).toHaveLength(0)
 }finally{await f.pg.close()}
},180000)

it('retains the last-item shortage and frozen kitchen evidence and refuses a terminal edit',async()=>{
 const f=await commands()
 try{
   const {body,common,order}=await cashBill(f)
   const {tenantId,warehouseId}=f.scope
   await f.pg.query('update items set track_stock=true where tenant_id=$1 and id=$2',[tenantId,f.line.itemId])
   await f.pg.query('insert into warehouse_stock(tenant_id,item_id,warehouse_id,current_stock) values($1,$2,$3,1)',[tenantId,f.line.itemId,warehouseId])
   const {batch}=submitPortions({...order,localRevision:0})
   const key=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const payment=f.make(2,{...common,operation:'sale.create',body:{...body,automatic:batch}})
   expect((await attempt({...payment,frozen:await freezeBatch(batch,key)})).status).toBe(409)
   const [held]=(await f.pg.query("select r.category,r.unresolved_amount,a.request_body->'frozen'->>'batchId' batch from pos_offline_reviews r join pos_offline_actions a on a.tenant_id=r.tenant_id and a.id=r.action_id where r.tenant_id=$1 and r.action_id=$2",[tenantId,payment.actionId])).rows
   expect(held).toEqual({category:'stock',unresolved_amount:'2.500',batch:batch.batchId})
   for(const table of ['sales','kitchen_orders','stock_movements'])expect((await f.pg.query('select id from '+table+' where tenant_id=$1',[tenantId])).rows).toEqual([])
   const terminal=await (await submit(f.make(3))).json()
   await f.pg.query("update restaurant_orders set status='cancelled' where tenant_id=$1 and id=$2",[tenantId,terminal.id])
   const edit=f.make(4,{restaurantOrderId:terminal.id,clientOrderId:terminal.clientOrderId,operation:'line.remove',body:{id:terminal.items[0].id},baseVersion:terminal.updatedAt})
   expect((await submit(edit)).status).toBe(409)
   login(f.colleague,tenantId,'manager')
   const [review]=(await f.pg.query<{id:string}>('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',[tenantId,edit.actionId])).rows
   const answer=await call(resolve,{decisionId:crypto.randomUUID(),decision:'accept_valid_action',expectedUpdatedAt:terminal.updatedAt,expectedReviewVersion:'1',reason:'Attempted after cancellation'},{reviewId:review.id})
   expect(answer.status).toBe(409)
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.b.tenantId])).rows).toHaveLength(0)
 }finally{await f.pg.close()}
},120000)

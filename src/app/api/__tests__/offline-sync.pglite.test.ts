/** @jest-environment node */
import {commands} from '@/lib/db/test-support/offline-commands'
import {call,prove} from '@/lib/db/test-support/offline-fixture'
import {canonical,type Command} from '@/lib/pos/offline/queue'
import {boundary} from '@/lib/pos/offline/sync'
import {POST} from '../pos/offline/sync/route'
import {GET} from '../pos/offline/actions/route'

it('checks frozen ancestry, commits ordered prefixes and permits independent bills',async()=>{
 const f=await commands()
 try{
   const first=f.make()
   const child=f.make(2,{operation:'line.add',clientOrderId:first.clientOrderId,dependsOn:[first.actionId],body:f.line})
   const last=f.make(3)
   const batch=async(actions:Command[],broken=false)=>{
     const chains=[...new Set(actions.map(a=>a.clientOrderId))].map(id=>{
       const header=boundary(actions.filter(a=>a.clientOrderId===id))
       const digest=f.hash(canonical(header))
       return {...header,digest,signature:f.proof(broken?'bad':digest)}
     })
     return call(POST,{formatVersion:1,chains,actions,deviceId:f.deviceId,currentGrantId:f.grantId,...await prove(f.key,{deviceId:f.deviceId,purpose:'sync'})})
   }
   expect((await batch([first],true)).ok).toBe(false)
   expect((await batch(Array(51).fill(first))).ok).toBe(false)
   const res=await batch([first,child,last])
   expect(res.status).toBe(200)
   const {results}=await res.json()
   expect(results.map((r:{outcome:string})=>r.outcome)).toEqual(['confirmed','confirmed','confirmed'])
   expect(results[0].restaurantOrderId).toBe(results[1].restaurantOrderId)
   expect((await (await batch([first])).json()).results[0].outcome).toBe('replayed')
   const list=await GET(new Request('https://kitchen-a.test/api/pos/offline/actions?deviceId='+f.deviceId+'&limit=2',{headers:{host:'kitchen-a.test'}}))
   expect((await list.json()).results).toHaveLength(2)
 }finally{await f.pg.close()}
},120000)
// Keep post-commit notification jobs off PGlite's single physical connection.
import '@/lib/db/test-support/offline-cash'
import 'fake-indexeddb/auto'
import {localRegister} from '@/lib/db/test-support/offline-local'
import {prepareCash,confirmCash,restore,accept,receipts,type LocalLine} from '@/lib/pos/offline/queue'
import {quoteCash} from '@/lib/pos/offline/cash'
import {partitionKey} from '@/lib/pos/offline/crypto'
import {syncOnce} from '@/lib/pos/offline/sync'
import {origin} from '@/lib/db/test-support/offline-fixture'
import {POST as challenge} from '../pos/offline/challenges/route'
it('recovers a committed response from the encrypted register and completes exactly once',async()=>{
 const f=await commands()
 try{
   const {db,q,item,connect}=await registerClient(f)
   connect(true)
   const {scope}=q
   const bill={orderType:'takeaway' as const,localRevision:0,clientOrderId:crypto.randomUUID(),items:[{...f.line,itemName:item.name}] as LocalLine[]}
   const saved=await accept(db,q,bill,'order.create',{orderType:bill.orderType,items:[f.line]})
   const quote=quoteCash(saved,{currency:'KWD',cashTendered:'3.000',menu:[{id:f.line.itemId,price:f.line.unitPrice}],links:[],taxes:[]})
   const pending=await prepareCash(db,q,saved,quote)
   await confirmCash(db,q,pending.tail!)
   const cycle=()=>syncOnce(db,q,new AbortController().signal)
   await expect(cycle()).rejects.toThrow('Lost after commit')
   const sales=async()=> (await f.pg.query('select id from sales where tenant_id=$1',[scope.tenantId])).rows
   expect((await restore(db,q)).actions.map(a=>[a.operation,a.state])).toEqual([['order.create','unknown'],['sale.create','unknown']])
   expect(await sales()).toHaveLength(1)
   await cycle()
   await cycle()
   expect((await restore(db,q)).actions.map(a=>[a.operation,a.state,a.reason])).toEqual([['order.create','confirmed',undefined],['sale.create','confirmed',undefined],['order.complete','confirmed',undefined]])
   expect(await sales()).toHaveLength(1)
   expect(await receipts(db,q)).toHaveLength(1)
   expect((await f.pg.query('select id from sales where tenant_id=$1',[f.b.tenantId])).rows).toHaveLength(0)
   db.close()
 }finally{await f.pg.close()}
},120000)

import {commandsFor} from '@/lib/db/test-support/offline-commands'
import type {LocalBill} from '@/lib/pos/offline/queue'
import {waiting} from '@/components/pos/OfflineStatus'
const originalFetch=global.fetch
const originalStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
afterEach(()=>{
 global.fetch=originalFetch
 if(originalStorage)Object.defineProperty(globalThis,'localStorage',originalStorage)
 else Reflect.deleteProperty(globalThis,'localStorage')
})
async function registerClient(f:Awaited<ReturnType<typeof commands>>){
 const {db,q:local}=await localRegister()
   const {openingId,warehouseId,membershipId,...scope}=f.scope
   const {installationId,grantId}=f
   const {snapshotId,evidence}=f.make()
   const signingKey=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
   const [item]=(await f.pg.query<{name:string}>('update items set track_stock=false where tenant_id=$1 and id=$2 returning name',[scope.tenantId,f.line.itemId])).rows
   const [device]=(await f.pg.query<{receipt_prefix:string}>('select receipt_prefix from pos_offline_devices where tenant_id=$1 and id=$2',[scope.tenantId,f.deviceId])).rows
   const q={...local,allowedActions:[...local.allowedActions,'line.add','kitchen.handoff'],snapshotId,evidence,scope,openingId,warehouseId,membershipId,installationId,grantId,grant:f.token,signingKey,
     cashEnabled:true,receiptPrefix:device.receipt_prefix,recovery:f.rsa.publicKey.export({format:'jwk'}),recoveryId:'archive'}
   const tx=db.transaction(['installation','authority'],'readwrite')
   tx.objectStore('installation').put({deviceId:scope.deviceId,counters:{device:0,receipt:0},revision:0},[scope.tenantId,installationId])
   tx.objectStore('authority').put({snapshotId},partitionKey(scope))
   const connect=(lose=false)=>{
   Object.defineProperty(globalThis,'localStorage',{value:{getItem:()=>JSON.stringify(partitionKey(scope))},configurable:true})

   global.fetch=async(path,init)=>{
     if(path==='/api/auth/session')return Response.json({user:{id:scope.userId,tenantId:scope.tenantId}})
     if(String(path).includes('/actions?'))return GET(new Request(origin+path,{headers:{host:'kitchen-a.test'}}))
     const body=JSON.parse(String(init?.body))
     if(String(path).endsWith('/challenges'))return call(challenge,body)
     const res=await call(POST,body)
     if(!res.ok)throw Error(await res.text())
     if(lose){lose=false;throw Error('Lost after commit')}
     return res
   }
   }
   return {q,db,item,connect}
}

it('SC-001 reconciles 40 encrypted bills across two installations within five minutes of stable authorization',async()=>{
 const first=await commands()
 try{
   const second=await commandsFor(first,'1.250',first.server)
   const clients=[]
   const ledger=[]
   const {tenantId}=first.scope
   for(const f of [first,second]){
     const client=await registerClient(f)
     clients.push(client)
     const {q,db,item}=client
     let expected=0
     const check=async()=>expect(waiting((await restore(db,q)).actions)).toHaveLength(++expected)
     const parked:LocalBill[]=[]
     for(let i=0;i<20;i++){
       const orderType=(['takeaway','delivery','dine_in'] as const)[i%3]
       const tableId=orderType==='dine_in'?crypto.randomUUID():undefined
       if(tableId)await f.pg.query('insert into restaurant_tables(id,tenant_id,name) values ($1,$2,$3)',[tableId,tenantId,'T-'+tableId.slice(0,8)])
       const line={...f.line,id:crypto.randomUUID(),quantity:1}
       if(orderType==='delivery'){
         const id=crypto.randomUUID(),version=new Date().toISOString()
         const rows=i%4===0?[line,{...line,id:crypto.randomUUID()}]:[line]
         const total=rows.length===2?'2.500':'1.250'
         await f.pg.query(`insert into restaurant_orders(id,tenant_id,branch_id,order_no,order_type,total,subtotal,
           delivery_policy_state,delivery_accepted_at,delivery_decision_revision,updated_at,client_order_id)
           values($1,$2,$3,$4,'delivery',$5,$5,'manual',now(),1,$6,$1)`,[id,tenantId,q.scope.branchId,id,total,version])
         for(const l of rows)await f.pg.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
           values($1,$2,$3,$4,$5,1,1.250)`,[l.id,tenantId,id,l.itemId,item.name])
         parked.push({clientOrderId:id,restaurantOrderId:id,confirmedVersion:version,deliveryEvidence:{version,fee:'0.000'},
           items:rows.map(l=>({...l,itemName:item.name})),orderType,deliveryFee:'0.000',localRevision:0})
         continue
       }
       const header={orderType,tableId}
       parked.push(await accept(db,q,{...header,clientOrderId:crypto.randomUUID(),items:[{...line,itemName:item.name}],deliveryFee:'0',localRevision:0},
         'order.create',{...header,items:[line]}))
       await check()
     }
     for(const [i,bill] of parked.entries()){
       let original=bill
       if(i%4===0&&bill.orderType!=='delivery'){
         const line={...f.line,id:crypto.randomUUID(),quantity:1}
         original=await accept(db,q,{...bill,items:[...bill.items,{...line,itemName:item.name}]},'line.add',line)
         await check()
       }
       const quote=quoteCash(original,{currency:'KWD',cashTendered:'3.000',menu:[{id:f.line.itemId,price:f.line.unitPrice}],links:[],taxes:[]})
       const saved=await prepareCash(db,q,original,quote)
       await check()
       const paid=await confirmCash(db,q,saved.tail!)
       expect(waiting((await restore(db,q)).actions)).toHaveLength(expected)
       ledger.push({client_order_id:original.clientOrderId,device_id:q.scope.deviceId,created_by:q.scope.userId,
         pos_opening_entry_id:q.openingId,id:saved.tail,order_type:bill.orderType,total:i%4===0?'2.500':'1.250',
         cash_tendered:'3.000',change_amount:i%4===0?'0.500':'1.750',kitchen_order_id:paid.batches![0].batchId,
         offline_receipt_no:'OFF-'+q.receiptPrefix+'-'+String(i+1).padStart(8,'0'),lines:original.items.map(line=>line.id).sort()})
     }
   }
   expect((await first.pg.query('select id from sales where tenant_id=$1',[tenantId])).rows).toEqual([])
   const start=Date.now()
   for(const {db,q,connect} of clients){
     connect()
     for(let i=0;i<3;i++)await syncOnce(db,q,new AbortController().signal)
     const pending=waiting((await restore(db,q)).actions)
     expect(pending.map(a=>[a.operation,a.state,a.reason])).toEqual([])
     db.close()
   }
   const elapsed=Date.now()-start
   console.info('SC-001 stable authorized recovery ms',elapsed)
   expect(elapsed).toBeLessThan(300000)
   const rows=await first.pg.query(`select a.client_order_id,a.device_id,s.created_by,s.pos_opening_entry_id,a.id,r.order_type,s.total,
     s.cash_tendered,s.change_amount,a.kitchen_order_id,s.offline_receipt_no,
     array(select ri.id from restaurant_order_items ri where ri.tenant_id=a.tenant_id and ri.order_id=r.id order by ri.id) lines
     from pos_offline_actions a join sales s on s.tenant_id=a.tenant_id and s.id=a.sale_id
     join restaurant_orders r on r.tenant_id=a.tenant_id and r.id=a.restaurant_order_id and r.status='completed'
     where a.tenant_id=$1 and a.operation='sale.create'`,[tenantId])
   expect(rows.rows).toHaveLength(40)
   expect(rows.rows).toEqual(expect.arrayContaining(ledger))
   expect((await first.pg.query('select id from sales where tenant_id=$1',[first.b.tenantId])).rows).toEqual([])
 }finally{await first.pg.close()}
},420000)

import {submitPortions,disposition} from '@/lib/pos/offline/queue'
import {GET as tickets} from '../kitchen-orders/route'
import {NextRequest} from 'next/server'
it('retires only earlier dine-in work and preserves automatic batches, takeaway and drive-through after reconnection',async()=>{
 const f=await commands()
 try{
   const {db,q,connect,item}=await registerClient(f)
   const expected:string[]=[],departed:string[]=[]
   const {tenantId}=f.scope
   for(const orderType of ['dine_in','takeaway','drive_through'] as const){
     const tableId=orderType==='dine_in'?crypto.randomUUID():undefined
     if(tableId)await f.pg.query("insert into restaurant_tables(id,tenant_id,name) values ($1,$2,'T7')",[tableId,tenantId])
     const line={...f.line,id:crypto.randomUUID(),quantity:1}
     const initial=await accept(db,q,{clientOrderId:crypto.randomUUID(),items:[{...line,itemName:item.name}],orderType,tableId,deliveryFee:'0',localRevision:0},
       'order.create',{orderType,tableId,items:[line]})
     const {batch,bill}=submitPortions(initial)
     const sent=await accept(db,q,{...bill,batches:[disposition(batch,'not_handed')]},'kitchen.send',batch)
     if(tableId)departed.push(batch.batchId)
     else expected.push(batch.batchId)
     const next={...line,id:crypto.randomUUID()}
     const added=await accept(db,q,{...sent,items:[...sent.items,{...next,itemName:item.name}]},'line.add',next)
     const prep=await prepareCash(db,q,added,quoteCash(added,{currency:'KWD',cashTendered:'3.000',menu:[{id:line.itemId,price:line.unitPrice}],links:[],taxes:[]}))
     const paid=await confirmCash(db,q,prep.tail!)
     const last=paid.batches!.at(-1)!
     expect(last.items.map(i=>i.restaurantOrderItemId)).toEqual([next.id])
     expected.push(last.batchId)
     const updated=disposition(last,'not_handed')
     await accept(db,q,{...paid,batches:[paid.batches![0],updated]},'kitchen.handoff',{batchId:last.batchId,...updated.history.at(-1)})
   }
   connect()
   for(let i=0;i<3;i++)await syncOnce(db,q,new AbortController().signal)
   expect(waiting((await restore(db,q)).actions).map(a=>[a.operation,a.reason])).toEqual([])
   const list=async(key:string)=> (await (await tickets(new NextRequest(origin+'/api/kitchen-orders?'+key+'=true'))).json()).map((row:{id:string})=>row.id).sort()
   expect(await list('activeOnly')).toEqual(expected.sort())
   expect(await list('offlineDeliveryRequired')).toEqual([...expected,...departed].sort())
   expect((await f.pg.query('select id from kitchen_orders where tenant_id=$1 and left_screen_at is not null',[tenantId])).rows).toEqual([{id:departed[0]}])
   expect((await f.pg.query('select id from kitchen_orders where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
   db.close()
 }finally{await f.pg.close()}
},180000)

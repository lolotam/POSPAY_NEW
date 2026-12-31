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

import { setup } from '@/lib/db/test-support/offline-fixture'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { paymentRequest } from '@/lib/db/test-support/offline-cash'
import { db as database } from '@/lib/db'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { POST as sell } from '../sales/route'
import { PUT as cancel } from '../sales/[id]/route'
import { POST as protect } from '../pos/payment-attempts/route'

async function stockExample(f: Awaited<ReturnType<typeof setup>>) {
  const { pg, a: { tenantId }, a1: { branchId, warehouseId, line: { itemId, itemName } } } = f
  const shift = f.openings[0].id
  const { accounts } = await ledger(f, true)
  await pg.query(`update items set track_stock=true, cost_price=1.250, selling_price=2.000
    where tenant_id=$1 and id=$2`, [tenantId, itemId])
  await pg.query(`insert into warehouse_stock(tenant_id,warehouse_id,item_id,current_stock)
    values ($1,$2,$3,5.000)`, [tenantId, warehouseId, itemId])
  const rows = async (text: string, values: unknown[] = []) =>
    (await pg.query<Record<string, string>>(text, [tenantId, ...values])).rows
  const snapshot = async () => {
    const entry = await loadShiftDrawerEntry(database, tenantId, shift)
    const drawer = await computeShiftDrawerSummary({ db: database, tenantId, entry: entry!, currency: 'KWD' })
    return {
      cash: drawer.expectedCash,
      sales: await rows(`select id, invoice_no, branch_id, warehouse_id, pos_opening_entry_id, restaurant_order_id,
        offline_receipt_no, status, total, paid_amount, is_return, voided_at from sales where tenant_id=$1 order by id`),
      lines: await rows('select id,sale_id,item_id,quantity,total from sale_items where tenant_id=$1 order by id'),
      payments: await rows(`select id,branch_id,sale_id,method,amount,applied_amount,pos_opening_entry_id,voided_at
        from payments where tenant_id=$1 order by id`),
      moves: await rows(`select id,branch_id,warehouse_id,item_id,reference_type,reference_id,type,quantity
        from stock_movements where tenant_id=$1 order by id`),
      stock: await rows('select warehouse_id,item_id,current_stock from warehouse_stock where tenant_id=$1 order by id'),
      gl: await rows(`select g.id,g.voucher_id,g.voucher_type,g.voucher_number,g.account_id,g.debit,g.credit,a.currency
        from gl_entries g left join chart_of_accounts a on a.id=g.account_id and a.tenant_id=g.tenant_id
        where g.tenant_id=$1 order by g.id`),
      kitchen: await rows('select id,restaurant_order_id from kitchen_orders where tenant_id=$1 order by id'),
      portions: await rows(`select kitchen_order_id,restaurant_order_item_id,submitted_quantity::numeric(12,3) as qty
        from kitchen_order_items where tenant_id=$1 order by kitchen_order_id,restaurant_order_item_id`),
    }
  }
  const initial = await snapshot()
  expect(initial).toEqual({ cash: '100.000', sales: [], lines: [], payments: [], moves: [], gl: [], kitchen: [], portions: [],
    stock: [{ warehouse_id: warehouseId, item_id: itemId, current_stock: '5.000' }] })
  const expected = (sale: Record<string, string>, reversed = false) => {
    const postings = [
      [accounts.receivable, '2.000', '0.000'], [accounts.income, '0.000', '2.000'],
      [accounts.cash, '2.000', '0.000'], [accounts.receivable, '0.000', '2.000'],
      [accounts.cogs, '1.250', '0.000'], [accounts.stock, '0.000', '1.250'],
    ]
    return postings.map(([account, dr, cr]) => ({ id: expect.any(String), voucher_id: sale.id, voucher_type: 'sale',
      voucher_number: (reversed ? 'REV-' : '') + sale.invoice_no, account_id: account, currency: 'KWD',
      debit: reversed ? cr : dr, credit: reversed ? dr : cr }))
  }
  const movement = (id: string, restore = false) => ({ id: expect.any(String), branch_id: branchId,
    warehouse_id: warehouseId, item_id: itemId, reference_id: id, quantity: '1.000',
    reference_type: restore ? 'sale_void' : 'sale', type: restore ? 'in' : 'out' })
  const paidOnce = (result: typeof initial) => {
    expect(result.sales).toMatchObject([{ id: expect.any(String), branch_id: branchId, warehouse_id: warehouseId,
      pos_opening_entry_id: shift, status: 'completed', total: '2.000', paid_amount: '2.000', is_return: false, voided_at: null }])
    const [sale] = result.sales
    expect(result.lines).toMatchObject([{ sale_id: sale.id, item_id: itemId, quantity: '1.000', total: '2.000' }])
    expect(result.payments).toMatchObject([{ branch_id: branchId, sale_id: sale.id, method: 'cash', amount: '2.000',
      applied_amount: '2.000', pos_opening_entry_id: shift, voided_at: null }])
    expect(result.cash).toBe('102.000')
    expect(result.moves).toEqual([movement(sale.id)])
    expect(result.stock).toEqual([{ ...initial.stock[0], current_stock: '4.000' }])
    expect(result.gl).toHaveLength(6)
    expect(result.gl).toEqual(expect.arrayContaining(expected(sale)))
    return sale
  }
  const checkout = { posOpeningEntryId: shift, warehouseId, subtotal: '2.000', total: '2.000', amountPaid: '2.000',
    cartItems: [{ itemId, name: itemName, quantity: 1, unitPrice: '2.000', total: '2.000' }] }
  return { rows, snapshot, initial, expected, movement, paidOnce, checkout, branchId, shift }
}

it('EX1 AC1 replays a lost offline stock sale and keeps exactly one receipt, kitchen batch, drawer payment and voucher', async () => {
  const seed = await setup()
  try {
    const x = await stockExample(seed)
    const f = await commandsFor(seed, '2.000')
    const { db, q, connect, item } = await registerClient(f)
    try {
      // registerClient defaults to non-stock inventory for the other sync examples.
      await f.pg.query('update items set track_stock=true where tenant_id=$1 and id=$2', [f.a.tenantId, f.line.itemId])
      connect(true)
      const send = global.fetch
      let firstBatch: { chains: unknown[]; actions: Command[] } | undefined
      global.fetch = async (path, init) => {
        if (String(path).endsWith('/sync')) firstBatch ??= JSON.parse(String(init?.body))
        return send(path, init)
      }
      const line = { ...f.line, quantity: 1 }
      const clientOrderId = crypto.randomUUID()
      const saved = await accept(db, q, { clientOrderId, orderType: 'takeaway', localRevision: 0,
        items: [{ ...line, itemName: item.name }] }, 'order.create', { orderType: 'takeaway', items: [line] })
      const quote = quoteCash(saved, { currency: 'KWD', cashTendered: '2.000',
        menu: [{ id: line.itemId, price: line.unitPrice }], links: [], taxes: [] })
      const pending = await prepareCash(db, q, saved, quote)
      const confirmed = await confirmCash(db, q, pending.tail!)
      const batchId = confirmed.batches![0].batchId
      const cycle = () => syncOnce(db, q, new AbortController().signal)
      await expect(cycle()).rejects.toThrow('Lost after commit')
      const unknown = (await restore(db, q)).actions
      expect(unknown.map(a => [a.operation, a.state])).toEqual([['order.create', 'unknown'], ['sale.create', 'unknown']])
      const before = await x.snapshot()
      const retry = await call(POST, { ...firstBatch, ...await prove(f.key, { deviceId: f.deviceId, purpose: 'sync' }) })
      const replay = await retry.json()
      expect([retry.status, replay.results?.map((row: { actionId: string; outcome: string }) => [row.actionId, row.outcome])])
        .toEqual([200, unknown.map(a => [a.actionId, 'replayed'])])
      expect(await x.snapshot()).toEqual(before)
      await cycle()
      await cycle()
      const local = (await restore(db, q)).actions
      expect(local.map(a => [a.operation, a.state])).toEqual([['order.create', 'confirmed'], ['sale.create', 'confirmed'], ['order.complete', 'confirmed']])
      expect(await receipts(db, q)).toHaveLength(1)
      expect(await x.snapshot()).toEqual(before)
      const sale = x.paidOnce(before)
      expect(sale.offline_receipt_no).toMatch(/^OFF-/)
      expect(replay.results[1].saleId).toBe(sale.id)
      const actions = await x.rows(`select a.id,a.operation,a.idempotency_key,a.client_order_id,a.branch_id,a.restaurant_order_id,
        a.pos_opening_entry_id,a.sale_id,a.kitchen_order_id,a.offline_receipt_no,a.cash_retained,a.state,a.currency,k.status,
        k.response_body->>'id' as result_id from pos_offline_actions a left join idempotency_keys k on k.tenant_id=a.tenant_id
        and k.key=a.idempotency_key and k.scope='offline.'||a.operation and k.request_hash=a.request_hash
        where a.tenant_id=$1 order by a.device_sequence`)
      expect(actions).toMatchObject(local.map(a => ({ id: a.actionId, operation: a.operation, idempotency_key: a.idempotencyKey,
        branch_id: x.branchId, client_order_id: clientOrderId, restaurant_order_id: sale.restaurant_order_id,
        pos_opening_entry_id: x.shift, state: 'confirmed', status: 'done' })))
      expect(actions[1]).toMatchObject({ sale_id: sale.id, result_id: sale.id, kitchen_order_id: batchId,
        offline_receipt_no: sale.offline_receipt_no, cash_retained: '2.000', currency: 'KWD' })
      expect(actions[2].sale_id).toBe(sale.id)
      expect(await x.rows('select sale_id,status,branch_id from restaurant_orders where tenant_id=$1 and id=$2', [sale.restaurant_order_id]))
        .toEqual([{ sale_id: sale.id, status: 'completed', branch_id: x.branchId }])
      expect(before.kitchen).toEqual([{ id: batchId, restaurant_order_id: sale.restaurant_order_id }])
      expect(before.portions).toEqual([{ kitchen_order_id: batchId, restaurant_order_item_id: line.id, qty: '1.000' }])
      expect(await x.rows('select id from pos_payment_attempts where tenant_id=$1')).toEqual([])
      console.info('EX1 AC1', JSON.stringify({ tenant: f.a.tenantId, actions, before }))
    } finally { db.close() }
  } finally { await seed.pg.close() }
}, 120000)

it('EX1 AC2 voids a fresh paid unreturned stock sale once and rejects a different cancellation request', async () => {
  const f = await setup()
  try {
    const x = await stockExample(f)
    const key = crypto.randomUUID()
    const { posOpeningEntryId, warehouseId, subtotal, total, cartItems } = x.checkout
    const res = await sell(paymentRequest('/api/sales', { posOpeningEntryId, warehouseId, subtotal, total, cartItems,
      payments: [{ method: 'cash', amount: '2.000' }] }, key))
    const body = await res.json()
    expect({ status: res.status, body }).toMatchObject({ status: 200, body: { id: expect.any(String) } })
    const paid = await x.snapshot()
    const sale = x.paidOnce(paid)
    expect(sale.id).toBe(body.id)
    expect(await x.rows(`select key,status,response_body->>'id' as sale_id from idempotency_keys where tenant_id=$1 and key=$2`, [key]))
      .toEqual([{ key, status: 'done', sale_id: sale.id }])
    expect(paid.kitchen).toEqual([])
    const voidOnce = (reason: string, requestId: string) => cancel(paymentRequest(`/api/sales/${sale.id}`, { voidReason: reason }, requestId, 'PUT'),
      { params: Promise.resolve({ id: sale.id }) })
    const first = crypto.randomUUID(), second = crypto.randomUUID()
    const accepted = await voidOnce('Incorrect item', first)
    expect({ status: accepted.status, body: await accepted.json() }).toMatchObject({ status: 200, body: { id: sale.id, status: 'void' } })
    const reversed = await x.snapshot()
    const refused = await voidOnce('Separate request', second)
    expect({ status: refused.status, body: await refused.json() }).toMatchObject({ status: 400, body: { error: 'This sale has already been voided' } })
    expect(await x.snapshot()).toEqual(reversed)
    const saleVoidedAt = reversed.sales[0]?.voided_at
    const paymentVoidedAt = reversed.payments[0]?.voided_at
    expect(reversed.sales).toEqual([{ ...sale, status: 'void', voided_at: saleVoidedAt }])
    expect(reversed.payments).toEqual([{ ...paid.payments[0], voided_at: paymentVoidedAt }])
    expect(Number.isFinite(Date.prototype.getTime.call(saleVoidedAt))).toBe(true)
    expect(Number.isFinite(Date.prototype.getTime.call(paymentVoidedAt))).toBe(true)
    expect(reversed.cash).toBe(x.initial.cash)
    expect(reversed.stock).toEqual(x.initial.stock)
    expect(reversed.moves).toHaveLength(2)
    expect(reversed.moves).toEqual(expect.arrayContaining([...paid.moves, x.movement(sale.id, true)]))
    expect(reversed.gl).toHaveLength(12)
    expect(reversed.gl).toEqual(expect.arrayContaining([...paid.gl, ...x.expected(sale, true)]))
    expect(reversed.kitchen).toEqual([])
    expect(reversed.portions).toEqual([])
    console.info('EX1 AC2', JSON.stringify({ tenant: f.a.tenantId, key, first, second, reversed }))
  } finally { await f.pg.close() }
}, 120000)

it('EX1 AC3 blocks the same checkout in pending and manager-requested review without terminal evidence', async () => {
  const f = await setup()
  try {
    const x = await stockExample(f)
    const attemptKey = crypto.randomUUID()
    const request = (data: object) => protect(paymentRequest('/api/pos/payment-attempts', { ...data, attemptKey }, crypto.randomUUID()))
    const pending = await request({ action: 'protect_payment', operation: 'pos_sale', currency: 'KWD', total: '2.000',
      posOpeningEntryId: x.shift, payments: [{ method: 'card', amount: '2.000', terminalId: 'POS-1', businessDate: '2026-12-30' }] })
    expect({ status: pending.status, body: await pending.json() }).toMatchObject({ status: 200, body: { created: true, state: 'pending', attemptRevision: 1 } })
    const denied = async (state: string, version: number) => {
      const res = await sell(paymentRequest('/api/sales', { ...x.checkout, attemptKey, paymentMethod: 'card' }, attemptKey))
      expect({ status: res.status, body: await res.json() }).toMatchObject({ status: 409, body: { code: 'POS_ATTEMPT_APPROVAL_REQUIRED' } })
      expect(await x.rows('select branch_id,attempt_key,state,version,sale_id,amount,currency from pos_payment_attempts where tenant_id=$1'))
        .toEqual([{ branch_id: x.branchId, attempt_key: attemptKey, state, version, sale_id: null, amount: '2.000', currency: 'KWD' }])
      expect(await x.snapshot()).toEqual(x.initial)
    }
    await denied('pending', 1)
    const review = await request({ action: 'resolve_terminal_payment', expectedAttemptRevision: 1, decisionId: crypto.randomUUID(),
      decision: 'review_required', evidenceReference: 'No terminal result', reason: 'Await manual review', terminalResults: [] })
    expect({ status: review.status, body: await review.json() }).toMatchObject({ status: 200, body: { state: 'review', attemptRevision: 2 } })
    await denied('review', 2)
    console.info('EX1 AC3', JSON.stringify({ tenant: f.a.tenantId, branch: x.branchId, attemptKey, cash: x.initial.cash, stock: x.initial.stock }))
  } finally { await f.pg.close() }
}, 120000)

import { preparedKitchen, submit } from '@/lib/db/test-support/offline-commands'

it('IV01-OFFLINE refuses a changed amount for a confirmed cash action without new effects', async () => {
  const seed = await setup()
  try {
    const x = await stockExample(seed)
    const f = await commandsFor(seed, '2.000')
    const kitchen = await preparedKitchen({ ...f, make: (sequence = 1, overrides = {}) => f.make(sequence,
      sequence === 1 ? { body: { orderType: 'takeaway', items: [{ ...f.line, quantity: 1 }] }, ...overrides } : overrides) })
    const sent = await submit(kitchen)
    const order = await sent.json()
    expect([sent.status, order]).toEqual([200, expect.objectContaining({ id: kitchen.restaurantOrderId,
      updatedAt: expect.any(String), batchId: kitchen.frozen.batchId })])
    const [item] = await x.rows('select id from restaurant_order_items where tenant_id=$1 and order_id=$2', [order.id])
    const [device] = await x.rows('select receipt_prefix from pos_offline_devices where tenant_id=$1 and id=$2', [f.deviceId])
    const offlineReceiptNo = `OFF-${device.receipt_prefix}-00000001`
    const sync = async (action: Command) => {
      const chain = boundary([action])
      const digest = f.hash(canonical(chain))
      return call(POST, { formatVersion: 1, actions: [action], chains: [{ ...chain, digest, signature: f.proof(digest) }],
        deviceId: f.deviceId, currentGrantId: f.grantId, ...await prove(f.key, { deviceId: f.deviceId, purpose: 'sync' }) })
    }
    const checkoutId = crypto.randomUUID()
    const startedAt = Date.now()
    const { posOpeningEntryId, warehouseId, subtotal, cartItems } = x.checkout
    const saleBody = (amount: string, tipAmount: string) => ({
      currency: 'KWD', amount, cashRetained: amount, cashTendered: amount, change: '0.000', status: 'received',
      offlineReceiptNo, checkoutId, startedAt, method: 'POST', endpoint: '/api/sales',
      request: { posOpeningEntryId, warehouseId, subtotal, restaurantOrderId: order.id,
        expectedUpdatedAt: order.updatedAt, orderType: 'takeaway',
        cartItems: cartItems.map(line => ({ ...line, restaurantOrderItemId: item.id,
          modifiers: [], discount: '0.000', taxAmount: '0.000' })),
        discount: '0.000', tax: '0.000', total: amount, tipAmount, payments: [{ method: 'cash', amount }] },
    })
    const common = { clientOrderId: kitchen.clientOrderId, restaurantOrderId: order.id, baseVersion: order.updatedAt,
      dependsOn: [kitchen.actionId], capturedAt: new Date(startedAt).toISOString(), origin: 'offline', operation: 'sale.create' }
    const balances = () => x.rows('select id,name,currency,balance from chart_of_accounts where tenant_id=$1 order by id')
    const openingBalances = await balances()
    expect(openingBalances).toHaveLength(9)
    expect(openingBalances.every(account => account.balance === '0.000' && account.currency === 'KWD')).toBe(true)
    const pay = f.make(3, { ...common, body: saleBody('2.000', '0.000') })
    const accepted = await sync(pay)
    const { results } = await accepted.json()
    expect([accepted.status, results]).toEqual([200, [expect.objectContaining({ actionId: pay.actionId,
      outcome: 'confirmed', restaurantOrderId: order.id, saleId: expect.any(String), updatedAt: expect.any(String) })]])
    const [confirmed] = results
    const complete = f.make(4, { ...common, baseVersion: confirmed.updatedAt, dependsOn: [pay.actionId], operation: 'order.complete',
      body: { saleId: confirmed.saleId, status: 'completed', skipSaleCreation: true, expectedUpdatedAt: confirmed.updatedAt } })
    const finished = await sync(complete)
    expect([finished.status, await finished.json()]).toEqual([200, expect.objectContaining({ results: [expect.objectContaining({
      actionId: complete.actionId, outcome: 'confirmed', saleId: confirmed.saleId })] })])

    const readback = async () => ({
      economy: await x.snapshot(),
      balances: await balances(),
      orders: await x.rows('select id,branch_id,sale_id,status,total from restaurant_orders where tenant_id=$1 and id=$2', [order.id]),
      stationPortions: await x.rows(`select id,kitchen_order_id,station_id,handoff_state,dispatched_at,left_screen_at
        from kitchen_station_portions where tenant_id=$1 order by id`),
      actions: await x.rows(`select id,operation,device_id,client_order_id,idempotency_key,state,sale_id,restaurant_order_id,
        pos_opening_entry_id,offline_receipt_no,amount,cash_retained,currency from pos_offline_actions where tenant_id=$1 order by device_sequence`),
      keys: await x.rows(`select scope,key,status,response_body->>'id' as result_id
        from idempotency_keys where tenant_id=$1 order by scope,key`),
      events: await x.rows('select id,action_id,event_type from pos_offline_action_events where tenant_id=$1 order by id'),
      reviews: await x.rows('select id,action_id,state from pos_offline_reviews where tenant_id=$1 order by id'),
    })
    const before = await readback()
    const sale = x.paidOnce(before.economy)
    expect(sale).toMatchObject({ id: confirmed.saleId, restaurant_order_id: order.id, offline_receipt_no: offlineReceiptNo })
    expect(before.orders).toEqual([{ id: order.id, branch_id: x.branchId, sale_id: sale.id, status: 'completed', total: '2.000' }])
    expect(before.economy.kitchen).toEqual([{ id: order.batchId, restaurant_order_id: order.id }])
    expect(before.economy.portions).toEqual([{ kitchen_order_id: order.batchId, restaurant_order_item_id: item.id, qty: '1.000' }])
    const nonzero = { Cash: '2.000', 'Sales Revenue': '-2.000', COGS: '1.250', Inventory: '-1.250' }
    expect(Object.fromEntries(before.balances.filter(account => account.balance !== '0.000').map(account => [account.name, account.balance])))
      .toEqual(nonzero)
    expect(before.actions.filter(action => action.operation === 'sale.create')).toEqual([{
      id: pay.actionId, operation: 'sale.create', device_id: f.deviceId, client_order_id: kitchen.clientOrderId,
      idempotency_key: pay.idempotencyKey, state: 'confirmed', sale_id: sale.id, restaurant_order_id: order.id,
      pos_opening_entry_id: x.shift, offline_receipt_no: offlineReceiptNo, amount: '2.000', cash_retained: '2.000', currency: 'KWD',
    }])
    expect(before.keys.filter(key => key.scope === 'offline.sale.create')).toEqual([
      { scope: 'offline.sale.create', key: pay.idempotencyKey, status: 'done', result_id: sale.id },
    ])

    const changed = f.make(3, { ...common, actionId: pay.actionId, idempotencyKey: pay.idempotencyKey, body: saleBody('2.001', '0.001') })
    const conflict = await sync(changed)
    expect([conflict.status, await conflict.json()]).toEqual([409, { error: 'COMMAND_CHANGED' }])
    expect(await readback()).toEqual(before)
  } finally { await seed.pg.close() }
}, 120000)

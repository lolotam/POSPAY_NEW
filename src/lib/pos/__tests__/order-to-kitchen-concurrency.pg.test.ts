/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type QueryConfig } from 'pg'
import { authWithCompany } from '@/lib/auth'
import {
  createSupervisedPgPool,
  hasSupervisedEnvMarkers,
  runSuiteLocalAdminHook,
  type SupervisedPgPoolHandle,
} from '@/lib/db/test-support/restaurant-pg18-supervised-runtime'
import {seedRestaurantFixture} from '@/lib/db/test-support/restaurant-fixture'
import { POST } from '@/app/api/sales/route'
import { POST as create } from '@/app/api/restaurant-orders/route'
import { PUT } from '@/app/api/restaurant-orders/[id]/route'
import { POST as send } from '@/app/api/restaurant-orders/[id]/send/route'
import { PUT as change } from '@/app/api/restaurant-orders/[id]/items/[itemId]/route'
import { PUT as prepare } from '@/app/api/kitchen-orders/[id]/items/[itemId]/route'
import { PUT as bulk } from '@/app/api/kitchen-orders/[id]/route'

let f: Awaited<ReturnType<typeof seedRestaurantFixture>>
let mockPool: Pool
const billLock = /from "restaurant_orders"[\s\S]*for (?:no key )?update/i
const tableLock = /from "restaurant_tables"[\s\S]*for update/i
const shiftLock = /from "pos_opening_entries"[\s\S]*for (share|update)/i
let mockLockTarget: RegExp
let mockActorBarrier: (() => Promise<void>) | undefined
let mockAfterLock: ((pid: number) => Promise<void>) | undefined

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => ({
    async connect() {
      const client = await mockPool.connect()
      return {
        release: () => client.release(),
        async query(query: string | QueryConfig, values?: unknown[]) {
          const result = await client.query(query, values)
          const text = typeof query === 'string' ? query : query.text
          if (mockActorBarrier && /from "pos_opening_entries"[\s\S]*"user_id"[\s\S]*for (share|update)/i.test(text)) {
            await mockActorBarrier()
          }
          if (mockAfterLock && mockLockTarget.test(text)) {
            const afterLock = mockAfterLock
            mockAfterLock = undefined
            const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
            await afterLock(rows[0].pid)
          }
          return result
        },
      }
    },
  }),
}))

jest.mock('@/lib/auth', () => ({
  // Defer the DB import until the session mock is available to withAuthTenant.
  get resolveUserIdRequired() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserIdRequired },
  get resolveUserId() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserId },
  authWithCompany: jest.fn(),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

const SUITE_PATH = 'src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts'
const supervisedMode = hasSupervisedEnvMarkers(process.env)
const testPgUrl = supervisedMode ? undefined : process.env.DATABASE_URL_TEST
const describeIf = supervisedMode || testPgUrl ? describe : describe.skip

async function applyMigrations(pool: Pool) {
  const migrations = readMigrationFiles({ migrationsFolder: path.join(process.cwd(), 'drizzle') })
  // Apply the journaled SQL as written. Breakpoints allow enum changes to
  // commit before later statements use the new values.
  for (const migration of migrations) {
    for (const statement of migration.sql) {
      if (!statement.trim()) continue
      try {
        await pool.query(statement)
      } catch (error) {
        throw new Error('Migration replay failed at ' + migration.folderMillis + ': ' + String(error), {
          cause: error,
        })
      }
    }
  }
}

describeIf('Restaurant operations serialize (PostgreSQL)', () => {
  let adminPool: Pool | undefined
  let observerPool: Pool | undefined
  let supervisedPoolHandle: SupervisedPgPoolHandle | undefined
  let supervisedObserverHandle: SupervisedPgPoolHandle | undefined
  let databaseName: string | undefined

  beforeAll(async () => {
    if (supervisedMode) {
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        throw new Error('Suite-local CREATE DATABASE must be skipped in supervised mode')
      })
      expect(createHook.skipped).toBe(true)
      supervisedPoolHandle = createSupervisedPgPool({
        env: process.env,
        expectedSuite: SUITE_PATH,
        max: 2,
        statementTimeoutMs: 20_000,
      })
      supervisedObserverHandle = createSupervisedPgPool({
        env: process.env,
        expectedSuite: SUITE_PATH,
        max: 1,
        statementTimeoutMs: 20_000,
      })
      databaseName = supervisedPoolHandle.databaseName
      mockPool = supervisedPoolHandle.pool as unknown as Pool
      observerPool = supervisedObserverHandle.pool as unknown as Pool
    } else {
      const url = new URL(testPgUrl!)
      if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname) || url.search) throw new Error('Local disposable PostgreSQL required')
      adminPool = new Pool({ connectionString: url.toString() })
      const name = 'qa_kitchen_' + randomUUID().replaceAll('-', '')
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        await adminPool!.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
      })
      expect(createHook.skipped).toBe(false)
      databaseName = name
      observerPool = adminPool

      url.pathname = '/' + name
      mockPool = new Pool({ connectionString: url.toString(), max: 2, statement_timeout: 20_000 })
    }
    await applyMigrations(mockPool)
    f = await seedRestaurantFixture(mockPool)
    ;(authWithCompany as jest.Mock).mockResolvedValue({user:{id:f.cashier,tenantId:f.a.tenantId,tenantSlug:'kitchen-a',role:'owner',isOwner:true,mode:'company',businessType:'restaurant'}})
  }, 120_000)

  afterAll(async () => {
    try {
      if (supervisedPoolHandle || supervisedObserverHandle) {
        const endResults = await Promise.allSettled([
          supervisedPoolHandle?.end(),
          supervisedObserverHandle?.end(),
        ])
        const firstRejection = endResults.find(
          (result): result is PromiseRejectedResult => result.status === 'rejected',
        )
        if (firstRejection) throw firstRejection.reason
      } else {
        await mockPool?.end()
      }
      await runSuiteLocalAdminHook(process.env, 'drop_database', async () => {
        if (databaseName && adminPool) await adminPool.query('DROP DATABASE "' + databaseName + '"')
      })
    } finally {
      await adminPool?.end()
    }
  })

  async function waitForBlockedBackend(blocker: number) {
    const deadline = Date.now() + 5_000
    while (Date.now() < deadline) {
      const { rows } = await observerPool!.query<{ waiting: boolean }>(
        'SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = $1 AND $2 = ANY(pg_blocking_pids(pid))) AS waiting',
        [databaseName, blocker],
      )
      if (rows[0].waiting) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error('The second route never waited for ' + mockLockTarget)
  }

  async function runWithContendedLock(
    target: RegExp,
    startFirst: () => Promise<Response>,
    startSecond: () => Promise<Response>,
  ) {
    mockLockTarget = target
    const locked = Promise.withResolvers<number>()
    const resume = Promise.withResolvers<void>()
    let didLock = false
    mockAfterLock = async (pid) => {
      didLock = true
      locked.resolve(pid)
      await resume.promise
    }
    const first = startFirst()
    let second: Promise<Response> | undefined
    try {
      const blocker = await Promise.race([
        locked.promise,
        first.then(async (response) => {
          // Read the body only when the route really returned before locking; otherwise the caller owns it.
          if (didLock) return locked.promise
          throw new Error('The first route returned before locking ' + target + ': ' + response.status + ' ' + await response.text())
        }),
      ])
      second = startSecond()
      await waitForBlockedBackend(blocker)
    } finally {
      mockAfterLock = undefined
      resume.resolve()
      await Promise.allSettled(second ? [first, second] : [first])
    }
    return [await first, await second!] as const
  }

async function bill(status: 'open' | 'closed' = 'closed') {
  const { a1, a, cashier } = f
  const id = crypto.randomUUID()
  const lineId: string = crypto.randomUUID()
  const itemId = a1.line.itemId
  await mockPool.query('update items set track_stock=false where tenant_id=$1 and id=$2', [a.tenantId, itemId])
  // OID 1114 is local time in pg, while Drizzle reads this column as UTC.
  const result = await mockPool.query<{ updated_at: string }>(`insert into restaurant_orders
    (id,tenant_id,branch_id,order_no,order_type,status,subtotal,total,created_by)
    values ($1,$2,$3,$4,'takeaway',$6,1.250,1.250,$5)
    returning to_char(updated_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as updated_at`, [id, a.tenantId, a1.branchId, id, cashier, status])
  await mockPool.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
    values ($1,$2,$3,$4,'Hummus',1,1.250)`, [lineId, a.tenantId, id, itemId])
  return {
    restaurantOrderId: id, orderType: 'takeaway', expectedUpdatedAt: result.rows[0].updated_at,
    warehouseId: a1.warehouseId, posOpeningEntryId: f.openings[0].id,
    cartItems: [{ restaurantOrderItemId: lineId, itemId, name: 'Hummus', quantity: 1,
      unitPrice: '1.250', total: '1.250', modifiers: [], discount: '0.000', taxAmount: '0.000' }],
    subtotal: '1.250', total: '1.250', discount: '0.000', tax: '0.000', tipAmount: '0.000',
    payments: [{ method: 'cash', amount: '1.250' }],
  }
}

function request(path: string, method: string, body: object) {
  return new NextRequest('http://localhost/api/' + path, {
    method, headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  })
}

async function drawer(body:Awaited<ReturnType<typeof bill>>,extra:object={}){
 const id=body.restaurantOrderId
 return PUT(request('restaurant-orders/'+id,'PUT',{status:'completed',expectedUpdatedAt:body.expectedUpdatedAt,payments:body.payments,...extra}),{params:Promise.resolve({id})})
}
async function pay(body:object){return POST(request('sales','POST',body))}

 const ctx=(id:string)=>({params:Promise.resolve({id})})
 const open = () => bill('open')
 it.each(['pos','drawer'])('commits a single invoice and payment with %s first',async writer=>{
   const body=await bill()
   const [winner,loser]=await runWithContendedLock(billLock,
     ()=>writer==='pos'?pay(body):drawer(body),()=>writer==='pos'?drawer(body):pay(body))
   expect(winner.status).toBe(200)
   expect([200,409]).toContain(loser.status)
   for(const table of ['payments','sale_items']){
     const rows=await mockPool.query('select s.id from sales s left join '+table+' p on p.sale_id=s.id where s.restaurant_order_id=$1 and p.id is not null',[body.restaurantOrderId])
     expect(rows.rows).toHaveLength(1)
   }
   expect((await mockPool.query('select id from sales where restaurant_order_id=$1',[body.restaurantOrderId])).rows).toHaveLength(1)
 },60000)
 it.each([false,true])('issues exactly one original for concurrent requests (automatic %s)',async automatic=>{
   const {POST:print}=await import('@/app/api/kitchen-orders/[id]/print/route')
   const body=await open(),id=body.restaurantOrderId
   const {batch}=await (await send(request('restaurant-orders/'+id+'/send','POST',{expectedUpdatedAt:body.expectedUpdatedAt}),ctx(id))).json()
   const branchId=f.a1.branchId
   await mockPool.query("update branches set kitchen_output='cashier' where id=$1",[branchId])
   const stamp=await mockPool.query("select to_char(updated_at,'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') as version from kitchen_orders where id=$1",[batch.id])
   const extra=automatic ? {automatic,expectedUpdatedAt:stamp.rows[0].version} : {}
   const claim=()=>print(request('kitchen-orders/'+batch.id+'/print','POST',{branchId,screen:'cashier',...extra}),ctx(batch.id))
   const responses=await runWithContendedLock(/update "kitchen_orders" set "printed_at"/i,claim,claim)
   expect(responses.map(r=>r.status)).toEqual([200,200])
   expect((await Promise.all(responses.map(r=>r.json()))).map(r=>r.copy).sort()).toEqual([false,true])
 },60000)
 it('serializes duplicate sends and stale corrections against payment',async()=>{
   const body=await open(),id=body.restaurantOrderId
   const submit=()=>send(request('restaurant-orders/'+id+'/send','POST',{expectedUpdatedAt:body.expectedUpdatedAt}),ctx(id))
   const [a,b]=await runWithContendedLock(billLock, submit,submit)
   expect(a.status).toBe(200)
   expect([200,409]).toContain(b.status)
   expect((await mockPool.query('select id from kitchen_orders where restaurant_order_id=$1',[id])).rows).toHaveLength(1)
   body.expectedUpdatedAt=(await a.json()).order.updatedAt
   const itemId=body.cartItems[0].restaurantOrderItemId
   const [paid,stale]=await runWithContendedLock(billLock, ()=>pay(body),()=>change(request('restaurant-orders/'+id+'/items/'+itemId,'PUT',{quantity:2,expectedUpdatedAt:body.expectedUpdatedAt}),{params:Promise.resolve({id,itemId})}))
   expect([paid.status,stale.status]).toEqual([200,409])
 },60000)
 it('allows one table owner until release, then allows reuse',async()=>{
   const tableId=randomUUID()
   await mockPool.query("insert into restaurant_tables(id,tenant_id,name) values ($1,$2,$3)",[tableId,f.a.tenantId,tableId])
   const claim=()=>create(request('restaurant-orders','POST',{orderType:'dine_in',tableId,posOpeningEntryId:f.openings[0].id,items:[{itemId:f.a1.line.itemId,itemName:'Hummus',quantity:1,unitPrice:'1.250'}]}))
   const [a,b]=await runWithContendedLock(tableLock, claim,claim)
   expect([a.status,b.status]).toEqual([200,409])
   const order=await a.json()
   const cancel=()=>PUT(request('restaurant-orders/'+order.id,'PUT',{expectedUpdatedAt:order.updatedAt,status:'cancelled',cancellationReason:'Wrong order'}),ctx(order.id))
   const [released,reused]=await runWithContendedLock(tableLock, cancel,claim)
   expect([released.status,reused.status]).toEqual([200,200])
   // Leave no outstanding dine-in balance for the later close races.
   const latest=await reused.json()
   expect((await PUT(request('restaurant-orders/'+latest.id,'PUT',{expectedUpdatedAt:latest.updatedAt,
     status:'cancelled',cancellationReason:'Wrong order'}),ctx(latest.id))).status).toBe(200)
 },60000)
 it('does not revive withdrawn work when preparation was waiting',async()=>{
   const body=await open(),id=body.restaurantOrderId,itemId=body.cartItems[0].restaurantOrderItemId
   const {order,batch}=await (await send(request('restaurant-orders/'+id+'/send','POST',{expectedUpdatedAt:body.expectedUpdatedAt}),ctx(id))).json()
   const row=await mockPool.query('select id from kitchen_order_items where kitchen_order_id=$1',[batch.id])
   const [removed,stale]=await runWithContendedLock(billLock,
    ()=>change(request('restaurant-orders/'+id+'/items/'+itemId,'PUT',{expectedUpdatedAt:order.updatedAt,quantity:0,cancellationReason:'Wrong order'}),{params:Promise.resolve({id,itemId})}),
    ()=>prepare(request('kitchen-orders/'+batch.id,'PUT',{status:'preparing',expectedStatus:'pending',expectedRemainingQuantity:1}),{params:Promise.resolve({id:batch.id,itemId:row.rows[0].id})}))
   expect([removed.status,stale.status]).toEqual([200,409])
 },60000)
 it('preserves the first departure when final service races bump',async()=>{
   const body=await bill()
   expect((await drawer(body)).status).toBe(200)
   const id=(await mockPool.query('select id from kitchen_orders where restaurant_order_id=$1',[body.restaurantOrderId])).rows[0].id
   const act=(action:string)=>bulk(request('kitchen-orders/'+id,'PUT',{action}),ctx(id))
   expect((await act('all_ready')).status).toBe(200)
   const [served,bumped]=await runWithContendedLock(billLock, ()=>act('mark_served'),()=>act('bump'))
   expect([served.status,bumped.status]).toEqual([200,200])
   expect((await served.json()).leftScreenAt).toEqual((await bumped.json()).leftScreenAt)
 },60000)
 it('preserves delivery progress when linked completion retries',async()=>{
   const body=await bill(),id=body.restaurantOrderId
   body.orderType='delivery'
   await mockPool.query("update restaurant_orders set order_type='delivery',delivery_status='pending' where id=$1",[id])
   const sale=await (await pay(body)).json()
   const update=(values:object)=>PUT(request('restaurant-orders/'+id,'PUT',values),ctx(id))
   const complete={status:'completed',skipSaleCreation:true,saleId:sale.id}
   const [dispatched,recovery]=await runWithContendedLock(billLock,
    ()=>update({expectedUpdatedAt:sale.restaurantOrderUpdatedAt,deliveryStatus:'dispatched',driverName:'Driver',driverPhone:'12345678'}),
    ()=>update({...complete,expectedUpdatedAt:sale.restaurantOrderUpdatedAt}))
   expect([dispatched.status,recovery.status]).toEqual([200,409])
   expect((await update({...complete,expectedUpdatedAt:(await dispatched.json()).updatedAt})).status).toBe(200)
   expect((await mockPool.query('select delivery_status from restaurant_orders where id=$1',[id])).rows).toEqual([{delivery_status:'dispatched'}])
 },60000)

 it('recovers a late commit behind a page boundary even when the first retry is lost',async()=>{
   const {GET}=await import('@/app/api/kitchen-orders/route')
   const {restaurantOrderId:id}=await open()
   const since=Date.now()+15000
   const url='http://localhost/api/kitchen-orders?pageSize=1&updatedSince='+encodeURIComponent(new Date(since+30000).toISOString())
   const read=async(tail='')=>(await GET(new NextRequest(url+tail))).json()
   const insert=`insert into kitchen_orders(id,tenant_id,restaurant_order_id,batch_no,left_screen_at,updated_at)
     values ($1,$2,$3,$4,$5,$5)`
   const ids=[randomUUID(),randomUUID(),randomUUID()]
   for(const i of [1,2]){
     await mockPool.query(insert,[ids[i],f.a.tenantId,id,i+1,new Date(since+i).toISOString()])
   }
   const client=await mockPool.connect()
   try{
     await client.query('begin')
     await client.query(insert,[ids[0],f.a.tenantId,id,1,new Date(since).toISOString()])
     const first=await read()
     expect(first.cursor.id).toBe(ids[1])
     await client.query('commit')
     const tail='&afterId='+first.cursor.id+'&afterUpdatedAt='+encodeURIComponent(first.cursor.updatedAt)
     expect((await read(tail)).cursor.id).toBe(ids[2])
     await read()
     expect((await read()).data).toMatchObject([{id:ids[0],active:false}])
   }finally{
     await client.query('rollback')
     client.release()
     await mockPool.query('delete from kitchen_orders where restaurant_order_id=$1',[id])
   }
 },60000)

 it('recovers older-than-overlap commits after an empty page, including a 9m30 departure',async()=>{
   const {GET}=await import('@/app/api/kitchen-orders/route')
   const query=async(q:string)=>GET(new NextRequest('http://localhost/api/kitchen-orders?'+q))
   const body=await open(),id=body.restaurantOrderId
   const client=await mockPool.connect()
   const batch=randomUUID(),departed=randomUUID()
   try {
     await client.query('begin')
     for(const [index,key] of [batch,departed].entries()){
       await client.query("insert into kitchen_orders(id,tenant_id,restaurant_order_id,batch_no,updated_at,left_screen_at) values ($1,$2,$3,$4,now()-interval '570 seconds',case when $4=2 then now()-interval '570 seconds' end)",[key,f.a.tenantId,id,index+1])
     }
     await client.query('insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity) values ($1,$2,$3,1)',[f.a.tenantId,batch,body.cartItems[0].restaurantOrderItemId])
     const cursor=encodeURIComponent(new Date().toISOString())
     const page=await (await query('updatedSince='+cursor)).json()
     expect(page.data.map((r:{id:string})=>r.id)).not.toContain(batch)
     await client.query('commit')
     const active=await (await query('activeOnly=true')).json()
     expect(active.map((r:{id:string})=>r.id)).toContain(batch)
     const recent=await (await query('departedSince='+cursor)).json()
     expect(recent.data.filter((r:{id:string})=>r.id===departed)).toHaveLength(1)
   }finally{await client.query('rollback');client.release()}
 },60000)

 it('lets two actors correct and cancel different bills in one branch without upgrading locks',async()=>{
   const first=await open(), second=await open()
   const id=first.restaurantOrderId, itemId=first.cartItems[0].restaurantOrderItemId
   const session=(actor:string)=>({user:{id:actor,tenantId:f.a.tenantId,tenantSlug:'kitchen-a',
     role:'owner',isOwner:true,mode:'company',businessType:'restaurant'}})
   ;(authWithCompany as jest.Mock).mockResolvedValueOnce(session(f.cashier)).mockResolvedValueOnce(session(f.colleague))
   const ready=Promise.withResolvers<void>()
   let arrivals=0
   let timedOut=false
   const timeout=setTimeout(()=>{timedOut=true;ready.resolve()},10000)
   mockActorBarrier=async()=>{
     if(++arrivals===2)ready.resolve()
     await ready.promise
   }
   try {
     const responses=await Promise.all([
       change(request('restaurant-orders/'+id+'/items/'+itemId,'PUT',{quantity:2,expectedUpdatedAt:first.expectedUpdatedAt}),
         {params:Promise.resolve({id,itemId})}),
       PUT(request('restaurant-orders/'+second.restaurantOrderId,'PUT',{expectedUpdatedAt:second.expectedUpdatedAt,
         status:'cancelled',cancellationReason:'Wrong order'}),ctx(second.restaurantOrderId))
     ])
     expect(timedOut).toBe(false)
     expect(arrivals).toBe(2)
     expect(responses.map(r=>r.status)).toEqual([200,200])
   } finally {clearTimeout(timeout);mockActorBarrier=undefined}
 },60000)

 it.each(['withdraw','close'])('serializes a withdrawal and closing with %s first',async first=>{
   const {POST:close}=await import('@/app/api/pos-opening-entries/[id]/close/route')
   const {closeRequest}=await import('@/lib/db/test-support/shift-checkout')
   const cashier=await f.a.actor('shift-'+first)
   const shift=await f.a1.open(cashier,first+'-first')
   const body=await open(),id=body.restaurantOrderId,itemId=body.cartItems[0].restaurantOrderItemId
   const {order}=await (await send(request('restaurant-orders/'+id+'/send','POST',{expectedUpdatedAt:body.expectedUpdatedAt}),ctx(id))).json()
   const actor={user:{id:cashier,tenantId:f.a.tenantId,tenantSlug:'kitchen-a',role:'owner',isOwner:true,mode:'company',businessType:'restaurant'}}
   ;(authWithCompany as jest.Mock).mockResolvedValueOnce(actor).mockResolvedValueOnce(actor)
   const withdraw=()=>change(request('restaurant-orders/'+id+'/items/'+itemId,'PUT',{expectedUpdatedAt:order.updatedAt,quantity:0,cancellationReason:'Wrong order'}),{params:Promise.resolve({id,itemId})})
   const finish=()=>close(closeRequest(shift.id,'100.000'),ctx(shift.id))
   const responses=await runWithContendedLock(shiftLock, first==='withdraw'?withdraw:finish,first==='withdraw'?finish:withdraw)
   expect(responses.map(r=>r.status)).toEqual([200,200])
   const facts=await mockPool.query('select pos_opening_entry_id from restaurant_order_item_voids where restaurant_order_id=$1',[id])
   expect(facts.rows).toEqual([{pos_opening_entry_id:first==='withdraw'?shift.id:null}])
 },60000)
})

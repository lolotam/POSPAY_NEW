/** @jest-environment node */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type QueryConfig, type QueryResult } from 'pg'
import { logAndBroadcast, type BroadcastMessage } from '@/lib/websocket/broadcast'
import { authWithCompany } from '@/lib/auth'
import { GET as readOrder, PUT as updateOrder } from '@/app/api/restaurant-orders/[id]/route'
import {POST as collect} from '@/app/api/sales/[id]/payments/route'
import {PUT as voidSale} from '@/app/api/sales/[id]/route'
import {applyTenantSalePayment} from '@/lib/payments/gateways/tenant-sale-payment'
import { POST as createSale } from '@/app/api/sales/route'
import {POST as reconcile} from '@/app/api/accounting/payment-reconciliation/reconcile/route'
import {seedRestaurantFixture} from '@/lib/db/test-support/restaurant-fixture'
import {
  createSupervisedPgPool,
  hasSupervisedEnvMarkers,
  runSuiteLocalAdminHook,
  type SupervisedPgPoolHandle,
} from '@/lib/db/test-support/restaurant-pg18-supervised-runtime'
import {localhostUrl} from '@/lib/db/test-support/offline-bootstrap'
import {toMinor} from '@/lib/money/money'
import {POST as allocate} from '@/app/api/restaurant-orders/[id]/split/route'
import { replacementPartId } from '@/lib/pos/restaurant-bill-split-id'
let fixture:Awaited<ReturnType<typeof seedRestaurantFixture>>
let saved:{updatedAt:string;split:{allocationDigest:string;parts:{id:string}[]}}
let mockRemoveLock=false

let mockPool: Pool
let mockAfterOrderLock: ((pid: number) => Promise<void>) | undefined
// Independent probe of the reconciliation race: it accepts the order lock of
// the later collection in both shapes (FOR UPDATE and FOR NO KEY UPDATE), so
// the pid capture survives a lock-strength change, and it never shares state
// with mockAfterOrderLock or mockRemoveLock.
let mockOrderLockProbe:((pid:number)=>Promise<void>)|undefined
// The reconciliation regression holds the accounting transaction after its
// sales writes and before its COMMIT reaches the server, so the later
// collection races a written-but-uncommitted receipt batch.
let mockSalesUpdates=0
let mockCommitGate:((pid:number)=>Promise<void>)|undefined
// R5 (SAL-P13 / 06.07 review): the capture arms per test to record the SQL a
// real handler emits with the backend pid of every statement, and the
// sales-lock gate parks a handler right after it acquired the sale row, so a
// race order is proven through pg_blocking_pids instead of a global count.
type CapturedSql={text:string;pid:number;commands:string[]}
let mockSqlCapture:((entry:CapturedSql)=>void)|undefined
let mockSalesLockGate:((pid:number)=>Promise<void>)|undefined
type PoolClient=import('pg').PoolClient
let mockProtectedQuery:((client:PoolClient,text:string,params:unknown[],phase:'before'|'after')=>Promise<void>)|undefined

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => ({
    async connect() {
      const client = await mockPool.connect()
      return {
        release: () => client.release(),
        async query(query: string | QueryConfig, values?: unknown[]) {
          
          const text = typeof query === 'string' ? query : query.text
          if(mockCommitGate){
            if(/^update "sales"/i.test(text))mockSalesUpdates++
            else if(/^commit/i.test(text)&&mockSalesUpdates>0){
              const gate=mockCommitGate
              mockCommitGate=undefined
              mockSalesUpdates=0
              const {rows}=await client.query<{pid:number}>('select pg_backend_pid() as pid')
              await gate(rows[0].pid)
            }
          }
          const parent=/from "restaurant_orders"[\s\S]*for update/i.test(text)
          const orderLock=/from "restaurant_orders"[\s\S]*for (no key )?update/i.test(text)
          const unlocked=text.replace(/for update/i,'')
          const statement=parent&&mockRemoveLock?(typeof query==='string'?unlocked:{...query,text:unlocked}):query
          const protectedQuery=mockProtectedQuery
          const params=values??(typeof query==='string'?undefined:query.values)??[]
          if(protectedQuery)await protectedQuery(client,text,params,'before')
          const result=await client.query(statement,values)
          if(protectedQuery)await protectedQuery(client,text,params,'after')
          if(mockAfterOrderLock&&parent){
            const afterLock = mockAfterOrderLock
            mockAfterOrderLock = undefined
            const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
            await afterLock(rows[0].pid)
          }
          if(mockOrderLockProbe&&orderLock){
            const probe = mockOrderLockProbe
            mockOrderLockProbe = undefined
            const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
            await probe(rows[0].pid)
          }
          if(mockSqlCapture){
            const {rows}=await client.query<{pid:number}>('SELECT pg_backend_pid() AS pid')
            const results:QueryResult[]=Array.isArray(result)?result:[result]
            mockSqlCapture({text:typeof statement==='string'?statement:statement.text,pid:rows[0].pid,
              commands:results.map(entry=>entry.command)})
          }
          if(mockSalesLockGate&&/from "sales"[\s\S]*for update/i.test(text)){
            const gate=mockSalesLockGate
            mockSalesLockGate=undefined
            const {rows}=await client.query<{pid:number}>('SELECT pg_backend_pid() AS pid')
            await gate(rows[0].pid)
          }
          return result
        },
      }
    },
  }),
}))

jest.mock('@/lib/auth', () => ({
  // The real resolvers resolve lazily, exactly like the scratch repro proved
  // on native PG: an eager requireActual of resolve-user inside this factory
  // re-enters the auth chain at module init and both production handlers
  // answer 401. No privilege is invented.
  resolveUserId: (...args:unknown[]) => jest.requireActual('@/lib/auth/resolve-user').resolveUserId(...args),
  resolveUserIdRequired: (...args:unknown[]) => jest.requireActual('@/lib/auth/resolve-user').resolveUserIdRequired(...args),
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

const SUITE_PATH = 'src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts'
const supervisedMode = hasSupervisedEnvMarkers(process.env)
const testPgUrl = supervisedMode ? undefined : process.env.TEST_PG_URL
const describeIf = supervisedMode || testPgUrl ? describe : describe.skip

type TenderVoucherRow={accountId:string;debit:string;credit:string;remarks:unknown;voucherNumber:unknown}

function expectTenderReversalByAccount(originals:TenderVoucherRow[],reversals:TenderVoucherRow[]){
  // Keep every row in the comparison so identical postings still need one reversal each.
  expect(reversals.map(row=>[row.accountId,row.debit,row.credit]).sort())
    .toEqual(originals.map(row=>[row.accountId,row.credit,row.debit]).sort())

  const netByAccount=new Map<string,bigint>()
  for(const {accountId,debit,credit} of [...originals,...reversals]){
    netByAccount.set(accountId,(netByAccount.get(accountId)??BigInt(0))+toMinor(debit,'KWD')-toMinor(credit,'KWD'))
  }
  for(const [accountId,net] of netByAccount){
    expect({accountId,net}).toEqual({accountId,net:BigInt(0)})
  }
}

async function orderVersion(id:string):Promise<string>{
  const response=await readOrder(new NextRequest('http://localhost/api/restaurant-orders/'+id),
    {params:Promise.resolve({id})})
  expect(response.status).toBe(200)
  const {updatedAt}=await response.json()
  expect(updatedAt).toEqual(expect.any(String))
  return updatedAt
}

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

describeIf('Selected part issuance serializes (PostgreSQL)', () => {
  let adminPool: Pool | undefined
  let supervisedPoolHandle: SupervisedPgPoolHandle | undefined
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
        max: 4,
        statementTimeoutMs: 20_000,
      })
      databaseName = supervisedPoolHandle.databaseName
      mockPool = supervisedPoolHandle.pool as unknown as Pool
    } else {
      const url = localhostUrl(testPgUrl!)
      adminPool = new Pool({ connectionString: url.toString() })
      const name = 'qa_split_' + randomUUID().replaceAll('-', '')
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        await adminPool!.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
      })
      expect(createHook.skipped).toBe(false)
      databaseName = name

      url.pathname = '/' + name
      mockPool = new Pool({ connectionString: url.toString(), max: 4, statement_timeout: 20_000 })
    }
    await applyMigrations(mockPool)
    fixture=await seedRestaurantFixture(mockPool)
    const {a,cashier,a1}=fixture
    ;(authWithCompany as jest.Mock).mockResolvedValue({user:{id:cashier,tenantId:a.tenantId,tenantSlug:'kitchen-a',
      role:'owner',mode:'company',isOwner:true,businessType:'restaurant'}})
    await mockPool.query('insert into warehouse_stock(tenant_id,warehouse_id,item_id,current_stock) values ($1,$2,$3,10)',[a.tenantId,a1.warehouseId,a1.line.itemId])
    const table=await mockPool.query("insert into restaurant_tables(tenant_id,name,current_order_id,status) values($1,'T7',$2,'occupied') returning id",[a.tenantId,a1.order.id])
    await mockPool.query("update restaurant_orders set order_type='dine_in',table_id=$1,updated_at=date_trunc('milliseconds',now()) where id=$2",[table.rows[0].id,a1.order.id])
    const params=Promise.resolve({id:a1.order.id})
    const draft={mode:'equal',partCount:2,expectedUpdatedAt:await orderVersion(a1.order.id)}
    const preview=await allocate(request({...draft,action:'preview'}),{params})
    expect(preview.status).toBe(200)
    const response=await allocate(request({...draft,action:'confirm',previewDigest:(await preview.json()).previewDigest}),{params})
    expect(response.status).toBe(200)
    saved=await response.json()
  }, 120_000)

  afterAll(async () => {
    try {
      if (supervisedPoolHandle) {
        await supervisedPoolHandle.end()
      } else {
        await mockPool?.end()
      }
      await runSuiteLocalAdminHook(process.env, 'drop_database', async () => {
        if (databaseName && adminPool) await adminPool.query('DROP DATABASE "' + databaseName + '"')
      })
    } finally {
      await adminPool?.end()
    }
  }, 30_000)

  function request(data:object,key=randomUUID()){
    return new NextRequest('http://localhost/api/sales',{method:'POST',headers:{
      'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(data)})
  }

  function issue(index:number,total='0.625',part=0){
    const {a1,openings}=fixture
    return createSale(request({restaurantOrderId:a1.order.id,orderType:'dine_in',expectedUpdatedAt:saved.updatedAt,
      posOpeningEntryId:openings[index].id,warehouseId:a1.warehouseId,restaurantBillPartId:saved.split.parts[part].id,
      allocationDigest:saved.split.allocationDigest,paymentMethod:'cash',subtotal:'0.625',total,amountPaid:total,
      cartItems:[{restaurantOrderItemId:a1.line.id,itemId:a1.line.itemId,name:a1.line.itemName,
        quantityShare:{numerator:'1',denominator:'2'},unitPrice:'1.250',total:'0.625'}]}))
  }

  it('previews an allocation without waiting for the order or table row lock',async()=>{
    const writer=await mockPool.connect()
    const id=fixture.a1.order.id
    try{
      await writer.query('begin')
      await writer.query(`select o.id from restaurant_orders o join restaurant_tables t on t.id=o.table_id
        where o.id=$1 for update of o,t`,[id])
      const preview=await allocate(request({action:'preview',operation:'replace',mode:'equal',
        partCount:3,expectedUpdatedAt:saved.updatedAt}),{params:Promise.resolve({id})})
      expect(preview.status).toBe(200)
    }finally{
      await writer.query('rollback')
      writer.release()
    }
  },30000)

  it('negative control removes the production parent lock and a second connection can acquire it',async()=>{
    mockRemoveLock=true
    const probe=jest.fn(async()=>{
      const result=await mockPool.query('select id from restaurant_orders where id=$1 for no key update nowait',[fixture.a1.order.id])
      expect(result.rowCount).toBe(1)
    })
    mockAfterOrderLock=probe
    try{
      expect((await issue(0,'0.624')).status).toBe(400)
      expect(probe).toHaveBeenCalledTimes(1)
    }finally{mockRemoveLock=false}
  },30000)

  async function closeFirst(start:()=>Promise<Response>){
    const closer=await mockPool.connect()
    const id=fixture.openings[0].id
    try {
      await closer.query('begin')
      await closer.query("update pos_opening_entries set status='closed' where id=$1",[id])
      const attempt=start()
      const until=Date.now()+10000
      let blocked=false
      while(!blocked&&Date.now()<until){
        const locks=await closer.query('select exists(select 1 from pg_stat_activity where pg_backend_pid()=any(pg_blocking_pids(pid))) waiting')
        blocked=locks.rows[0].waiting
      }
      await closer.query('commit')
      const result=await attempt
      expect(blocked).toBe(true)
      expect(result.status).toBe(409)
      expect(await result.json()).toMatchObject({reason:'SHIFT_NOT_OPEN'})
    }finally{
      await closer.query('rollback')
      await closer.query("update pos_opening_entries set status='open' where id=$1",[id])
      closer.release()
    }
  }

  it('a competing closer wins before the initial cash lock, leaving the allocation intact',async()=>{
    await closeFirst(()=>issue(0))
    expect((await mockPool.query('select id from sales where restaurant_order_id=$1',[fixture.a1.order.id])).rowCount).toBe(0)
  },45000)

  it('independent keys on one part commit one invoice and one tender',async()=>{
    const probe=jest.fn(async()=>{
      // At the order lock the cashier opening must already exclude a closer.
      await expect(mockPool.query('select id from pos_opening_entries where id=$1 for update nowait',
        [fixture.openings[0].id])).rejects.toMatchObject({code:'55P03'})
      await expect(mockPool.query('select id from restaurant_orders where id=$1 for no key update nowait',
        [fixture.a1.order.id])).rejects.toMatchObject({code:'55P03'})
    })
    const params=Promise.resolve({id:fixture.a1.order.id})
    const draft={mode:'equal',partCount:3,expectedUpdatedAt:saved.updatedAt}
    const preview=await allocate(request({...draft,action:'preview',operation:'replace'}),{params})
    expect(preview.status).toBe(200)
    const {previewDigest}=await preview.json()
    let release!:()=>void
    const acquired=new Promise<void>(resolve=>{release=resolve})
    mockAfterOrderLock=async()=>{release();await probe()}
    const first=issue(0)
    await Promise.race([acquired,first.then(()=>{throw Error('Checkout bypassed the order lock')})])
    const [initial,competing,edit,undo]=await Promise.all([first,issue(0),
      allocate(request({...draft,action:'replace',previewDigest}),{params}),
      allocate(request({action:'undo',expectedUpdatedAt:saved.updatedAt}),{params})])
    expect([edit.status,undo.status]).toEqual([409,409])
    const outcomes=[initial,competing]
    expect(probe).toHaveBeenCalledTimes(1)
    expect(outcomes.map(r=>r.status).sort()).toEqual([200,409])
    const result=await mockPool.query('select s.id,p.amount from sales s left join payments p on p.sale_id=s.id where s.restaurant_bill_part_id=$1',[saved.split.parts[0].id])
    expect(result.rowCount).toBe(1)
    expect(result.rows[0].amount).toBe('0.625')
    const winner=outcomes.find(r=>r.status===200)!
    saved.updatedAt=(await winner.json()).updatedAt
  },45000)

  it('commits a gateway payment while settlement owns the order and waits for the sale',async()=>{
    const settlement=await mockPool.connect()
    const gateway=await mockPool.connect()
    try{
      await settlement.query('begin')
      await gateway.query('begin')
      const orderId=fixture.a1.order.id
      // 06.07: production takes the parent before the invoice —
      // restaurant_orders FOR NO KEY UPDATE first, then the sale FOR UPDATE,
      // and only after the gateway releases the sale does the settlement
      // close the order. Two waits at COMMIT make this order mandatory: the
      // gateway status UPDATE arms the deferred split_order_update_check
      // constraint trigger (0175:196, armed on void transitions) whose guard
      // runs at that COMMIT, and the deferred foreign keys of the sale
      // (sales_restaurant_order_id_fkey, sales_order_platform_source_fk) take
      // a FOR KEY SHARE on the parent at the same commit — a share the
      // settlement must not block, because PG 18.7 upgrades the lock of
      // UPDATE restaurant_orders to FOR UPDATE while the generated
      // platform_source column and the 0192 BEFORE UPDATE trigger are
      // re-evaluated on the row.
      const order=await settlement.query('select id from restaurant_orders where id=$1 for no key update',[orderId])
      expect(order.rowCount).toBe(1)
      // Model the provider advancing a partial payment on the existing invoice.
      await gateway.query("update sales set paid_amount=0.100,status='partial' where restaurant_bill_part_id=$1",
        [saved.split.parts[0].id])
      const updated=await gateway.query(`update sales set paid_amount=total,status='completed'
        where restaurant_bill_part_id=$1 returning id`,[saved.split.parts[0].id])
      expect(updated.rowCount).toBe(1)
      const settlementPid=(await settlement.query('select pg_backend_pid() as pid')).rows[0].pid
      const gatewayPid=(await gateway.query('select pg_backend_pid() as pid')).rows[0].pid
      const lock=settlement.query('select id from sales where id=$1 for update',[updated.rows[0].id])
      // The settlement must really park on the sale the gateway owns before
      // the provider commits, proven through pg_blocking_pids.
      const deadline=Date.now()+10000
      let parked=false
      while(!parked&&Date.now()<deadline){
        const probe=await mockPool.query('select $1=any(pg_blocking_pids($2)) as parked',[gatewayPid,settlementPid])
        parked=probe.rows[0].parked
        if(!parked)await new Promise<void>(resolve=>{setTimeout(resolve,10)})
      }
      expect(parked).toBe(true)
      await gateway.query('commit')
      const sale=await lock
      expect(sale.rowCount).toBe(1)
      await settlement.query("update restaurant_orders set status='closed' where id=$1",[orderId])
      await settlement.query('commit')
      // Both sides persisted: the provider money and the closed order.
      expect((await mockPool.query('select paid_amount::text as paid,status from sales where id=$1',
        [updated.rows[0].id])).rows).toEqual([{paid:'0.625',status:'completed'}])
      expect((await mockPool.query('select status from restaurant_orders where id=$1',[orderId])).rows)
        .toEqual([{status:'closed'}])
    }finally{
      await Promise.all([settlement.query('rollback'),gateway.query('rollback')])
      settlement.release()
      gateway.release()
    }
  },45000)

  it('POS and Orders compete for the last part without duplicating kitchen or stock',async()=>{
    const {a1,openings}=fixture
    await mockPool.query("update restaurant_orders set status='closed' where id=$1",[a1.order.id])
    const data={status:'completed',restaurantBillPartId:saved.split.parts[1].id,
      expectedUpdatedAt:saved.updatedAt,allocationDigest:saved.split.allocationDigest,
      total:'0.625',posOpeningEntryId:openings[0].id,payments:[{method:'cash',amount:'0.625'}]}
    const params=Promise.resolve({id:a1.order.id})
    const responses=await Promise.all([issue(0,'0.625',1),updateOrder(new NextRequest('http://localhost/api/restaurant-orders/'+a1.order.id,{
      method:'PUT',headers:{'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify(data)
    }),{params}),allocate(request({action:'undo',expectedUpdatedAt:saved.updatedAt}),{params})])
    expect(responses.map(r=>r.status).sort()).toEqual([200,409,409])
    const saleRows=await mockPool.query('select id from sales where restaurant_order_id=$1',[a1.order.id])
    expect(saleRows.rowCount).toBe(2)
    expect((await mockPool.query('select id from kitchen_orders where restaurant_order_id=$1',[a1.order.id])).rowCount).toBe(1)
    expect((await mockPool.query('select status from restaurant_orders where id=$1',[a1.order.id])).rows[0].status).toBe('completed')
    expect((await mockPool.query('select current_stock from warehouse_stock where warehouse_id=$1 and item_id=$2',[a1.warehouseId,a1.line.itemId])).rows[0].current_stock).toBe('9.000')
  },45000)

  it('two claims against one final half restore only its stock and original tender',async()=>{
    const {a1,openings}=fixture
    const {rows:[line]}=await mockPool.query('select id,sale_id from sale_items where restaurant_bill_part_id=$1',
      [saved.split.parts[0].id])
    const refund=()=>createSale(request({isReturn:true,returnAgainst:line.sale_id,warehouseId:a1.warehouseId,
      posOpeningEntryId:openings[0].id,total:'-0.625',subtotal:'-0.625',refundMethod:'cash',refundAmount:'0.625',
      cartItems:[{itemId:a1.line.itemId,name:a1.line.itemName,unitPrice:'1.250',originalSaleItemId:line.id,
        quantityShare:{numerator:'1',denominator:'2'}}]}))
    await closeFirst(refund)
    expect((await mockPool.query('select id from refunds where original_sale_id=$1',[line.sale_id])).rowCount).toBe(0)
    const blocker=await mockPool.connect()
    let attempts:Promise<Response>[]
    try{
      await blocker.query('begin')
      await blocker.query('select id from pos_opening_entries where id=$1 for update',[openings[0].id])
      attempts=[refund(),refund()]
      const deadline=Date.now()+10000
      let waiting=0
      while(waiting<2&&Date.now()<deadline){
        const blocked=await blocker.query("select count(*)::int n from pg_stat_activity where datname=current_database() and wait_event_type='Lock'")
        waiting=blocked.rows[0].n
      }
      expect(waiting).toBeGreaterThanOrEqual(2)
    }finally{await blocker.query('rollback');blocker.release()}
    const results=await Promise.all(attempts)
    expect(results.filter(r=>r.status===200)).toHaveLength(1)
    const rejected=results.find(r=>!r.ok)!
    expect(rejected.status).toBe(400)
    expect(await rejected.json()).toMatchObject({code:'RETURN_ITEM_OVER_QUANTITY'})
    expect((await mockPool.query('select amount,method from refunds where original_sale_id=$1',[line.sale_id])).rows)
      .toEqual([{amount:'0.625',method:'cash'}])
    expect((await mockPool.query('select restaurant_allocated_cost from sale_items where original_sale_item_id=$1',[line.id])).rows)
      .toEqual([{restaurant_allocated_cost:'0.150'}])
    const returns=await mockPool.query('select total from sales where return_against=$1',[line.sale_id])
    expect(returns.rows).toEqual([{total:'0.625'}])
    expect((await mockPool.query('select current_stock from warehouse_stock where warehouse_id=$1 and item_id=$2',
      [a1.warehouseId,a1.line.itemId])).rows[0].current_stock).toBe('9.500')
  },45000)

  it('serializes later cash against close, competing evidence and terminal approval against the provider',async()=>{
    const {a,a1,openings}=fixture
    const id=randomUUID(),table=randomUUID(),customer=randomUUID(),line=randomUUID()
    await mockPool.query("insert into customers(id,tenant_id,name) values($1,$2,'Later')",[customer,a.tenantId])
    await mockPool.query("insert into restaurant_tables(id,tenant_id,name) values($1,$2,'Later')",[table,a.tenantId])
    await mockPool.query(`insert into restaurant_orders(id,tenant_id,branch_id,table_id,customer_id,order_no,status,order_type,subtotal,total,updated_at)
      values($1,$2,$3,$4,$5,'Later','open','dine_in',5,5,date_trunc('milliseconds',now()))`,
      [id,a.tenantId,a1.branchId,table,customer])
    await mockPool.query("update restaurant_tables set current_order_id=$1,status='occupied' where id=$2",[id,table])
    await mockPool.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
      values($1,$2,$3,$4,$5,4,1.250)`,[line,a.tenantId,id,a1.line.itemId,a1.line.itemName])
    const split=(data:object)=>allocate(request(data),{params:Promise.resolve({id})})
    const draft={mode:'equal',partCount:2,expectedUpdatedAt:await orderVersion(id)}
    const preview=await (await split({...draft,action:'preview'})).json()
    const bill=await (await split({...draft,action:'confirm',previewDigest:preview.previewDigest})).json()
    const allocationDigest=bill.split.allocationDigest
    const issue=await createSale(request({customerId:customer,restaurantOrderId:id,orderType:'dine_in',expectedUpdatedAt:bill.updatedAt,
      posOpeningEntryId:openings[0].id,warehouseId:a1.warehouseId,restaurantBillPartId:bill.split.parts[0].id,
      allocationDigest,paymentMethod:'credit',subtotal:'2.500',total:'2.500',amountPaid:'0.000',
      cartItems:[{restaurantOrderItemId:line,itemId:a1.line.itemId,name:a1.line.itemName,
        quantityShare:{numerator:'2',denominator:'1'},unitPrice:'1.250',total:'2.500'}]}))
    expect(issue.status).toBe(200)
    const invoice=await issue.json()
    const params=Promise.resolve({id:invoice.id})
    const cash=()=>collect(request({method:'cash',amount:'0.250',expectedOutstanding:'2.500'}),{params})
    await closeFirst(cash)
    expect((await cash()).status).toBe(200)
    expect((await mockPool.query('select pos_opening_entry_id from payments where sale_id=$1',[invoice.id])).rows)
      .toEqual([{pos_opening_entry_id:openings[0].id}])
    const attemptKey=randomUUID()
    const leg={terminalId:'T7-LAST',businessDate:'2026-12-16'}
    const protectedBill=await (await split({action:'protect_payment',operation:'later_collection',attemptKey,saleId:invoice.id,
      currency:'KWD',allocationDigest,expectedOutstanding:'2.250',total:'2.250',posOpeningEntryId:openings[0].id,
      payments:[{method:'card',...leg,amount:'2.250'}]})).json()
    expect(protectedBill.attemptRevision).toBe(1)
    const evidence={action:'record_terminal_evidence',attemptKey,legIndex:0,...leg,expectedAttemptRevision:1,
      reference:'000101',capturedAt:'2026-12-16T15:10:30+03:00',actualAmount:'2.250',currency:'KWD',outcome:'approved'}
    expect((await Promise.all([split(evidence),split(evidence)])).map(r=>r.status).sort()).toEqual([200,409])
    const orderRef=randomUUID()
    const row={id:randomUUID(),tenantId:fixture.a.tenantId,createdBy:fixture.cashier,saleId:invoice.id,
      orderRef,provider:'tap' as const,providerRef:null,amount:'2.250',currency:'KWD',status:'pending'}
    await mockPool.query(`insert into gateway_transactions(id,tenant_id,sale_id,created_by,order_ref,owner_scope,provider,connection_id,amount,period_months)
      values($1,$2,$3,$4,$5,'tenant','tap','split-fixture',2.250,null)`,[row.id,row.tenantId,row.saleId,row.createdBy,orderRef])
    const provider=()=>applyTenantSalePayment(row,null,{status:'paid',amountMinor:BigInt(2250),amount:row.amount,
      currency:'KWD',baseCurrency:'KWD',orderRef,providerRef:'PG-'+orderRef,paidAt:new Date()})
    const blocker=await mockPool.connect()
    const pay=()=>collect(request({method:'card',amount:'2.250',expectedOutstanding:'2.250',reference:evidence.reference,
      attemptKey,intentDigest:protectedBill.intentDigest},attemptKey),{params})
    try{
      await blocker.query('begin')
      await blocker.query('select id from sales where id=$1 for update',[invoice.id])
      const contenders=Promise.all([provider(),pay()])
      const deadline=Date.now()+10000
      let waiting=0
      while(waiting<2&&Date.now()<deadline){
        const blocked=await blocker.query("select count(*)::int n from pg_stat_activity where datname=current_database() and wait_event_type='Lock'")
        waiting=blocked.rows[0].n
      }
      await blocker.query('commit')
      const [online,terminal]=await contenders
      expect(waiting).toBeGreaterThanOrEqual(2)
      expect(['needs_review','duplicate']).toContain(online.kind)
      expect(terminal.status).toBe(200)
      expect((await mockPool.query('select count(*)::int n,sum(amount) total from payments where sale_id=$1',[invoice.id])).rows)
        .toEqual([{n:2,total:'2.500'}])
    }finally{await blocker.query('rollback');blocker.release()}
  },60000)

  // A fresh pair keeps each contention independent of the T7 sequence above.
  async function competingBill(itemId:string,splitCount:number,serialId?:string){
    const {a,a1,openings}=fixture
    const id=randomUUID(),table=randomUUID(),line=randomUUID()
    await mockPool.query("insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)",[table,a.tenantId,id])
    await mockPool.query(`insert into restaurant_orders(id,tenant_id,branch_id,table_id,order_no,status,order_type,subtotal,total,updated_at)
      values($1,$2,$3,$4,$5,'open','dine_in',1.250,1.250,date_trunc('milliseconds',now()))`,
      [id,a.tenantId,a1.branchId,table,id])
    await mockPool.query(`update restaurant_tables set current_order_id=$1,status='occupied' where id=$2`,[id,table])
    await mockPool.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
      values($1,$2,$3,$4,'Hummus',1,1.250)`,[line,a.tenantId,id,itemId])
    const params=Promise.resolve({id})
    const command=(data:object)=>allocate(request(data),{params})
    const draft={mode:'equal',partCount:splitCount,expectedUpdatedAt:await orderVersion(id)}
    const preview=splitCount?await (await command({...draft,action:'preview'})).json():undefined
    const bill=splitCount?await (await command({...draft,action:'confirm',previewDigest:preview.previewDigest})).json():undefined
    if(splitCount)expect(bill.split.parts).toHaveLength(splitCount)
    const version=bill?.updatedAt??draft.expectedUpdatedAt
    const payload=(index=0,expectedUpdatedAt=version)=>{
      const part=bill?.split.parts[index]
      const total=part?.total??'1.250'
      return {restaurantOrderId:id,orderType:'dine_in',expectedUpdatedAt,warehouseId:a1.warehouseId,
        posOpeningEntryId:openings[0].id,paymentMethod:'cash',amountPaid:total,subtotal:total,total,
        allocationDigest:bill?.split.allocationDigest,restaurantBillPartId:part?.id,
        cartItems:[{restaurantOrderItemId:line,itemId,name:'Hummus',unitPrice:'1.250',total,
          ...(part?{restaurantBillPartLineId:part.lines[0].id,quantityShare:{numerator:'1',denominator:String(splitCount)}}:
            {quantity:1,serialNumberIds:serialId?[serialId]:undefined})}]}
    }
    return {id,version,command,payload,params}
  }

  async function simultaneous(start:()=>Promise<Response>,compete:()=>Promise<Response>,orderId?:string){
    const gate=await mockPool.connect()
    try{
      await gate.query('begin')
      await gate.query('select id from pos_opening_entries where id=$1 for update',[fixture.openings[0].id])
      if(orderId)await gate.query('select id from restaurant_orders where id=$1 for update',[orderId])
      const both=Promise.all([start(),compete()])
      const deadline=Date.now()+10000
      let n=0
      while(n<2&&Date.now()<deadline){
        n=(await gate.query("select count(*)::int n from pg_stat_activity where datname=current_database() and wait_event_type='Lock'")).rows[0].n
      }
      await gate.query('commit')
      const responses=await both
      expect(n).toBeGreaterThanOrEqual(2)
      return responses
    }finally{await gate.query('rollback');gate.release()}
  }

  it.each([false,true])('ordinary and split checkout cannot both own the last unit, serial=%s',async serial=>{
    const {a,a1}=fixture
    const item=randomUUID(),serialId=serial?randomUUID():undefined
    await mockPool.query(`insert into items(id,tenant_id,name,sku,selling_price,cost_price,track_stock,track_serial_numbers)
      values($1,$2,'Hummus',$3,1.250,0.300,true,$4)`,[item,a.tenantId,item,serial])
    await mockPool.query('insert into warehouse_stock(tenant_id,warehouse_id,item_id,current_stock) values($1,$2,$3,1)',
      [a.tenantId,a1.warehouseId,item])
    if(serial)await mockPool.query(`insert into item_serial_numbers(id,tenant_id,warehouse_id,item_id,serial_number)
      values($1,$2,$3,$4,$5)`,[serialId,a.tenantId,a1.warehouseId,item,item])
    const split=await competingBill(item,2)
    const ordinary=await competingBill(item,0,serialId)
    const [part,whole]=await simultaneous(()=>createSale(request(split.payload())),()=>createSale(request(ordinary.payload())))
    expect([part,whole].filter(r=>r.ok)).toHaveLength(1)
    const loser=part.ok?whole:part
    if(serial&&!part.ok){
      expect(loser.status).toBe(409)
      expect(await loser.json()).toMatchObject({error:'SPLIT_SERIAL_STOCK'})
    }else{
      expect(loser.status).toBe(400)
      expect(await loser.json()).toMatchObject({code:'INSUFFICIENT_STOCK'})
    }
    const winner=part.ok?split.id:ordinary.id
    const ids=[[split.id,ordinary.id]]
    expect((await mockPool.query('select restaurant_order_id from sales where restaurant_order_id=any($1::uuid[])',ids)).rows)
      .toEqual([{restaurant_order_id:winner}])
    expect((await mockPool.query('select restaurant_order_id from kitchen_orders where restaurant_order_id=any($1::uuid[])',ids)).rows)
      .toEqual([{restaurant_order_id:winner}])
    const stock=await mockPool.query('select current_stock,reserved_stock from warehouse_stock where warehouse_id=$1 and item_id=$2',[a1.warehouseId,item])
    const held=part.ok?(serial?'1.000':'0.500'):'0.000'
    expect(stock.rows).toEqual([{current_stock:held,reserved_stock:serial?held:'0.000'}])
    if(serial)expect((await mockPool.query('select status from item_serial_numbers where id=$1',[serialId])).rows)
      .toEqual([{status:part.ok?'reserved':'sold'}])
  },60000)

  it.each(['replace','undo','protect_payment','merge_unpaid'])('settlement is exclusive with %s',async action=>{
    const bill=await competingBill(fixture.a1.line.itemId,3)
    const partial=action==='merge_unpaid'
    const initial=partial?await (await createSale(request(bill.payload()))).json():undefined
    const expectedUpdatedAt=initial?.updatedAt??bill.version
    const body=bill.payload(partial?1:0,expectedUpdatedAt)
    const plan=action==='replace'?{mode:'equal',partCount:2}:{}
    const preview=action==='replace'||partial?await (await bill.command({action:'preview',operation:action,expectedUpdatedAt,...plan})).json():undefined
    const other=action==='protect_payment'?{action,expectedUpdatedAt,attemptKey:randomUUID(),operation:'pos_settlement',
      restaurantBillPartId:body.restaurantBillPartId,allocationDigest:body.allocationDigest,allocatedTotal:body.total,total:body.total,
      payments:[{method:'knet',amount:body.total,terminalId:'PG',businessDate:'2026-12-16'}],currency:'KWD'}:
      {action,expectedUpdatedAt,...plan,previewDigest:preview?.previewDigest}
    const [edit,settle]=await simultaneous(()=>bill.command(other),()=>createSale(request(body)),bill.id)
    expect([edit.status,settle.status].sort()).toEqual([200,409])
    const count=(partial?1:0)+(settle.ok?1:0)
    expect((await mockPool.query('select id from sales where restaurant_order_id=$1',[bill.id])).rowCount).toBe(count)
    expect((await mockPool.query('select id from payments where sale_id in (select id from sales where restaurant_order_id=$1)',[bill.id])).rowCount).toBe(count)
    expect((await mockPool.query('select id from kitchen_orders where restaurant_order_id=$1',[bill.id])).rowCount).toBe(count?1:0)
    expect((await createSale(request(body))).status).toBe(409)
  },60000)

  it('allows cancellation only before a split or invoice is committed',async()=>{
    const {a,a1}=fixture
    await mockPool.query("insert into cancellation_reasons(tenant_id,document_type,reason) values($1,'sales_order','Changed plans')",[a.tenantId])
    for(const count of [0,2]){
      const bill=await competingBill(a1.line.itemId,count)
      const cancel=()=>updateOrder(new NextRequest('http://localhost/api/restaurant-orders/'+bill.id,{
        method:'PUT',headers:{'Content-Type':'application/json','Idempotency-Key':randomUUID()},
        body:JSON.stringify({status:'cancelled',expectedUpdatedAt:bill.version,cancellationReason:'Changed plans'})}),{params:bill.params})
      const [cancelled,issued]=await simultaneous(cancel,()=>createSale(request(bill.payload())),bill.id)
      expect([cancelled,issued].filter(r=>r.ok)).toHaveLength(1)
      if(count)expect(issued.status).toBe(200)
      expect((await mockPool.query('select id from sales where restaurant_order_id=$1',[bill.id])).rowCount).toBe(issued.ok?1:0)
      if(cancelled.ok)expect((await mockPool.query('select status from restaurant_orders where id=$1',[bill.id])).rows)
        .toEqual([{status:'cancelled'}])
    }
  },60000)

  it('only one of a competing evidence revision and manager release can win',async()=>{
    const bill=await competingBill(fixture.a1.line.itemId,2)
    const body=bill.payload(),attemptKey=randomUUID()
    const leg={terminalId:'RACE',businessDate:'2026-12-16'}
    const plan=await bill.command({action:'protect_payment',operation:'pos_settlement',attemptKey,
      expectedUpdatedAt:bill.version,restaurantBillPartId:body.restaurantBillPartId,allocationDigest:body.allocationDigest,
      allocatedTotal:body.total,total:body.total,currency:'KWD',payments:[{...leg,method:'card',amount:body.total}]})
    expect(plan.status).toBe(200)
    const common={attemptKey,expectedAttemptRevision:1}
    const proof={...leg,legIndex:0,reference:'000R',currency:'KWD'}
    const [record,resolve]=await simultaneous(
      ()=>bill.command({...common,...proof,action:'record_terminal_evidence',actualAmount:'0.000',outcome:'declined',
        capturedAt:'2026-12-16T12:00:00Z'}),
      ()=>bill.command({...common,action:'resolve_terminal_payment',decision:'verified_declined',decisionId:randomUUID(),
        reason:'Declined by bank',evidenceReference:'Daily report',
        terminalResults:[{...proof,method:'card',result:'declined',amount:'0.000'}]}),bill.id)
    expect([record.status,resolve.status].sort()).toEqual([200,409])
    expect((await mockPool.query("select id from activity_logs where metadata->>'attemptKey'=$1 and metadata ? 'closed'",[attemptKey])).rowCount).toBe(1)
    expect((await mockPool.query('select id from sales where restaurant_order_id=$1',[bill.id])).rowCount).toBe(0)
    expect((await createSale(request(body))).status).toBe(409)
  },60000)

  const sleep=(ms:number)=>new Promise<void>(resolve=>{setTimeout(resolve,ms)})

  // The reconciliation race runs on its own bill so it never leans on the T7
  // sequence above: a 5.000 bill split into two 2.500 parts whose first part
  // stands as an unpaid credit invoice with 0.250 cash collected on it, so
  // the open balance the receipts must cover is exactly 2.250. A delivery
  // bill (no table) makes the split sale genuinely voidable: PUT
  // /api/sales/[id] refuses SPLIT_VOID for a linked dine-in part and voids a
  // delivery part through its replacement instead.
  async function billWithOpenCredit(delivery=false){
    const {a,a1,openings}=fixture
    const id=randomUUID(),table=randomUUID(),line=randomUUID(),customer=randomUUID()
    await mockPool.query('update warehouse_stock set current_stock=10 where warehouse_id=$1 and item_id=$2',
      [a1.warehouseId,a1.line.itemId])
    await mockPool.query('insert into customers(id,tenant_id,name) values($1,$2,$3)',[customer,a.tenantId,'Reconcile'])
    if(!delivery)await mockPool.query('insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)',[table,a.tenantId,id])
    await mockPool.query(`insert into restaurant_orders(id,tenant_id,branch_id,table_id,customer_id,order_no,status,order_type,subtotal,total,updated_at)
      values($1,$2,$3,$4,$5,$6,'open',$7,5.000,5.000,date_trunc('milliseconds',now()))`,
      [id,a.tenantId,a1.branchId,delivery?null:table,customer,id,delivery?'delivery':'dine_in'])
    if(!delivery)await mockPool.query('update restaurant_tables set current_order_id=$1,status=$2 where id=$3',[id,'occupied',table])
    await mockPool.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
      values($1,$2,$3,$4,$5,4,1.250)`,[line,a.tenantId,id,a1.line.itemId,a1.line.itemName])
    const params=Promise.resolve({id})
    const draft={mode:'equal',partCount:2,expectedUpdatedAt:await orderVersion(id)}
    const preview=await allocate(request({...draft,action:'preview'}),{params})
    expect(preview.status).toBe(200)
    const bill=await (await allocate(request({...draft,action:'confirm',
      previewDigest:(await preview.json()).previewDigest}),{params})).json()
    const invoice=await createSale(request({customerId:customer,restaurantOrderId:id,orderType:delivery?'delivery':'dine_in',
      expectedUpdatedAt:bill.updatedAt,posOpeningEntryId:openings[0].id,warehouseId:a1.warehouseId,
      restaurantBillPartId:bill.split.parts[0].id,allocationDigest:bill.split.allocationDigest,
      paymentMethod:'credit',subtotal:'2.500',total:'2.500',amountPaid:'0.000',
      cartItems:[{restaurantOrderItemId:line,itemId:a1.line.itemId,name:a1.line.itemName,
        quantityShare:{numerator:'2',denominator:'1'},unitPrice:'1.250',total:'2.500'}]}))
    expect(invoice.status).toBe(200)
    const saleId=(await invoice.json()).id
    expect((await collect(request({method:'cash',amount:'0.250',expectedOutstanding:'2.500'}),
      {params:Promise.resolve({id:saleId})})).status).toBe(200)
    return {orderId:id,saleId,customer,allocationDigest:bill.split.allocationDigest as string,
      partOneId:bill.split.parts[1].id as string}
  }

  // Real ledgers, seeded once for the tenant, so the credit invoice posts GL
  // entries and every receipt allocation writes a payment voucher row.
  let ledgerFixture:{receivable:string;bank:string;cashier:string}|undefined
  async function ensureLedgerFixture(){
    if(ledgerFixture)return ledgerFixture
    const {a,cashier}=fixture
    const receivable=randomUUID(),cash=randomUUID(),payable=randomUUID(),bank=randomUUID(),
      income=randomUUID(),cogs=randomUUID(),stock=randomUUID(),fiscal=randomUUID()
    await mockPool.query(`insert into fiscal_years(id,tenant_id,name,start_date,end_date,is_closed)
      values($1,$2,'2020-2035','2020-01-01','2035-12-31',false)`,[fiscal,a.tenantId])
    await mockPool.query(`insert into chart_of_accounts(id,tenant_id,name,account_number,root_type,account_type,currency,is_active)
      values
      ($1,$2,'Accounts Receivable','1100','asset','receivable','KWD',true),
      ($3,$2,'Cash','1200','asset','cash','KWD',true),
      ($4,$2,'Accounts Payable','2100','liability','payable','KWD',true),
      ($5,$2,'Bank','1220','asset','cash','KWD',true),
      ($6,$2,'Sales Revenue','4000','income','income_account','KWD',true),
      ($7,$2,'Cost of Goods Sold','5100','expense','cost_of_goods_sold','KWD',true),
      ($8,$2,'Inventory','1300','asset','stock','KWD',true)`,
      [receivable,a.tenantId,cash,payable,bank,income,cogs,stock])
    await mockPool.query(`insert into accounting_settings(tenant_id,default_receivable_account_id,default_cash_account_id,
      default_payable_account_id,default_bank_account_id,default_income_account_id,default_cogs_account_id,
      default_stock_account_id,current_fiscal_year_id,auto_post_sales)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,true)`,
      [a.tenantId,receivable,cash,payable,bank,income,cogs,stock,fiscal])
    ledgerFixture={receivable,bank,cashier}
    return ledgerFixture
  }

  let receiptEntrySequence=0
  // Two customer receipts of 1.000 and 1.250, submitted and unallocated.
  async function submitTwoReceipts(saleId:string,customer:string,receivable:string,bank:string,cashier:string){
    const receipts=['1.000','1.250'].map(amount=>{
      const id=randomUUID()
      return {id,amount,allocation:{paymentEntryId:id,referenceType:'sale',referenceId:saleId,allocatedAmount:amount}}
    })
    for(const {id,amount} of receipts){
      await mockPool.query(`insert into payment_entries(id,tenant_id,entry_number,payment_type,party_type,party_id,posting_date,
        paid_amount,received_amount,unallocated_amount,status,created_by,paid_from_account_id,paid_to_account_id)
        values($1,$2,$3,'receive','customer',$4,current_date,$5,$5,$5,'submitted',$6,$7,$8)`,
        [id,fixture.a.tenantId,`PE-${String(++receiptEntrySequence).padStart(4,'0')}`,customer,amount,cashier,receivable,bank])
    }
    return {receipts,allocations:receipts.map(r=>r.allocation)}
  }

  const glSnapshot=async()=> (await mockPool.query(
    'select count(*) as entries,sum(debit)-sum(credit) as imbalance from gl_entries where tenant_id=$1',
    [fixture.a.tenantId])).rows[0] as {entries:string;imbalance:string}

  const runReconcile=(allocations:unknown)=>reconcile(new NextRequest(
    'http://localhost/api/accounting/payment-reconciliation/reconcile',
    {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({allocations})}))
    .then(async response=>({status:response.status,body:await response.json()}))
    .catch((error:{code?:string;cause?:{code?:string};message?:string})=>({status:0,code:error.code??error.cause?.code??error.message}))

  it.each([
    ['terminal protection', 'protect'],
    ['direct cash collection', 'cash'],
    ['split sale void', 'void'],
  ] as [string,'protect'|'cash'|'void'][])('parks the %s behind an uncommitted receipt batch and settles both without a deadlock',async(_label,kind)=>{
    const {openings}=fixture
    const {receivable,bank,cashier}=await ensureLedgerFixture()
    const {orderId,saleId,customer,allocationDigest}=await billWithOpenCredit()
    const {receipts,allocations}=await submitTwoReceipts(saleId,customer,receivable,bank,cashier)
    const before=await glSnapshot()
    // Hold the accounting transaction after its sales writes, before its
    // COMMIT is sent, so the receipts are written but not visible.
    let release!:()=>void
    const held=new Promise<void>(resolve=>{release=resolve})
    let reconcilePid=0
    mockSalesUpdates=0
    mockCommitGate=async pid=>{reconcilePid=pid;await held}
    const accounting=runReconcile(allocations)
    // Every armed hook, the held commit and the actor switch are restored in
    // the single finally below, on the rejection and failure paths too.
    let protectPid=0
    let parked=false
    let contender!:Promise<{status:number;body?:unknown;code?:string}>
    let monitorFailed=false
    let monitorError:unknown
    const ownerMock=authWithCompany as jest.Mock
    const previousImplementation=ownerMock.getMockImplementation()
    try{
      const gateDeadline=Date.now()+15000
      while(!reconcilePid&&Date.now()<gateDeadline)await sleep(10)
      if(!reconcilePid){
        const outcome=await Promise.race([accounting,sleep(2000).then(()=>'still open')])
        throw new Error(`accounting did not reach the commit gate: outcome=${JSON.stringify(outcome)}, `+
          `authCalls=${(authWithCompany as jest.Mock).mock.calls.length}`)
      }
      // The contender starts only once the receipts sit uncommitted at the
      // commit gate, and its actual transaction backend is identified by the
      // order lock probe, the way every peer captures it: the query carries
      // the real transaction of the writer, and matches the protection and
      // collection FOR UPDATE as well as the void FOR UPDATE / FOR NO KEY
      // UPDATE of the parent row. The probe fires only when armed.
      mockOrderLockProbe=async pid=>{protectPid=pid}
      mockAfterOrderLock=undefined
      const attemptKey=randomUUID()
      if(kind!=='protect'){
        // The direct collection and the split sale void run as the colleague
        // of the same tenant, so each route resolves the colleague's own open
        // shift of the branch (A1-2) instead of the synthetic owner's: with
        // the same cashier the shift gate would serialize the write before
        // the invoice conflict. The original mock implementation is restored
        // in the finally below.
        ownerMock.mockImplementation(async()=>({user:{id:fixture.colleague,tenantId:fixture.a.tenantId,
          tenantSlug:'kitchen-a',role:'owner',mode:'company',isOwner:true,businessType:'restaurant'}}))
        if(kind==='cash'){
          contender=collect(request({method:'cash',amount:'2.250',expectedOutstanding:'2.250'}),
            {params:Promise.resolve({id:saleId})})
            .then(async response=>({status:response.status,body:await response.json()}))
            .catch((error:{code?:string;cause?:{code?:string};message?:string})=>({status:0,code:error.code??error.cause?.code??error.message}))
        }else{
          contender=voidSale(new NextRequest('http://localhost/api/sales/'+saleId,
            {method:'PUT',headers:{'Content-Type':'application/json','Idempotency-Key':randomUUID()},
              body:JSON.stringify({voidReason:'Synthetic cancelled order'})}),
            {params:Promise.resolve({id:saleId})})
            .then(async response=>({status:response.status,body:await response.json()}))
            .catch((error:{code?:string;cause?:{code?:string};message?:string})=>({status:0,code:error.code??error.cause?.code??error.message}))
        }
      }else{
        contender=allocate(request({action:'protect_payment',operation:'later_collection',attemptKey,saleId,
          currency:'KWD',allocationDigest,expectedOutstanding:'2.250',total:'2.250',posOpeningEntryId:openings[0].id,
          payments:[{method:'card',terminalId:'T7-LAST',businessDate:'2026-12-16',amount:'2.250'}]}),
          {params:Promise.resolve({id:orderId})})
          .then(async response=>({status:response.status,body:await response.json()}))
          .catch((error:{code?:string;cause?:{code?:string};message?:string})=>({status:0,code:error.code??error.cause?.code??error.message}))
      }
      // The contender must really park behind the uncommitted batch: its
      // backend waits on a lock the accounting transaction holds. The lock
      // poll waits for the contender's pid to exist first, then sleeps
      // briefly between probes of the real blocking relation, inside the
      // bounded window, and never assumes the text of the blocked query.
      const pidDeadline=Date.now()+15000
      while(protectPid===0&&Date.now()<pidDeadline)await sleep(10)
      const parkDeadline=Date.now()+10000
      while(!parked&&protectPid>0&&Date.now()<parkDeadline){
        parked=(await mockPool.query('select exists(select 1 from pg_stat_activity where pid=$1 and wait_event_type=$2 and $3=any(pg_blocking_pids(pid))) parked',
          [protectPid,'Lock',reconcilePid])).rows[0].parked
        if(!parked)await sleep(10)
      }
    }catch(error){
      // A failed monitor query (or any other throw) must never strand the two
      // started writers, and must never swallow the original error.
      monitorFailed=true
      monitorError=error
    }finally{
      release()
      mockCommitGate=undefined
      mockSalesUpdates=0
      mockOrderLockProbe=undefined
      mockAfterOrderLock=undefined
      if(previousImplementation)ownerMock.mockImplementation(previousImplementation)
    }
    if(monitorFailed){
      // Drain both writers only after the commit is released: neither can
      // settle while the gate still holds it.
      await Promise.allSettled([contender,accounting])
      throw monitorError
    }
    const [contenderOutcome,bookkeeping]=await Promise.all([contender,accounting])
    expect(reconcilePid).toBeGreaterThan(0)
    expect(protectPid).toBeGreaterThan(0)
    expect(parked).toBe(true)
    // No backend of either writer may ever see a deadlock again.
    expect([contenderOutcome,bookkeeping].map(outcome=>'code' in outcome?outcome.code:'')).not.toContain('40P01')
    expect(bookkeeping).toMatchObject({status:200,body:{success:true,reconciled:2}})
    // The serialized contender reads the committed batch: the balance it
    // protected (or the outstanding it expected) is gone, so it loses with
    // 409 instead of paying twice or voiding a paid invoice.
    expect(contenderOutcome).toMatchObject(kind==='cash'?{status:409,body:{error:'STALE_INVOICE'}}:
      kind==='void'?{status:409,body:{error:'SPLIT_VOID'}}:{status:409,body:{error:'SPLIT_CHANGED'}})
    // The losing protection rolled back whole: no part of the bill may keep a
    // stale pending attempt key of it.
    expect((await mockPool.query(`select pending_attempt_key from restaurant_bill_parts
      where tenant_id=$1 and order_id=$2 and pending_attempt_key is not null`,[fixture.a.tenantId,orderId])).rowCount).toBe(0)
    expect((await mockPool.query('select allocated_amount from payment_entry_references where reference_id=$1 order by allocated_amount',
      [saleId])).rows).toEqual([{allocated_amount:'1.000'},{allocated_amount:'1.250'}])
    expect((await mockPool.query('select paid_amount,status,total from sales where id=$1',[saleId])).rows)
      .toEqual([{paid_amount:'2.500',status:'completed',total:'2.500'}])
    expect((await mockPool.query(`select total_allocated_amount,unallocated_amount from payment_entries
      where id=any($1::uuid[]) order by total_allocated_amount`,[receipts.map(r=>r.id)])).rows)
      .toEqual([{total_allocated_amount:'1.000',unallocated_amount:'0.000'},
        {total_allocated_amount:'1.250',unallocated_amount:'0.000'}])
    // The protection lost before writing any money: only the initial cash
    // tender exists, one voucher per receipt, and the wallet of the customer
    // is untouched.
    expect((await mockPool.query('select amount,method from payments where sale_id=$1',[saleId])).rows)
      .toEqual([{amount:'0.250',method:'cash'}])
    expect((await mockPool.query(`select amount from payment_ledger where voucher_type='payment_entry'
      and voucher_id=any($1::uuid[]) order by amount`,[receipts.map(r=>r.id)])).rows)
      .toEqual([{amount:'-1.250'},{amount:'-1.000'}])
    expect((await mockPool.query('select balance from customers where tenant_id=$1 and id=$2',
      [fixture.a.tenantId,customer])).rows).toEqual([{balance:'0.000'}])
    // The reconciliation posts no journal of its own and leaves every posted
    // entry in place and balanced.
    const after=await glSnapshot()
    expect(after).toEqual(before)
    expect(before.imbalance).toBe('0.000')
    expect(before.entries).not.toBe('0')
  },60000)

  it('replays the same receipt batch without applying or posting anything twice',async()=>{
    const {receivable,bank,cashier}=await ensureLedgerFixture()
    const {saleId,customer}=await billWithOpenCredit()
    const {receipts,allocations}=await submitTwoReceipts(saleId,customer,receivable,bank,cashier)
    const evidence=()=>Promise.all([
      mockPool.query('select allocated_amount from payment_entry_references where reference_id=$1 order by allocated_amount',[saleId]),
      mockPool.query('select paid_amount,status from sales where id=$1',[saleId]),
      mockPool.query('select total_allocated_amount,unallocated_amount from payment_entries where id=any($1::uuid[]) order by total_allocated_amount',[receipts.map(r=>r.id)]),
      mockPool.query(`select amount from payment_ledger where voucher_type='payment_entry'
        and voucher_id=any($1::uuid[]) order by amount`,[receipts.map(r=>r.id)]),
      mockPool.query('select amount,method from payments where sale_id=$1',[saleId]),
      mockPool.query('select balance from customers where tenant_id=$1 and id=$2',[fixture.a.tenantId,customer]),
    ])
    expect(await runReconcile(allocations)).toMatchObject({status:200,body:{success:true,reconciled:2}})
    const [refs,sale,entries,vouchers,tenders,wallet]=await evidence()
    expect(refs.rows).toEqual([{allocated_amount:'1.000'},{allocated_amount:'1.250'}])
    expect(sale.rows).toEqual([{paid_amount:'2.500',status:'completed'}])
    expect(entries.rows).toEqual([{total_allocated_amount:'1.000',unallocated_amount:'0.000'},
      {total_allocated_amount:'1.250',unallocated_amount:'0.000'}])
    expect(vouchers.rows).toEqual([{amount:'-1.250'},{amount:'-1.000'}])
    expect(tenders.rows).toEqual([{amount:'0.250',method:'cash'}])
    expect(wallet.rows).toEqual([{balance:'0.000'}])
    const before=await glSnapshot()
    expect(before.imbalance).toBe('0.000')
    expect(before.entries).not.toBe('0')
    // The replay of the same request finds nothing unallocated left and
    // writes nothing at all.
    expect(await runReconcile(allocations)).toMatchObject({status:200,body:{success:true,reconciled:0}})
    const [replayRefs,replaySale,replayEntries,replayVouchers,replayTenders,replayWallet]=await evidence()
    expect(replayRefs.rows).toEqual(refs.rows)
    expect(replaySale.rows).toEqual(sale.rows)
    expect(replayEntries.rows).toEqual(entries.rows)
    expect(replayVouchers.rows).toEqual(vouchers.rows)
    expect(replayTenders.rows).toEqual(tenders.rows)
    expect(replayWallet.rows).toEqual(wallet.rows)
    expect(await glSnapshot()).toEqual(before)
  },60000)

  // Sol R5 P1 / Neon Nit 3: the race runs on a DELIVERY split bill, the only
  // split sale PUT /api/sales/[id] actually voids (a linked dine-in part is
  // refused with SPLIT_VOID). Both orders are proven separately, each with
  // the exact pg_blocking_pids edge instead of a database-wide waiter count,
  // and each finally drains both contenders before any cleanup.

  it('Order A: the provider payment holds the sale, the delivery void waits behind it, and both settle without a deadlock',async()=>{
    const {saleId,orderId}=await billWithOpenCredit(true)
    const {cashier}=await ensureLedgerFixture()
    const orderRef=randomUUID()
    const row={id:randomUUID(),tenantId:fixture.a.tenantId,createdBy:cashier,saleId,
      orderRef,provider:'tap' as const,providerRef:null,amount:'2.250',currency:'KWD',status:'pending'}
    await mockPool.query(`insert into gateway_transactions(id,tenant_id,sale_id,created_by,order_ref,owner_scope,provider,connection_id,amount,period_months)
      values($1,$2,$3,$4,$5,'tenant','tap','split-fixture',2.250,null)`,[row.id,row.tenantId,row.saleId,row.createdBy,orderRef])
    const provider=()=>applyTenantSalePayment(row,null,{status:'paid',amountMinor:BigInt(2250),amount:row.amount,
      currency:'KWD',baseCurrency:'KWD',orderRef,providerRef:'PG-'+orderRef,paidAt:new Date()})
      .catch((error:{code?:string;cause?:{code?:string};message?:string})=>({kind:'error',
        code:error.code??error.cause?.code??error.message}))
    const ownerMock=authWithCompany as jest.Mock
    const previous=ownerMock.getMockImplementation()
    const voidIt=()=>voidSale(new NextRequest('http://localhost/api/sales/'+saleId,
      {method:'PUT',headers:{'Content-Type':'application/json','Idempotency-Key':randomUUID()},
        body:JSON.stringify({voidReason:'Order A void'})}),
      {params:Promise.resolve({id:saleId})})
      .then(async response=>({status:response.status,body:await response.json()}))
      .catch((error:{code?:string;cause?:{code?:string};message?:string})=>({status:0,
        code:error.code??error.cause?.code??error.message}))
    // The provider starts FIRST and parks holding the sale at its gated
    // COMMIT; only then does the void start and queue behind it.
    let providerPid=0
    let releaseGate!:()=>void
    const heldGate=new Promise<void>(resolve=>{releaseGate=resolve})
    let providerP:Promise<unknown>|undefined
    let voidP:Promise<unknown>|undefined
    mockCommitGate=async pid=>{providerPid=pid;mockCommitGate=undefined;await heldGate}
    try{
      providerP=provider()
      const pidDeadline=Date.now()+15000
      while(providerPid===0&&Date.now()<pidDeadline)await sleep(10)
      expect(providerPid).toBeGreaterThan(0)
      voidP=voidIt()
      // Exact edge: the only lock waiter of the database is the void backend,
      // and pg_blocking_pids names the provider as its blocker.
      const blockDeadline=Date.now()+10000
      let voidPid=0
      while(voidPid===0&&Date.now()<blockDeadline){
        const waiter=(await mockPool.query(`select pid from pg_stat_activity
          where datname=current_database() and wait_event_type='Lock'
          and $1=any(pg_blocking_pids(pid)) limit 1`,[providerPid])).rows[0]
        if(waiter)voidPid=waiter.pid
        else await sleep(10)
      }
      expect(voidPid).toBeGreaterThan(0)
      const glBefore=await glSnapshot()
      releaseGate()
      const payment=await providerP as {kind:string;code?:string}
      const voidResult=await voidP as {status:number;body:unknown;code?:string}
      // Zero 40P01 and the exact provider verdict with its money.
      if(payment.kind==='error')
        expect(payment.code).not.toBe('40P01')
      expect(payment).toMatchObject({kind:'applied'})
      expect(voidResult.status).toBe(200)
      // The paid delivery part was voided through its replacement: the void
      // preserves the historic paid_amount for audit while voiding every
      // tender, and the replacement part keeps the bill settleable.
      const sale=(await mockPool.query('select paid_amount::text as paid,status,voided_at from sales where id=$1',[saleId])).rows[0]
      expect(sale.status).toBe('void')
      expect(sale.voided_at).not.toBeNull()
      expect(sale.paid).toBe('2.500')
      expect((await mockPool.query('select count(*)::int n from payments where sale_id=$1 and voided_at is null',[saleId])).rows)
        .toEqual([{n:0}])
      // Every tender is reversed and still auditable: the 0.250 cash of the
      // header and the 2.250 online payment, both voided.
      expect((await mockPool.query('select amount::text as amount,method,voided_at is not null as voided from payments where sale_id=$1 order by amount',[saleId])).rows)
        .toEqual([{amount:'0.250',method:'cash',voided:true},{amount:'2.250',method:'online',voided:true}])
      // The applied online payment is bound to the gateway row that carried
      // it, and BOTH tender vouchers are proven by identity: positive
      // postings, each with its exact swapped reversal, netting to 0.000 KWD.
      const gatewayRow=(await mockPool.query('select status,payment_id from gateway_transactions where id=$1',[row.id])).rows[0]
      expect(gatewayRow.status).toBe('success')
      const tenders=(await mockPool.query('select id,amount::text as amount,method from payments where sale_id=$1 order by amount',[saleId])).rows
      expect(tenders).toEqual([
        {id:expect.any(String),amount:'0.250',method:'cash'},
        {id:expect.any(String),amount:'2.250',method:'online'},
      ])
      // The applied online payment is bound to the gateway row that carried it.
      const [onlineTender]=tenders.filter(tender=>tender.method==='online')
      expect(gatewayRow.payment_id).toBe(onlineTender.id)
      for(const tender of tenders){
        const voucherRows=(await mockPool.query<TenderVoucherRow>(`select account_id as "accountId",debit::text as debit,credit::text as credit,remarks,
          voucher_number as "voucherNumber" from gl_entries
          where tenant_id=$1 and voucher_type='payment' and voucher_id=$2 order by created_at,id`,
          [fixture.a.tenantId,tender.id])).rows
        const isReversal=(row:{remarks:unknown;voucherNumber:unknown}) =>
          String(row.remarks).startsWith('Reversal:') || String(row.voucherNumber).startsWith('REV-')
        const originals=voucherRows.filter(row=>!isReversal(row))
        const reversals=voucherRows.filter(row=>isReversal(row))
        const pair=tender.amount==='0.250'?[['0.000','0.250'],['0.250','0.000']]:[['0.000','2.250'],['2.250','0.000']]
        // Positive postings exist — the proof is not an empty set.
        expect(originals.map(row=>[row.debit,row.credit]).sort()).toEqual(pair)
        // Specific reversal identities: the void wrote the exact swapped row
        // of every posting, so the voucher nets to 0.000 KWD.
        expect(reversals.map(row=>[row.debit,row.credit]).sort()).toEqual(pair)
        expectTenderReversalByAccount(originals,reversals)
        expect(await mockPool.query(`select coalesce(sum(debit-credit),0)::numeric(16,3)::text as net
          from gl_entries where voucher_type='payment' and voucher_id=$1`,[tender.id]).then(r=>r.rows[0].net)).toBe('0.000')
      }
      const parts=(await mockPool.query('select count(*)::int n from restaurant_bill_parts where order_id=$1',[orderId])).rows[0].n
      expect(parts).toBeGreaterThan(2)
      // The postings of the settle and of the void grew the balanced journal.
      const glAfter=await glSnapshot()
      expect(Number(glAfter.entries)).toBeGreaterThan(Number(glBefore.entries))
      expect(glAfter).toMatchObject({imbalance:'0.000'})
    }finally{
      // Release the gate FIRST: a failed detection must not drain two writers
      // through a commit that is still held.
      releaseGate()
      mockCommitGate=undefined
      await Promise.allSettled([providerP,voidP])
      if(previous)ownerMock.mockImplementation(previous)
    }
  },60000)

  it('Order B: the delivery void holds the sale, the provider waits behind it, and parks the payment in review',async()=>{
    const {saleId}=await billWithOpenCredit(true)
    const {cashier}=await ensureLedgerFixture()
    const orderRef=randomUUID()
    const row={id:randomUUID(),tenantId:fixture.a.tenantId,createdBy:cashier,saleId,
      orderRef,provider:'tap' as const,providerRef:null,amount:'2.250',currency:'KWD',status:'pending'}
    await mockPool.query(`insert into gateway_transactions(id,tenant_id,sale_id,created_by,order_ref,owner_scope,provider,connection_id,amount,period_months)
      values($1,$2,$3,$4,$5,'tenant','tap','split-fixture',2.250,null)`,[row.id,row.tenantId,row.saleId,row.createdBy,orderRef])
    const provider=()=>applyTenantSalePayment(row,null,{status:'paid',amountMinor:BigInt(2250),amount:row.amount,
      currency:'KWD',baseCurrency:'KWD',orderRef,providerRef:'PG-'+orderRef,paidAt:new Date()})
      .catch((error:{code?:string;cause?:{code?:string};message?:string})=>({kind:'error',
        code:error.code??error.cause?.code??error.message}))
    const ownerMock=authWithCompany as jest.Mock
    const previous=ownerMock.getMockImplementation()
    const voidIt=()=>voidSale(new NextRequest('http://localhost/api/sales/'+saleId,
      {method:'PUT',headers:{'Content-Type':'application/json','Idempotency-Key':randomUUID()},
        body:JSON.stringify({voidReason:'Order B void'})}),
      {params:Promise.resolve({id:saleId})})
      .then(async response=>({status:response.status,body:await response.json()}))
      .catch((error:{code?:string;cause?:{code?:string};message?:string})=>({status:0,
        code:error.code??error.cause?.code??error.message}))
    // The void starts FIRST and parks holding the sale row at its gated
    // sales FOR UPDATE; only then does the provider start and queue behind
    // the committed void.
    let voidPid=0
    let releaseVoidGate!:()=>void
    const heldVoidGate=new Promise<void>(resolve=>{releaseVoidGate=resolve})
    let voidP:Promise<unknown>|undefined
    let providerP:Promise<unknown>|undefined
    mockSalesLockGate=async pid=>{voidPid=pid;mockSalesLockGate=undefined;await heldVoidGate}
    try{
      voidP=voidIt()
      const pidDeadline=Date.now()+15000
      while(voidPid===0&&Date.now()<pidDeadline)await sleep(10)
      expect(voidPid).toBeGreaterThan(0)
      providerP=provider()
      // Exact edge: the only lock waiter is the provider backend, and
      // pg_blocking_pids names the void as its blocker.
      const blockDeadline=Date.now()+10000
      let providerWaiter=0
      while(providerWaiter===0&&Date.now()<blockDeadline){
        const waiter=(await mockPool.query(`select pid from pg_stat_activity
          where datname=current_database() and wait_event_type='Lock'
          and $1=any(pg_blocking_pids(pid)) limit 1`,[voidPid])).rows[0]
        if(waiter)providerWaiter=waiter.pid
        else await sleep(10)
      }
      expect(providerWaiter).toBeGreaterThan(0)
      releaseVoidGate()
      const payment=await providerP as {kind:string;code?:string}
      const voidResult=await voidP as {status:number;body:unknown;code?:string}
      // Zero 40P01: the void wins, and the provider refuses to move money
      // onto a voided invoice — the row is parked in review instead. The
      // historic paid_amount of the voided invoice is preserved for audit.
      if(payment.kind==='error')
        expect(payment.code).not.toBe('40P01')
      expect(voidResult.status).toBe(200)
      expect(payment).toMatchObject({kind:'needs_review'})
      const sale=(await mockPool.query('select paid_amount::text as paid,status,voided_at from sales where id=$1',[saleId])).rows[0]
      expect(sale.status).toBe('void')
      expect(sale.voided_at).not.toBeNull()
      expect(sale.paid).toBe('0.250')
      expect((await mockPool.query('select count(*)::int n from payments where sale_id=$1 and voided_at is null',[saleId])).rows)
        .toEqual([{n:0}])
      // The parked provider stored only its review row: needs_review with no
      // payment bound to it, and NO posting of its own in the journal — no
      // 2.250 side ever exists. The only tender of the invoice, the 0.250
      // cash of the header, was reversed by the winning void with the exact
      // swapped identity.
      const gateway=(await mockPool.query('select status,review_required,payment_id from gateway_transactions where id=$1',[row.id])).rows[0]
      expect(gateway.status).toBe('needs_review')
      expect(gateway.review_required).toBe(true)
      expect(gateway.payment_id).toBeNull()
      // No provider posting anywhere in the journal: no 2.250 side exists at
      // all for this tenant's payment vouchers.
      expect((await mockPool.query(`select count(*)::int n from gl_entries
        where tenant_id=$1 and voucher_type='payment' and voucher_id in (select id from payments where sale_id=$2)
        and (debit='2.250' or credit='2.250')`,
        [fixture.a.tenantId,saleId])).rows[0].n).toBe(0)
      const [cashTender]=await mockPool.query('select id,amount::text as amount from payments where sale_id=$1 and method=$2',[saleId,'cash']).then(r=>r.rows)
      expect(cashTender.amount).toBe('0.250')
      const voucherRows=(await mockPool.query<TenderVoucherRow>(`select account_id as "accountId",debit::text as debit,credit::text as credit,remarks,
        voucher_number as "voucherNumber" from gl_entries
        where tenant_id=$1 and voucher_type='payment' and voucher_id=$2 order by created_at,id`,
        [fixture.a.tenantId,cashTender.id])).rows
      const isReversal=(row:{remarks:unknown;voucherNumber:unknown}) =>
        String(row.remarks).startsWith('Reversal:') || String(row.voucherNumber).startsWith('REV-')
      const originals=voucherRows.filter(row=>!isReversal(row))
      const reversals=voucherRows.filter(row=>isReversal(row))
      expect(originals.map(row=>[row.debit,row.credit]).sort()).toEqual([['0.000','0.250'],['0.250','0.000']])
      expect(reversals.map(row=>[row.debit,row.credit]).sort()).toEqual([['0.000','0.250'],['0.250','0.000']])
      expectTenderReversalByAccount(originals,reversals)
      expect(await mockPool.query(`select coalesce(sum(debit-credit),0)::numeric(16,3)::text as net
        from gl_entries where voucher_type='payment' and voucher_id=$1`,[cashTender.id]).then(r=>r.rows[0].net)).toBe('0.000')
      expect(await glSnapshot()).toMatchObject({imbalance:'0.000'})
    }finally{
      // Release the gate FIRST: a failed detection must not drain two writers
      // behind a sale lock that is still held.
      releaseVoidGate()
      mockSalesLockGate=undefined
      await Promise.allSettled([providerP,voidP])
      if(previous)ownerMock.mockImplementation(previous)
    }
  },60000)

  it.each(['bank first','void first'] as const)('EX1 delivery split cash/bank reversal: %s',async winner=>{
    const auth=jest.mocked(authWithCompany)
    const original=auth.getMockImplementation()!
    auth.mockImplementation(async(...args)=>{
      const session=await original(...args)
      return session?{...session,user:{...session.user,id:fixture.colleague}}:session
    })
    try{
      await exerciseDeliveryTenderRace(winner)
    }finally{
      auth.mockImplementation(original)
    }
  },60000)

  async function exerciseDeliveryTenderRace(winner:'bank first'|'void first'){
    const {a:{tenantId},a1:{branchId,warehouseId}}=fixture
    const {receivable,bank}=await ensureLedgerFixture()
    const {rows:[accounts]}=await mockPool.query<{cash:string}>(`select default_cash_account_id as cash
      from accounting_settings where tenant_id=$1`,[tenantId])
    const orderId=randomUUID(),customer=randomUUID(),lineId=randomUUID(),itemId=randomUUID()
    await mockPool.query(`insert into items(id,tenant_id,name,sku,selling_price,cost_price,track_stock)
      values($1,$2,'EX1 Hummus',$1::uuid::text,1.250,0.300,true)`,[itemId,tenantId])
    await mockPool.query(`insert into warehouse_stock(tenant_id,warehouse_id,item_id,current_stock)
      values($1,$2,$3,10)`,[tenantId,warehouseId,itemId])
    await mockPool.query(`insert into customers(id,tenant_id,name) values($1,$2,'EX1 Customer')`,[customer,tenantId])
    await mockPool.query(`insert into restaurant_orders(id,tenant_id,branch_id,customer_id,order_no,status,order_type,subtotal,total,updated_at)
      values($1,$2,$3,$4,$1::uuid::text,'open','delivery',5.000,5.000,date_trunc('milliseconds',now()))`,
      [orderId,tenantId,branchId,customer])
    await mockPool.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
      values($1,$2,$3,$4,'EX1 Hummus',4,1.250)`,[lineId,tenantId,orderId,itemId])

    const outcome=async(response:Response)=>({status:response.status,body:await response.json()})
    const params=Promise.resolve({id:orderId})
    const draft={mode:'equal',partCount:2,expectedUpdatedAt:await orderVersion(orderId)}
    const preview=await outcome(await allocate(request({...draft,action:'preview'}),{params}))
    expect(preview).toMatchObject({status:200})
    const confirmed=await outcome(await allocate(request({...draft,action:'confirm',previewDigest:preview.body.previewDigest}),{params}))
    expect(confirmed).toMatchObject({status:200})
    const {updatedAt,split:{parts,allocationDigest}}=confirmed.body as {
      updatedAt:string;split:{parts:{id:string;total:string}[];allocationDigest:string}
    }
    expect(parts.map(part=>part.total)).toEqual(['2.500','2.500'])
    const partId=parts[0].id
    const invoice=await outcome(await createSale(request({customerId:customer,restaurantOrderId:orderId,orderType:'delivery',
      expectedUpdatedAt:updatedAt,warehouseId,restaurantBillPartId:partId,allocationDigest,
      paymentMethod:'credit',subtotal:'2.500',total:'2.500',amountPaid:'0.000',
      cartItems:[{restaurantOrderItemId:lineId,itemId,name:'EX1 Hummus',
        quantityShare:{numerator:'2',denominator:'1'},unitPrice:'1.250',total:'2.500'}]})))
    expect(invoice).toMatchObject({status:200,body:{id:expect.any(String)}})
    const saleId:string=invoice.body.id
    const saleParams={params:Promise.resolve({id:saleId})}
    const readSale=async()=> (await mockPool.query(`select id,tenant_id,branch_id,invoice_no,restaurant_order_id,
      restaurant_order_type,restaurant_bill_part_id,total,paid_amount,status,voided_at is not null as voided
      from sales where restaurant_order_id=$1 order by id`,[orderId])).rows
    const saleIdentity={id:saleId,tenant_id:tenantId,branch_id:branchId,restaurant_order_id:orderId,
      restaurant_order_type:'delivery',restaurant_bill_part_id:partId,total:'2.500'}
    expect(await readSale()).toEqual([expect.objectContaining({...saleIdentity,paid_amount:'0.000',status:'pending',voided:false})])
    const stock=async()=> (await mockPool.query(`select current_stock from warehouse_stock
      where tenant_id=$1 and warehouse_id=$2 and item_id=$3`,[tenantId,warehouseId,itemId])).rows
    const restores=async()=> (await mockPool.query(`select id,tenant_id,branch_id,warehouse_id,item_id,type,quantity
      from stock_movements where reference_type='sale_void' and reference_id=$1 order by id`,[saleId])).rows
    expect(await stock()).toEqual([{current_stock:'8.000'}])
    expect(await restores()).toEqual([])

    const payment=(method:'cash'|'bank_transfer',expectedOutstanding:string)=>
      collect(request({method,amount:'1.250',expectedOutstanding}),saleParams).then(outcome)
    expect(await payment('cash','2.500')).toMatchObject({status:200,body:{status:'partial',balanceDue:1.25}})
    const tenderRows=async()=> (await mockPool.query<{id:string;method:string;voided:boolean}>(`select id,tenant_id,
      branch_id,sale_id,method,amount,applied_amount,voided_at is not null as voided
      from payments where sale_id=$1 order by method::text`,[saleId])).rows
    const cashBefore=await tenderRows()
    const identity={tenant_id:tenantId,branch_id:branchId,sale_id:saleId,amount:'1.250',applied_amount:'1.250'}
    expect(cashBefore).toEqual([{...identity,id:expect.any(String),method:'cash',voided:false}])
    const [{invoice_no:invoiceNo}]=await readSale()
    const vouchers=async()=> (await mockPool.query<TenderVoucherRow & {id:string;voucher_id:string;voucherNumber:string;remarks:string}>(`select g.id,
      g.tenant_id,g.voucher_id,g.voucher_type,g.voucher_number as "voucherNumber",g.account_id as "accountId",
      g.debit,g.credit,g.remarks,g.party_id,g.fiscal_year_id,c.currency,c.tenant_id as account_tenant
      from gl_entries g join chart_of_accounts c on c.id=g.account_id where g.voucher_type='payment'
      and (g.voucher_id=$1 or g.voucher_id in (select id from payments where sale_id=$1)) order by g.id`,[saleId])).rows
    const originalCash=await vouchers()
    const booked={tenant_id:tenantId,account_tenant:tenantId,voucher_type:'payment',currency:'KWD'}
    const expectedOriginal=(tenderId:string,accountId:string)=>[
      expect.objectContaining({...booked,id:expect.any(String),voucher_id:tenderId,voucherNumber:invoiceNo,
        accountId,debit:'1.250',credit:'0.000',party_id:null}),
      expect.objectContaining({...booked,id:expect.any(String),voucher_id:tenderId,voucherNumber:invoiceNo,
        accountId:receivable,debit:'0.000',credit:'1.250',party_id:customer}),
    ]
    expect(originalCash).toHaveLength(2)
    expect(originalCash).toEqual(expect.arrayContaining(expectedOriginal(cashBefore[0].id,accounts.cash)))

    const voidIt=()=>voidSale(new NextRequest('http://localhost/api/sales/'+saleId,{method:'PUT',
      headers:{'Content-Type':'application/json','Idempotency-Key':randomUUID()},
      body:JSON.stringify({voidReason:'EX1 delivery reversal'})}),saleParams).then(outcome)
    const gate=()=>{
      let release!:()=>void,locked!:(pid:number)=>void
      const entered=new Promise<number>(resolve=>{locked=resolve})
      const held=new Promise<void>(resolve=>{release=resolve})
      return {entered,release,hold:async(pid:number)=>{locked(pid);await held}}
    }
    const commitGate=gate(),voidGate=gate()
    const proof=(record:object)=>{
      if(process.env.W03_SCHEDULES)appendFileSync(process.env.W03_SCHEDULES,JSON.stringify({winner,saleId,orderId,partId,tenantId,branchId,...record})+'\n')
    }
    type Wait={pid:number;blockers:number[];lock:string;blocker_xid:string;blocker_xact:string;waiter_xact:string;query:string}
    let edge:Wait|undefined,bankP:ReturnType<typeof payment>|undefined,voidP:ReturnType<typeof voidIt>|undefined
    const early=(result:unknown)=>{throw new Error('EX1 writer finished before its lock barrier: '+JSON.stringify(result))}
    const observe=(pid:number)=>mockPool.query<Wait>(`select w.pid,pg_blocking_pids(w.pid) as blockers,w.wait_event as lock,
        b.backend_xid::text as blocker_xid,b.xact_start::text as blocker_xact,w.xact_start::text as waiter_xact,w.query
      from pg_stat_activity w cross join pg_stat_activity b where b.pid=$1 and w.datname=current_database()
        and w.wait_event_type='Lock' and b.pid=any(pg_blocking_pids(w.pid))`,[pid])
    let paidTenders=cashBefore, originals=originalCash
    try{
      let holderPid:number
      if(winner==='bank first'){
        mockCommitGate=commitGate.hold
        bankP=payment('bank_transfer','1.250')
        holderPid=await Promise.race([commitGate.entered,bankP.then(early)])
        mockSalesLockGate=voidGate.hold
        voidP=voidIt()
      }else{
        mockSalesLockGate=voidGate.hold
        voidP=voidIt()
        holderPid=await Promise.race([voidGate.entered,voidP.then(early)])
        bankP=payment('bank_transfer','1.250')
      }
      const deadline=Date.now()+10000
      while(!edge&&Date.now()<deadline){
        const {rows}=await observe(holderPid)
        expect(rows.length).toBeLessThanOrEqual(1)
        edge=rows[0]
        if(!edge)await sleep(10)
      }
      proof({phase:'contention',holderPid,edge})
      expect(edge).toMatchObject({pid:expect.any(Number),blockers:[holderPid],lock:'advisory',
        blocker_xid:expect.stringMatching(/^\d+$/),blocker_xact:expect.any(String),waiter_xact:expect.any(String),
        query:expect.stringContaining('pos_open_table_bills')})
      expect(edge?.pid).not.toBe(holderPid)
      if(winner==='bank first'){
        commitGate.release()
        const voidPid=await Promise.race([voidGate.entered,voidP.then(early)])
        expect(voidPid).toBe(edge?.pid)
        const bankResult=await bankP
        proof({phase:'completed',bankResult,sale:await readSale(),tenders:await tenderRows()})
        expect(bankResult).toMatchObject({status:200,body:{status:'completed',balanceDue:0}})
        expect(await readSale()).toEqual([expect.objectContaining({...saleIdentity,paid_amount:'2.500',status:'completed',voided:false})])
        paidTenders=await tenderRows()
        expect(paidTenders).toEqual([{...identity,id:expect.any(String),method:'bank_transfer',voided:false},...cashBefore])
        expect(new Set(paidTenders.map(tender=>tender.id)).size).toBe(2)
        originals=await vouchers()
        expect(originals).toHaveLength(4)
        expect(originals).toEqual(expect.arrayContaining([...originalCash,...expectedOriginal(paidTenders[0].id,bank)]))
      }
      voidGate.release()
      const [voidResult,bankResult]=await Promise.all([voidP,bankP])
      proof({phase:'settled',voidStatus:voidResult.status,bankStatus:bankResult.status,
        ...(winner==='void first'?{bankBody:bankResult.body}:{})})
      expect(voidResult).toMatchObject({status:200})
      if(winner==='void first')expect(bankResult).toMatchObject({status:400,body:{error:'Cannot add payment to a voided sale'}})
      expect((await mockPool.query(`select pid from pg_stat_activity
        where pid=any($1::int[]) and pid<>pg_backend_pid() and xact_start is not null`,[[holderPid,edge?.pid]])).rows).toEqual([])
    }finally{
      commitGate.release()
      voidGate.release()
      mockCommitGate=undefined
      mockSalesLockGate=undefined
      mockSalesUpdates=0
      await Promise.allSettled([bankP,voidP])
    }

    const partsAfter=async()=> (await mockPool.query(`select p.id,p.tenant_id,p.branch_id,p.total,p.part_no,
      l.restaurant_order_item_id,l.posting_quantity,l.total as line_total
      from restaurant_bill_parts p join restaurant_bill_part_lines l on l.part_id=p.id where p.order_id=$1 order by p.part_no`,[orderId])).rows
    const snapshot=async()=>({sale:await readSale(),tenders:await tenderRows(),vouchers:await vouchers(),
      stock:await stock(),restores:await restores(),parts:await partsAfter()})
    const after=await snapshot()
    proof({phase:'reversed',accounts:{cash:accounts.cash,bank,receivable},originals,after})
    expect(after.sale).toEqual([expect.objectContaining({...saleIdentity,paid_amount:winner==='bank first'?'2.500':'1.250',status:'void',voided:true})])
    expect(after.tenders).toEqual(paidTenders.map(tender=>({...tender,voided:true})))
    expect(after.vouchers).toHaveLength(originals.length*2)
    expect(after.vouchers).toEqual(expect.arrayContaining(originals))
    const originalIds=new Set(originals.map(entry=>entry.id))
    const reversals=after.vouchers.filter(entry=>!originalIds.has(entry.id))
    for(const entry of originals){
      expect(reversals.filter(row=>row.voucher_id===entry.voucher_id && row.accountId===entry.accountId))
        .toEqual([{...entry,id:expect.any(String),debit:entry.credit,credit:entry.debit,
          voucherNumber:'REV-'+entry.voucherNumber,remarks:'Reversal: '+entry.remarks}])
    }
    expectTenderReversalByAccount(originals,reversals)
    expect(after.parts).toEqual([partId,parts[1].id,replacementPartId(tenantId,saleId)].map((id,i)=>({
      id,tenant_id:tenantId,branch_id:branchId,total:'2.500',part_no:i+1,
      restaurant_order_item_id:lineId,posting_quantity:'2.000',line_total:'2.500',
    })))
    expect(after.stock).toEqual([{current_stock:'10.000'}])
    expect(after.restores).toEqual([{id:expect.any(String),tenant_id:tenantId,branch_id:branchId,warehouse_id:warehouseId,
      item_id:itemId,type:'in',quantity:'2.000'}])
    const retry=await voidIt()
    expect(retry).toMatchObject({status:400,body:{error:'This sale has already been voided'}})
    expect(await snapshot()).toEqual(after)
    proof({phase:'retry',status:retry.status,unchanged:true,remainingRaceTransactions:0})
  }

  it('the order completion locks the order FOR NO KEY UPDATE, then the invoice FOR UPDATE, and writes the order last',async()=>{
    const {a,a1}=fixture
    const orderId=randomUUID(),saleId=randomUUID()
    // A plain non-split closed order whose linked invoice is still unpaid:
    // the completion pays it from the drawer and must not touch stock (the
    // order carries no kitchen submission).
    await mockPool.query(`insert into restaurant_orders(id,tenant_id,branch_id,table_id,customer_id,order_no,status,order_type,subtotal,total,updated_at,sale_id)
      values($1,$2,$3,null,null,$4,'closed','takeaway',2.500,2.500,date_trunc('milliseconds',now()),null)`,
      [orderId,a.tenantId,a1.branchId,'RO-R5-'+orderId.slice(0,8)])
    await mockPool.query(`insert into sales(id,tenant_id,branch_id,invoice_no,restaurant_order_id,subtotal,total,paid_amount,status)
      values($1,$2,$3,$4,$5,2.500,2.500,0.000,'pending')`,
      [saleId,a.tenantId,a1.branchId,'INV-R5-'+saleId.slice(0,8),orderId])
    await mockPool.query('update restaurant_orders set sale_id=$1 where id=$2',[saleId,orderId])
    const expectedUpdatedAt=await orderVersion(orderId)
    const captured:Array<string>=[]
    mockSqlCapture=({text})=>{captured.push(text)}
    let completion:Response
    try{
      completion=await updateOrder(new NextRequest('http://localhost/api/restaurant-orders/'+orderId,{
        method:'PUT',headers:{'Content-Type':'application/json','Idempotency-Key':randomUUID()},
        body:JSON.stringify({status:'completed',skipSaleCreation:true,saleId,expectedUpdatedAt,
          payments:[{method:'cash',amount:'2.500'}]})}),
        {params:Promise.resolve({id:orderId})})
    }finally{mockSqlCapture=undefined}
    expect(completion.status).toBe(200)
    // The real handler emits the production order: the order row FOR NO KEY
    // UPDATE (Slot 4) first, the linked invoice FOR UPDATE (Slot 6) next, and
    // any UPDATE of the order strictly after the invoice lock — a revert to
    // writing the order before the invoice fails loudly here.
    const orderNoKeyUpdate=captured.findIndex(text =>
      text.includes('from "restaurant_orders"') && /for no key update/i.test(text))
    const salesForUpdate=captured.findIndex(text =>
      text.includes('from "sales"') && /for update/i.test(text))
    const orderWrite=captured.findIndex(text => /^update "restaurant_orders"/.test(text))
    expect(orderNoKeyUpdate).toBeGreaterThan(-1)
    expect(salesForUpdate).toBeGreaterThan(orderNoKeyUpdate)
    expect(orderWrite).toBeGreaterThan(salesForUpdate)
    expect((await mockPool.query('select paid_amount::text as paid,status from sales where id=$1',[saleId])).rows)
      .toEqual([{paid:'2.500',status:'completed'}])
    expect((await mockPool.query('select status from restaurant_orders where id=$1',[orderId])).rows)
      .toEqual([{status:'completed'}])
  },60000)

  async function seedGovernedDeliveryPolicy(){
    const {a,a1}=fixture
    await mockPool.query(`insert into restaurant_delivery_policies(tenant_id,branch_id,is_active,revision,weekly_hours,activated_at,updated_by,updated_at)
      values($1,$2,true,1,$3::jsonb,now(),$4,now())
      on conflict (tenant_id,branch_id) do nothing`,
      [a.tenantId,a1.branchId,
       JSON.stringify({sunday:{mode:'all_day'},
         monday:{mode:'all_day'},
         tuesday:{mode:'all_day'},
         wednesday:{mode:'all_day'},
         thursday:{mode:'all_day'},
         friday:{mode:'all_day'},
         saturday:{mode:'all_day'}}),
       fixture.cashier])
    await mockPool.query(`insert into restaurant_delivery_areas(tenant_id,branch_id,name_ar,name_en,normalized_name_ar,normalized_name_en,
      fee,minimum_order,free_delivery_from,is_active,updated_at)
      values($1,$2,'سالمية','Salmiya','سالمية','salmiya','0.000',null,null,true,now())
      on conflict (tenant_id,branch_id,normalized_name_en) where is_active = true do nothing`,
      [a.tenantId,a1.branchId])
  }

  it('the delivery completion runs the commitment guard after the invoice lock, on one transaction',async()=>{
    const {a,a1}=fixture
    const orderId=randomUUID(),saleId=randomUUID()
    // An eligible delivery order still in draft: the completion IS the first
    // commitment, so the guard stamps the delivery policy on this very
    // transaction, and the stamp may never precede the invoice lock.
    await mockPool.query(`insert into restaurant_orders(id,tenant_id,branch_id,order_no,status,order_type,subtotal,total,updated_at,sale_id,
      delivery_policy_state,delivery_decision_revision,delivery_fee,delivery_area_name,delivery_address,delivery_phone)
      values($1,$2,$3,$4,'closed','delivery',2.500,2.500,date_trunc('milliseconds',now()),null,'draft',0,null,'Salmiya','Block 2, Street 4','00123456')`,
      [orderId,a.tenantId,a1.branchId,'RO-R5-'+orderId.slice(0,8)])
    await mockPool.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
      values($1,$2,$3,$4,$5,2,1.250)`,
      [randomUUID(),a.tenantId,orderId,a1.line.itemId,a1.line.itemName])
    // An active governed policy with an all-day window and its Salmiya area:
    // the first commitment of the draft is quoted and stamped inline, and the
    // destination of the draft matches the active area by its name.
    await seedGovernedDeliveryPolicy()
    await mockPool.query(`insert into sales(id,tenant_id,branch_id,invoice_no,restaurant_order_id,subtotal,total,paid_amount,status)
      values($1,$2,$3,$4,$5,2.500,2.500,0.000,'pending')`,
      [saleId,a.tenantId,a1.branchId,'INV-R5-'+saleId.slice(0,8),orderId])
    await mockPool.query('update restaurant_orders set sale_id=$1 where id=$2',[saleId,orderId])
    const expectedUpdatedAt=await orderVersion(orderId)
    const captured:CapturedSql[]=[]
    mockSqlCapture=entry=>{captured.push(entry)}
    let completion:Response
    try{
      completion=await updateOrder(new NextRequest('http://localhost/api/restaurant-orders/'+orderId,{
        method:'PUT',headers:{'Content-Type':'application/json','Idempotency-Key':randomUUID()},
        body:JSON.stringify({status:'completed',skipSaleCreation:true,saleId,expectedUpdatedAt,
          payments:[{method:'cash',amount:'2.500'}]})}),
        {params:Promise.resolve({id:orderId})})
    }finally{mockSqlCapture=undefined}
    if(completion.status!==200){
      let body:unknown=null
      try{body=await completion.json()}catch{/* already consumed */}
      throw new Error(`delivery completion failed: status=${completion.status} body=${JSON.stringify(body)}`)
    }
    expect(completion.status).toBe(200)
    // Every captured statement ran on the same backend. The command tags below
    // also confirm that the locks and both writes share one live transaction.
    const pids=new Set(captured.map(entry=>entry.pid))
    expect(pids.size).toBe(1)
    const completionPid=Math.max(...pids)
    expect(completionPid).toBeGreaterThan(0)
    const orderNoKeyUpdate=captured.findIndex(entry =>
      entry.text.includes('from "restaurant_orders"') && /for no key update/i.test(entry.text))
    const salesForUpdate=captured.findIndex(entry =>
      entry.text.includes('from "sales"') && /for update/i.test(entry.text))
    // Drizzle emits `update "t" set "col" = … where …`: only the SET section
    // declares what a write assigns — WHERE and RETURNING never count.
    const setAssignmentsOf=(text:string)=>{
      const start=text.search(/\bset\b/i)
      if(start<0)return ''
      const rest=text.slice(start)
      const where=rest.search(/\bwhere\b/i)
      return where>0?rest.slice(0,where):rest
    }
    const isOrdersWrite=(entry:CapturedSql) => /^update "restaurant_orders"/i.test(entry.text)
    // The commitment stamp of the delivery guard: its UPDATE of the order row.
    const guardUpdate=captured.findIndex(entry =>
      isOrdersWrite(entry) && setAssignmentsOf(entry.text).includes('"delivery_policy_state"'))
    const completionWrite=captured.findIndex(entry =>
      isOrdersWrite(entry) && setAssignmentsOf(entry.text).includes('"status"')
        && !setAssignmentsOf(entry.text).includes('"delivery_policy_state"'))
    expect(orderNoKeyUpdate).toBeGreaterThan(-1)
    expect(salesForUpdate).toBeGreaterThan(orderNoKeyUpdate)
    // The guard stamp may never precede the invoice lock on the delivery
    // path: a regression that commits the delivery policy before the invoice
    // is locked fails exactly here.
    expect(guardUpdate).toBeGreaterThan(-1)
    expect(guardUpdate).toBeGreaterThan(salesForUpdate)
    // The commitment stamp itself must also precede the completion write.
    expect(guardUpdate).toBeLessThan(completionWrite)
    expect(completionWrite).toBeGreaterThan(salesForUpdate)
    // Both writes ran on the very backend of the observed transaction.
    expect(captured[guardUpdate].pid).toBe(completionPid)
    expect(captured[completionWrite].pid).toBe(completionPid)
    // Use PostgreSQL command tags from that client, including tags from batched
    // queries. A rollback to a savepoint can release locks, so reject it too.
    const isTransactionBoundary=(command:string)=>/^(BEGIN|START|COMMIT|END|ROLLBACK|ABORT|PREPARE)$/.test(command)
    const boundariesBeforeLock=captured.slice(0,orderNoKeyUpdate)
      .flatMap(entry=>entry.commands).filter(isTransactionBoundary)
    expect(boundariesBeforeLock.at(-1)).toEqual(expect.stringMatching(/^(BEGIN|START)$/))
    expect(captured.slice(orderNoKeyUpdate,completionWrite+1)
      .flatMap(entry=>entry.commands).filter(isTransactionBoundary)).toEqual([])
    expect((await mockPool.query(`select status,delivery_policy_state,delivery_accepted_at is not null as accepted
      from restaurant_orders where id=$1`,[orderId])).rows)
      .toEqual([{status:'completed',delivery_policy_state:'accepted',accepted:true}])
    expect((await mockPool.query('select paid_amount::text as paid,status from sales where id=$1',[saleId])).rows)
      .toEqual([{paid:'2.500',status:'completed'}])
  },60000)

  describe('EX2 delivery credit and payment entry cancellation',()=>{
    const bank=randomUUID(),mode=randomUUID()
    const auth=jest.mocked(authWithCompany)
    beforeAll(async()=>{
      await ensureLedgerFixture()
      await seedGovernedDeliveryPolicy()
      // The shared fixture's account named Bank has account_type cash, which cannot receive a PE.
      await mockPool.query(`insert into chart_of_accounts(id,tenant_id,name,account_number,root_type,account_type,currency,is_active)
        values($1,$2,'EX2 Bank','1230','asset','bank','KWD',true)`,[bank,fixture.a.tenantId])
      await mockPool.query(`insert into modes_of_payment(id,tenant_id,name,type,method_key,default_account_id,is_enabled)
        values($1,$2,'EX2 Transfer','bank','bank_transfer',$3,true)`,[mode,fixture.a.tenantId,bank])
    })

    it.each([
      {scenario:'standalone cancellation reopens only a live invoice',voidFirst:false},
      {scenario:'cancellation cannot resurrect a void invoice beside its replacement',voidFirst:true},
    ])('$scenario',async({voidFirst})=>{
      const original=auth.getMockImplementation()!
      auth.mockImplementation(async(...args)=>{
        const session=await original(...args)
        return session?{...session,user:{...session.user,id:fixture.colleague}}:session
      })
      try{await exerciseReceipt(voidFirst)}finally{auth.mockImplementation(original)}
    },60000)

    async function exerciseReceipt(voidFirst:boolean){
      const {GET:readSale}=jest.requireActual<typeof import('@/app/api/sales/[id]/route')>('@/app/api/sales/[id]/route')
      const {POST:create}=jest.requireActual<typeof import('@/app/api/accounting/payment-entries/route')>('@/app/api/accounting/payment-entries/route')
      const {POST:submit}=jest.requireActual<typeof import('@/app/api/accounting/payment-entries/[id]/submit/route')>('@/app/api/accounting/payment-entries/[id]/submit/route')
      const {POST:cancel}=jest.requireActual<typeof import('@/app/api/accounting/payment-entries/[id]/cancel/route')>('@/app/api/accounting/payment-entries/[id]/cancel/route')
      const {replacementPartId}=jest.requireActual<typeof import('@/lib/pos/restaurant-bill-split-id')>('@/lib/pos/restaurant-bill-split-id')
      const {a:{tenantId},a1:{branchId,warehouseId}}=fixture
      const {receivable}=await ensureLedgerFixture()
      const [accounts]=(await mockPool.query(`select default_income_account_id income,default_stock_account_id stock,
        default_cogs_account_id cogs from accounting_settings where tenant_id=$1`,[tenantId])).rows
      const orderId=randomUUID(),customer=randomUUID(),lineId=randomUUID(),itemId=randomUUID()
      await mockPool.query(`insert into items(id,tenant_id,name,sku,selling_price,cost_price,track_stock)
        values($1,$2,'EX2 Hummus',$1::uuid::text,1.250,0.300,true)`,[itemId,tenantId])
      await mockPool.query(`insert into warehouse_stock(tenant_id,warehouse_id,item_id,current_stock)
        values($1,$2,$3,10)`,[tenantId,warehouseId,itemId])
      await mockPool.query(`insert into customers(id,tenant_id,name) values($1,$2,'EX2 Customer')`,[customer,tenantId])
      await mockPool.query(`insert into restaurant_orders(id,tenant_id,branch_id,customer_id,order_no,status,order_type,subtotal,total,updated_at,
        delivery_policy_state,delivery_fee,delivery_area_name,delivery_address,delivery_phone)
        values($1,$2,$3,$4,$1::uuid::text,'open','delivery',5.000,5.000,date_trunc('milliseconds',now()),
        'draft',null,'Salmiya','Block 2, Street 4','00123456')`,
        [orderId,tenantId,branchId,customer])
      await mockPool.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
        values($1,$2,$3,$4,'EX2 Hummus',4,1.250)`,[lineId,tenantId,orderId,itemId])
      const rows=async(text:string,values:string[])=>(await mockPool.query(text,values)).rows
      const stock=()=>rows(`select current_stock from warehouse_stock where tenant_id=$1 and warehouse_id=$2 and item_id=$3`,
        [tenantId,warehouseId,itemId])
      expect(await stock()).toEqual([{current_stock:'10.000'}])
      const result=async(response:Response)=>({status:response.status,body:await response.json()})
      const params=Promise.resolve({id:orderId})
      const proposal={mode:'equal',partCount:2,expectedUpdatedAt:await orderVersion(orderId)}
      const preview=await result(await allocate(request({...proposal,action:'preview'}),{params}))
      expect(preview).toMatchObject({status:200})
      const confirmed=await result(await allocate(request({...proposal,action:'confirm',previewDigest:preview.body.previewDigest}),{params}))
      expect(confirmed).toMatchObject({status:200,body:{split:{parts:[{total:'2.500'},{total:'2.500'}]}}})
      const {updatedAt,split:{parts,allocationDigest}}=confirmed.body
      const partId:string=parts[0].id
      const issued=await result(await createSale(request({customerId:customer,restaurantOrderId:orderId,orderType:'delivery',
        expectedUpdatedAt:updatedAt,warehouseId,restaurantBillPartId:partId,allocationDigest,
        paymentMethod:'credit',subtotal:'2.500',total:'2.500',amountPaid:'0.000',
        cartItems:[{restaurantOrderItemId:lineId,itemId,name:'EX2 Hummus',quantityShare:{numerator:'2',denominator:'1'},
          unitPrice:'1.250',total:'2.500'}]})))
      expect(issued).toMatchObject({status:200,body:{id:expect.any(String)}})
      const saleId:string=issued.body.id
      const saleParams={params:Promise.resolve({id:saleId})}
      const url='http://localhost/api/sales/'+saleId
      const get=async()=>{
        const response=await result(await readSale(new NextRequest(url),saleParams))
        expect(response).toMatchObject({status:200,body:{id:saleId,tenantId,branchId,customerId:customer,
          restaurantOrderId:orderId,restaurantOrderType:'delivery',restaurantBillPartId:partId,total:'2.500',payments:[]}})
        const {invoiceNo,status,paidAmount,voidedAt,totalPaid,balanceDue}=response.body
        return {invoiceNo,status,paidAmount,voidedAt,totalPaid,balanceDue}
      }
      const initial=await get()
      expect(initial).toEqual({invoiceNo:expect.any(String),status:'pending',paidAmount:'0.000',voidedAt:null,totalPaid:'0.000',balanceDue:'2.500'})
      const entryUrl='http://localhost/api/accounting/payment-entries'
      const post=(path:string,data:object)=>new NextRequest(entryUrl+path,{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
      const draft=await result(await create(post('',{paymentType:'receive',postingDate:new Date().toISOString().slice(0,10),
        partyType:'customer',partyId:customer,paidFromAccountId:receivable,paidToAccountId:bank,modeOfPaymentId:mode,
        paidAmount:'2.500',receivedAmount:'2.500',references:[{referenceType:'sale',referenceId:saleId,
          referenceNumber:initial.invoiceNo,totalAmount:'2.500',outstandingAmount:'2.500',allocatedAmount:'2.500'}]})))
      expect(draft).toMatchObject({status:201,body:{id:expect.any(String),entryNumber:expect.any(String),status:'draft',
        totalAllocatedAmount:'2.500',unallocatedAmount:'0.000',modeOfPaymentId:mode}})
      const pe:string=draft.body.id
      const peParams={params:Promise.resolve({id:pe})}
      const snapshot=async()=>({
        api:await get(),
        sales:await rows(`select id,status,paid_amount,voided_at from sales where tenant_id=$1 and restaurant_order_id=$2`,[tenantId,orderId]),
        parts:await rows(`select p.id,p.total,s.id as invoice from restaurant_bill_parts p left join sales s on s.restaurant_bill_part_id=p.id
          where p.tenant_id=$1 and p.branch_id=$2 and p.order_id=$3 order by p.part_no`,[tenantId,branchId,orderId]),
        stock:await stock(),
        moves:await rows(`select id,reference_type,type,quantity from stock_movements where tenant_id=$1 and branch_id=$2
          and warehouse_id=$3 and item_id=$4 and reference_id=$5 order by reference_type`,[tenantId,branchId,warehouseId,itemId,saleId]),
        tenders:await rows('select id from payments where sale_id=$1',[saleId]),
        link:await rows(`select r.id,r.allocated_amount,e.status from payment_entry_references r join payment_entries e on e.id=r.payment_entry_id
          where r.tenant_id=$1 and e.tenant_id=$1 and e.id=$2 and e.party_id=$3 and r.reference_type='sale' and r.reference_id=$4`,[tenantId,pe,customer,saleId]),
        ledger:await rows(`select account_id,party_id,against_voucher_type,against_voucher_id,amount from payment_ledger
          where tenant_id=$1 and voucher_type='payment_entry' and voucher_id=$2`,[tenantId,pe]),
        gl:await rows(`select g.id,g.voucher_id,g.voucher_type,g.voucher_number,g.account_id,g.party_id,g.against_voucher_id,g.debit,g.credit
          from gl_entries g join chart_of_accounts a on a.id=g.account_id and a.tenant_id=g.tenant_id
          where g.tenant_id=$1 and a.currency='KWD' and g.voucher_id in ($2,$3) order by g.id`,[tenantId,saleId,pe]),
      })
      const before=await snapshot()
      const out={id:expect.any(String),reference_type:'sale',type:'out',quantity:'2.000'}
      const originalParts=[{id:partId,total:'2.500',invoice:saleId},{id:parts[1].id,total:'2.500',invoice:null}]
      expect(before).toMatchObject({api:initial,parts:originalParts,stock:[{current_stock:'8.000'}],moves:[out],tenders:[],ledger:[],
        link:[{id:expect.any(String),allocated_amount:'2.500',status:'draft'}]})
      const leg=(account_id:string,debit:string,credit:string,party_id:string|null=null,against_voucher_id:string|null=null)=>
        ({account_id,debit,credit,party_id,against_voucher_id})
      const saleLegs=[leg(receivable,'2.500','0.000',customer),leg(accounts.income,'0.000','2.500'),
        leg(accounts.cogs,'0.600','0.000'),leg(accounts.stock,'0.000','0.600')]
        .map(row=>({...row,voucher_id:saleId,voucher_type:'sale',voucher_number:initial.invoiceNo}))
      const peLegs=[leg(bank,'2.500','0.000'),leg(receivable,'0.000','2.500',customer,saleId)]
        .map(row=>({...row,voucher_id:pe,voucher_type:'payment_entry',voucher_number:draft.body.entryNumber}))
      const reversed=(legs:typeof saleLegs)=>legs.map(row=>({...row,debit:row.credit,credit:row.debit,
        voucher_number:'REV-'+row.voucher_number,against_voucher_id:null}))
      const checkGL=(state:typeof before,legs:typeof saleLegs)=>{
        expect(state.gl).toHaveLength(legs.length)
        expect(state.gl).toEqual(expect.arrayContaining(legs.map(row=>expect.objectContaining(row))))
      }
      checkGL(before,saleLegs)
      const submitted=await result(await submit(post('/'+pe+'/submit',{}),peParams))
      expect(submitted).toMatchObject({status:200,body:{id:pe,status:'submitted'}})
      const paid=await snapshot()
      expect(paid).toMatchObject({api:{status:'completed',paidAmount:'2.500',totalPaid:'2.500',balanceDue:'0.000',voidedAt:null},
        sales:[{id:saleId,status:'completed',paid_amount:'2.500',voided_at:null}],link:[{...before.link[0],status:'submitted'}],
        parts:originalParts,stock:before.stock,moves:before.moves,tenders:[],ledger:[{account_id:receivable,party_id:customer,
          against_voucher_type:'sale',against_voucher_id:saleId,amount:'-2.500'}]})
      checkGL(paid,[...saleLegs,...peLegs])
      let prior=paid
      if(voidFirst){
        const response=await result(await voidSale(new NextRequest(url,{method:'PUT',headers:{'Content-Type':'application/json',
          'Idempotency-Key':randomUUID()},body:JSON.stringify({voidReason:'EX2 delivery reversal'})}),saleParams))
        if(response.status===409){
          expect(response.body).toMatchObject({code:'SALE_HAS_ACCOUNTING_ALLOCATIONS'})
          expect(await snapshot()).toEqual(paid)
          console.log('EX2 guarded',JSON.stringify({response,paid}))
          return
        }
        expect(response).toMatchObject({status:200,body:{id:saleId,status:'void'}})
        prior=await snapshot()
        expect(prior).toMatchObject({api:{status:'void',voidedAt:expect.any(String),paidAmount:'2.500'},
          sales:[{id:saleId,status:'void',paid_amount:'2.500',voided_at:expect.any(Date)}],
          parts:[...originalParts,{id:replacementPartId(tenantId,saleId),total:'2.500',invoice:null}],
          stock:[{current_stock:'10.000'}],moves:[before.moves[0],{id:expect.any(String),reference_type:'sale_void',type:'in',quantity:'2.000'}],
          link:paid.link,ledger:paid.ledger,tenders:[]})
        checkGL(prior,[...saleLegs,...reversed(saleLegs),...peLegs])
      }
      const cancelReceipt=()=>cancel(post('/'+pe+'/cancel',{cancellationReason:'EX2 bank reversal'}),peParams).then(result)
      expect(await cancelReceipt()).toMatchObject({status:200,body:{id:pe,status:'cancelled'}})
      const after=await snapshot()
      console.log('EX2 delivery',JSON.stringify({voidFirst,tenantId,branchId,warehouseId,itemId,orderId,saleId,pe,initial,paid,prior,after}))
      expect(after).toMatchObject({parts:prior.parts,stock:prior.stock,moves:prior.moves,tenders:[],ledger:[],
        link:[{...before.link[0],status:'cancelled'}]})
      checkGL(after,[...saleLegs,...(voidFirst?reversed(saleLegs):[]),...peLegs,...reversed(peLegs)])
      expect(after.gl).toEqual(expect.arrayContaining(prior.gl))
      expect(await cancelReceipt()).toEqual({status:400,body:{error:'Only submitted entries can be cancelled'}})
      expect(await snapshot()).toEqual(after)
      if(voidFirst){
        expect({get:after.api.status,db:after.sales.map(row=>row.status),voidedAt:after.api.voidedAt,
          storedVoid:after.sales[0].voided_at}).toEqual({get:'void',db:['void'],voidedAt:prior.api.voidedAt,storedVoid:prior.sales[0].voided_at})
      }else{
        expect(after.api).toEqual(initial)
        expect(after.sales).toEqual(before.sales)
      }
    }
  })

  it.each([
    ['protect',false],['void',false],['protect',true],['void',true],
  ] as const)('A-P04.2 protected later collection vs delivery void: %s first, rollback=%s',async(first,rollback)=>{
    const {a:{tenantId},a1:{branchId,warehouseId},openings}=fixture
    const {receivable}=await ensureLedgerFixture()
    await seedGovernedDeliveryPolicy()
    const rows=async(text:string,values:unknown[])=>(await mockPool.query(text,values)).rows
    expect(await rows('show server_version_num',[])).toEqual([{server_version_num:'180007'}])
    const [accounts]=await rows(`select default_cash_account_id as cash,default_income_account_id as income,
      default_cogs_account_id as cogs,default_stock_account_id as stock from accounting_settings where tenant_id=$1`,[tenantId])
    const orderId=randomUUID(),customer=randomUUID(),lineId=randomUUID(),itemId=randomUUID()
    const itemName='A-P04.2 synthetic item'
    await mockPool.query(`insert into items(id,tenant_id,name,sku,selling_price,cost_price,track_stock)
      values($1,$2,$3,$1::uuid::text,1.250,0.300,true)`,[itemId,tenantId,itemName])
    await mockPool.query(`insert into warehouse_stock(tenant_id,warehouse_id,item_id,current_stock) values($1,$2,$3,10)`,
      [tenantId,warehouseId,itemId])
    await mockPool.query(`insert into customers(id,tenant_id,name,balance) values($1,$2,'A-P04.2 synthetic',1.125)`,
      [customer,tenantId])
    await mockPool.query(`insert into restaurant_orders(id,tenant_id,branch_id,customer_id,order_no,status,order_type,subtotal,total,updated_at,
      delivery_policy_state,delivery_fee,delivery_area_name,delivery_address,delivery_phone)
      values($1,$2,$3,$4,$1::uuid::text,'open','delivery',5.000,5.000,date_trunc('milliseconds',now()),
        'draft',null,'Salmiya','Block 2, Street 4','00123456')`,[orderId,tenantId,branchId,customer])
    await mockPool.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
      values($1,$2,$3,$4,$5,4,1.250)`,[lineId,tenantId,orderId,itemId,itemName])

    const orderParams={params:Promise.resolve({id:orderId})}
    const result=async(response:Response)=>({status:response.status,body:await response.json()})
    const draft={mode:'equal',partCount:2,expectedUpdatedAt:await orderVersion(orderId)}
    const preview=await allocate(request({...draft,action:'preview'}),orderParams).then(result)
    expect(preview).toMatchObject({status:200,body:{parts:[{total:'2.500'},{total:'2.500'}]}})
    const confirmed=await allocate(request({...draft,action:'confirm',previewDigest:preview.body.previewDigest}),orderParams).then(result)
    expect(confirmed).toMatchObject({status:200,body:{split:{parts:[{total:'2.500'},{total:'2.500'}]}}})
    const {updatedAt,split:{parts,allocationDigest}}=confirmed.body as {
      updatedAt:string;split:{parts:{id:string}[];allocationDigest:string}
    }
    const partId=parts[0].id
    const issued=await createSale(request({customerId:customer,restaurantOrderId:orderId,orderType:'delivery',
      expectedUpdatedAt:updatedAt,posOpeningEntryId:openings[0].id,warehouseId,restaurantBillPartId:partId,allocationDigest,
      paymentMethod:'credit',subtotal:'2.500',total:'2.500',amountPaid:'0.000',
      cartItems:[{restaurantOrderItemId:lineId,itemId,name:itemName,quantityShare:{numerator:'2',denominator:'1'},
        unitPrice:'1.250',total:'2.500'}]})).then(result)
    expect(issued).toMatchObject({status:200,body:{id:expect.any(String)}})
    const saleId:string=issued.body.id
    const saleParams={params:Promise.resolve({id:saleId})}
    const cash=await collect(request({method:'cash',amount:'0.250',expectedOutstanding:'2.500'}),saleParams).then(result)
    expect(cash).toMatchObject({status:200,body:{status:'partial',balanceDue:2.25}})

    const attemptKey=randomUUID(),protectKey=randomUUID()
    const protect=(digest=allocationDigest,key=protectKey)=>allocate(request({action:'protect_payment',operation:'later_collection',
      attemptKey,saleId,currency:'KWD',allocationDigest:digest,expectedOutstanding:'2.250',total:'2.250',
      posOpeningEntryId:openings[0].id,payments:[{method:'card',terminalId:'A-P04.2-SYNTHETIC',
        businessDate:'2026-12-16',amount:'2.250'}]},key),orderParams).then(result)
    const voidIt=()=>voidSale(new NextRequest('http://localhost/api/sales/'+saleId,{method:'PUT',
      headers:{'Content-Type':'application/json','Idempotency-Key':randomUUID()},
      body:JSON.stringify({voidReason:'A-P04.2 synthetic void'})}),saleParams).then(result)
    const snapshot=async()=>({
      order:await rows(`select status,updated_at,delivery_policy_state,split_allocation_digest from restaurant_orders
        where tenant_id=$1 and branch_id=$2 and id=$3`,[tenantId,branchId,orderId]),
      parts:await rows(`select p.id,p.part_no,p.total,p.pending_attempt_key,p.pending_attempt,l.restaurant_order_item_id,
        l.posting_quantity,l.total as line_total from restaurant_bill_parts p join restaurant_bill_part_lines l on l.part_id=p.id
        where p.tenant_id=$1 and p.branch_id=$2 and p.order_id=$3 order by p.part_no,l.id`,[tenantId,branchId,orderId]),
      sales:await rows(`select id,total,paid_amount,status,restaurant_order_type,restaurant_bill_part_id,voided_at from sales
        where tenant_id=$1 and branch_id=$2 and restaurant_order_id=$3 order by id`,[tenantId,branchId,orderId]),
      tenders:await rows(`select id,method,amount,applied_amount,voided_at from payments
        where tenant_id=$1 and sale_id=$2 order by id`,[tenantId,saleId]),
      stock:await rows(`select current_stock from warehouse_stock
        where tenant_id=$1 and warehouse_id=$2 and item_id=$3`,[tenantId,warehouseId,itemId]),
      movements:await rows(`select id,reference_id,reference_type,type,quantity from stock_movements
        where tenant_id=$1 and branch_id=$2 and warehouse_id=$3 and item_id=$4 order by reference_type,id`,[tenantId,branchId,warehouseId,itemId]),
      customer:await rows(`select balance from customers where tenant_id=$1 and id=$2`,[tenantId,customer]),
      wallet:await rows(`select id,type,amount,balance_after from customer_credit_transactions
        where tenant_id=$1 and customer_id=$2 order by id`,[tenantId,customer]),
      refs:await rows(`select id,allocated_amount from payment_entry_references
        where tenant_id=$1 and reference_type='sale' and reference_id=$2 order by id`,[tenantId,saleId]),
      ledger:await rows(`select id,voucher_type,voucher_id,account_id,amount from payment_ledger
        where tenant_id=$1 and party_id=$2 order by id`,[tenantId,customer]),
      gl:await rows(`select g.id,g.voucher_id,g.voucher_type,g.voucher_number,g.account_id,g.party_id,g.fiscal_year_id,g.debit,g.credit
        from gl_entries g where g.tenant_id=$1 and (g.voucher_id=$2 or g.voucher_id in
          (select id from payments where tenant_id=$1 and sale_id=$2)) order by g.id`,[tenantId,saleId]),
      balances:await rows(`select id,balance from chart_of_accounts where tenant_id=$1 order by id`,[tenantId]),
      key:await rows(`select key,scope,status,response_status,branch_id from idempotency_keys
        where tenant_id=$1 and scope='restaurant.split.protect_payment' and route_resources->>'id'=$2 order by key`,[tenantId,orderId]),
      attempt:await rows(`select id,metadata->'attempt' as attempt from activity_logs
        where tenant_id=$1 and entity_type='restaurant_order' and entity_id=$2 and metadata->>'attemptKey'=$3 order by id`,
        [tenantId,orderId,attemptKey]),
    })
    const start=await snapshot()
    const originalParts=parts.map(({id},index)=>({id,part_no:index+1,total:'2.500',pending_attempt_key:null,pending_attempt:null,
      restaurant_order_item_id:lineId,posting_quantity:'2.000',line_total:'2.500'}))
    expect(start).toMatchObject({order:[{delivery_policy_state:'accepted',split_allocation_digest:allocationDigest}],parts:originalParts,
      sales:[{id:saleId,total:'2.500',paid_amount:'0.250',status:'partial',restaurant_order_type:'delivery',restaurant_bill_part_id:partId,voided_at:null}],
      tenders:[{id:expect.any(String),method:'cash',amount:'0.250',applied_amount:'0.250',voided_at:null}],stock:[{current_stock:'8.000'}],
      movements:[{id:expect.any(String),reference_id:saleId,reference_type:'sale',type:'out',quantity:'2.000'}],
      customer:[{balance:'1.125'}],wallet:[],refs:[],key:[],attempt:[]})
    const cashId:string=start.tenders[0].id
    const leg=(voucher_id:string,voucher_type:string,account_id:string,debit:string,credit:string,party_id:string|null=null)=>
      expect.objectContaining({voucher_id,voucher_type,account_id,debit,credit,party_id})
    expect(start.gl).toHaveLength(6)
    expect(start.gl).toEqual(expect.arrayContaining([
      leg(saleId,'sale',receivable,'2.500','0.000',customer),leg(saleId,'sale',accounts.income,'0.000','2.500'),
      leg(saleId,'sale',accounts.cogs,'0.600','0.000'),leg(saleId,'sale',accounts.stock,'0.000','0.600'),
      leg(cashId,'payment',accounts.cash,'0.250','0.000'),leg(cashId,'payment',receivable,'0.000','0.250',customer),
    ]))

    type Identity={pid:number;xid:string|null}
    type Edge={holder_pid:number;waiter_pid:number;holder_xid:string;blockers:number[];lock:string}
    const identity=async(client:PoolClient)=>(await client.query<Identity>(`select pg_backend_pid() as pid,
      pg_current_xact_id_if_assigned()::text as xid`)).rows[0]
    const context=new AsyncLocalStorage<'lead'|'follower'>()
    const gate=<T,>()=>{
      let signal!:(value:T)=>void,release!:()=>void
      const reached=new Promise<T>(resolve=>{signal=resolve})
      const open=new Promise<void>(resolve=>{release=resolve})
      return {signal,release,reached,hold:async(value:T)=>{signal(value);await open}}
    }
    const commit=gate<Identity>(),waiting=gate<Identity>(),acquired=gate<Identity>()
    const rollbackMarker='A-P04.2 first writer rollback before outer COMMIT'
    let leadBranch:Identity|undefined,leadSaleBefore:Identity|undefined,leadSaleAfter:Identity|undefined
    const boundaries:string[]=[]
    const second=first==='protect'?'void':'protect'
    const writers={protect:()=>protect(),void:voidIt}
    const dispatch=async(role:'lead'|'follower',writer:typeof first)=>{
      try{return await context.run(role,writers[writer])}
      catch(error){
        const cause=(error as {cause?:unknown})?.cause
        if([error,cause].some(value=>value instanceof Error&&value.message===rollbackMarker)){
          return {status:0,body:{error:rollbackMarker}}
        }
        throw error
      }
    }
    const early=(outcome:unknown)=>{throw new Error('A-P04.2 writer finished before its gate: '+JSON.stringify(outcome))}
    const observe=(observer:PoolClient,holder:Identity,waiter:Identity)=>observer.query<Edge>(`select b.pid as holder_pid,w.pid as waiter_pid,
        b.backend_xid::text as holder_xid,pg_blocking_pids(w.pid) as blockers,w.wait_event as lock
      from pg_stat_activity w join pg_stat_activity b on b.pid=any(pg_blocking_pids(w.pid))
      join pg_locks p on p.pid=w.pid and p.locktype='advisory' and not p.granted
      join pg_locks h on h.pid=b.pid and h.locktype=p.locktype and h.granted
        and (h.database,h.classid,h.objid,h.objsubid)=(p.database,p.classid,p.objid,p.objsubid)
      join pg_locks x on x.pid=b.pid and x.locktype='transactionid' and x.granted and x.transactionid=b.backend_xid
      where b.pid=$1 and w.pid=$2 and w.datname=current_database() and w.wait_event_type='Lock' and w.wait_event='advisory'
        and w.query like '%pos_open_table_bills%' and b.xact_start is not null and w.xact_start is not null`,[holder.pid,waiter.pid])

    const broadcast=jest.mocked(logAndBroadcast)
    const oldBroadcast=broadcast.getMockImplementation()
    const actualBroadcast=jest.requireActual<typeof import('@/lib/websocket/broadcast')>('@/lib/websocket/broadcast')
    const activity=jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log')
    const oldProcessor=globalThis.__broadcastProcessor
    const events:BroadcastMessage[]=[]
    const activitySpy=jest.spyOn(activity,'logActivity').mockResolvedValue(undefined)
    let lead:ReturnType<typeof dispatch>|undefined,follower:ReturnType<typeof dispatch>|undefined
    let observer:PoolClient|undefined
    try{
      observer=await mockPool.connect()
      // The real deferral runs before the in-process sink; the async audit writer is not part of this fixture.
      globalThis.__broadcastProcessor=message=>{events.push(message)}
      broadcast.mockImplementation(actualBroadcast.logAndBroadcast)
      mockProtectedQuery=async(client,text,params,phase)=>{
        const role=context.getStore()
        if(!role)return
        const branchLock=text.includes('pg_advisory_xact_lock')&&text.includes('pos_open_table_bills')&&params.includes(`${tenantId}:${branchId}`)
        if(branchLock){
          if(role==='lead'&&phase==='after')leadBranch=await identity(client)
          if(role==='follower'&&phase==='before')waiting.signal(await identity(client))
          if(role==='follower'&&phase==='after')await acquired.hold(await identity(client))
        }
        if(role!=='lead'||!leadBranch)return
        if(!leadSaleAfter&&/from "sales"[\s\S]*for update/i.test(text)&&params.includes(saleId)){
          if(phase==='before')leadSaleBefore=await identity(client)
          else leadSaleAfter=await identity(client)
        }
        const sql=text.trim().toLowerCase()
        if(phase==='before'&&sql==='commit'){
          await commit.hold(await identity(client))
          if(rollback)throw new Error(rollbackMarker)
        }
        if(phase==='after'&&(sql==='commit'||sql==='rollback'))boundaries.push(sql)
      }
      lead=dispatch('lead',first)
      const holder=await Promise.race([commit.reached,lead.then(early)])
      expect(holder.xid).toMatch(/^\d+$/)
      expect([leadBranch?.pid,leadSaleBefore?.pid,leadSaleAfter?.pid]).toEqual([holder.pid,holder.pid,holder.pid])
      expect(await snapshot()).toEqual(start)
      expect(events).toEqual([])

      follower=dispatch('follower',second)
      const waiter=await Promise.race([waiting.reached,follower.then(early)])
      expect(waiter.pid).not.toBe(holder.pid)
      let edge:Edge|undefined
      const deadline=Date.now()+4000
      while(!edge&&Date.now()<deadline){
        const {rows}=await observe(observer,holder,waiter)
        expect(rows.length).toBeLessThanOrEqual(1)
        edge=rows[0]
        if(!edge)await sleep(10)
      }
      console.info('A-P04.2 protected delivery contention',JSON.stringify({first,rollback,leadSaleBefore,leadSaleAfter,holder,waiter,edge}))
      expect(edge).toEqual({holder_pid:holder.pid,waiter_pid:waiter.pid,holder_xid:holder.xid,blockers:[holder.pid],lock:'advisory'})
      commit.release()
      expect((await Promise.race([acquired.reached,follower.then(early)])).pid).toBe(waiter.pid)
      const left=await lead
      expect(boundaries).toEqual([rollback?'rollback':'commit'])
      const between=await snapshot()
      const publishedBeforeFollower=events.slice()
      if(rollback){
        expect(left).toMatchObject(first==='protect'?{status:0,body:{error:rollbackMarker}}:{status:500})
        expect(between).toEqual(start)
        expect(publishedBeforeFollower).toEqual([])
      }
      acquired.release()
      const right=await follower
      const final=await snapshot()
      const winner=rollback?second:first
      const won=rollback?right:left
      if(!rollback){
        expect(final).toEqual(between)
        expect(events).toEqual(publishedBeforeFollower)
        expect(right).toMatchObject(first==='protect'?{status:409,body:{code:'SPLIT_DELIVERY_VOID_PENDING'}}:
          {status:409,body:{error:'SPLIT_TERMS'}})
      }
      expect((await observer.query(`select pid from pg_stat_activity where pid=any($1::int[])
        and xact_start is not null`,[[holder.pid,waiter.pid]])).rows).toEqual([])
      expect(final).toMatchObject({customer:start.customer,wallet:start.wallet,refs:start.refs,ledger:start.ledger})
      if(winner==='protect'){
        expect(won).toMatchObject({status:200,body:{attemptKey,attemptRevision:1,state:'pending',intentDigest:expect.any(String)}})
        const pending=expect.objectContaining({revision:1,state:'pending',intentDigest:won.body.intentDigest,
          terms:expect.objectContaining({saleId,attemptKey,operation:'later_collection',expectedOutstanding:'2.250',total:'2.250'})})
        expect(final.parts).toEqual([{...originalParts[0],pending_attempt_key:attemptKey,pending_attempt:pending},originalParts[1]])
        expect(final.attempt).toEqual([{id:expect.any(String),attempt:pending}])
        expect(final.key).toEqual([{key:protectKey,scope:'restaurant.split.protect_payment',status:'done',response_status:200,branch_id:branchId}])
        expect(final.order).toEqual([{...start.order[0],updated_at:expect.any(Date)}])
        expect(final.order[0].updated_at).not.toEqual(start.order[0].updated_at)
        expect(final).toMatchObject({sales:start.sales,tenders:start.tenders,stock:start.stock,movements:start.movements,
          gl:start.gl,balances:start.balances})
        expect(events).toEqual([expect.objectContaining({tenantId,entityType:'restaurant-order',id:orderId,action:'updated',branchIds:[branchId]})])
        expect(await protect()).toEqual(won)
        expect(events).toHaveLength(1)
      }else{
        expect(won).toMatchObject({status:200,body:{id:saleId,status:'void'}})
        expect(final.sales).toEqual([{...start.sales[0],status:'void',voided_at:expect.any(Date)}])
        expect(final.tenders).toEqual([{...start.tenders[0],voided_at:expect.any(Date)}])
        expect(final.parts).toEqual([...originalParts,{...originalParts[0],id:replacementPartId(tenantId,saleId),part_no:3}])
        expect(final.order[0].split_allocation_digest).not.toBe(allocationDigest)
        expect(final).toMatchObject({stock:[{current_stock:'10.000'}],key:[],attempt:[]})
        expect(final.movements).toEqual([start.movements[0],{id:expect.any(String),reference_id:saleId,reference_type:'sale_void',type:'in',quantity:'2.000'}])
        expect(final.gl).toHaveLength(start.gl.length*2)
        expect(final.gl).toEqual(expect.arrayContaining(start.gl))
        const originalIds=new Set(start.gl.map(row=>row.id))
        const reversals=final.gl.filter(row=>!originalIds.has(row.id))
        for(const row of start.gl){
          expect(reversals.filter(rev=>rev.voucher_id===row.voucher_id&&rev.account_id===row.account_id))
            .toEqual([{...row,id:expect.any(String),voucher_number:'REV-'+row.voucher_number,debit:row.credit,credit:row.debit}])
        }
        expect(final.balances).toHaveLength(start.balances.length)
        final.balances.forEach(({id,balance},i)=>{
          const original=start.balances[i]
          expect(id).toBe(original.id)
          const reversalNet=reversals.filter(rev=>rev.account_id===id)
            .reduce((sum,rev)=>sum+toMinor(rev.debit,'KWD')-toMinor(rev.credit,'KWD'),BigInt(0))
          expect(toMinor(balance,'KWD')-toMinor(original.balance,'KWD')).toBe(reversalNet)
        })
        expect(events.map(event=>[event.tenantId,event.entityType,event.action,event.id].join(':')).sort()).toEqual([
          [tenantId,'sale','updated',saleId],[tenantId,'restaurant-order','updated',orderId],
          [tenantId,'item','updated',itemId],[tenantId,'warehouse-stock','updated',warehouseId],
          [tenantId,'gl-entry','created',saleId],[tenantId,'gl-entry','created',cashId],
          ...start.gl.map(row=>[tenantId,'account','updated',row.account_id]),
        ].map(parts=>parts.join(':')).sort())
        const eventsAfterVoid=events.slice()
        // Refresh the allocation digest to hit the voided-invoice guard rather than the stale-digest refusal.
        expect(await protect(final.order[0].split_allocation_digest,randomUUID())).toMatchObject({status:409,body:{error:'SPLIT_CHANGED'}})
        expect(await voidIt()).toMatchObject({status:400,body:{error:'This sale has already been voided'}})
        expect(events).toEqual(eventsAfterVoid)
      }
      expect(await snapshot()).toEqual(final)
    }finally{
      commit.release()
      acquired.release()
      mockProtectedQuery=undefined
      await Promise.allSettled([lead,follower])
      observer?.release()
      if(oldBroadcast)broadcast.mockImplementation(oldBroadcast)
      else broadcast.mockReset()
      globalThis.__broadcastProcessor=oldProcessor
      activitySpy.mockRestore()
    }
  },60000)
})

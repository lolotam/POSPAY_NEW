/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type QueryConfig } from 'pg'
import { authWithCompany } from '@/lib/auth'
import { GET as readOrder, PUT as updateOrder } from '@/app/api/restaurant-orders/[id]/route'
import {POST as collect} from '@/app/api/sales/[id]/payments/route'
import {applyTenantSalePayment} from '@/lib/payments/gateways/tenant-sale-payment'
import { POST as createSale } from '@/app/api/sales/route'
import {seedRestaurantFixture} from '@/lib/db/test-support/restaurant-fixture'
import {
  createSupervisedPgPool,
  hasSupervisedEnvMarkers,
  runSuiteLocalAdminHook,
  type SupervisedPgPoolHandle,
} from '@/lib/db/test-support/restaurant-pg18-supervised-runtime'
import {localhostUrl} from '@/lib/db/test-support/offline-bootstrap'
import {POST as allocate} from '@/app/api/restaurant-orders/[id]/split/route'
let fixture:Awaited<ReturnType<typeof seedRestaurantFixture>>
let saved:{updatedAt:string;split:{allocationDigest:string;parts:{id:string}[]}}
let mockRemoveLock=false

let mockPool: Pool
let mockAfterOrderLock: ((pid: number) => Promise<void>) | undefined

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => ({
    async connect() {
      const client = await mockPool.connect()
      return {
        release: () => client.release(),
        async query(query: string | QueryConfig, values?: unknown[]) {
          
          const text = typeof query === 'string' ? query : query.text
          const parent=/from "restaurant_orders"[\s\S]*for update/i.test(text)
          const unlocked=text.replace(/for update/i,'')
          const statement=parent&&mockRemoveLock?(typeof query==='string'?unlocked:{...query,text:unlocked}):query
          const result=await client.query(statement,values)
          if(mockAfterOrderLock&&parent){
            const afterLock = mockAfterOrderLock
            mockAfterOrderLock = undefined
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
  ...jest.requireActual('@/lib/auth/resolve-user'),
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
  })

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
      await settlement.query("update restaurant_orders set status='closed' where id=$1",[orderId])
      // Model the provider advancing a partial payment on the existing invoice.
      await gateway.query("update sales set paid_amount=0.100,status='partial' where restaurant_bill_part_id=$1",
        [saved.split.parts[0].id])
      const updated=await gateway.query(`update sales set paid_amount=total,status='completed'
        where restaurant_bill_part_id=$1 returning id`,[saved.split.parts[0].id])
      expect(updated.rowCount).toBe(1)
      // The gateway already owns the sale. The old deferred trigger would
      // wait for the parent at commit and complete the deadlock cycle.
      const lock=settlement.query('select id from sales where id=$1 for update',[updated.rows[0].id])
      const [sale]=await Promise.all([lock,gateway.query('commit')])
      expect(sale.rowCount).toBe(1)
      await settlement.query('commit')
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
})

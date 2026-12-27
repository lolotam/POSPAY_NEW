/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { applyJournaledMigration, createMigratedPglite, pgliteAsPool } from '../test-support/replay-migrations'
import { seedRestaurantFixture } from '../test-support/restaurant-fixture'
import { closeAllPools } from '@/lib/db'
import { cascadeDeleteTenant } from '@/lib/billing/delete-tenant'

// delete-tenant imports `@/lib/db`, which re-exports auth-wrapped helpers pulling next-auth.
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

let activePg: PGlite | undefined
const recordedStatements: string[] = []

jest.mock('@/lib/db/pool', () => {
  const recording = () => {
    if (!activePg) throw new Error('activePg is not initialized')
    const pool = pgliteAsPool(activePg)
    return {
      ...pool,
      connect: async () => {
        const client = await pool.connect()
        const query = client.query.bind(client)
        client.query = ((text: unknown, values?: unknown[]) => {
          recordedStatements.push(
            typeof text === 'string' ? text : String((text as { text?: string })?.text ?? ''),
          )
          return query(text as string, values)
        }) as typeof client.query
        return client
      },
    }
  }
  return {
    getSharedPool: () => {
      const pool = recording()
      return { ...pool, query: async (q: string, values?: unknown[]) => (await pool.connect()).query(q, values) }
    },
    getTenantPool: () => recording(),
    closeSharedPool: jest.fn(),
  }
})

it('upgrades without a backfill, rolls back and protects tenant evidence under app_user', async () => {
  const pg = await createMigratedPglite({ until: '0187_restaurant_delivery_zones_hours' })
  try {
    const { a, b, a1, a2, cashier, foreign } = await seedRestaurantFixture(pg)
    const id = crypto.randomUUID()
    const order = crypto.randomUUID()
    await pg.query(`insert into customers(tenant_id,id,name,credit_limit)
      values($1,$2,'A',null),($3,gen_random_uuid(),'B',0)`, [a.tenantId,id,b.tenantId])
    await pg.query(`insert into sales_orders(tenant_id,id,order_no,warehouse_id,customer_id,status)
      values($1,$2,'old',$3,$4,'confirmed')`, [a.tenantId,order,a2.warehouseId,id])
    const tag = '0188_customer_credit_tags_block'
    await expect(pg.transaction(async tx => {
      await applyJournaledMigration(tx, tag)
      throw Error('rollback')
    })).rejects.toThrow('rollback')
    expect((await pg.query("select to_regclass('customer_tags') t")).rows).toEqual([{ t: null }])
    await applyJournaledMigration(pg, tag)
    const scope = async (tenant: string, branch = '*') => {
      await pg.query("select set_config('app.tenant_id',$1,false),set_config('app.branch_ids',$2,false)", [tenant,branch])
    }
    await pg.exec('set role app_user')
    await scope(b.tenantId)
    expect((await pg.query('select credit_limit from customers')).rows).toEqual([{ credit_limit: '0.000' }])
    const label = "insert into customer_tags(tenant_id,name,name_key) values($1,'VIP','vip') returning id"
    const other = (await pg.query<{id:string}>(label,[b.tenantId])).rows[0].id
    await scope(a.tenantId)
    expect((await pg.query('select credit_limit,block_status,policy_version::text from customers')).rows)
      .toEqual([{ credit_limit:null, block_status:'active', policy_version:'0' }])
    expect((await pg.query('select credit_held,credit_currency from sales_orders')).rows)
      .toEqual([{ credit_held:'0.000', credit_currency:null }])
    expect((await pg.query('select * from customer_tags')).rows).toEqual([])
    await expect(pg.query(label,[b.tenantId])).rejects.toMatchObject({ code:'42501' })
    const bytes = async () => (await pg.query<{n:number}>(
      'select storage_bytes::int n from tenant_usage where tenant_id=$1',[a.tenantId])).rows[0].n
    const start = await bytes()
    await pg.query(label,[a.tenantId])
    expect(await bytes()).toBe(start + 300)
    await expect(pg.query(label,[a.tenantId])).rejects.toMatchObject({ code:'23505' })
    await expect(pg.query('insert into customer_tag_links values($1,$2,$3)',[a.tenantId,id,other]))
      .rejects.toMatchObject({ code:'23503' })
    for (const name of ['', 'x'.repeat(65), 'a\nb']) {
      await expect(pg.query('insert into customer_tags(tenant_id,name,name_key) values($1,$2,$2)',[a.tenantId,name]))
        .rejects.toMatchObject({ code:'23514' })
    }
    const before = { creditLimit:null, blockStatus:'active', displayReason:null, policyVersion:'0' }
    const after = { ...before, blockStatus:'full', displayReason:'payment_review', policyVersion:'1' }
    const event = (actor:string, reason:string) => pg.query(`insert into customer_policy_events
      (tenant_id,customer_id,version,actor_id,request_key,reason,"before","after",response)
      values($1,$2,1,$3,gen_random_uuid(),$4,$5,$6,$6)`,
      [a.tenantId,id,actor,reason,JSON.stringify(before),JSON.stringify(after)])
    await expect(event(foreign,'x')).rejects.toMatchObject({ code:'23503' })
    for (const reason of [' ', 'x'.repeat(501)]) await expect(event(cashier,reason)).rejects.toMatchObject({ code:'23514' })
    await event(cashier,'😀'.repeat(500))
    await expect(pg.exec('delete from customer_policy_events')).rejects.toMatchObject({ code:'42501' })
    await expect(pg.exec("update customer_policy_events set reason='changed'")).rejects.toMatchObject({ code:'42501' })
    await pg.query(`insert into customer_source_reviews
      (tenant_id,branch_id,kind,source_id,customer_id,event_version,actor_id,request_key,reason,decision,expected_revision,revision,payload,response)
      values($1,$2,'sales-orders',$3,$4,1,$5,gen_random_uuid(),'ok','cancel',0,1,'{}','{}')`,
      [a.tenantId,a2.branchId,order,id,cashier])
    const operation = () => pg.query(`insert into customer_order_operations
      (tenant_id,branch_id,actor_id,request_key,kind,source_id,customer_id,revision,binding,result)
      values($1,$2,$3,gen_random_uuid(),'sales-orders',$4,$5,1,
        '{"operation":"confirm","expectedRevision":"0","fingerprint":"one"}',
        '{"revision":"1","status":200,"body":{},"intervals":[],"before":"0.000","after":"0.000","currency":"KWD","deferred":"0.000","stock":[]}')`,
      [a.tenantId,a2.branchId,cashier,order,id])
    await operation()
    await expect(operation()).rejects.toMatchObject({code:'23505'})
    await scope(a.tenantId,a1.branchId)
    expect((await pg.query('select * from customer_order_operations')).rows).toEqual([])
    expect((await pg.query('select * from customer_source_reviews')).rows).toEqual([])
    await scope(a.tenantId)
    await pg.query('update customers set archived_at=now(),archived_by=$3 where tenant_id=$1 and id=$2',[a.tenantId,id,cashier])
    expect((await pg.query('select response from customer_policy_events')).rows).toEqual([{ response:after }])
    await pg.exec('reset role')
    await expect(pg.query('delete from customer_policy_events where tenant_id=$1',[a.tenantId])).rejects.toMatchObject({ code:'23503' })
    for (const table of ['customer_order_operations','customer_source_reviews','customer_policy_events','customer_tags']) {
      await pg.query(`delete from ${table} where tenant_id=$1`,[a.tenantId])
    }
    expect(await bytes()).toBe(start)
  } finally { await pg.close() }
}, 90000)

it('enforces NFC/casefold tags, credit_held/block/limit CHECKs, receipt branch RLS, and FK-ordered cascadeDeleteTenant', async () => {
  const pg = await createMigratedPglite()
  activePg = pg
  recordedStatements.length = 0
  try {
    const { a, b, a1, a2, b1, cashier, foreign, openings } = await seedRestaurantFixture(pg)
    const custA = crypto.randomUUID()
    const custB = crypto.randomUUID()
    await pg.query(
      `insert into customers(tenant_id,id,name,credit_limit)
       values($1,$2,'Policy A',100),($3,$4,'Policy B',100)`,
      [a.tenantId, custA, b.tenantId, custB],
    )

    // 1. customer_tags NFC normalization and casefold uniqueness collisions
    await expect(pg.query(
      `insert into customer_tags(tenant_id,name,name_key)
       values($1,$2,normalize(casefold($2 COLLATE "pg_unicode_fast"),NFC))`,
      [a.tenantId, 'Cafe\u0301'],
    )).rejects.toMatchObject({ code: '23514' })
    await pg.query(
      `insert into customer_tags(tenant_id,name,name_key)
       values($1,$2,normalize(casefold($2 COLLATE "pg_unicode_fast"),NFC))`,
      [a.tenantId, 'Caf\u00e9'],
    )
    for (const collision of ['caf\u00e9', 'CAF\u00c9']) {
      await expect(pg.query(
        `insert into customer_tags(tenant_id,name,name_key)
         values($1,$2,normalize(casefold($2 COLLATE "pg_unicode_fast"),NFC))`,
        [a.tenantId, collision],
      )).rejects.toMatchObject({ code: '23505' })
    }
    await pg.query(
      `insert into customer_tags(tenant_id,name,name_key) values($1,'VIP','vip')`,
      [a.tenantId],
    )
    for (const dup of ['vip', 'ViP']) {
      await expect(pg.query(
        `insert into customer_tags(tenant_id,name,name_key)
         values($1,$2,normalize(casefold($2 COLLATE "pg_unicode_fast"),NFC))`,
        [a.tenantId, dup],
      )).rejects.toMatchObject({ code: '23505' })
    }
    await expect(pg.query(
      `insert into customer_tags(tenant_id,name,name_key) values($1,'VIP','VIP')`,
      [a.tenantId],
    )).rejects.toMatchObject({ code: '23514' })
    const tag64 = 't'.repeat(64)
    await pg.query(
      `insert into customer_tags(tenant_id,name,name_key) values($1,$2,$2)`,
      [a.tenantId, tag64],
    )
    await expect(pg.query(
      `insert into customer_tags(tenant_id,name,name_key) values($1,$2,$2)`,
      [a.tenantId, 't'.repeat(65)],
    )).rejects.toMatchObject({ code: '23514' })

    // 1b. Security function proconfig (search_path=public, pg_temp)
    const procConfig = await pg.query<{ proname: string; proconfig: string[] | null }>(
      `select proname, proconfig from pg_proc
       where pronamespace = 'public'::regnamespace
         and proname in ('customer_policy_valid', 'check_customer_source')
       order by proname`,
    )
    expect(procConfig.rows).toEqual([
      { proname: 'check_customer_source', proconfig: ['search_path=public, pg_temp'] },
      { proname: 'customer_policy_valid', proconfig: ['search_path=public, pg_temp'] },
    ])

    // 2. sales_orders and work_orders credit_held currency & status CHECK constraints
    const insertSalesOrder = (
      customerId: string | null,
      status: string,
      creditHeld: string,
      creditCurrency: string | null,
    ) => pg.query(
      `insert into sales_orders(tenant_id,order_no,warehouse_id,customer_id,status,credit_held,credit_currency)
       values($1,$2,$3,$4,$5::sales_order_status,$6,$7)`,
      [a.tenantId, crypto.randomUUID(), a2.warehouseId, customerId, status, creditHeld, creditCurrency],
    )
    await expect(insertSalesOrder(custA, 'confirmed', '-1.000', 'KWD')).rejects.toMatchObject({ code: '23514' })
    await expect(insertSalesOrder(custA, 'confirmed', '1.000', 'USD')).rejects.toMatchObject({ code: '23514' })
    for (const c2 of ['SAR', 'AED', 'QAR']) {
      await expect(insertSalesOrder(custA, 'confirmed', '1.001', c2)).rejects.toMatchObject({ code: '23514' })
    }
    await expect(insertSalesOrder(null, 'confirmed', '1.000', 'KWD')).rejects.toMatchObject({ code: '23514' })
    await expect(insertSalesOrder(custA, 'confirmed', '1.000', null)).rejects.toMatchObject({ code: '23514' })
    for (const badStatus of ['draft', 'cancelled']) {
      await expect(insertSalesOrder(custA, badStatus, '1.000', 'KWD')).rejects.toMatchObject({ code: '23514' })
    }
    await insertSalesOrder(custA, 'confirmed', '1.250', 'SAR')
    await insertSalesOrder(custA, 'confirmed', '1.234', 'KWD')

    const saleId = crypto.randomUUID()
    await pg.query(
      `insert into sales(tenant_id,id,branch_id,invoice_no,customer_id,subtotal,total,status)
       values($1,$2,$3,$4,$5,10,10,'completed')`,
      [a.tenantId, saleId, a2.branchId, 'CHK-SALE-' + crypto.randomUUID().slice(0, 8), custA],
    )
    const insertWorkOrder = (
      customerId: string | null,
      status: string,
      creditHeld: string,
      creditCurrency: string | null,
      linkedSaleId: string | null = null,
    ) => pg.query(
      `insert into work_orders(tenant_id,order_no,branch_id,warehouse_id,customer_id,status,credit_held,credit_currency,sale_id)
       values($1,$2,$3,$4,$5,$6::work_order_status,$7,$8,$9)`,
      [a.tenantId, crypto.randomUUID(), a2.branchId, a2.warehouseId, customerId, status, creditHeld, creditCurrency, linkedSaleId],
    )
    await expect(insertWorkOrder(custA, 'confirmed', '-1.000', 'KWD')).rejects.toMatchObject({ code: '23514' })
    await expect(insertWorkOrder(custA, 'confirmed', '1.000', 'USD')).rejects.toMatchObject({ code: '23514' })
    for (const c2 of ['SAR', 'AED', 'QAR']) {
      await expect(insertWorkOrder(custA, 'confirmed', '1.001', c2)).rejects.toMatchObject({ code: '23514' })
    }
    await expect(insertWorkOrder(null, 'confirmed', '1.000', 'KWD')).rejects.toMatchObject({ code: '23514' })
    await expect(insertWorkOrder(custA, 'confirmed', '1.000', null)).rejects.toMatchObject({ code: '23514' })
    for (const badStatus of ['draft', 'cancelled']) {
      await expect(insertWorkOrder(custA, badStatus, '1.000', 'KWD')).rejects.toMatchObject({ code: '23514' })
    }
    await expect(insertWorkOrder(custA, 'confirmed', '1.000', 'KWD', saleId)).rejects.toMatchObject({ code: '23514' })
    await insertWorkOrder(custA, 'confirmed', '2.500', 'SAR', null)
    await insertWorkOrder(custA, 'confirmed', '1.234', 'KWD', null)

    // 3. customers block_status/display_reason, policy_version & customer_limit_range (NOT VALID) CHECK constraints
    await expect(pg.query(
      `insert into customers(tenant_id,name,policy_version) values($1,'Neg Version',-1)`,
      [a.tenantId],
    )).rejects.toMatchObject({ code: '23514' })
    await expect(pg.query(
      `update customers set policy_version = -1 where tenant_id = $1 and id = $2`,
      [a.tenantId, custA],
    )).rejects.toMatchObject({ code: '23514' })
    const limitConstraint = await pg.query<{ convalidated: boolean }>(
      `select convalidated from pg_constraint where conname = 'customer_limit_range'`,
    )
    expect(limitConstraint.rows).toEqual([{ convalidated: false }])
    await expect(pg.query(
      `insert into customers(tenant_id,name,block_status,display_reason) values($1,'Bad Active','active','payment_review')`,
      [a.tenantId],
    )).rejects.toMatchObject({ code: '23514' })
    for (const blocked of ['full', 'credit_only']) {
      await expect(pg.query(
        `insert into customers(tenant_id,name,block_status,display_reason) values($1,'Bad Null',$2,null)`,
        [a.tenantId, blocked],
      )).rejects.toMatchObject({ code: '23514' })
      await expect(pg.query(
        `insert into customers(tenant_id,name,block_status,display_reason) values($1,'Bad Reason',$2,'invalid_reason')`,
        [a.tenantId, blocked],
      )).rejects.toMatchObject({ code: '23514' })
    }
    await expect(pg.query(
      `insert into customers(tenant_id,name,credit_limit) values($1,'Neg Insert',-1)`,
      [a.tenantId],
    )).rejects.toMatchObject({ code: '23514' })
    await expect(pg.query(
      `update customers set credit_limit = -1 where tenant_id = $1 and id = $2`,
      [a.tenantId, custA],
    )).rejects.toMatchObject({ code: '23514' })
    await expect(pg.query(
      `update customers set credit_limit = 'NaN'::numeric where tenant_id = $1 and id = $2`,
      [a.tenantId, custA],
    )).rejects.toMatchObject({ code: '23514' })
    await pg.query(
      `insert into customers(tenant_id,name,block_status,display_reason)
       values($1,'Valid Full','full','payment_review'),($1,'Valid Credit','credit_only','contact_management')`,
      [a.tenantId],
    )

    // 4. Seed all 6 new tables for tenant A (branch a2) and tenant B (branch b1), verify receipt RLS
    const seedPolicyEvidence = async (
      tenantId: string,
      branchId: string,
      warehouseId: string,
      opening: { posProfileId: string },
      customerId: string,
      actorId: string,
      prefixHex: string,
      tagName: string,
    ) => {
      const orderId = crypto.randomUUID()
      const tagId = crypto.randomUUID()
      const deviceId = crypto.randomUUID()
      const credentialId = crypto.randomUUID()
      const grantId = crypto.randomUUID()
      const generationId = crypto.randomUUID()
      const before = { creditLimit: '100.000', blockStatus: 'active', displayReason: null, policyVersion: '0' }
      const after = { ...before, blockStatus: 'full', displayReason: 'payment_review', policyVersion: '1' }

      await pg.query(
        `insert into sales_orders(tenant_id,id,order_no,warehouse_id,customer_id,status)
         values($1,$2,$3,$4,$5,'confirmed')`,
        [tenantId, orderId, 'EV-' + prefixHex, warehouseId, customerId],
      )
      await pg.query(
        `insert into customer_policy_events(tenant_id,customer_id,version,actor_id,request_key,reason,"before","after",response)
         values($1,$2,1,$3,gen_random_uuid(),'policy test',$4::jsonb,$5::jsonb,$5::jsonb)`,
        [tenantId, customerId, actorId, JSON.stringify(before), JSON.stringify(after)],
      )
      await pg.query(
        `insert into customer_tags(tenant_id,id,name,name_key)
         values($1,$2,$3,normalize(casefold($3 COLLATE "pg_unicode_fast"),NFC))`,
        [tenantId, tagId, tagName],
      )
      await pg.query(
        `insert into customer_tag_links(tenant_id,customer_id,tag_id) values($1,$2,$3)`,
        [tenantId, customerId, tagId],
      )
      await pg.query(
        `insert into customer_order_operations(tenant_id,branch_id,actor_id,request_key,kind,source_id,customer_id,revision,binding,result)
         values($1,$2,$3,gen_random_uuid(),'sales-orders',$4,$5,1,
           '{"operation":"confirm","expectedRevision":"0","fingerprint":"ev"}'::jsonb,
           '{"revision":"1","status":200,"body":{},"intervals":[],"before":"0.000","after":"0.000","currency":"KWD","deferred":"0.000","stock":[]}'::jsonb)`,
        [tenantId, branchId, actorId, orderId, customerId],
      )
      await pg.query(
        `insert into customer_source_reviews(tenant_id,branch_id,kind,source_id,customer_id,event_version,actor_id,request_key,reason,decision,expected_revision,revision,payload,response)
         values($1,$2,'sales-orders',$3,$4,1,$5,gen_random_uuid(),'review ok','cancel',0,1,'{}'::jsonb,'{}'::jsonb)`,
        [tenantId, branchId, orderId, customerId, actorId],
      )
      const activityId = (await pg.query<{ id: string }>(
        `select activity_id as id from branches where tenant_id = $1 and id = $2`,
        [tenantId, branchId],
      )).rows[0].id
      const hex64 = prefixHex.toLowerCase().repeat(8)
      await pg.query(
        `insert into pos_offline_devices(id,tenant_id,branch_id,activity_id,pos_profile_id,label,receipt_prefix,public_key,key_thumbprint,enrolled_by)
         values($1,$2,$3,$4,$5,'Receipt Device',$6,'{}'::jsonb,$7,$8)`,
        [deviceId, tenantId, branchId, activityId, opening.posProfileId, prefixHex, hex64, actorId],
      )
      await pg.query(
        `insert into pos_offline_credentials(id,tenant_id,branch_id,device_id,user_id,credential_id,public_key,algorithm,user_handle,rp_id,origin)
         values($1,$2,$3,$4,$5,$6,'x',-7,'h','kitchen.test','https://kitchen.test')`,
        [credentialId, tenantId, branchId, deviceId, actorId, credentialId],
      )
      await pg.query(
        `insert into pos_offline_grants(id,tenant_id,branch_id,device_id,user_id,credential_id,credential_version,grant_version,signing_key_id,grant_digest,permissions,idle_minutes,expires_at)
         values($1,$2,$3,$4,$5,$6,1,1,'current',$7,'[]'::jsonb,5,now()+interval '24 hours')`,
        [grantId, tenantId, branchId, deviceId, actorId, credentialId, hex64],
      )
      await pg.query(
        `with d as (
           update pos_offline_devices set active_generation_id=$3, active_device_cap=10
           where tenant_id=$1 and id=$2 returning *
         )
         insert into pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by)
         select tenant_id,branch_id,id,active_generation_id,$4,$5,0,'KWD',10,10,10,$6 from d`,
        [tenantId, deviceId, generationId, grantId, customerId, actorId],
      )
      return { deviceId, generationId, grantId, branchId, orderId }
    }

    const evA = await seedPolicyEvidence(a.tenantId, a2.branchId, a2.warehouseId, openings[2], custA, cashier, 'AAAAAAAA', 'EraseTag')
    const evB = await seedPolicyEvidence(b.tenantId, b1.branchId, b1.warehouseId, openings[3], custB, foreign, 'BBBBBBBB', 'KeepTag')

    // 4b. check_customer_source() trigger on customer_order_operations and customer_source_reviews
    const custA2 = crypto.randomUUID()
    await pg.query(
      `insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Other A',100)`,
      [a.tenantId, custA2],
    )
    const beforeA2 = { creditLimit: '100.000', blockStatus: 'active', displayReason: null, policyVersion: '0' }
    const afterA2 = { ...beforeA2, blockStatus: 'full', displayReason: 'payment_review', policyVersion: '1' }
    await pg.query(
      `insert into customer_policy_events(tenant_id,customer_id,version,actor_id,request_key,reason,"before","after",response)
       values($1,$2,1,$3,gen_random_uuid(),'mismatch test',$4::jsonb,$5::jsonb,$5::jsonb)`,
      [a.tenantId, custA2, cashier, JSON.stringify(beforeA2), JSON.stringify(afterA2)],
    )
    const insertOp = (branchId: string, customerId: string) => pg.query(
      `insert into customer_order_operations(tenant_id,branch_id,actor_id,request_key,kind,source_id,customer_id,revision,binding,result)
       values($1,$2,$3,gen_random_uuid(),'sales-orders',$4,$5,2,
         '{"operation":"confirm","expectedRevision":"1","fingerprint":"mismatch"}'::jsonb,
         '{"revision":"2","status":200,"body":{},"intervals":[],"before":"0.000","after":"0.000","currency":"KWD","deferred":"0.000","stock":[]}'::jsonb)`,
      [a.tenantId, branchId, cashier, evA.orderId, customerId],
    )
    await expect(insertOp(a2.branchId, custA2)).rejects.toMatchObject({
      code: '23514',
      message: expect.stringMatching(/CUSTOMER_SOURCE_MISMATCH/),
    })
    await expect(insertOp(a1.branchId, custA)).rejects.toMatchObject({
      code: '23514',
      message: expect.stringMatching(/CUSTOMER_SOURCE_MISMATCH/),
    })
    const insertReview = (branchId: string, customerId: string) => pg.query(
      `insert into customer_source_reviews(tenant_id,branch_id,kind,source_id,customer_id,event_version,actor_id,request_key,reason,decision,expected_revision,revision,payload,response)
       values($1,$2,'sales-orders',$3,$4,1,$5,gen_random_uuid(),'mismatch review','cancel',0,1,'{}'::jsonb,'{}'::jsonb)`,
      [a.tenantId, branchId, evA.orderId, customerId, cashier],
    )
    await expect(insertReview(a2.branchId, custA2)).rejects.toMatchObject({
      code: '23514',
      message: expect.stringMatching(/CUSTOMER_SOURCE_MISMATCH/),
    })
    await expect(insertReview(a1.branchId, custA)).rejects.toMatchObject({
      code: '23514',
      message: expect.stringMatching(/CUSTOMER_SOURCE_MISMATCH/),
    })

    // 4c. policy_grant_key unique index: verify catalog metadata, FK enforcement, and
    // duplicate rejection (offline_assignment_guard rejects direct inserts with reconciled_at set,
    // while active rows hit offline_credit_active first, so duplicate insert runs in a rolled-back
    // transaction with session_replication_role = 'replica').
    const policyGrantIdx = await pg.query<{
      indisunique: boolean
      indpred: string | null
      indexdef: string
    }>(
      `select i.indisunique, pg_get_expr(i.indpred, i.indrelid) as indpred, pg_get_indexdef(i.indexrelid) as indexdef
       from pg_index i
       join pg_class c on c.oid = i.indexrelid
       where c.relname = 'policy_grant_key'`,
    )
    expect(policyGrantIdx.rows).toHaveLength(1)
    expect(policyGrantIdx.rows[0].indisunique).toBe(true)
    expect(policyGrantIdx.rows[0].indpred).toBeNull()
    expect(policyGrantIdx.rows[0].indexdef).toContain(
      '(tenant_id, branch_id, device_id, generation_id, customer_id, grant_id)',
    )
    await expect(pg.query(
      `insert into pos_offline_policy_receipts(tenant_id,branch_id,device_id,generation_id,customer_id,grant_id,policy_version,high_water,receipt)
       values($1,$2,$3,$4,$5,$6,0,0,'{"snapshot":"s","prefixDigest":"d","previous":null,"acknowledgment":"pending"}'::jsonb)`,
      [a.tenantId, evA.branchId, evA.deviceId, evA.generationId, custA, crypto.randomUUID()],
    )).rejects.toMatchObject({
      code: '23503',
      constraint: 'pos_offline_policy_receipts_allocation_fk',
    })
    const releasedGenId = crypto.randomUUID()
    await expect(pg.transaction(async (tx) => {
      await tx.exec("SET LOCAL session_replication_role = 'replica'")
      const insertReleasedAlloc = () => tx.query(
        `insert into pos_offline_credit_allocations(
           tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,
           state,settings_revision,currency,customer_cap,device_cap,assigned_amount,
           consumed_amount,released_amount,assigned_by,assigned_at,reconciled_at,archived_at,archived_by
         ) values(
           $1,$2,$3,$4,$5,$6,
           'released',0,'KWD',10,10,10,
           0,10,$7,now(),now(),now(),$7
         )`,
        [a.tenantId, evA.branchId, evA.deviceId, releasedGenId, evA.grantId, custA, cashier],
      )
      await insertReleasedAlloc()
      await tx.exec('SAVEPOINT dup_policy_grant_key')
      await expect(insertReleasedAlloc()).rejects.toMatchObject({
        code: '23505',
        constraint: 'policy_grant_key',
      })
      await tx.exec('ROLLBACK TO SAVEPOINT dup_policy_grant_key')
      throw new Error('rollback_policy_grant_key')
    })).rejects.toThrow('rollback_policy_grant_key')

    // 4d. customer_alert_once partial unique index on pos_offline_action_events
    const alertActionId = crypto.randomUUID()
    await pg.query(
      `insert into pos_offline_actions(
         id,tenant_id,branch_id,device_id,grant_id,user_id,pos_profile_id,pos_opening_entry_id,warehouse_id,
         client_order_id,device_sequence,idempotency_key,operation,origin,command_digest,request_body,depends_on,
         snapshot_id,captured_at,state
       ) values(
         $1,$2,$3,$4,$5,$6,$7,$8,$9,
         gen_random_uuid(),1,gen_random_uuid(),'order.create','online',$10,'{}'::jsonb,'[]'::jsonb,
         gen_random_uuid(),now(),'confirmed'
       )`,
      [
        alertActionId, a.tenantId, evA.branchId, evA.deviceId, evA.grantId, cashier,
        openings[2].posProfileId, openings[2].id, a2.warehouseId, '0'.repeat(64),
      ],
    )
    const insertAlert = () => pg.query(
      `insert into pos_offline_action_events(tenant_id,branch_id,action_id,event_type,details)
       values($1,$2,$3,'customer_block_sale_honored','{}'::jsonb)`,
      [a.tenantId, evA.branchId, alertActionId],
    )
    await insertAlert()
    await expect(insertAlert()).rejects.toMatchObject({
      code: '23505',
      constraint: 'customer_alert_once',
    })

    const insertReceipt = (tenantId: string, ev: { branchId: string; deviceId: string; generationId: string; grantId: string }, customerId: string) =>
      pg.query(
        `insert into pos_offline_policy_receipts(tenant_id,branch_id,device_id,generation_id,customer_id,grant_id,policy_version,high_water,receipt)
         values($1,$2,$3,$4,$5,$6,0,0,'{"snapshot":"s","prefixDigest":"d","previous":null,"acknowledgment":"pending"}'::jsonb)`,
        [tenantId, ev.branchId, ev.deviceId, ev.generationId, customerId, ev.grantId],
      )

    await pg.exec('set role app_user')
    await pg.query(
      `select set_config('app.tenant_id',$1,false),set_config('app.branch_ids',$2,false)`,
      [a.tenantId, a2.branchId],
    )
    await insertReceipt(a.tenantId, evA, custA)
    expect((await pg.query('select tenant_id, branch_id, customer_id from pos_offline_policy_receipts')).rows)
      .toEqual([{ tenant_id: a.tenantId, branch_id: a2.branchId, customer_id: custA }])
    await pg.query(`select set_config('app.branch_ids',$1,false)`, [a1.branchId])
    expect((await pg.query('select * from pos_offline_policy_receipts')).rows).toEqual([])
    await expect(insertReceipt(b.tenantId, evB, custB)).rejects.toMatchObject({ code: '42501' })
    await pg.exec('reset role')
    await pg.query(`select set_config('app.tenant_id','',false),set_config('app.branch_ids','',false)`)
    await insertReceipt(b.tenantId, evB, custB)
    // Re-read under tenant a / branch a2 to prove tenant b's receipt stays invisible to tenant a
    await pg.exec('set role app_user')
    await pg.query(
      `select set_config('app.tenant_id',$1,false),set_config('app.branch_ids',$2,false)`,
      [a.tenantId, a2.branchId],
    )
    expect((await pg.query('select tenant_id, branch_id, customer_id from pos_offline_policy_receipts')).rows)
      .toEqual([{ tenant_id: a.tenantId, branch_id: a2.branchId, customer_id: custA }])
    await pg.exec('reset role')
    await pg.query(`select set_config('app.tenant_id','',false),set_config('app.branch_ids','',false)`)

    // 5. cascadeDeleteTenant erasure order across all 6 new tables
    const policyTables = [
      'customer_source_reviews',
      'customer_order_operations',
      'pos_offline_policy_receipts',
      'customer_tag_links',
      'customer_tags',
      'customer_policy_events',
    ] as const
    const snapshotTables = [
      ...policyTables,
      'customers',
      'pos_offline_devices',
      'pos_offline_credit_allocations',
    ] as const
    const snapshotRows = async (tenantId: string) =>
      Object.fromEntries(await Promise.all(snapshotTables.map(async (table) => [
        table,
        (await pg.query(`select to_jsonb(t) as row from ${table} t where tenant_id = $1 order by to_jsonb(t)::text`, [tenantId])).rows,
      ])))
    const beforeA = await snapshotRows(a.tenantId)
    const beforeB = await snapshotRows(b.tenantId)
    for (const table of snapshotTables) {
      expect(beforeA[table].length).toBeGreaterThan(0)
      expect(beforeB[table].length).toBeGreaterThan(0)
    }

    // DT-OFFLINE-CREDIT: permanent pos_offline_credit_allocations fails closed (RESTRICT + full rollback),
    // while all 6 new 0188 tables are still scheduled for deletion in FK-safe order before customers.
    recordedStatements.length = 0
    await expect(cascadeDeleteTenant(a.tenantId)).rejects.toMatchObject({
      cause: expect.objectContaining({ constraint: 'offline_credit_customer_fk' }),
    })

    const firstDelete = (table: string) => {
      const pattern = new RegExp(`^\\s*delete\\s+from\\s+"?${table}"?\\b`, 'i')
      const idx = recordedStatements.findIndex((s) => pattern.test(s))
      expect(idx).toBeGreaterThanOrEqual(0)
      return idx
    }
    expect(firstDelete('customer_tag_links')).toBeLessThan(firstDelete('customer_tags'))
    expect(firstDelete('customer_source_reviews')).toBeLessThan(firstDelete('customer_policy_events'))
    for (const table of policyTables) {
      expect(firstDelete(table)).toBeLessThan(firstDelete('customers'))
    }
    expect(await snapshotRows(a.tenantId)).toEqual(beforeA)
    expect(await snapshotRows(b.tenantId)).toEqual(beforeB)
    expect((await pg.query('select 1 from tenants where id = $1', [a.tenantId])).rows).toHaveLength(1)
  } finally {
    try {
      await closeAllPools()
    } finally {
      activePg = undefined
      await pg.close()
    }
  }
}, 90000)

it('matches 0187 -> 0188 Drizzle snapshot metadata and exact deltas', () => {
  const metaDir = path.join(process.cwd(), 'drizzle', 'meta')
  const s87 = JSON.parse(fs.readFileSync(path.join(metaDir, '0187_snapshot.json'), 'utf8'))
  const s88 = JSON.parse(fs.readFileSync(path.join(metaDir, '0188_snapshot.json'), 'utf8'))
  const counts = (snapshot: {
    id: string
    prevId: string
    tables: Record<string, {
      columns?: Record<string, { generated?: unknown; default?: unknown }>
      checkConstraints?: Record<string, unknown>
      foreignKeys?: Record<string, unknown>
      indexes?: Record<string, unknown>
      uniqueConstraints?: Record<string, unknown>
      compositePrimaryKeys?: Record<string, unknown>
    }>
  }) => {
    const tables = Object.values(snapshot.tables)
    const cols = tables.flatMap((t) => Object.values(t.columns ?? {}))
    const sum = (key: 'checkConstraints' | 'foreignKeys' | 'indexes' | 'uniqueConstraints' | 'compositePrimaryKeys') =>
      tables.reduce((acc, t) => acc + Object.keys(t[key] ?? {}).length, 0)
    return {
      tables: tables.length,
      columns: cols.length,
      generated: cols.filter((c) => Boolean(c.generated)).length,
      defaults: cols.filter((c) => c.default !== undefined).length,
      checkConstraints: sum('checkConstraints'),
      foreignKeys: sum('foreignKeys'),
      indexes: sum('indexes'),
      uniqueConstraints: sum('uniqueConstraints'),
      compositePrimaryKeys: sum('compositePrimaryKeys'),
    }
  }
  expect(s87.id).toBe('07011323-396b-4b45-9548-180f5daf1638')
  expect(s88.prevId).toBe(s87.id)
  expect(s88.id).toBe('023834c1-9139-4140-b718-2c1267b063cc')
  const before = counts(s87)
  const after = counts(s88)
  expect(after).toEqual({
    tables: 281,
    columns: 4213,
    generated: 15,
    defaults: 1261,
    checkConstraints: 401,
    foreignKeys: 1001,
    indexes: 646,
    uniqueConstraints: 151,
    compositePrimaryKeys: 14,
  })
  expect({
    tables: after.tables - before.tables,
    columns: after.columns - before.columns,
    generated: after.generated - before.generated,
    defaults: after.defaults - before.defaults,
    checkConstraints: after.checkConstraints - before.checkConstraints,
    foreignKeys: after.foreignKeys - before.foreignKeys,
    indexes: after.indexes - before.indexes,
    uniqueConstraints: after.uniqueConstraints - before.uniqueConstraints,
    compositePrimaryKeys: after.compositePrimaryKeys - before.compositePrimaryKeys,
  }).toEqual({
    tables: 6,
    columns: 89,
    generated: 11,
    defaults: 25,
    checkConstraints: 44,
    foreignKeys: 30,
    indexes: 14,
    uniqueConstraints: 7,
    compositePrimaryKeys: 6,
  })
})

it('rejects no-op policy transitions, mismatched stored responses and duplicate (tenant, customer, version)', async () => {
  const pg = await createMigratedPglite()
  try {
    const { a, cashier } = await seedRestaurantFixture(pg)
    const customerId = crypto.randomUUID()
    await pg.query(`insert into customers(tenant_id,id,name) values($1,$2,'Event Constraints')`,
      [a.tenantId, customerId])
    const before = { creditLimit: null, blockStatus: 'active', displayReason: null, policyVersion: '0' }
    const after = { ...before, creditLimit: '12.000', policyVersion: '1' }
    const insertEvent = (version: number, requestKey: string, b: object, af: object, response: object) =>
      pg.query(`insert into customer_policy_events
        (tenant_id,customer_id,version,actor_id,request_key,reason,"before","after",response)
        values($1,$2,$3,$4,$5,'audit reason',$6::jsonb,$7::jsonb,$8::jsonb)`,
        [a.tenantId, customerId, version, cashier, requestKey,
          JSON.stringify(b), JSON.stringify(af), JSON.stringify(response)])

    // T003: a transition that steps policy_version while every policy field is unchanged is a no-op.
    const noopBefore = { creditLimit: null, blockStatus: 'active', displayReason: null, policyVersion: '0' }
    const noopAfter = { ...noopBefore, policyVersion: '1' }
    await expect(insertEvent(1, crypto.randomUUID(), noopBefore, noopAfter, noopAfter))
      .rejects.toMatchObject({ code: '23514' })

    // T003: stored response is allowlisted to after or after with the single warning.
    await expect(insertEvent(1, crypto.randomUUID(), before, after, { ...after, creditLimit: '13.000' }))
      .rejects.toMatchObject({ code: '23514' })
    await expect(insertEvent(1, crypto.randomUUID(), before, after, { ...after, warning: 'OTHER' }))
      .rejects.toMatchObject({ code: '23514' })

    const valid = { ...after, warning: 'CREDIT_EXPOSURE_ABOVE_LIMIT' }
    await insertEvent(1, crypto.randomUUID(), before, after, valid)
    // T003: duplicate (tenant, customer, version) is a raw primary-key 23505, no conflict suppression.
    await expect(insertEvent(1, crypto.randomUUID(), before, after, after))
      .rejects.toMatchObject({ code: '23505' })
    expect((await pg.query(
      `select version::text as version, "after" as after, response
       from customer_policy_events where tenant_id=$1 and customer_id=$2`,
      [a.tenantId, customerId],
    )).rows).toEqual([{ version: '1', after, response: valid }])
  } finally { await pg.close() }
}, 90000)

it('rejects a duplicate offline policy receipt owner key as raw 23505 without conflict suppression', async () => {
  const pg = await createMigratedPglite()
  try {
    const { a, a1, cashier, openings } = await seedRestaurantFixture(pg)
    const customerId = crypto.randomUUID()
    const deviceId = crypto.randomUUID()
    const credentialId = crypto.randomUUID()
    const grantId = crypto.randomUUID()
    const generationId = crypto.randomUUID()
    const keyThumbprint = 'c'.repeat(64)
    const activityId = (await pg.query<{ activity_id: string }>(
      `select activity_id from branches where tenant_id=$1 and id=$2`,
      [a.tenantId, a1.branchId],
    )).rows[0].activity_id
    await pg.query(`insert into customers(tenant_id,id,name) values($1,$2,'Receipt Owner')`,
      [a.tenantId, customerId])
    await pg.query(`insert into pos_offline_devices(id,tenant_id,branch_id,activity_id,pos_profile_id,label,
      receipt_prefix,public_key,key_thumbprint,enrolled_by)
      values($1,$2,$3,$4,$5,'Receipt Device','CCCCCCCC','{}'::jsonb,$6,$7)`,
      [deviceId, a.tenantId, a1.branchId, activityId, openings[0].posProfileId, keyThumbprint, cashier])
    await pg.query(`insert into pos_offline_credentials(id,tenant_id,branch_id,device_id,user_id,credential_id,
      public_key,algorithm,user_handle,rp_id,origin)
      values($1,$2,$3,$4,$5,$6,'x',-7,'h','policy.test','https://policy.test')`,
      [credentialId, a.tenantId, a1.branchId, deviceId, cashier, credentialId])
    await pg.query(`insert into pos_offline_grants(id,tenant_id,branch_id,device_id,user_id,credential_id,
      credential_version,grant_version,signing_key_id,grant_digest,permissions,idle_minutes,expires_at)
      values($1,$2,$3,$4,$5,$6,1,1,'current',$7,'[]'::jsonb,5,now()+interval '24 hours')`,
      [grantId, a.tenantId, a1.branchId, deviceId, cashier, credentialId, keyThumbprint])
    await pg.query(`with d as (
        update pos_offline_devices set active_generation_id=$3, active_device_cap=10
        where tenant_id=$1 and id=$2 returning *
      )
      insert into pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,
        settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by)
      select tenant_id,branch_id,id,active_generation_id,$4,$5,0,'KWD',10,10,10,$6 from d`,
      [a.tenantId, deviceId, generationId, grantId, customerId, cashier])

    const insertReceipt = () => pg.query(
      `insert into pos_offline_policy_receipts(tenant_id,branch_id,device_id,generation_id,customer_id,grant_id,
        policy_version,high_water,receipt)
       values($1,$2,$3,$4,$5,$6,0,0,
         '{"snapshot":"s","prefixDigest":"d","previous":null,"acknowledgment":"pending"}'::jsonb)`,
      [a.tenantId, a1.branchId, deviceId, generationId, customerId, grantId],
    )
    await insertReceipt()
    // Raw second INSERT: the owner primary key itself must reject it with 23505.
    await expect(insertReceipt()).rejects.toMatchObject({
      code: '23505',
      constraint: 'pos_offline_policy_receipts_owner_pk',
    })
    expect((await pg.query(
      `select count(*)::int as count from pos_offline_policy_receipts
       where tenant_id=$1 and device_id=$2 and generation_id=$3 and customer_id=$4`,
      [a.tenantId, deviceId, generationId, customerId],
    )).rows).toEqual([{ count: 1 }])
  } finally { await pg.close() }
}, 90000)

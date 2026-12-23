/** @jest-environment node */
import { applyJournaledMigration, createMigratedPglite } from '../test-support/replay-migrations'
import { seedRestaurantFixture } from '../test-support/restaurant-fixture'

it('upgrades without a backfill, rolls back and protects tenant evidence under app_user', async () => {
  const pg = await createMigratedPglite({ until: '0184_uom_legacy_lines_unguarded' })
  try {
    const { a, b, a1, a2, cashier, foreign } = await seedRestaurantFixture(pg)
    const id = crypto.randomUUID()
    const order = crypto.randomUUID()
    await pg.query(`insert into customers(tenant_id,id,name,credit_limit)
      values($1,$2,'A',null),($3,gen_random_uuid(),'B',0)`, [a.tenantId,id,b.tenantId])
    await pg.query(`insert into sales_orders(tenant_id,id,order_no,warehouse_id,customer_id,status)
      values($1,$2,'old',$3,$4,'confirmed')`, [a.tenantId,order,a2.warehouseId,id])
    const tag = '0185_customer_credit_tags_block'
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

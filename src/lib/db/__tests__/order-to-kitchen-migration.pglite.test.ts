/** @jest-environment node */
import type { Transaction } from '@electric-sql/pglite'
import { applyJournaledMigration, applyPendingMigrations, createMigratedPglite } from '../test-support/replay-migrations'
import { seedRestaurantFixture } from '../test-support/restaurant-fixture'

jest.setTimeout(120000)
const predecessor = '0165_salon_staff_documents'
const migration = '0166_restaurant_kitchen_integrity'

it('links provable tables and preserves edited legacy quantities and duplicate history across tenants', async () => {
  const pg = await createMigratedPglite({ until: predecessor })
  try {
    const f = await seedRestaurantFixture(pg)
    for (const site of [f.a1, f.b1]) {
      const { tenantId, id } = site.order
      await pg.query("insert into restaurant_tables(tenant_id,name,status) values ($1,'T1','occupied')", [tenantId])
      await pg.query(`update restaurant_orders set order_type='dine_in',
        table_id=(select id from restaurant_tables where tenant_id=$1) where tenant_id=$1 and id=$2`, [tenantId, id])
      await pg.query(`insert into restaurant_orders(tenant_id,branch_id,order_no,order_type)
        values ($1,$2,'unassigned','takeaway')`, [tenantId, site.branchId])
      await pg.query(`insert into kitchen_orders(tenant_id,restaurant_order_id)
        select $1,$2 from generate_series(1, $3::int)`, [tenantId, id, site === f.a1 ? 3 : 4])
      await pg.query(`insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,status)
        select tenant_id,id,$2,'preparing' from kitchen_orders where tenant_id=$1 order by id offset 1`, [tenantId, site.line.id])
      await pg.query('update restaurant_order_items set quantity=3 where tenant_id=$1 and id=$2', [tenantId, site.line.id])
    }
    const history = async () => (await pg.query(`select k.id, i.id as allocation,i.status,l.quantity
      from kitchen_orders k left join kitchen_order_items i on i.kitchen_order_id=k.id and i.tenant_id=k.tenant_id
      left join restaurant_order_items l on l.id=i.restaurant_order_item_id and l.tenant_id=i.tenant_id order by k.id`)).rows
    const before = await history()
    expect(before).toHaveLength(7)
    const notices: string[] = []
    await applyPendingMigrations(pg, predecessor, (tx, tag) => applyJournaledMigration({
      exec: sql => (tx as Transaction).exec(sql, { onNotice: n => notices.push(String(n.message)) }),
    }, tag))
    for (const [tenant, count] of [[f.a.tenantId, 1], [f.b.tenantId, 2]] as const) {
      const messages = notices.filter(message => message.includes(tenant))
      expect(messages).toHaveLength(1)
      expect(messages[0].replace(tenant, '').match(/\d+/g)).toEqual([String(count)])
      expect(messages[0]).not.toMatch(/Hummus|kitchen-[ab]|T1/)
    }
    const verify = async () => {
      expect(await history()).toEqual(before)
      expect((await pg.query('select id from kitchen_orders where batch_no is not null')).rows).toEqual([])
      expect((await pg.query(`select id from kitchen_order_items where submitted_quantity is not null
        or legacy_baseline_quantity is not null`)).rows).toEqual([])
      expect((await pg.query("select id from restaurant_orders where order_no='unassigned'")).rows).toHaveLength(2)
      for (const site of [f.a1, f.b1]) {
        expect((await pg.query('select current_order_id from restaurant_tables where tenant_id=$1', [site.order.tenantId])).rows)
          .toEqual([{ current_order_id: site.order.id }])
      }
    }
    await verify()
    await pg.transaction(tx => applyJournaledMigration(tx, migration))
    await verify()
    await expect(pg.query('update kitchen_order_items set submitted_quantity=-1 where tenant_id=$1', [f.a.tenantId]))
      .rejects.toMatchObject({ code: '23514' })
    await expect(pg.query('update kitchen_order_items set restaurant_order_item_id=$1 where tenant_id=$2', [f.b1.line.id, f.a.tenantId]))
      .rejects.toMatchObject({ code: '23503' })
    await pg.query('delete from restaurant_orders where tenant_id=$1 and id=$2', [f.a.tenantId, f.a1.order.id])
    expect((await pg.query('select current_order_id from restaurant_tables where tenant_id=$1', [f.a.tenantId])).rows)
      .toEqual([{ current_order_id: null }])
    expect(await history()).toHaveLength(4)
    expect((await pg.query('select id from kitchen_order_items where tenant_id=$1', [f.a.tenantId])).rows).toEqual([])
    expect((await pg.query(`select condeferrable,condeferred from pg_constraint
      where confrelid='restaurant_orders'::regclass and conrelid='sales'::regclass
        and conname='sales_restaurant_order_id_fkey'`)).rows)
      .toEqual([{ condeferrable: true, condeferred: true }])
  } finally {
    await pg.close()
  }
})

it('retains daily withdrawal facts after opening removal and scopes them by tenant and branch', async () => {
  const pg = await createMigratedPglite()
  try {
    const f = await seedRestaurantFixture(pg)
    for (const [site, opening] of [[f.a1, f.openings[0]], [f.a2, f.openings[2]], [f.b1, f.openings[3]]] as const) {
      await pg.query(`with batch as (
        insert into kitchen_orders(tenant_id,restaurant_order_id,batch_no) values ($1,$2,1) returning id
      ), allocation as (
        insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity)
        select $1,id,$3,1 from batch returning id
      ) insert into restaurant_order_item_voids(tenant_id,branch_id,correction_id,restaurant_order_id,
        restaurant_order_item_id,kitchen_order_item_id,quantity,unit_price,value,reason,voided_by,voided_at,pos_opening_entry_id)
        select $1,$4,gen_random_uuid(),$2,$3,id,1,1.250,1.250,'Mistake',$5,now(),$6 from allocation`,
      [site.order.tenantId, site.order.id, site.line.id, site.branchId, opening.userId, opening.id])
    }
    const audit = async () => (await pg.query<{ pos_opening_entry_id: string | null }>('select * from restaurant_order_item_voids order by id')).rows
    const before = await audit()
    expect(before).toHaveLength(3)
    const opening = f.openings[0].id
    await pg.query('delete from pos_opening_entries where tenant_id=$1 and id=$2', [f.a.tenantId, opening])
    expect(await audit()).toEqual(before.map(row => row.pos_opening_entry_id === opening
      ? { ...row, pos_opening_entry_id: null } : row))
    await pg.transaction(async tx => {
      await tx.exec('set local role app_user')
      await tx.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids',$2,true)",
        [f.a.tenantId, f.a1.branchId])
      expect((await tx.query('select restaurant_order_id from restaurant_order_item_voids')).rows)
        .toEqual([{ restaurant_order_id: f.a1.order.id }])
    })
  } finally {
    await pg.close()
  }
})

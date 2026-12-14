/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { applyJournaledMigration, applyPendingMigrations, createMigratedPglite } from '../test-support/replay-migrations'
import { seedRestaurantFixture } from '../test-support/restaurant-fixture'

const predecessor = '0165_salon_staff_documents'
jest.setTimeout(120000)

async function snapshot(pg: PGlite) {
  const tables = ['restaurant_tables', 'restaurant_orders', 'restaurant_order_items', 'kitchen_orders',
    'kitchen_order_items', 'sales', 'sale_items']
  const data: Record<string, unknown> = {}
  for (const table of tables) {
    data[table] = (await pg.query('select * from ' + table + ' order by id')).rows
  }
  const columns = await pg.query(`select table_name, column_name, data_type, is_nullable, column_default
    from information_schema.columns where table_schema='public' order by table_name, ordinal_position`)
  const keys = await pg.query(`select conname,pg_get_constraintdef(oid) as definition from pg_constraint
    where connamespace='public'::regnamespace order by conrelid,conname`)
  const indexes = await pg.query("select indexdef from pg_indexes where schemaname='public' order by indexname")
  return { data, columns: columns.rows, keys: keys.rows, indexes: indexes.rows }
}

it.each(['ambiguous', 'empty', 'ancestry', 'sale', 'late'])('rolls back %s failure for both tenants', async scenario => {
  const pg = await createMigratedPglite({ until: predecessor })
  try {
    const { a1, a2, b1 } = await seedRestaurantFixture(pg)
    for (const site of [a1, b1]) {
      const { tenantId, id } = site.order
      await pg.query("insert into restaurant_tables(tenant_id,name,status) values ($1,'T1','occupied')", [tenantId])
      await pg.query(`update restaurant_orders set order_type='dine_in',
        table_id=(select id from restaurant_tables where tenant_id=$1) where tenant_id=$1 and id=$2`, [tenantId, id])
    }
    const { tenantId, id } = a1.order
    if (scenario === 'ambiguous') {
      await pg.query(`update restaurant_orders set order_type='dine_in',
        table_id=(select id from restaurant_tables where tenant_id=$1) where tenant_id=$1 and id=$2`, [tenantId, a2.order.id])
    }
    if (scenario === 'empty') {
      await pg.query('delete from restaurant_order_items where tenant_id=$1 and order_id=$2', [tenantId, id])
      await pg.query("update restaurant_tables set status='available' where tenant_id=$1", [tenantId])
    }
    if (scenario === 'ancestry') {
      await pg.query(`with batch as (
        insert into kitchen_orders(tenant_id,restaurant_order_id) values ($1,$2) returning id
      ) insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id)
        select $1,id,$3 from batch`, [tenantId, id, b1.line.id])
    }
    if (scenario === 'sale') {
      await pg.query(`with invoice as (
        insert into sales(tenant_id,branch_id,invoice_no,restaurant_order_id) values ($1,$2,'INV-A',$3) returning id
      ) update restaurant_orders set sale_id=(select id from invoice) where tenant_id=$1 and id=$4`,
      [tenantId, a2.branchId, a2.order.id, id])
    }
    const before = await snapshot(pg)
    const attempt = applyPendingMigrations(pg, predecessor, async (tx, tag) => {
      await applyJournaledMigration(tx, tag)
      if (scenario === 'late' && tag === '0166_restaurant_kitchen_integrity') {
        await tx.exec('select 1 / 0')
      }
    })
    await expect(attempt).rejects.toThrow(scenario === 'late' ? /division by zero/ : /0166_restaurant_kitchen_integrity/)
    expect(await snapshot(pg)).toEqual(before)
  } finally {
    await pg.close()
  }
})

/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { cascadeDeleteTenant } from '../delete-tenant'
import { allocateFixture, issueFixture } from '@/lib/db/test-support/split-ancestry'

let pg: PGlite
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => {
    const pool = pgliteAsPool(pg)
    return {
      ...pool,
      query: async (q: string, values?: unknown[]) => (await pool.connect()).query(q, values),
    }
  },
  getTenantPool: () => pgliteAsPool(pg),
  closeSharedPool: jest.fn(),
}))


it('erases issued and open allocations together only for the selected tenant', async () => {
  pg = await createMigratedPglite()
  try {
    const { deletion, b1, foreign, openings } = await seedRestaurantFixture(pg)
    const target = await deletion.branch('D1')
    const manager = await deletion.actor('manager')
    for (const site of [target, b1]) {
      await pg.query(`with t as (
        insert into restaurant_tables(tenant_id,name,status,current_order_id,occupied_at)
        values ($1,'T1','occupied',$2,now()) returning id
      ) update restaurant_orders set table_id=t.id,order_type='dine_in' from t
        where restaurant_orders.tenant_id=$1 and restaurant_orders.id=$2`, [site.order.tenantId, site.order.id])
      const id = await allocateFixture(pg, site.order.id, site === target ? manager : foreign)
      await pg.query(issueFixture, [id, 'SPLIT-' + site.order.id])
      if(site===b1){
        await pg.query(`insert into payments(tenant_id,branch_id,sale_id,method,amount,pos_opening_entry_id)
          select tenant_id,branch_id,id,'cash',total,$1 from sales where restaurant_bill_part_id=$2`,[openings[3].id,id])
      }
    }
    const history = async () => (await pg.query(`select p.*,l.*,s.invoice_no from restaurant_bill_parts p
      join restaurant_bill_part_lines l on l.tenant_id=p.tenant_id and l.part_id=p.id
      left join sales s on s.tenant_id=p.tenant_id and s.restaurant_bill_part_id=p.id
      where p.tenant_id=$1 order by p.part_no,l.id`,[b1.order.tenantId])).rows
    const before = await history()
    try {
      await cascadeDeleteTenant(deletion.tenantId)
    } catch (error) {
      expect(error).toMatchObject({cause:{code:'23503',constraint:'tenant_usage_tenant_id_fkey'}})
      await pg.exec('ALTER TABLE tenant_usage DISABLE TRIGGER track_storage')
      await cascadeDeleteTenant(deletion.tenantId)
    }
    expect(await history()).toEqual(before)
    expect((await pg.query('select tenant_id from payments where pos_opening_entry_id=$1',[openings[3].id])).rows)
      .toEqual([{tenant_id:b1.order.tenantId}])
    for (const table of ['restaurant_bill_parts', 'restaurant_bill_part_lines', 'sales']) {
      const rows = await pg.query('select tenant_id from ' + table + ' where tenant_id in ($1,$2)',
        [deletion.tenantId, b1.order.tenantId])
      expect(rows.rows).toEqual(Array(table === 'sales' ? 1 : 2).fill({ tenant_id: b1.order.tenantId }))
    }
  } finally {
    await pg.close()
  }
}, 240_000)

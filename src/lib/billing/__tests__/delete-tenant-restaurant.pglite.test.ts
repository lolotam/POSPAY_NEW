/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { cascadeDeleteTenant } from '../delete-tenant'
import { UnsettledOnlinePaymentsError } from '@/lib/payments/gateways/tenant-online-payments'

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

async function history(tenantId: string) {
  const state: Record<string, unknown[]> = {}
  for (const table of ['restaurant_orders', 'restaurant_tables', 'restaurant_order_items', 'reservations',
    'kitchen_orders', 'kitchen_order_items', 'restaurant_order_item_voids', 'sales', 'sale_items',
    'sale_item_performers', 'activity_logs']) {
    state[table] = (await pg.query('select * from ' + table + ' where tenant_id=$1 order by id', [tenantId])).rows
  }
  return state
}

it('protects linked bills and unsettled money, then erases only the eligible restaurant', async () => {
  pg = await createMigratedPglite()
  try {
    const { deletion, b1, foreign } = await seedRestaurantFixture(pg)
    const target = await deletion.branch('D1')
    const actor = await deletion.actor('manager')
    const saleId = crypto.randomUUID()
    for (const site of [target, b1]) {
      const { tenantId, id } = site.order
      const user = site === target ? actor : foreign
      const invoice = site === target ? saleId : crypto.randomUUID()
      await pg.query(`with t as (
        insert into restaurant_tables(tenant_id,name,status,current_order_id,occupied_at)
        values ($1,'T1','occupied',$2,now()) returning id
      ) update restaurant_orders set table_id=t.id,order_type='dine_in' from t
        where restaurant_orders.tenant_id=$1 and restaurant_orders.id=$2`, [tenantId, id])
      await pg.query(`insert into reservations(tenant_id,table_id,reservation_date,reservation_time)
        select tenant_id,id,current_date,'18:00' from restaurant_tables where tenant_id=$1`, [tenantId])
      await pg.query(`insert into activity_logs(tenant_id,user_id,action,entity_type,entity_id,metadata)
        values ($1,$2,'update','restaurant_order_item',$3,jsonb_build_object('restaurantOrderId',$4::uuid,
          'oldUnitPrice','1.000','newUnitPrice','1.250'))`, [tenantId, user, site.line.id, id])
      const paid = crypto.randomUUID()
      await pg.query(`insert into restaurant_orders(tenant_id,id,branch_id,order_no,status,order_type,total)
        values ($1,$2,$3,'history','completed','takeaway',1.250)`, [tenantId, paid, site.branchId])
      await pg.query(`insert into sales(tenant_id,id,branch_id,invoice_no,restaurant_order_id,status,total,paid_amount)
        values ($1,$2,$3,'S-1',$4,'completed',1.250,1.250)`, [tenantId, invoice, site.branchId, paid])
      await pg.query('update restaurant_orders set sale_id=$1 where tenant_id=$2 and id=$3', [invoice, tenantId, paid])
      await pg.query(`with line as (
        insert into restaurant_order_items(tenant_id,order_id,item_name,quantity,unit_price)
        values ($1,$2,'Dinner',1,1.250) returning id
      ), sold as (
        insert into sale_items(tenant_id,sale_id,item_name,quantity,unit_price,total,restaurant_order_item_id)
        select $1,$3,'Dinner',1,1.250,1.250,id from line returning id
      ) insert into sale_item_performers(tenant_id,sale_item_id,user_id,share_bps)
        select $1,id,$4,10000 from sold`, [tenantId, paid, invoice, user])
      await pg.query(`with ticket as (
        insert into kitchen_orders(tenant_id,restaurant_order_id,batch_no) values ($1,$2,1) returning id
      ), allocation as (
        insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity)
        select $1,id,$3,3 from ticket returning id
      ) insert into restaurant_order_item_voids(tenant_id,branch_id,restaurant_order_id,restaurant_order_item_id,
          kitchen_order_item_id,correction_id,quantity,unit_price,value,reason,voided_by,voided_at,acknowledged_by,acknowledged_at)
        select $1,$4,$2,$3,id,gen_random_uuid(),1,1.250,1.250,'Correction',$5,now(),
          case when ack then $5::uuid end,case when ack then now() end from allocation cross join (values(true),(false)) v(ack)`,
      [tenantId, id, site.line.id, site.branchId, user])
      await expect(pg.transaction(async tx => {
        await tx.query('delete from restaurant_orders where tenant_id=$1 and id=$2', [tenantId, paid])
      })).rejects.toMatchObject({ code: '23503' })
    }
    const { tenantId } = deletion
    const other = await history(b1.order.tenantId)
    const initial = await history(tenantId)
    expect(initial.restaurant_order_item_voids).toHaveLength(2)
    await pg.query(`insert into gateway_transactions(provider,owner_scope,tenant_id,connection_id,sale_id,
      created_by,order_ref,amount,currency,status) values ('myfatoorah','tenant',$1,'tenant:fixture:sandbox',
      $2,$3,'S-restaurant',1.250,'KWD','needs_review')`, [tenantId, saleId, actor])
    await expect(cascadeDeleteTenant(tenantId)).rejects.toBeInstanceOf(UnsettledOnlinePaymentsError)
    expect(await history(tenantId)).toEqual(initial)
    await pg.query("update gateway_transactions set status='failed' where tenant_id=$1 and sale_id=$2", [tenantId, saleId])
    try {
      await cascadeDeleteTenant(tenantId)
    } catch (error) {
      // Migration 0096 can recreate tenant_usage after the tenant is gone.
      // Verify that specific platform rollback before isolating the restaurant FKs.
      expect(error).toMatchObject({ cause: { code: '23503', constraint: 'tenant_usage_tenant_id_fkey' } })
      expect(await history(tenantId)).toEqual(initial)
      // Limit isolation to the self-tracking table in this disposable database.
      // Keep all restaurant, sale and other storage triggers enabled.
      await pg.exec('ALTER TABLE tenant_usage DISABLE TRIGGER track_storage')
      await cascadeDeleteTenant(tenantId)
    }
    expect((await pg.query('select id from tenants where id=$1', [tenantId])).rows).toEqual([])
    for (const rows of Object.values(await history(tenantId))) expect(rows).toEqual([])
    expect(await history(b1.order.tenantId)).toEqual(other)
  } finally {
    await pg.close()
  }
}, 120000)


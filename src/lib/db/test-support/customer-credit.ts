import { commands } from './offline-commands'
import { withAuthTenantTransaction } from '@/lib/db/with-auth-tenant'
import type { TenantDb } from '@/lib/db/tenant-context'
import { sql } from 'drizzle-orm'

export async function asActor<T>(fn: (db: TenantDb) => Promise<T>) {
  return withAuthTenantTransaction(async (_, db) => {
    const role = await db.execute(sql`select current_user as actor`)
    expect(role.rows[0].actor).toBe('app_user')
    return fn(db)
  })
}

export async function customerFixture() {
  const f = await commands()
  const { pg, a, a1, a2, b, b1, cashier, deviceId, grantId } = f
  const tenantId = a.tenantId
  const customerId = crypto.randomUUID()
  const foreignId = crypto.randomUUID()
  const work = crypto.randomUUID()
  const order = crypto.randomUUID()
  const vehicleInventoryId = crypto.randomUUID()
  await pg.query(`insert into customers(tenant_id,id,name,balance,credit_limit)
    values ($1,$2,'Buyer',9,100),($3,$4,'Unrelated',0,0)`, [tenantId,customerId,b.tenantId,foreignId])
  await pg.query(`insert into sales(tenant_id,branch_id,invoice_no,customer_id,subtotal,total,paid_amount,status)
    values ($1,$2,'A1',$3,40,40,0,'pending'),($1,$4,'A2',$3,20,20,0,'pending'),
    ($5,$6,'B1',$7,8,8,0,'pending')`, [tenantId,a1.branchId,customerId,a2.branchId,b.tenantId,b1.branchId,foreignId])
  await pg.query(`insert into sales_orders(tenant_id,id,order_no,warehouse_id,customer_id,status,total,credit_held,credit_currency)
    values($1,$2,'SO',$3,$4,'confirmed',15,15,'KWD')`, [tenantId,order,a2.warehouseId,customerId])
  await pg.query(`insert into work_orders(tenant_id,id,order_no,branch_id,warehouse_id,customer_id,status,total,credit_held,credit_currency)
    values($1,$2,'WO',$3,$4,$5,'confirmed',10,10,'KWD')`, [tenantId,work,a2.branchId,a2.warehouseId,customerId])
  await pg.query(`insert into warehouse_stock(tenant_id,warehouse_id,item_id,current_stock) values($1,$2,$3,6)
    on conflict(warehouse_id,item_id,tenant_id) do update set current_stock=6`, [tenantId,a1.warehouseId,f.line.itemId])
  await pg.query(`insert into vehicle_inventory(tenant_id,id,warehouse_id,asking_price) values($1,$2,$3,30)`,
    [tenantId,vehicleInventoryId,a1.warehouseId])
  await pg.query(`with d as (update pos_offline_devices set active_generation_id=gen_random_uuid(),active_device_cap=10
    where tenant_id=$1 and id=$2 returning *)
    insert into pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,
      settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by)
    select tenant_id,branch_id,id,active_generation_id,$3,$4,0,'KWD',10,10,10,$5 from d`,
    [tenantId,deviceId,grantId,customerId,cashier])
  async function effects() {
    const tables = ['sales','sales_orders','work_orders','payments','warehouse_stock','stock_movements',
      'pos_offline_credit_allocations','document_counters','gl_entries','customers','customer_credit_transactions',
      'vehicle_inventory','vehicle_sale_details','pos_opening_entries','customer_order_operations']
    return Promise.all(tables.map(async table => (await pg.query(
      `select to_jsonb(t) as row from ${table} t where tenant_id in ($1,$2) order by to_jsonb(t)::text`,
      [tenantId,b.tenantId])).rows))
  }
  return { ...f, tenantId, customerId, foreignId, work, order, vehicleInventoryId, effects }
}

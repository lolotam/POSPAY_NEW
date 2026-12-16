/** @jest-environment node */
import { allocateFixture, issueFixture } from '../test-support/split-ancestry'
import { applyJournaledMigration, applyPendingMigrations, createMigratedPglite } from '../test-support/replay-migrations'
import { seedRestaurantFixture } from '../test-support/restaurant-fixture'

it('rolls back a populated upgrade and preserves ordinary bills on replay', async () => {
  const until = '0174_salon_attendance_controls'
  const pg = await createMigratedPglite({ until })
  try {
    const { a1, a, cashier, a2 } = await seedRestaurantFixture(pg)
    await pg.query(`insert into sales(tenant_id,branch_id,invoice_no,restaurant_order_id,total)
      values ($1,$2,'OLD',$3,1.25)`, [a.tenantId, a1.branchId, a1.order.id])
    await expect(pg.transaction(async tx => {
      await applyJournaledMigration(tx, '0175_restaurant_bill_split')
      throw new Error('rollback probe')
    })).rejects.toThrow('rollback probe')
    expect((await pg.query("select to_regclass('restaurant_bill_parts') as relation")).rows)
      .toEqual([{ relation: null }])
    await applyPendingMigrations(pg, until)
    expect((await pg.query(`select s.total, s.restaurant_bill_part_id, o.split_mode
      from sales s join restaurant_orders o on o.tenant_id=s.tenant_id and o.id=s.restaurant_order_id
      where s.invoice_no='OLD'`)).rows)
      .toEqual([{ total: '1.250', restaurant_bill_part_id: null, split_mode: null }])
    await expect(pg.query("update restaurant_orders set split_mode='invalid' where id=$1", [a1.order.id]))
      .rejects.toMatchObject({ code: '23514' })
    await pg.query(`with t as (insert into restaurant_tables(tenant_id,name,status,current_order_id)
      values ($1,'Upgrade','occupied',$2) returning id)
      update restaurant_orders set table_id=t.id,order_type='dine_in' from t where restaurant_orders.id=$2`,
    [a.tenantId,a2.order.id])
    const part = await allocateFixture(pg,a2.order.id,cashier)
    for (const change of ["mode='invalid'", "pending_attempt='{}'", "pending_attempt_key=gen_random_uuid()"]) {
      await expect(pg.query('update restaurant_bill_parts set '+change+' where id=$1',[part]))
        .rejects.toMatchObject({code:'23514'})
    }
    await expect(pg.query(`update restaurant_bill_parts set pending_attempt='{}',
      pending_attempt_key=gen_random_uuid() where order_id=$1`,[a2.order.id])).rejects.toMatchObject({code:'23505'})
    await pg.query(issueFixture,[part,'NEW'])
    await expect(pg.query(issueFixture,[part,'DUP'])).rejects.toMatchObject({code:'23505'})
    expect((await pg.query('select restaurant_loyalty_reduction from sales order by invoice_no')).rows)
      .toEqual([{restaurant_loyalty_reduction:'0.000'},{restaurant_loyalty_reduction:null}])
  } finally {
    await pg.close()
  }
}, 240_000)

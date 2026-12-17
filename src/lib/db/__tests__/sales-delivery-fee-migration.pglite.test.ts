/** @jest-environment node */
import { applyPendingMigrations, createMigratedPglite } from '../test-support/replay-migrations'
import { seedRestaurantFixture } from '../test-support/restaurant-fixture'

it('adds a nullable charged delivery fee and preserves a pre-deploy sale', async () => {
  const until = '0176_salon_leave_overtime'
  const pg = await createMigratedPglite({ until })
  try {
    const { a, a1 } = await seedRestaurantFixture(pg)
    await pg.query("update restaurant_orders set order_type='delivery', delivery_fee=0.750 where id=$1", [a1.order.id])
    await pg.query(`insert into sales (tenant_id, branch_id, invoice_no, restaurant_order_id, total)
      values ($1, $2, 'OLD-DELIVERY', $3, 2.500)`, [a.tenantId, a1.branchId, a1.order.id])

    await applyPendingMigrations(pg, until)

    expect((await pg.query(`select is_nullable, data_type, numeric_precision, numeric_scale, column_default
      from information_schema.columns
      where table_schema='public' and table_name='sales' and column_name='delivery_fee_charged'`)).rows)
      .toEqual([{
        is_nullable: 'YES',
        data_type: 'numeric',
        numeric_precision: 14,
        numeric_scale: 3,
        column_default: null,
      }])
    expect((await pg.query(`select total, delivery_fee_charged from sales
      where tenant_id=$1 and invoice_no='OLD-DELIVERY'`, [a.tenantId])).rows)
      .toEqual([{ total: '2.500', delivery_fee_charged: null }])
  } finally {
    await pg.close()
  }
}, 240_000)

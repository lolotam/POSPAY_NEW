/** @jest-environment node */
import { createMigratedPglite, pgliteAsPool } from '../test-support/replay-migrations'
import { seedSplitFixture } from '../test-support/restaurant-bill-split-fixture'

it('prepares separate cashiers, the T7 bill and the 2,000-share boundary', async () => {
  const pg = await createMigratedPglite()
  try {
    const f = await seedSplitFixture(pg)
    const client = await pgliteAsPool(pg).connect()
    try {
      const opening = await client.query(
        `select opening_amount::text from pos_opening_balances
         where tenant_id = $1 and opening_entry_id = $2 and payment_method = 'cash'`,
        [f.a.tenantId, f.openings[0].id],
      )
      expect(opening.rows).toEqual([{ opening_amount: '20.000' }])
      expect(f.openings[0].posProfileId).not.toBe(f.openings[1].posProfileId)
      expect(f.unlimited.creditLimit).toBeNull()
      expect(f.limited.creditLimit).toBe('2.000')
      expect(f.member.balance).toBe('5.000')
      expect(f.program.minRedemptionPoints).toBe(100)
      expect(f.serial.itemId).toBe(f.serialized.id)
      expect(f.recipe.itemId).toBe(f.shared.id)
      expect(new Set([f.a1, f.a2, f.b1, f.b2].map(site => site.branchId)).size).toBe(4)
      for (const [bill, count, total] of [[f.t7, 3, '5.250'], [f.maximum, 40, '100.000']] as const) {
        const result = await client.query(
          `select count(*)::int as sources, sum(i.quantity * i.unit_price)::text as amount
           from restaurant_order_items i
           join restaurant_orders o on o.tenant_id=i.tenant_id and o.id=i.order_id
           join restaurant_tables t on t.tenant_id=o.tenant_id and t.current_order_id=o.id and t.id=o.table_id
           where o.tenant_id=$1 and o.branch_id=$2 and o.id=$3 and o.order_type='dine_in'`,
          [f.a.tenantId, f.a1.branchId, bill.order.id],
        )
        expect(result.rows).toEqual([{ sources: count, amount: total }])
        expect(bill.order.total).toBe(total)
      }
      expect(f.maximum.parts).toHaveLength(50)
      for (const part of f.maximum.parts) {
        expect(part.lines).toEqual(f.maximum.sources.map(source => ({
          restaurantOrderItemId: source.id, quantity: '1',
        })))
      }
      expect(f.t7.parts.map(part => part.lines.map(line => line.quantity))).toEqual([['1', '1'], ['1', '2']])
    } finally {
      client.release()
    }
  } finally {
    await pg.close()
  }
}, 240_000)

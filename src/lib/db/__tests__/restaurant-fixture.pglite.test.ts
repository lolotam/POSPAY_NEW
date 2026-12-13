/** @jest-environment node */
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'

it('isolates the two sites, foreign company and deletion company', async () => {
  const pg = await createMigratedPglite()
  try {
    const f = await seedRestaurantFixture(pg)
    expect(f.openings.map(row => [row.userId, row.branchId])).toEqual([
      [f.cashier, f.a1.branchId], [f.colleague, f.a1.branchId],
      [f.cashier, f.a2.branchId], [f.foreign, f.b1.branchId],
    ])
    expect((await pg.query('select id from pos_profiles where tenant_id = $1', [f.deletion.tenantId])).rows).toEqual([])
    expect((await pg.query('select id from pos_opening_entries where user_id = $1', [f.waiter])).rows).toEqual([])
    const access = await pg.query(`select u.id, u.access_mode, s.branch_id from users u
      join user_scopes s on s.user_id=u.id and s.tenant_id=u.tenant_id where u.tenant_id=$1`, [f.a.tenantId])
    expect(access.rows).toHaveLength(2)
    expect(access.rows).toEqual(expect.arrayContaining([
      { id: f.waiter, access_mode: 'scoped', branch_id: f.a1.branchId },
      { id: f.otherBranch, access_mode: 'scoped', branch_id: f.a2.branchId },
    ]))
    expect(f.a1.order.tenantId).toBe(f.a.tenantId)
    expect(f.a2.order.tenantId).toBe(f.a.tenantId)
    expect(f.b1.order.tenantId).toBe(f.b.tenantId)
    expect(f.a.tenantId).not.toBe(f.b.tenantId)
  } finally {
    await pg.close()
  }
}, 120000)

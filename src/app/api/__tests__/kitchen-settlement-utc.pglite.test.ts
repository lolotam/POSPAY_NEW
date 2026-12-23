/** @jest-environment node */
import { bill, pay, unchanged, f, pg } from '@/lib/db/test-support/kitchen-settlement'

describe('kitchen-settlement bill() UTC expectedUpdatedAt', () => {
  it('returns the exact UTC instant stored in restaurant_orders', async () => {
    const freshBill = await bill()
    const stamp = await pg.query<{ updated_at: Date }>(
      `SELECT updated_at AT TIME ZONE 'UTC' AS updated_at FROM restaurant_orders WHERE id = $1`,
      [freshBill.restaurantOrderId],
    )
    expect(stamp.rows).toHaveLength(1)
    const stored = stamp.rows[0].updated_at
    expect(Object.prototype.toString.call(stored)).toBe('[object Date]')
    expect(Number.isFinite(stored.getTime())).toBe(true)
    expect(freshBill.expectedUpdatedAt).toBe(stored.toISOString())
    expect(Date.parse(freshBill.expectedUpdatedAt)).toBe(stored.getTime())
  })

  it('settles when pay() receives the fresh UTC expectedUpdatedAt and leaves tenant B untouched', async () => {
    const freshBill = await bill()
    const res = await pay(freshBill)
    expect(res.status).toBe(200)
    expect(
      (await pg.query(
        'SELECT restaurant_order_id FROM sales WHERE tenant_id = $1 AND restaurant_order_id = $2',
        [f.a.tenantId, freshBill.restaurantOrderId],
      )).rows,
    ).toEqual([{ restaurant_order_id: freshBill.restaurantOrderId }])
    expect(
      (await pg.query('SELECT id FROM sales WHERE tenant_id = $1', [f.b.tenantId])).rows,
    ).toEqual([])
    expect(
      (await pg.query('SELECT total FROM restaurant_orders WHERE tenant_id = $1', [f.b.tenantId])).rows,
    ).toEqual([{ total: '1.250' }])
  })

  it('refuses a stale expectedUpdatedAt with 409 and writes nothing', async () => {
    const staleBill = await bill()
    const res = await pay({
      ...staleBill,
      expectedUpdatedAt: new Date(Date.parse(staleBill.expectedUpdatedAt) - 5_000).toISOString(),
    })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'CONFLICT' })
    await unchanged(staleBill.restaurantOrderId)
  })

  it('refuses a +3h shifted expectedUpdatedAt (Asia/Kuwait drift) with 409 and writes nothing', async () => {
    const tzShiftedBill = await bill()
    const res = await pay({
      ...tzShiftedBill,
      expectedUpdatedAt: new Date(Date.parse(tzShiftedBill.expectedUpdatedAt) + 3 * 3_600_000).toISOString(),
    })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'CONFLICT' })
    await unchanged(tzShiftedBill.restaurantOrderId)
  })
})

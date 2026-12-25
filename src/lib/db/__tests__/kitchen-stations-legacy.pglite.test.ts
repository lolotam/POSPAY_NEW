/** @jest-environment node */
import { f, pg } from '@/lib/db/test-support/kitchen-settlement'
import { seedLegacyBatch, seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { legacyGeneralForOrder } from '@/lib/pos/restaurant-kitchen'

it('projects active and unresolved legacy work once without inheriting another original', async () => {
  const session = (await authWithCompany())!
  const project = () => withTenant(session, db =>
    legacyGeneralForOrder(db, f.a.tenantId, COMPANY_SCOPE, f.a1.order.id))
  const id = await seedLegacyBatch(pg, f.a1, f.cashier, 1, 'uncertain', true)
  expect(await project()).toEqual([])
  const { general } = await seedStationBranch(pg, f.a1)
  const first = await project()
  expect(first).toEqual([expect.objectContaining({
    stationId: general, batchId: id, printId: id, claimed: true, automatic: false,
    handoff: 'uncertain', deliveryRequired: true, active: false,
  })])
  expect(await project()).toEqual(first)
  await pg.query("update kitchen_orders set offline_handoff='handed', offline_delivery_required=false where id=$1", [id])
  expect(await project()).toEqual([])
  await pg.query("update kitchen_orders set offline_handoff='not_handed', offline_delivery_required=true where id=$1", [id])
  expect(await project()).toMatchObject([{ active: true, claimed: true, items: [{ remainingQuantity: 1 }] }])
  expect((await pg.query('select * from kitchen_station_portions')).rows).toEqual([])
  expect((await pg.query('select * from kitchen_order_items')).rows).toHaveLength(1)
})

it('preserves an unclaimed header and leaves completed history alone', async () => {
  const session = (await authWithCompany())!
  const project = () => withTenant(session, db =>
    legacyGeneralForOrder(db, f.a.tenantId, COMPANY_SCOPE, f.a2.order.id))
  const id = await seedLegacyBatch(pg, f.a2, f.cashier, 1)
  await seedStationBranch(pg, f.a2)
  expect(await project()).toMatchObject([{ batchId: id, claimed: false, active: true, automatic: false }])
  await pg.query("update kitchen_order_items set status='served' where kitchen_order_id=$1", [id])
  await pg.query("update restaurant_orders set status='completed' where id=$1", [f.a2.order.id])
  expect(await project()).toEqual([])
  expect((await pg.query('select printed_at, routing_version from kitchen_orders where id=$1', [id])).rows)
    .toEqual([{ printed_at: null, routing_version: 0 }])
})

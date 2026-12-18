/** @jest-environment node */

/**
 * The bills of the offline register follow the order types of the person.
 *
 * The register of the waiter works without a connection: the snapshot it
 * carries must not open the takeaway of the counter, and the register of the
 * counter must not open the table of the waiter. The rule is the one of the
 * policy of the order types, and it fails closed: a person who may take no
 * order type at all gets no bill.
 */
import { setup, login, call, prove } from '@/lib/db/test-support/offline-fixture'
import { commandsFor } from '@/lib/db/test-support/offline-commands'
import { POST as download } from '../pos/offline/snapshot/route'

it('leaves the bills of the order types the person may not take out of the snapshot', async () => {
  const f = await setup()
  try {
    const prepared = await commandsFor(f)

    // Four orders in the branch of the register: the tables and the cars are
    // the ones of the waiter, the takeaway and the delivery are the ones of
    // the counter.
    for (const type of ['dine_in', 'drive_through', 'takeaway', 'delivery']) {
      const id = crypto.randomUUID()
      await f.pg.query(
        `insert into restaurant_orders(id,tenant_id,branch_id,order_no,order_type,status,subtotal,total)
         values ($1,$2,$3,$4,$5,'open',1.250,1.250)`,
        [id, f.a.tenantId, f.a1.branchId, 'ORD-' + type, type],
      )
      await f.pg.query(
        `insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
         values ($1,$2,$3,$4,'Hummus',1,1.250)`,
        [crypto.randomUUID(), f.a.tenantId, id, f.a1.line.itemId],
      )
    }

    // The waiter prepares the register of his branch.
    login(f.cashier, f.a.tenantId, 'waiter')
    const snapshot = await call(download, {
      deviceId: prepared.deviceId,
      grantId: prepared.grantId,
      grant: prepared.token,
      openingId: prepared.scope.openingId,
      ...await prove(prepared.key, { deviceId: prepared.deviceId, purpose: 'prepare' }),
    })
    expect(snapshot.status).toBe(200)
    const { content } = await snapshot.json()
    expect(content.allowedOrderTypes).toEqual(['dine_in', 'drive_through'])

    // Only the tables and the cars of the waiter are in the register: the
    // takeaway of the counter is not there, not even the one of the branch.
    const types = content.bills.map((bill: { orderType: string }) => bill.orderType).sort()
    expect(types).toEqual(['dine_in', 'drive_through'])
    expect(content.bills.map((bill: { orderNo: string }) => bill.orderNo).sort())
      .toEqual(['ORD-dine_in', 'ORD-drive_through'])
  } finally {
    await f.pg.close()
  }
}, 120000)

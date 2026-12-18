/** @jest-environment node */

/**
 * Owner decision D1: the offline register follows the grant of the company.
 *
 * The waiter takes the orders of his tables and of his cars, and his register
 * works without a connection: the preparation of the register, the snapshot,
 * the orders and the kitchen ask the permission to take restaurant orders
 * only. The money of the register asks the permission to create a sale: a
 * waiter whose company took createSales from his role never sells offline,
 * and the register of the waiter never offers the sale.
 */
import { setup, login, call, prove } from '@/lib/db/test-support/offline-fixture'
import { commandsFor, submit } from '@/lib/db/test-support/offline-commands'
import { POST as issue } from '../pos/offline/challenges/route'
import { POST as download } from '../pos/offline/snapshot/route'
import { registerPermissionOverrides, resetPermissionOverrides } from '@/lib/auth/roles'
import { disposition, freezeBatch, submitPortions } from '@/lib/pos/offline/queue'

it('lets the waiter prepare the register and write his orders, and refuses his sale', async () => {
  const f = await setup()
  try {
    const prepared = await commandsFor(f)

    // The waiter takes the orders of the tables and of the cars, and the money
    // of them until the owner says otherwise.
    login(f.cashier, f.a.tenantId, 'waiter')

    // The owner takes the collection of the money from the role of the waiter.
    await f.pg.query(
      "insert into role_permission_overrides (tenant_id,role,permission_key,is_granted) values ($1,'waiter','createSales',false)",
      [f.a.tenantId])
    registerPermissionOverrides({
      getPermissionOverride: (tenantId, role, permission) =>
        tenantId === f.a.tenantId && role === 'waiter' && permission === 'createSales' ? false : undefined,
      getCustomRolePermission: () => undefined,
      getCustomRoleBaseRole: () => undefined,
    })

    // The register of the waiter is prepared: the ceremony of the grant and
    // the snapshot of the register are his.
    expect((await call(issue, { deviceId: prepared.deviceId, purpose: 'prepare' })).status).toBe(200)
    expect((await call(issue, { deviceId: prepared.deviceId, purpose: 'grant_issue' })).status).toBe(200)
    const snapshot = await call(download, {
      deviceId: prepared.deviceId,
      grantId: prepared.grantId,
      grant: prepared.token,
      openingId: prepared.scope.openingId,
      ...await prove(prepared.key, { deviceId: prepared.deviceId, purpose: 'prepare' }),
    })
    expect(snapshot.status).toBe(200)
    const { content } = await snapshot.json()
    // The register of the waiter carries the order types of the waiter.
    expect(content.allowedOrderTypes).toEqual(['dine_in', 'drive_through'])

    // The order of the cars of the waiter is written offline.
    const parent = prepared.make(1, {
      body: { orderType: 'drive_through', items: [{ ...prepared.line, id: crypto.randomUUID() }] },
    })
    const order = await (await submit(parent)).json()
    expect(order.orderType).toBe('drive_through')

    // The kitchen of the waiter takes the order of the cars.
    const { batch } = submitPortions({ ...order, localRevision: 0 })
    const signingKey = await crypto.subtle.importKey('jwk', prepared.key.privateKey.export({ format: 'jwk' }),
      { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
    const kitchen = prepared.make(2, {
      origin: 'online',
      operation: 'kitchen.send',
      body: batch,
      clientOrderId: parent.clientOrderId,
      restaurantOrderId: order.id,
      baseVersion: order.updatedAt,
      dependsOn: [parent.actionId],
    })
    const sent = await submit({ ...kitchen, frozen: await freezeBatch(disposition(batch, 'not_handed'), signingKey) })
    expect(sent.status).toBe(200)

    // The money of the register is the money of the sale: the waiter whose
    // company took createSales from his role never sells offline.
    const sale = prepared.make(3, { operation: 'sale.create', body: { orderType: 'drive_through', items: [] } })
    const refused = await submit(sale)
    expect(refused.status).toBe(403)
    expect(await refused.json()).toEqual({ error: 'REGISTER_UNAVAILABLE' })

    // The settlement of the order is refused as well.
    const settlement = prepared.make(4, { operation: 'order.complete', body: { orderType: 'drive_through', items: [] } })
    const refusedSettlement = await submit(settlement)
    expect(refusedSettlement.status).toBe(403)
    expect(await refusedSettlement.json()).toEqual({ error: 'REGISTER_UNAVAILABLE' })
  } finally {
    resetPermissionOverrides()
    await f.pg.close()
  }
}, 120000)

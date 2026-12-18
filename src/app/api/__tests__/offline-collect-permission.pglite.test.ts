/** @jest-environment node */

/**
 * Owner decision D1: the offline register follows the grant of the company.
 *
 * The gate of the offline selling is the permission to sell: a waiter whose
 * company took createSales from the role of the waiter may not open the
 * ceremony of the offline sale any more, so the device of the register never
 * takes his money.
 */
import { setup, login, enroll, pair, call } from '@/lib/db/test-support/offline-fixture'
import { POST as issue } from '../pos/offline/challenges/route'
import { registerPermissionOverrides, resetPermissionOverrides } from '@/lib/auth/roles'

it('refuses the offline sale of the waiter when the company took createSales from the role', async () => {
  const f = await setup()
  try {
    const key = pair()
    const { deviceId } = await enroll(f, key)

    // The waiter takes the orders of the tables and of the cars, and the money
    // of them until the owner says otherwise.
    login(f.cashier, f.a.tenantId, 'waiter')
    expect((await call(issue, { deviceId, purpose: 'prepare' })).status).toBe(200)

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

    const refused = await call(issue, { deviceId, purpose: 'prepare' })
    expect(refused.status).toBe(403)
    expect(await refused.json()).toEqual({ error: 'REGISTER_UNAVAILABLE' })
  } finally {
    resetPermissionOverrides()
    await f.pg.close()
  }
}, 120000)

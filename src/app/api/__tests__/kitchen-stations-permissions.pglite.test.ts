/** @jest-environment node */
import { f, pg } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import { invalidatePermissionCache, loadPermissionsForRequest } from '@/lib/auth/permission-cache'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { withTenant } from '@/lib/db'
import { GET } from '../role-permissions/effective/route'
import { PUT } from '../role-permissions/route'
import { POST } from '../role-permissions/reset/route'

const permission = 'manageKitchenStations'
async function effective(role: string, customRoleId?: string) {
  const owner = await authWithCompany()
  ;(authWithCompany as jest.Mock).mockResolvedValueOnce({
    user: { ...owner!.user, role, customRoleId, isOwner: role === 'owner' },
  })
  return GET()
}
async function reload() {
  invalidatePermissionCache(f.a.tenantId)
  expect(await loadPermissionsForRequest(f.a.tenantId)).toBe(true)
}
function request(method: string, body: object) {
  return new Request('http://localhost/api/role-permissions', {
    method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
  })
}

it('enumerates configuration independently and honors grants, revocation and reset', async () => {
  await reload()
  for (const role of ['owner', 'manager', 'cashier', 'waiter', 'chef']) {
    const { permissions } = await (await effective(role)).json()
    expect(permissions[permission]).toBe(['owner', 'manager'].includes(role))
    expect(permissions.takeRestaurantOrders).toBe(true)
    expect(permissions.manageRestaurantOrders).toBe(role !== 'cashier')
  }
  for (const granted of [true, false, true]) {
    expect(await PUT(request('PUT', { role: 'cashier', overrides: { [permission]: granted } }))).toMatchObject({ status: 200 })
    await reload()
    expect((await (await effective('cashier')).json()).permissions[permission]).toBe(granted)
  }
  expect(await POST(request('POST', { role: 'cashier' }))).toMatchObject({ status: 200 })
  await reload()
  expect((await (await effective('cashier')).json()).permissions[permission]).toBe(false)
})

it('applies custom overrides and refuses unavailable grants', async () => {
  const id = crypto.randomUUID()
  await pg.query(`insert into custom_roles(id,tenant_id,name,slug,base_role)
    values ($1,$2,'Expediter','expediter','chef')`, [id, f.a.tenantId])
  await pg.query(`insert into role_permission_overrides(tenant_id,custom_role_id,permission_key,is_granted)
    values ($1,$2,$3,true)`, [f.a.tenantId, id, permission])
  await reload()
  expect((await (await effective('chef', id)).json()).permissions[permission]).toBe(true)
  invalidatePermissionCache(f.a.tenantId)
  expect((await effective('chef', id)).status).toBe(503)
  await pg.query('update role_permission_overrides set is_granted=false where custom_role_id=$1', [id])
  await reload()
  expect((await (await effective('chef', id)).json()).permissions[permission]).toBe(false)
})

it('checks the restaurant module inside the write transaction', async () => {
  const session = (await authWithCompany())!
  const check = () => withTenant(session, tx => requireFreshPermission(tx, { permission, userId: f.waiter }))
  expect(await check()).toMatchObject({ kind: 'granted' })
  await pg.query(`insert into module_access(tenant_id,module_key,role,is_enabled)
    values ($1,'restaurant','manager',false)`, [f.a.tenantId])
  expect(await check()).toMatchObject({ kind: 'refused', code: 'MODULE_DISABLED' })
})

/** @jest-environment node */
import { fixture, login, request, result } from '@/lib/attendance/test-support/routes'
import { authWithCompany } from '@/lib/auth'
import * as scopes from '@/lib/branches/scope'
import { GET } from '../my/attendance/navigation/route'

const read = async (status = 200) => result(await GET(request('GET')), status)

test('requires a company session and rejects foreign, inactive or revoked identities', async () => {
  const { a, b } = fixture
  jest.mocked(authWithCompany).mockResolvedValueOnce(null)
  await read(401)
  for (const id of [b.manager, a.inactive, a.revoked.id]) {
    login(a, id)
    await read(403)
  }
  login(b, a.employee)
  await read(403)
  login(b, b.employee)
  await result(await GET(request('GET', undefined, undefined, '?tenantId=' + a.tenantId)), 400)
})

test('fails closed when the branch scope cannot be loaded', async () => {
  login(fixture.a)
  const scope = jest.spyOn(scopes, 'scopeOf').mockImplementation(() => { throw new Error() })
  try { await read(403) } finally { scope.mockRestore() }
})

test.each(['salon', 'retail', 'restaurant', 'supermarket', 'auto_service', 'dealership'])(
  'only exposes authorized flags for %s', async type => {
    const { a, pg } = fixture
    await pg.query('UPDATE tenants SET business_type=$1 WHERE id=$2', [type, a.tenantId])
    await pg.query('UPDATE activities SET business_type=$1 WHERE tenant_id=$2 AND is_active', [type, a.tenantId])
    login(a)
    expect(await read()).toEqual({ personal: true, display: false, correction: false })
    login(a, a.manager)
    expect(await read()).toEqual({ personal: false, display: true, correction: true })
  })

test('empty branch scope and tenant-specific overrides cannot grant management links', async () => {
  const { a, b, pg } = fixture
  login(a, await a.person('manager', 'empty'))
  expect(await read()).toEqual({ personal: false, display: false, correction: false })
  await pg.query(`INSERT INTO role_permission_overrides(tenant_id,role,permission_key,is_granted)
    VALUES ($1,'manager','manageEmployees',false)`, [a.tenantId])
  login(a, a.manager)
  expect(await read()).toEqual({ personal: false, display: true, correction: false })
  login(b, b.manager)
  expect(await read()).toEqual({ personal: false, display: true, correction: true })
})

/** @jest-environment node */
import { fixture as f, login, request, result, challenge } from '@/lib/attendance/test-support/routes'
import { GET, PUT } from '../attendance/settings/route'

const get = () => GET(request('GET'))
const put = (body: unknown) => PUT(request('PUT', body))

test('strict numeric rotations, no mixed scopes or inherited value', async () => {
  const { a } = f
  login(a, a.owner)
  for (const rotationSeconds of [true, null, '30', 30.5, 15, 31, 90]) {
    expect((await result(await put({ scope: 'tenant', rotationSeconds }), 400)).code).toBe('INVALID_ROTATION_SECONDS')
  }
  for (const body of [{ scope: 'tenant', branchId: a.shop, rotationSeconds: 30 },
  { scope: 'branch', branchId: a.shop, inherit: true, rotationSeconds: 30 },
  { scope: 'tenant', rotationSeconds: 45, tenantId: a.tenantId }, { scope: 'branch', branchId: a.shop }]) await result(await put(body), 400)
  await result(await GET(request('GET', undefined, undefined, '?branchId=' + a.shop)), 400)
})

test('tenant, retail overrides, active-window inheritance and actual changes only', async () => {
  for (const [c, other] of [[f.a, f.b], [f.b, f.a]]) {
    login(c, c.owner)
    const data = await result(await get())
    expect(data).toMatchObject({ allowedSeconds: [30, 45, 60], tenantDefaultSeconds: 30, canEditTenantDefault: true })
    expect(data.branches.map((b: { id: string }) => b.id).sort()).toEqual([c.shop, c.branchId, c.second].sort())
    await result(await put({ scope: 'branch', branchId: other.shop, rotationSeconds: 45 }), 404)
    await result(await put({ scope: 'tenant', rotationSeconds: 45 }))
    await challenge(c, c.shop)
    const change = { scope: 'branch', branchId: c.shop, rotationSeconds: 60 }
    const override = await result(await put(change))
    expect(override).toMatchObject({ overrideSeconds: 60, effectiveSeconds: 60, appliesFrom: expect.any(String) })
    await result(await put(change))
    expect(await result(await put({ scope: 'branch', branchId: c.shop, inherit: true }))).toMatchObject({
      overrideSeconds: null, effectiveSeconds: 45, appliesFrom: override.appliesFrom,
    })
    const logs = await f.pg.query('select user_id,metadata from activity_logs where tenant_id=$1', [c.tenantId])
    expect(logs.rows).toHaveLength(3)
    expect(logs.rows).toContainEqual(expect.objectContaining({ user_id: c.owner, metadata: expect.objectContaining({ branchId: c.shop, previous: 60, next: null }) }))
  }
})

test('scoped edits, read permission and independent write allowance', async () => {
  const { a } = f
  login(a, a.employee)
  await result(await get(), 403)
  login(a, a.manager)
  expect(await result(await get())).toMatchObject({ canEditTenantDefault: false, branches: [{ id: a.branchId }] })
  await result(await put({ scope: 'tenant', rotationSeconds: 30 }), 403)
  await result(await put({ scope: 'branch', branchId: a.second, rotationSeconds: 45 }), 403)
  const change = { scope: 'branch', branchId: a.branchId, rotationSeconds: 60 }
  for (let i = 0; i < 8; i++) await result(await put(change))
  const limited = await put(change)
  await result(limited, 429)
  expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0)
  await result(await get())
})

test('audit failure rolls back configuration', async () => {
  const { b, pg } = f
  login(b, b.owner)
  const before = await result(await get())
  await pg.exec('REVOKE INSERT ON activity_logs FROM app_user')
  try {
    await result(await put({ scope: 'tenant', rotationSeconds: 60 }), 503)
    expect(await result(await get())).toEqual(before)
  } finally { await pg.exec('GRANT INSERT ON activity_logs TO app_user') }
})

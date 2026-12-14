/** @jest-environment node */
import { fixture as f, login, request, result } from '@/lib/attendance/test-support/routes'
import { verifyToken } from '@/lib/attendance/token'
import { POST } from '../attendance/display-token/route'

const issue = (branchId: string) => POST(request('POST', { branchId }))

test('active retail issuance shares signed boundaries, no cross-tenant issue', async () => {
  for (const [c, other] of [[f.a, f.b], [f.b, f.a]]) {
    login(c, c.owner)
    await result(await POST(request('POST', { branchId: c.shop, rotationSeconds: 30 })), 400)
    for (const branch of [other.shop, c.inactiveBranch, c.inactiveParent]) await result(await issue(branch), 404)
    const data = await result(await issue(c.shop))
    expect(data).toMatchObject({ branch: { id: c.shop }, window: { seconds: 30 } })
    expect(verifyToken(data.token, { tenantId: c.tenantId, branchId: c.shop }).purpose).toBe('attendance')
    login(c, await c.person('manager', c.shop))
    expect((await result(await issue(c.shop))).window).toEqual(data.window)
    await result(await issue(c.branchId), 403)
  }
})

test('fresh permission required even without profile and after revocation', async () => {
  const { a, pg } = f
  login(a, a.employee)
  await result(await issue(a.branchId), 403)
  login(a, a.manager)
  await result(await issue(a.branchId))
  await pg.query("insert into role_permission_overrides (tenant_id,role,permission_key,is_granted) values ($1,'manager','displayAttendanceQr',false)", [a.tenantId])
  await result(await issue(a.branchId), 403)
})

test('unusable signing configuration fails closed without establishing a window', async () => {
  const { a, pg } = f
  login(a, a.owner)
  const kid = process.env.ATTENDANCE_QR_ACTIVE_KID
  try {
    delete process.env.ATTENDANCE_QR_ACTIVE_KID
    expect((await result(await issue(a.second), 503)).code).toBe('SIGNING_UNAVAILABLE')
    expect((await pg.query('select id from attendance_qr_settings where tenant_id=$1 and branch_id=$2', [a.tenantId, a.second])).rows).toEqual([])
  } finally { process.env.ATTENDANCE_QR_ACTIVE_KID = kid }
})

test('21st issuance is throttled', async () => {
  login(f.b, f.b.manager)
  for (let i = 0; i < 20; i++) await result(await issue(f.b.branchId))
  const limited = await issue(f.b.branchId)
  await result(limited, 429)
  expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0)
})

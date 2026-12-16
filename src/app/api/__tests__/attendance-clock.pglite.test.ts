/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { fixture as f, challenge, login, request, result, setupCheckedScans } from '@/lib/attendance/test-support/routes'
import { POST } from '../attendance/clock/route'

const scan = setupCheckedScans()

test('strict clock-in body and UUID key, no correction or client calendar input', async () => {
  login(f.a)
  const body = { ...await challenge(f.a), action: 'clock_in' }
  for (const field of ['expectedAttendanceId', 'tenantId', 'employeeUserId', 'source', 'reason', 'recordedBy', 'occurredAt',
    'timeZone', 'businessDate', 'latitude', 'duration', 'code', 'image']) {
    expect(await result(await POST(request('POST', { ...body, [field]: randomUUID() })), 400)).toMatchObject({ code: 'INVALID_REQUEST' })
  }
  for (const key of ['', 'bad', randomUUID() + ',' + randomUUID()]) {
    expect(await result(await POST(request('POST', body, key)), 400)).toMatchObject({ code: 'INVALID_IDEMPOTENCY_KEY' })
  }
})

test('profile, scope, hierarchy and QR must all match', async () => {
  const { a } = f
  const qr = await challenge(a)
  for (const id of [a.manager, a.suspended, a.inactive, a.revoked.id, a.empty]) {
    login(a, id)
    await result(await POST(scan(qr)), 403)
  }
  login(a, a.companyUser)
  await result(await POST(scan({ ...qr, branchId: a.inactiveParent })), 404)
  for (const invalid of [{ ...qr, token: 'invalid' }, { ...qr, branchId: a.second }]) {
    expect(await result(await POST(scan(invalid)), 400)).toMatchObject({ code: 'INVALID_QR' })
  }
})

test('both tenants clock in at retail independently, never with a foreign QR or branch', async () => {
  for (const [c, other] of [[f.a, f.b], [f.b, f.a]]) {
    const qr = await challenge(c, c.shop)
    const foreign = await challenge(other, other.shop)
    login(c, c.companyUser)
    await result(await POST(scan(foreign)), 404)
    await result(await POST(scan({ ...foreign, branchId: c.shop })), 400)
    const key = randomUUID()
    const success = await result(await POST(scan(qr, undefined, key)))
    expect(success).toMatchObject({ status: 'clocked_in', action: 'clock_in', branch: { id: c.shop } })
    const replay = await POST(scan(qr, undefined, key))
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await result(replay)).toEqual(success)
    login(c, await c.person('cashier', c.shop, 'active'))
    const body = await scan(qr).json()
    expect((await result(await POST(request('POST', body)))).id).not.toBe(success.id)
    expect((await f.pg.query('select id from attendance_records where tenant_id=$1 and branch_id=$2', [c.tenantId, c.shop])).rows).toHaveLength(2)
  }
})

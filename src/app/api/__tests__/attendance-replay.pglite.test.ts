/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { fixture as f, challenge, login, request, result, setupCheckedScans, scan as retryWithoutFix } from '@/lib/attendance/test-support/routes'
import { POST } from '../attendance/clock/route'

const scan = setupCheckedScans()

test('original evidence survives midnight and expiry, cleanup requires a current challenge', async () => {
  const { a, pg } = f
  login(a)
  const qr = await challenge(a)
  const key = randomUUID()
  const first = await result(await POST(scan(qr, undefined, key)))
  for (const change of [{ token: qr.token + 'x' }, { action: 'clock_out', expectedAttendanceId: first.id }]) {
    expect((await result(await POST(request('POST', { ...qr, action: 'clock_in', ...change }, key)), 422)).code).toBe('IDEMPOTENCY_CONFLICT')
  }
  await result(await POST(request('POST', await scan(qr).json())), 409)
  await f.setTime('2026-12-12T21:01:00Z')
  const retry = () => POST(retryWithoutFix(qr, undefined, key))
  const replay = await retry()
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await result(replay)).toEqual(first)
  await pg.query('update idempotency_keys set resource_id=$1 where tenant_id=$2 and key=$3', [randomUUID(), a.tenantId, key])
  expect((await result(await retry(), 403)).code).toBe('REPLAY_FORBIDDEN')
  await pg.query('delete from idempotency_keys where tenant_id=$1 and key=$2', [a.tenantId, key])
  expect((await result(await retry(), 409)).code).toBe('QR_EXPIRED')
})

test.each(['profile', 'membership', 'branch', 'identity'])('revoked %s cannot recover the response', async kind => {
  const { b, pg } = f
  const user = await b.linked()
  login(b, user.id)
  const qr = await challenge(b)
  const key = randomUUID()
  const submit = () => POST(scan(qr, undefined, key))
  const { id } = await result(await submit())
  const statements = {
    profile: "update employee_profiles set employment_status='suspended' where tenant_id=$1 and user_id=$2",
    membership: 'update account_tenants set is_active=false where tenant_id=$1 and id=$2',
    identity: 'update users set is_active=false where tenant_id=$1 and id=$2',
    branch: 'delete from user_scopes where tenant_id=$1 and user_id=$2',
  }
  await pg.query(statements[kind as keyof typeof statements], [b.tenantId, kind === 'membership' ? user.membershipId : user.id])
  expect(JSON.stringify(await result(await submit(), 403))).not.toContain(id)
})

test('30 employees share a network and QR, 120 repeated submissions consume once per employee', async () => {
  const { a, pg } = f
  const qr = await challenge(a)
  const ids = new Set<string>()
  for (let i = 0; i < 30; i++) {
    login(a, await a.person('cashier', a.branchId, 'active'))
    const key = randomUUID()
    const first = await result(await POST(scan(qr, undefined, key)))
    ids.add(first.id)
    expect(await result(await POST(scan(qr, undefined, key)))).toEqual(first)
    for (const expected of [first.id, undefined]) await result(await POST(scan(qr, expected)), 409)
  }
  expect(ids.size).toBe(30)
  expect((await pg.query('select count(*)::int as n from attendance_window_consumptions where tenant_id=$1 and attendance_id=any($2::uuid[])', [a.tenantId, [...ids]])).rows).toEqual([{ n: 30 }])
}, 90000)

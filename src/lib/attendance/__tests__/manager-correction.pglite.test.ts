/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { fixture as f, login, request, result, challenge, setupCheckedScans } from '../test-support/routes'
import { calendar, interval, type Company } from '../test-support/fixtures'
import { POST } from '@/app/api/attendance/manager-correction/route'
import { POST as clock } from '@/app/api/attendance/clock/route'

const scan = setupCheckedScans()

async function setup(c: Company, branchId = c.branchId) {
  const manager = await c.person('manager', 'company')
  const employeeUserId = await c.person('cashier', 'company', 'active')
  const reason = '🙂'.repeat(500)
  const send = (change = {}, key: string = randomUUID()) => {
    login(c, manager)
    return POST(request('POST', { action: 'clock_in', reason: '  ' + reason + '\n', employeeUserId, branchId, ...change }, key))
  }
  return { send, manager, employeeUserId, reason }
}

test('Dubai midnight vs Kuwait, future precedence, no signing config, replay after midnight and audit', async () => {
  const { a, pg } = f
  const { send, manager, employeeUserId, reason } = await setup(a, a.second)
  const previous = { occurredAt: '2026-12-12T19:59:59.999Z' }
  const start = { occurredAt: '2026-12-13T00:00:00+04:00' }
  const key = randomUUID()
  const keys = process.env.ATTENDANCE_QR_HMAC_KEYS
  delete process.env.ATTENDANCE_QR_HMAC_KEYS
  try {
    expect((await result(await send(previous), 422)).code).toBe('CORRECTION_OUTSIDE_BUSINESS_DAY')
    expect((await result(await send({ occurredAt: '2026-12-14T00:00:00Z' }), 422)).code).toBe('CORRECTION_IN_FUTURE')
    const first = await result(await send(start, key))
    expect(first).toMatchObject({ occurredAt: '2026-12-12T20:00:00.000Z', recordedAt: calendar.split, localDate: '2026-12-13',
      source: 'manual', offsetMinutes: 240, employeeUserId, branchId: a.second })
    expect(first).not.toHaveProperty('reason')
    await result(await (await setup(a)).send(previous))
    await f.setTime('2026-12-13T21:00:00Z')
    const replay = await send(start, key)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await result(replay)).toEqual(first)
    await result(await send({ action: 'clock_out', expectedAttendanceId: first.id }))
    const params = [a.tenantId, first.id]
    const logs = (await pg.query('select user_id,action,metadata from activity_logs where tenant_id=$1 and entity_id=$2 order by created_at', params)).rows
    expect(logs).toHaveLength(2)
    expect(logs[0]).toMatchObject({ user_id: manager, action: 'create', metadata: { reason, employeeUserId,
      source: 'manual', branchId: a.second, occurredAt: first.occurredAt, recordedAt: first.recordedAt, attendanceAction: 'clock_in' } })
    expect(logs[1]).toMatchObject({ user_id: manager, action: 'update' })
    const rows = await pg.query('select reason,recorded_by,signing_key_id,token_version from attendance_window_consumptions where tenant_id=$1 and attendance_id=$2', params)
    expect(rows.rows).toEqual(Array(2).fill({ reason, recorded_by: manager, signing_key_id: null, token_version: null }))
  } finally { process.env.ATTENDANCE_QR_HMAC_KEYS = keys }
})

test.each([null, 'invalid'])('New York tenant fallback %s, DST fold and chronological guard', async zone => {
  const { b, pg } = f
  await pg.query('update branches set timezone=$1 where tenant_id=$2 and id=$3', [zone, b.tenantId, b.shop])
  const { send } = await setup(b, b.shop)
  await f.setTime(zone ? '2026-11-01T06:32:00Z' : '2026-11-01T06:30:30Z')
  const entered = { occurredAt: calendar.fall[0] }
  const first = await result(await send(entered))
  expect(first).toMatchObject({ timeZone: 'America/New_York', offsetMinutes: -240 })
  await f.setTime(zone ? '2026-11-01T06:33:00Z' : '2026-11-01T06:31:00Z')
  const end = { action: 'clock_out', expectedAttendanceId: first.id }
  expect((await result(await send({ ...end, occurredAt: '2026-11-01T05:29:59Z' }), 409)).code).toBe('INVALID_CHRONOLOGY')
  expect(await result(await send({ ...end, occurredAt: calendar.fall[1] }))).toMatchObject({ offsetMinutes: -300, localTime: first.localTime })
})

test.each([
  ['Asia/Dubai', 'Asia/Kuwait', false], [null, 'Asia/Kuwait', true],
  [null, 'Asia/Dubai', false], ['invalid', 'Asia/Dubai', false],
] as const)('both actions at midnight with branch %s and tenant %s', async (zone, tenant, previousAllowed) => {
  const { b, pg } = f
  await f.setTime(calendar.split)
  await pg.query('update branches set timezone=$1 where tenant_id=$2 and id=$3', [zone, b.tenantId, b.second])
  await pg.query('update tenants set timezone=$1 where id=$2', [tenant, b.tenantId])
  for (const closing of [false, true]) {
    for (const occurredAt of ['2026-12-12T19:59:59.999Z', '2026-12-12T20:00:00Z', calendar.split, '2026-12-12T20:05:00.001Z']) {
      const { employeeUserId, send, manager } = await setup(b, b.second)
      const open = closing ? await interval(pg, { ...b, employee: employeeUserId, branchId: b.second }) : undefined
      const response = await send({ occurredAt, reason: '  تصحيح  ', ...(open && { action: 'clock_out', expectedAttendanceId: open }) })
      const expected = Date.parse(occurredAt) > Date.parse(calendar.split) ? 'CORRECTION_IN_FUTURE'
        : !previousAllowed && occurredAt.includes('19:59') ? 'CORRECTION_OUTSIDE_BUSINESS_DAY' : undefined
      const data = await result(response, expected ? 422 : 200)
      expect(data.code).toBe(expected)
      const rows = await pg.query('select id,clock_out_at from attendance_records where tenant_id=$1 and user_id=$2', [b.tenantId, employeeUserId])
      if (expected) {
        expect(rows.rows).toEqual(open ? [{ id: open, clock_out_at: null }] : [])
        for (const table of ['attendance_window_consumptions', 'activity_logs', 'idempotency_keys']) {
          expect((await pg.query('select user_id from ' + table + ' where tenant_id=$1 and user_id in ($2,$3)', [b.tenantId, employeeUserId, manager])).rows).toEqual([])
        }
      } else {
        expect(data.timeZone).toBe(zone === 'Asia/Dubai' ? zone : tenant)
        expect(data.occurredAt).toBe(new Date(occurredAt).toISOString())
      }
    }
  }
}, 60000)

test.each(['activity_logs', 'idempotency_keys'])('rollback on audit or post-audit failure at %s', async table => {
  const { b, pg } = f
  const { send, manager, employeeUserId } = await setup(b)
  const grant = table === 'activity_logs' ? 'INSERT' : 'UPDATE'
  await pg.exec('REVOKE ' + grant + ' ON ' + table + ' FROM app_user')
  try {
    await result(await send(), 503)
    for (const name of ['attendance_records', 'attendance_window_consumptions', 'activity_logs', 'idempotency_keys']) {
      expect((await pg.query('select user_id from ' + name + ' where tenant_id=$1 and user_id in ($2,$3)', [b.tenantId, employeeUserId, manager])).rows).toEqual([])
    }
  } finally { await pg.exec('GRANT ' + grant + ' ON ' + table + ' TO app_user') }
})

test.each(['qr-qr', 'qr-manual', 'manual-qr', 'manual-manual'].map((pair, i) => [pair, i] as const))('same window and next window %s', async (sources, index) => {
  const { b } = f
  const { send, employeeUserId } = await setup(b)
  const act = async (source: string, id?: string) => {
    login(b, employeeUserId)
    return source === 'qr' ? clock(scan(await challenge(b), id)) : send(id ? { action: 'clock_out', expectedAttendanceId: id } : {})
  }
  const [start, end] = sources.split('-')
  const startMs = Date.parse(calendar.split) + index * 120000
  await f.setTime(new Date(startMs).toISOString())
  const { id } = await result(await act(start))
  expect((await result(await act(end, id), 409)).code).toBe('WINDOW_ALREADY_USED')
  await f.setTime(new Date(startMs + 60000).toISOString())
  expect((await result(await act(end, id))).id).toBe(id)
})

/** @jest-environment node */
import { fixture as f, challenge, login, result, setupCheckedScans } from '../test-support/routes'
import { calendar, evidence, interval } from '../test-support/fixtures'
import { POST } from '@/app/api/attendance/clock/route'
import { randomUUID } from 'node:crypto'

const scan = setupCheckedScans()

test.each(['insert', 'close', 'consume', 'finish'])('failure after %s leaves only admission', async stage => {
  const { a, pg } = f
  const employee = await a.person('cashier', a.second, 'active')
  login(a, employee)
  const open = stage === 'close' ? await interval(pg, { ...a, employee, branchId: a.second }) : undefined
  const qr = await challenge(a, a.second)
  const key = randomUUID()
  const event = stage === 'insert' ? 'INSERT ON attendance_records' : stage === 'close' ? 'UPDATE ON attendance_records'
    : stage === 'consume' ? 'INSERT ON attendance_window_consumptions' : 'UPDATE ON idempotency_keys'
  const table = event.split(' ')[2]
  await pg.exec(`CREATE FUNCTION interrupt_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    RAISE EXCEPTION 'fixture'; END $$;
    CREATE TRIGGER interrupt AFTER ${event} FOR EACH ROW EXECUTE FUNCTION interrupt_write()`)
  try {
    await result(await POST(scan(qr, open, key)), 503)
    const args = [a.tenantId, employee]
    for (const name of ['attendance_window_consumptions', 'idempotency_keys']) {
      expect((await pg.query('select user_id from ' + name + ' where tenant_id=$1 and user_id=$2', args)).rows).toEqual([])
    }
    expect((await pg.query('select id,clock_out_at from attendance_records where tenant_id=$1 and user_id=$2', args)).rows)
      .toEqual(open ? [{ id: open, clock_out_at: null }] : [])
    expect((await pg.query('select attempts from attendance_rate_limits where tenant_id=$1 and user_id=$2', args)).rows).toEqual([{ attempts: 1 }])
  } finally { await pg.exec('DROP TRIGGER interrupt ON ' + table + '; DROP FUNCTION interrupt_write()') }
  const { id } = await result(await POST(scan(qr, open, key)))
  expect((await pg.query('select status, resource_id from idempotency_keys where tenant_id=$1 and key=$2', [a.tenantId, key])).rows)
    .toEqual([{ status: 'done', resource_id: id }])
})

test.each([
  ['Asia/Dubai', 'Asia/Dubai', '2026-12-13', '00:05:00.000', 240],
  [null, 'America/New_York', '2026-12-12', '15:05:00.000', -300],
  ['invalid', 'America/New_York', '2026-12-12', '15:05:00.000', -300],
  ['+04:00', 'America/New_York', '2026-12-12', '15:05:00.000', -300],
] as const)('DB instant with branch candidate %s, personal uniqueness and immutable evidence', async (zone, timeZone, localDate, localTime, offsetMinutes) => {
  const { b, pg } = f
  const user = await b.person('cashier', 'company', 'active')
  login(b, user)
  await pg.query('update branches set timezone=$1 where tenant_id=$2 and id=$3', [zone, b.tenantId, b.shop])
  const qr = await challenge(b, b.shop)
  const device = jest.spyOn(Date, 'now').mockReturnValue(1)
  try {
    const data = await result(await POST(scan(qr)))
    expect(data).toMatchObject({ recordedAt: calendar.split, timeZone, localDate, localTime, offsetMinutes })
    expect((await result(await POST(scan(qr)), 409)).code).toBe('WINDOW_ALREADY_USED')
    expect((await result(await POST(scan(await challenge(b))), 409)).code).toBe('ALREADY_CLOCKED_IN')
    expect((await pg.query(`select source,reason,recorded_by,occurred_at,recorded_at,signing_key_id,token_version
      from attendance_window_consumptions where tenant_id=$1 and user_id=$2 and attendance_id=$3`, [b.tenantId, user, data.id])).rows)
      .toEqual([{
        source: 'qr', reason: null, recorded_by: user, occurred_at: new Date(calendar.split),
        recorded_at: new Date(calendar.split), signing_key_id: 'first', token_version: 1
      }])
  } finally { device.mockRestore() }
})

test('an earlier clock in cannot precede an existing effective endpoint', async () => {
  const { a, pg } = f
  const id = await interval(pg, a, true)
  await evidence(pg, a, id, true)
  await f.setTime('2026-12-11T20:00:00Z')
  login(a)
  expect((await result(await POST(scan(await challenge(a))), 409)).code).toBe('INVALID_CHRONOLOGY')
})

test('failed consumption rolls back both interval and reservation', async () => {
  const { a, pg } = f
  await f.setTime(calendar.split)
  login(a, a.colleague)
  const qr = await challenge(a)
  await pg.exec('REVOKE INSERT ON attendance_window_consumptions FROM app_user')
  try {
    await result(await POST(scan(qr)), 503)
    for (const table of ['attendance_records', 'idempotency_keys']) {
      expect((await pg.query('select user_id from ' + table + ' where tenant_id=$1 and user_id=$2', [a.tenantId, a.colleague])).rows).toEqual([])
    }
  } finally { await pg.exec('GRANT INSERT ON attendance_window_consumptions TO app_user') }
})

test.each([
  [null, 'Asia/Kuwait', 'Asia/Kuwait'],
  [null, 'Asia/Dubai', 'Asia/Dubai'],
  ['', 'Asia/Dubai', 'Asia/Dubai'],
  ['invalid', 'Asia/Dubai', 'Asia/Dubai'],
  ['+03:00', 'Asia/Dubai', 'Asia/Dubai'],
  ['UTC+3', 'Asia/Dubai', 'Asia/Dubai'],
  ['Asia/Dubai', 'invalid', 'Asia/Dubai'],
  ['invalid', 'invalid', 'Asia/Kuwait'],
] as const)('calendar precedence with branch %s and tenant %s', async (zone, tenant, timeZone) => {
  const { a, pg } = f
  await f.setTime(calendar.split)
  await pg.query('update tenants set timezone=$1 where id=$2', [tenant, a.tenantId])
  await pg.query('update branches set timezone=$1 where tenant_id=$2 and id=$3', [zone, a.tenantId, a.shop])
  login(a, await a.person('cashier', a.shop, 'active'))
  const data = await result(await POST(scan(await challenge(a, a.shop))))
  expect(data).toMatchObject(timeZone === 'Asia/Dubai'
    ? { timeZone, localDate: '2026-12-13', localTime: '00:05:00.000', offsetMinutes: 240 }
    : { timeZone, localDate: '2026-12-12', localTime: '23:05:00.000', offsetMinutes: 180 })
})

/** @jest-environment node */
import { fixture as f, challenge, login, result, setupCheckedScans } from '../test-support/routes'
import { calendar, evidence, interval } from '../test-support/fixtures'
import { POST } from '@/app/api/attendance/clock/route'

const scan = setupCheckedScans()

test.each([
  [calendar.spring[0], calendar.spring[1], -300, -240],
  [calendar.fall[0], calendar.fall[1], -240, -300],
] as const)('independent DST evidence at %s', async (start, end, first, last) => {
  const { b } = f
  login(b, await b.person('cashier', 'company', 'active'))
  await f.setTime(start)
  const opened = await result(await POST(scan(await challenge(b))))
  expect(opened.offsetMinutes).toBe(first)
  await f.setTime(end)
  const closed = await result(await POST(scan(await challenge(b), opened.id)))
  expect(closed.offsetMinutes).toBe(last)
})

test('same-window rejection, overnight zone change, original start and second interval', async () => {
  const { a, pg } = f
  login(a, a.companyUser)
  await f.setTime('2026-12-12T19:59:59Z')
  const qr = await challenge(a, a.second)
  const { id } = await result(await POST(scan(qr)))
  expect((await result(await POST(scan(qr, id)), 409)).code).toBe('WINDOW_ALREADY_USED')
  await pg.query('update branches set timezone=null where tenant_id=$1 and id=$2', [a.tenantId, a.second])
  await f.setTime('2026-12-12T21:01:00Z')
  expect(await result(await POST(scan(await challenge(a, a.second), id)))).toMatchObject({
    timeZone: 'Asia/Kuwait', localDate: '2026-12-13', localTime: '00:01:00.000', offsetMinutes: 180,
  })
  expect((await pg.query('select clock_in_timezone,clock_in_local_time from attendance_records where tenant_id=$1 and id=$2',
    [a.tenantId, id])).rows).toEqual([{ clock_in_timezone: 'Asia/Dubai', clock_in_local_time: '23:59:59' }])
  await f.setTime('2026-12-12T21:02:00Z')
  const next = await result(await POST(scan(await challenge(a, a.second))))
  expect(next.id).not.toBe(id)
  await f.setTime('2026-12-12T21:03:00Z')
  await result(await POST(scan(await challenge(a, a.second), next.id)))
})

test('manual start cannot close earlier, later QR closure preserves attribution', async () => {
  const { a, pg } = f
  const id = await interval(pg, a)
  await evidence(pg, a, id, false, { source: 'manual', recorded_by: a.manager, reason: 'Missing scan', signing_key_id: null, token_version: null })
  login(a)
  await f.setTime('2026-12-11T22:00:00Z')
  expect((await result(await POST(scan(await challenge(a), id)), 409)).code).toBe('INVALID_CHRONOLOGY')
  await f.setTime(calendar.split)
  await result(await POST(scan(await challenge(a), id)))
  expect((await pg.query('select source from attendance_window_consumptions where tenant_id=$1 and attendance_id=$2 order by occurred_at',
    [a.tenantId, id])).rows).toEqual([{ source: 'manual' }, { source: 'qr' }])
})

test.each([
  ['Asia/Dubai', '2026-12-12T20:00:00.000Z', '2026-12-13', '00:00:00.000', 240],
  ['Asia/Dubai', calendar.split, '2026-12-13', '00:05:00.000', 240],
  ['+03:00', calendar.split, '2026-12-12', '23:05:00.000', 180],
] as const)('multi-day closure in %s at %s', async (zone, end, localDate, localTime, offsetMinutes) => {
  const { a, pg } = f
  await pg.query('update branches set timezone=$1 where tenant_id=$2 and id=$3', [zone, a.tenantId, a.shop])
  const c = { ...a, branchId: a.shop, employee: await a.person('cashier', a.shop, 'active') }
  const id = await interval(pg, c)
  await pg.query("update attendance_records set clock_in_at='2026-12-09 23:00Z',clock_in_local_date='2026-12-09' where tenant_id=$1 and id=$2", [a.tenantId, id])
  login(c)
  await f.setTime(end)
  const data = await result(await POST(scan(await challenge(c), id)))
  expect(data).toMatchObject({ localDate, localTime, offsetMinutes })
})

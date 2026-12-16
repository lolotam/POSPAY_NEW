/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { fixture, challenge, login, request, result, scan } from '@/lib/attendance/test-support/routes'
import { gate, reading, restaurant } from '@/lib/attendance/test-support/attendance-controls'
import { calendar, interval, evidence } from '@/lib/attendance/test-support/fixtures'
import { hashRequest } from '@/lib/idempotency/server'
import { POST } from '../attendance/clock/route'
import { POST as manual } from '../attendance/manager-correction/route'
import { PUT } from '../attendance/area/route'
import { GET } from '../my/attendance/route'

const later = '2026-12-12T20:06:00Z'
beforeEach(async () => { await fixture.setTime(calendar.split) })

test('restaurant in a mixed tenant: outside, checked start, recovery, disabled activity, checked finish', async () => {
  const { pg, a, b } = fixture
  const cafe = await restaurant(pg, a)
  const foreign = await restaurant(pg, b)
  const { branchId, employee } = cafe
  login(a, cafe.manager)
  await result(await PUT(request('PUT', { branchId, latitude: 1, longitude: 2, expectedVersion: 0 }, randomUUID())))
  login(a, employee)
  const qr = await challenge(a, branchId)
  const key = randomUUID()
  const state = async () => (await pg.query(`SELECT action, area_version, signing_key_id FROM attendance_window_consumptions
    WHERE tenant_id=$1 AND user_id=$2 ORDER BY recorded_at`, [a.tenantId, employee])).rows
  const outside = { ...reading(), latitude: 1.002 }
  expect(await result(await POST(scan(qr, undefined, key, outside)), 403)).toMatchObject({ code: 'OUTSIDE_AREA' })
  expect(await state()).toEqual([])
  expect((await result(await GET(request('GET')))).openAttendance).toBeFalsy()
  const start = await result(await POST(scan(qr, undefined, key, reading())))
  expect(start).toMatchObject({ status: 'clocked_in', branch: { id: branchId } })
  expect(await state()).toEqual([{ action: 'clock_in', area_version: 1, signing_key_id: 'first' }])
  await fixture.setTime(later)
  const retry = () => POST(scan(qr, undefined, key))
  const replay = await retry()
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await result(replay)).toEqual(start)
  const disabled = gate(cafe.activityId)
  try {
    await result(await retry(), 404)
    expect(disabled).toHaveBeenCalledWith({ tenantId: a.tenantId, activityId: cafe.activityId })
  } finally { disabled.mockRestore() }
  login(a, cafe.manager)
  await result(await PUT(request('PUT', { branchId, latitude: 1, longitude: 2, radiusM: 25, expectedVersion: 1 }, randomUUID())))
  login(a, employee)
  const exit = await challenge(a, branchId)
  const closeKey = randomUUID()
  await result(await POST(scan(exit, start.id, closeKey, { ...reading(later), latitude: 1.0005 })), 403)
  expect((await result(await GET(request('GET')))).openAttendance.id).toBe(start.id)
  expect(await result(await POST(scan(exit, start.id, closeKey, reading(later))))).toMatchObject({ status: 'clocked_out', id: start.id })
  await result(await POST(scan(exit, randomUUID(), closeKey)), 422)
  expect(await state()).toEqual([{ action: 'clock_in', area_version: 1, signing_key_id: 'first' },
    { action: 'clock_out', area_version: 2, signing_key_id: 'first' }])
  expect((await pg.query('SELECT id FROM attendance_records WHERE tenant_id=$1 AND branch_id=$2',
    [b.tenantId, foreign.branchId])).rows).toEqual([])
})

test.each(['clock_in', 'clock_out'])('%s refusals consume nothing, including without a key', async action => {
  const { a, pg } = fixture
  const branchId = action === 'clock_in' ? a.shop : a.second
  const employee = await a.person('cashier', 'company', 'active')
  login(a, employee)
  const id = action === 'clock_out' ? await interval(pg, { ...a, employee, branchId }) : undefined
  const qr = await challenge(a, branchId)
  const body = { ...qr, action, expectedAttendanceId: id }
  expect(await result(await POST(request('POST', { ...body, reading: reading() })), 409)).toMatchObject({ code: 'AREA_UNSET' })
  await pg.query(`INSERT INTO attendance_areas(tenant_id,branch_id,latitude,longitude,version,updated_by)
    VALUES ($1,$2,1,2,1,$3)`, [a.tenantId, branchId, a.owner])
  const snapshot = async () => Promise.all(['attendance_records', 'attendance_window_consumptions', 'idempotency_keys',
    'attendance_qr_settings'].map(async table => (await pg.query('SELECT * FROM ' + table + ' WHERE tenant_id=$1', [a.tenantId])).rows))
  const before = await snapshot()
  for (const [sample, status, code] of [
    [undefined, 400, 'LOCATION_REQUIRED'], [null, 400, 'LOCATION_INVALID'],
    [{ ...reading(), latitude: '1' }, 400, 'LOCATION_INVALID'], [{ ...reading(), pass: true }, 400, 'LOCATION_INVALID'],
    [{ ...reading(), accuracyM: 0 }, 409, 'LOCATION_ACCURACY'], [reading(later), 409, 'LOCATION_TIME'],
    [reading('2026-12-12T20:04:29.999Z'), 409, 'LOCATION_TIME'],
    [{ ...reading(), longitude: 2.002 }, 403, 'OUTSIDE_AREA'],
  ] as const) {
    expect(await result(await POST(request('POST', { ...body, reading: sample })), status)).toMatchObject({ code })
    expect(await snapshot()).toEqual(before)
  }
  await result(await POST(request('POST', { ...body, reading: { ...reading('2026-12-12T20:04:30Z'), accuracyM: 50 } })))
})

test('a valid fix cannot reveal a hidden open branch or replace the signed branch', async () => {
  const { a, pg } = fixture
  const employee = await a.person('cashier', a.branchId, 'active')
  const hidden = await interval(pg, { ...a, employee, branchId: a.inactiveBranch })
  login(a, employee)
  await pg.query(`INSERT INTO attendance_areas(tenant_id,branch_id,latitude,longitude,version,updated_by)
    VALUES ($1,$2,1,2,1,$3)`, [a.tenantId, a.branchId, a.owner])
  const qr = await challenge(a)
  const wrong = { ...await challenge(a, a.shop), branchId: a.branchId }
  expect(await result(await POST(scan(wrong, undefined, undefined, reading())), 400)).toMatchObject({ code: 'INVALID_QR' })
  for (const id of [undefined, hidden]) {
    const data = await result(await POST(scan(qr, id, undefined, reading())), 409)
    expect(data.code).toBe('ASSISTANCE_REQUIRED')
    expect(JSON.stringify(data)).not.toContain(hidden)
    expect(JSON.stringify(data)).not.toContain(a.inactiveBranch)
  }
  expect((await pg.query('SELECT clock_out_at FROM attendance_records WHERE tenant_id=$1 AND id=$2', [a.tenantId, hidden])).rows)
    .toEqual([{ clock_out_at: null }])
})

test('legacy unchecked receipt recovers without area or valid signing key, manual entry stays independent', async () => {
  const { b, pg } = fixture
  const { branchId, tenantId, employee } = b
  const id = await interval(pg, b)
  await evidence(pg, b, id, false)
  const key = randomUUID()
  const intent = { branchId, action: 'clock_in', token: 'old-challenge' }
  const hash = hashRequest('attendance.clock.v1', { branchId }, intent)
  await pg.query(`INSERT INTO idempotency_keys(tenant_id,scope,key,user_id,branch_id,route_resources,
    request_hash,status,response_status,response_body,resource_id)
    VALUES ($1,'attendance.clock.v1',$2,$3,$4,$5,$6,'done',200,$7,$8)`,
  [tenantId, key, employee, branchId, JSON.stringify({ branchId }), hash, JSON.stringify({ id }), id])
  login(b)
  expect(await result(await POST(request('POST', intent, key)))).toEqual({ id })
  await result(await POST(request('POST', { ...intent, token: 'changed' }, key)), 422)
  login(b, b.manager)
  await result(await manual(request('POST', { branchId, employeeUserId: employee, action: 'clock_out',
    expectedAttendanceId: id, reason: 'No signal' }, randomUUID())))
  expect((await pg.query(`SELECT source,area_version FROM attendance_window_consumptions
    WHERE tenant_id=$1 AND attendance_id=$2 ORDER BY recorded_at`, [tenantId, id])).rows)
    .toEqual([{ source: 'qr', area_version: null }, { source: 'manual', area_version: null }])
})

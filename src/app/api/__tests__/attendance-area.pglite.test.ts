/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { fixture, login, request, result, challenge } from '@/lib/attendance/test-support/routes'
import { failWrite, gate, restaurant } from '@/lib/attendance/test-support/attendance-controls'
import { GET, PUT } from '../attendance/area/route'

const read = (branchId: string) => GET(request('GET', undefined, undefined, '?branchId=' + branchId))
const save = (body: object, key: string = randomUUID()) => PUT(request('PUT', body, key))
const centre = { latitude: -23.123456, longitude: 179.123456, expectedVersion: 0 }

test('branch manager creates, replaces and recovers versions without leaking coordinates or moving windows', async () => {
  const { a, b, pg } = fixture
  const { branchId } = a
  const body = { ...centre, branchId }
  login(a, a.manager)
  expect(await result(await read(branchId))).toEqual({ branchId, version: 0, radiusM: 100 })
  await result(await read(a.shop), 403)
  await result(await save({ ...body, branchId: b.branchId }), 403)
  await result(await PUT(request('PUT', body)), 400)
  const key = randomUUID()
  const created = await result(await save(body, key))
  expect(created).toEqual({ branchId, version: 1 })
  const settings = async () => (await pg.query('SELECT * FROM attendance_qr_settings WHERE tenant_id=$1 AND branch_id=$2',
    [a.tenantId, branchId])).rows
  expect(await settings()).toMatchObject([{ current_window_start: null, rotation_seconds: null }])
  await challenge(a)
  const window = await settings()
  expect(await result(await read(branchId))).toMatchObject({ latitude: centre.latitude, longitude: centre.longitude, radiusM: 100 })
  await result(await save({ ...body, latitude: 3 }, key), 422)
  await result(await save(body), 409)
  await result(await save({ ...body, expectedVersion: 1 }), 400)
  for (const [expectedVersion, radiusM, version] of [[1, 100, 1], [1, 25, 2], [2, 500, 3]]) {
    expect(await result(await save({ ...body, expectedVersion, radiusM }))).toEqual({ branchId, version })
  }
  const replay = await save(body, key)
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await result(replay)).toEqual(created)
  expect(await settings()).toEqual(window)
  const audit = await pg.query("SELECT * FROM activity_logs WHERE tenant_id=$1 AND entity_type='attendance_area'", [a.tenantId])
  expect(audit.rows).toHaveLength(3)
  const receipts = await pg.query('SELECT * FROM idempotency_keys WHERE tenant_id=$1', [a.tenantId])
  const area = await pg.query<{ id: string }>('SELECT id FROM attendance_areas WHERE tenant_id=$1 AND branch_id=$2', [a.tenantId, branchId])
  expect(receipts.rows).toHaveLength(4)
  for (const row of receipts.rows) expect(row).toMatchObject({ resource_id: area.rows[0].id, branch_id: branchId })
  expect(JSON.stringify([audit.rows, receipts.rows])).not.toMatch(/23\.123456|179\.123456|latitude|longitude/)
  await pg.query('DELETE FROM user_scopes WHERE tenant_id=$1 AND user_id=$2', [a.tenantId, a.manager])
  await result(await save(body, key), 403)
})

test('restaurant ACL, disabled activity, strict limits, audit and receipt rollback under app_user', async () => {
  const { pg, b } = fixture
  const cafe = await restaurant(pg, b)
  const { branchId } = cafe
  const body = { ...centre, branchId }
  login(b, cafe.employee)
  await result(await read(branchId), 403)
  await result(await save(body), 403)
  login(b, cafe.manager)
  for (const bad of [{ radiusM: 24.99 }, { radiusM: 500.01 }, { latitude: '1' }, { longitude: -181 },
    { latitude: 91 }, { tenantId: b.tenantId }, { expectedVersion: -1 }]) await result(await save({ ...body, ...bad }), 400)
  const disabled = gate(cafe.activityId)
  try {
    await result(await read(branchId), 404)
    await result(await save(body), 404)
  } finally { disabled.mockRestore() }
  await pg.exec('SET ROLE app_user')
  try { await result(await save(body)) } finally { await pg.exec('RESET ROLE') }
  for (const table of ['activity_logs', 'idempotency_keys'] as const) {
    await failWrite(pg, table, table === 'activity_logs' ? 'INSERT' : 'UPDATE')
    try {
      await result(await save({ ...body, latitude: 90, longitude: 180, expectedVersion: 1, radiusM: 25 }), 503)
      expect(await result(await read(branchId))).toMatchObject({ version: 1, latitude: centre.latitude, radiusM: 100 })
    } finally { await pg.exec('DROP TRIGGER fail_control ON ' + table) }
  }
})

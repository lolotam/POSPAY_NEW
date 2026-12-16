/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { fixture, login, request, result } from '@/lib/attendance/test-support/routes'
import { evidence, interval } from '@/lib/attendance/test-support/fixtures'
import { controls, failWrite, gate, payroll, restaurant } from '@/lib/attendance/test-support/attendance-controls'
import { MAX_ATTENDANCE_PAGE_SIZE } from '@/lib/attendance/limits'
import { GET, POST } from '../attendance/past-corrections/route'
import { POST as preview } from '../attendance/past-corrections/preview/route'
import { GET as personal } from '../my/attendance/route'
import { GET as results } from '../my/attendance/results/route'

const reason = 'Private explanation'
const at = (hour: string) => '2026-12-11T' + hour + ':00:00+03:00'
const draft = (body: object, status = 200) => preview(request('POST', body)).then(r => result(r, status))
const confirm = (body: object, key: string = randomUUID()) => POST(request('POST', body, key))
const read = (query: string, status = 200) => GET(request('GET', undefined, undefined, '?' + query)).then(r => result(r, status))
const visit = () => ({ branchId: fixture.a.branchId, userId: fixture.a.employee,
  kind: 'visit', reason, startAt: at('11'), endAt: at('12') })
async function ready(body: object) {
  const { previewRevision } = await draft(body)
  return { ...body, previewRevision }
}

beforeAll(async () => {
  const { a, pg } = fixture
  await controls(pg, a)
  await payroll(pg, a)
  await pg.query('update attendance_policies set lookback_days=7 where tenant_id=$1', [a.tenantId])
  await pg.exec(`CREATE FUNCTION past_writer() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF current_user <> 'app_user' THEN RAISE EXCEPTION 'unexpected writer'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER past_writer BEFORE INSERT ON attendance_past_corrections
      FOR EACH ROW EXECUTE FUNCTION past_writer()`)
})
beforeEach(async () => {
  login(fixture.a, fixture.a.owner)
  await fixture.pg.exec('SET ROLE app_user')
})
afterEach(async () => {
  await fixture.pg.exec('RESET ROLE')
  jest.restoreAllMocks()
})

test('dedicated permission, current scope, no self, restaurant and independent gate on replay', async () => {
  const { a, b, pg } = fixture
  await pg.exec('RESET ROLE')
  const cafe = await restaurant(pg, a)
  await pg.query(`insert into attendance_past_grants(tenant_id,user_id,updated_by,enabled,version)
    values ($1,$2,$3,true,1)`, [a.tenantId, cafe.documentOnly, a.owner])
  await pg.exec('SET ROLE app_user')
  login(a, cafe.manager)
  await read('branchId=' + cafe.branchId, 403)
  login(a, cafe.documentOnly)
  const { branches } = await read('')
  expect(branches.map((b: { id: string }) => b.id)).toEqual([cafe.branchId])
  const { employees } = await read('branchId=' + cafe.branchId)
  expect(employees.map((e: { id: string }) => e.id).sort()).toEqual([cafe.employee, a.companyUser].sort())
  const body = { ...visit(), userId: cafe.employee, branchId: cafe.branchId }
  await draft(visit(), 403)
  await draft({ ...body, userId: b.employee }, 404)
  await draft({ ...body, userId: cafe.documentOnly }, 403)
  const input = await ready(body), key = randomUUID()
  await result(await confirm(input, key))
  const disabled = gate(cafe.activityId)
  await draft(body, 404)
  await result(await confirm(input, key), 404)
  expect(disabled).toHaveBeenCalledWith({ tenantId: a.tenantId, activityId: cafe.activityId })
  disabled.mockRestore()
  await pg.exec('RESET ROLE')
  await pg.query('update attendance_past_grants set enabled=false where tenant_id=$1 and user_id=$2', [a.tenantId,cafe.documentOnly])
  await pg.exec('SET ROLE app_user')
  await result(await confirm(input, key), 403)
  login(a, a.owner)
  await draft({ ...visit(), userId: a.owner }, 403)
  await read('branchId=' + b.branchId, 404)
})

test('strict shape, inclusive Gregorian bounds, round-trip offset and Unicode limits', async () => {
  const { a } = fixture
  expect(await read('branchId=' + a.branchId)).toMatchObject({ earliestDate: '2026-12-05', businessDate: '2026-12-12' })
  await read('branchId=' + a.branchId + '&pageSize=' + (MAX_ATTENDANCE_PAGE_SIZE + 1), 400)
  const input = { kind: 'clock_in', branchId: a.branchId, userId: a.employee, occurredAt: at('09'), reason }
  for (const change of [{ reason: ' ' }, { reason: '😀'.repeat(501) }, { correctionMode: 'past' },
    { expectedAttendanceId: randomUUID() }, { kind: 'clock_out' }, { occurredAt: '2026-12-11T12:00:00' }]) {
    await draft({ ...input, ...change }, 400)
  }
  await draft({ ...input, reason: ' 😀 ', occurredAt: '2026-12-05T00:00:00+03:00' })
  await draft({ ...input, reason: '😀'.repeat(500) })
  for (const occurredAt of ['2026-12-04T23:59:59+03:00','2026-12-12T00:00:00+03:00','2026-12-13T00:00:00+03:00']) {
    await draft({ ...input, occurredAt }, 409)
  }
  await draft({ ...input, occurredAt: '2026-12-11T11:00:00+04:00' }, 400)
  await draft({ ...visit(), endAt: at('10') }, 409)
  await draft({ ...visit(), startAt: '2026-12-04T23:59:59+03:00' }, 409)
  await result(await POST(request('POST', await ready(input))), 400)
})

test('both valid fold offsets round trip, nonexistent local times do not and tenant B stays isolated', async () => {
  const { a, b, pg } = fixture
  await pg.exec('RESET ROLE')
  await pg.query('insert into attendance_policies(tenant_id,updated_by,lookback_days,version) values ($1,$2,300,1)',
    [b.tenantId,b.owner])
  await pg.exec('SET ROLE app_user')
  login(b, b.owner)
  await read('branchId=' + a.branchId, 404)
  const input = { branchId: b.branchId, userId: b.employee, reason, kind: 'visit',
    startAt: '2026-11-01T01:30:00-04:00', endAt: '2026-11-01T01:30:00-05:00' }
  await draft({ ...input, startAt: '2026-03-08T02:30:00-05:00' }, 400)
  expect((await draft(input)).afterResults).toMatchObject([{ workedMinutes: 60 }])
  const receipt = await result(await confirm(await ready(input)))
  expect((await read('branchId=' + b.branchId)).history).toMatchObject([{ id: receipt.id }])
  login(a, a.owner)
  await draft(input, 404)
  expect(JSON.stringify(await read('branchId=' + a.branchId))).not.toContain(receipt.id)
})

test('app_user opens then conditionally closes with a real window each, one audit and one receipt per action', async () => {
  const { a, pg } = fixture
  const input = { kind: 'clock_in', branchId: a.branchId, userId: a.managerWithProfile, occurredAt: at('09'), reason: '  ' + reason }
  const start = await result(await confirm(await ready(input)))
  const out = { ...input, kind: 'clock_out', expectedAttendanceId: start.attendanceId, occurredAt: at('10') }
  await draft({ ...out, expectedAttendanceId: randomUUID() }, 409)
  const query = 'branchId=' + a.branchId + '&userId=' + input.userId
  expect(await read(query)).toMatchObject({ expectedAttendanceId: start.attendanceId })
  const end = await ready(out)
  expect((await result(await confirm(end), 409)).code).toBe('WINDOW_ALREADY_USED')
  await fixture.setTime('2026-12-12T20:06:00Z')
  const key = randomUUID()
  const receipt = await result(await confirm(end, key))
  expect(receipt).toMatchObject({ attendanceId: start.attendanceId, kind: 'clock_out' })
  expect(JSON.stringify(receipt)).not.toContain(reason)
  const page = await read(query + '&pageSize=1')
  expect(page.history).toMatchObject([{ id: receipt.id, reason, effectiveDate: '2026-12-11',
    effectiveTime: '10:00:00', effectiveZone: 'Asia/Kuwait' }])
  expect((await read(query + '&pageSize=1&cursor=' + page.nextCursor)).history).toMatchObject([{ id: start.id }])
  await read(query + '&cursor=' + page.nextCursor, 400)
  await fixture.setTime('2027-01-01T00:00:00Z')
  const replay = await confirm(end, key)
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await result(replay)).toEqual(receipt)
  await result(await confirm({ ...end, reason: 'Changed' }, key), 422)
  await fixture.setTime('2026-12-12T20:07:00Z')
  await pg.exec('RESET ROLE')
  const rows = await pg.query(`select source,area_version,signing_key_id,token_version,recorded_by,reason,
    occurred_at < recorded_at and recorded_at >= window_start and recorded_at < window_end as valid
    from attendance_window_consumptions where tenant_id=$1 and attendance_id=$2`, [a.tenantId,start.attendanceId])
  expect(rows.rows).toEqual(Array(2).fill({ source: 'manual', recorded_by: a.owner, reason, valid: true,
    area_version: null, signing_key_id: null, token_version: null }))
  for (const table of ['activity_logs','idempotency_keys']) {
    const rows = await pg.query('select * from ' + table + ' where tenant_id=$1 and ' +
      (table === 'activity_logs' ? 'entity_id' : 'resource_id') + ' in ($2,$3)', [a.tenantId,start.id,receipt.id])
    expect(rows.rows).toHaveLength(2)
    expect(JSON.stringify(rows.rows)).not.toContain(reason)
  }
  expect((await pg.query("select id from activity_logs where tenant_id=$1 and entity_type='attendance_record'", [a.tenantId])).rows).toEqual([])
})

test('app_user inserts a complete gap once, no window, no latest punch change, stored revision matches report', async () => {
  const { a, pg } = fixture
  await pg.exec('RESET ROLE')
  const later = await interval(pg, a, true)
  await evidence(pg, a, later, false)
  await evidence(pg, a, later, true)
  await pg.exec('SET ROLE app_user')
  const current = async () => {
    login(a)
    const state = await result(await personal(request('GET')))
    login(a, a.owner)
    return state
  }
  const previous = await current()
  expect(previous.latestAction.attendanceId).toBe(later)
  const input = await ready(visit())
  const receipt = await result(await confirm(input))
  expect(receipt.attendanceId).toBeNull()
  expect(await current()).toEqual(previous)
  await result(await confirm(input), 409)
  await draft({ ...visit(), startAt: at('10'), endAt: at('11') })
  await draft({ ...visit(), startAt: at('09') }, 409)
  await draft({ kind: 'clock_in', branchId: a.branchId, userId: a.employee, occurredAt: at('11'), reason }, 409)
  login(a)
  const { rows } = await result(await results(request('GET', undefined, undefined, '?from=2026-12-11&to=2026-12-11')))
  const row = rows.find((r: { id: string }) => r.id === 'visit:' + receipt.id)
  expect(row).toMatchObject({ workedMinutes: 60, corrected: true })
  expect(JSON.stringify(rows)).not.toContain(reason)
  await pg.exec('RESET ROLE')
  const stored = await pg.query('select after_results from attendance_past_corrections where tenant_id=$1 and id=$2', [a.tenantId, receipt.id])
  expect(stored.rows[0]).toMatchObject({ after_results: [{ revision: row.revision, workedMinutes: 60 }] })
  expect((await pg.query('select id from attendance_window_consumptions where tenant_id=$1 and user_id=$2', [a.tenantId,a.employee])).rows).toHaveLength(2)
})

test('hidden open work blocks overlap without leaking its identity and a role grant can be revoked', async () => {
  const { pg, a } = fixture
  await pg.exec('RESET ROLE')
  const hidden = await interval(pg, { ...a, employee: a.companyUser, branchId: a.second })
  await pg.query(`insert into role_permission_overrides(tenant_id,role,permission_key,is_granted)
    values ($1,'manager','correctPastAttendance',true)`, [a.tenantId])
  await pg.exec('SET ROLE app_user')
  login(a, a.manager)
  const valid = { ...visit(), userId: a.companyUser }
  const input = await ready(valid)
  const overlap = { ...valid, endAt: '2026-12-12T03:00:00+03:00' }
  await fixture.setTime('2026-12-13T12:00:00Z')
  const refused = await draft(overlap, 409)
  expect(refused).toEqual({ code: 'ATTENDANCE_CONFLICT', error: 'attendance conflict' })
  expect(JSON.stringify(refused)).not.toContain(hidden)
  await fixture.setTime('2026-12-12T20:08:00Z')
  await pg.exec('RESET ROLE')
  await pg.query("delete from role_permission_overrides where tenant_id=$1 and permission_key='correctPastAttendance'", [a.tenantId])
  await pg.exec('SET ROLE app_user')
  await result(await confirm(input), 403)
})

test('policy and protected adjacent working dates rechecked at confirmation, including overnight shift', async () => {
  const { a, pg } = fixture
  const policy = async (days: number | null) => {
    await pg.exec('RESET ROLE')
    await pg.query('update attendance_policies set lookback_days=$2, version=version+1 where tenant_id=$1', [a.tenantId,days])
    await pg.exec('SET ROLE app_user')
  }
  const body = { ...visit(), startAt: '2026-12-01T07:00:00+03:00', endAt: '2026-12-01T08:00:00+03:00' }
  for (const days of [null,0]) {
    await policy(days)
    await draft({ ...visit(), userId: a.colleague }, 409)
  }
  await policy(30)
  const before = await draft(body)
  expect(before.beforeResults).toMatchObject([{ workedMinutes: 300 }])
  expect(before.afterResults).toMatchObject([{ workedMinutes: 360 }])
  await policy(31)
  expect((await result(await confirm({ ...body, previewRevision: before.previewRevision }), 409)).code).toBe('STALE_PREVIEW')
  const input = await ready(body)
  await pg.exec('RESET ROLE')
  await pg.query("update payroll_runs set status='processing' where tenant_id=$1", [a.tenantId])
  await pg.exec('SET ROLE app_user')
  expect((await result(await confirm(input), 409)).code).toBe('PERIOD_PROTECTED')
  expect((await draft(body, 409)).code).toBe('PERIOD_PROTECTED')
})

test.each(['activity_logs','idempotency_keys'] as const)('rolls back endpoint, correction and receipt on %s failure', async table => {
  const { pg, a } = fixture
  const input = await ready({ kind: 'clock_in', userId: a.colleague, branchId: a.branchId, reason, occurredAt: at('14') })
  await pg.exec('RESET ROLE')
  await failWrite(pg, table, table === 'activity_logs' ? 'INSERT' : 'UPDATE')
  try {
    await pg.exec('SET ROLE app_user')
    await result(await confirm(input), 503)
  } finally {
    await pg.exec('RESET ROLE')
    await pg.exec('drop trigger fail_control on ' + table)
  }
  for (const name of ['attendance_records','attendance_window_consumptions','attendance_past_corrections']) {
    expect((await pg.query('select id from ' + name + ' where tenant_id=$1 and user_id=$2', [a.tenantId,a.colleague])).rows).toEqual([])
  }
})

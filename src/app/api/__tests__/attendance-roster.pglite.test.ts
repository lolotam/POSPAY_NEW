/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { fixture, login, request, result } from '@/lib/attendance/test-support/routes'
import { failWrite, gate, payroll, restaurant } from '@/lib/attendance/test-support/attendance-controls'
import { interval } from '@/lib/attendance/test-support/fixtures'
import { GET as shifts, PUT as save } from '../attendance/shifts/route'
import { POST as preview } from '../attendance/roster/preview/route'
import { POST as commit, GET as roster } from '../attendance/roster/route'
import { GET as personal } from '../my/attendance/roster/route'

let cafe: Awaited<ReturnType<typeof restaurant>>
beforeAll(async () => {
  const { pg, a } = fixture
  cafe = await restaurant(pg, a)
  await payroll(pg, a)
  await pg.query('insert into attendance_policies(tenant_id,updated_by,version,grace_minutes) values ($1,$2,1,0)', [a.tenantId, a.owner])
  await pg.exec(`CREATE FUNCTION guard_roster_writer() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF current_user <> 'app_user' THEN RAISE EXCEPTION 'unexpected writer'; END IF;
    RETURN NEW; END $$`)
  for (const table of ['attendance_shift_definitions', 'attendance_occurrences', 'activity_logs', 'idempotency_keys']) {
    await pg.exec('CREATE TRIGGER guard_roster_writer BEFORE INSERT OR UPDATE ON ' + table +
      ' FOR EACH ROW EXECUTE FUNCTION guard_roster_writer()')
  }
})

async function admin(run: () => Promise<unknown>) {
  await fixture.pg.exec('RESET ROLE')
  try { await run() } finally { await fixture.pg.exec('SET ROLE app_user') }
}

let minute = 10
beforeEach(async () => {
  await fixture.pg.exec('SET ROLE app_user')
  await fixture.setTime('2026-12-12T20:' + minute++ + ':00Z')
  login(fixture.a, fixture.a.manager)
})
afterEach(() => { jest.restoreAllMocks() })

const query = (params: Record<string, string>) => request('GET', undefined, undefined, '?' + new URLSearchParams(params))
const range = { from: '2026-12-01', to: '2027-01-31' }
const night = { name: 'Night', startTime: '20:00', endTime: '02:00', retired: false, expectedVersion: 0 }
const define = (fields = {}, key: string = randomUUID()) => save(request('PUT', { ...night, branchId: fixture.a.branchId, ...fields }, key))
async function shift(fields = {}) {
  const { definitionId, version, branchId } = await result(await define(fields))
  expect(version).toBe(1)
  return { branchId, definitionId, definitionVersion: version }
}
const plan = (intent: object, status = 200) => preview(request('POST', intent)).then(r => result(r, status))
const confirm = (intent: object, key = randomUUID()) => commit(request('POST', intent, key))
async function ready(intent: object) {
  const { previewRevision } = await plan(intent)
  return { ...intent, previewRevision }
}
const publish = async (fields: object) => result(await confirm(await ready({ action: 'publish', ...fields })))

test('app_user filters selectors, manager ACL, tenant, branch, profile and active membership', async () => {
  const { a, b } = fixture
  const { employees } = await result(await shifts(query({ branchId: a.branchId })))
  expect(employees.map((e: { id: string }) => e.id).sort()).toEqual(
    [a.employee, a.colleague, a.companyUser, a.managerWithProfile, a.member.id].sort())
  expect(JSON.stringify(employees)).not.toMatch(/salary|document|role|password/i)
  for (const branchId of [a.second, b.branchId]) await result(await shifts(query({ branchId })), 403)
  const fields = await shift()
  for (const id of [a.revoked.id, a.suspended, a.otherBranch, b.employee]) {
    await plan({ ...fields, action: 'publish', date: '2026-12-20', userIds: [id] }, 404)
  }
  for (const id of [a.employee, a.display]) {
    login(a, id)
    await result(await define(), 403)
    await result(await roster(query({ branchId: a.branchId, ...range })), 403)
    await result(await shifts(query({ branchId: a.branchId })), 403)
  }
  await result(await personal(query({ ...range, userId: a.colleague })), 400)
  await result(await define({}, ''), 400)
})

test('app_user creates, edits and retires a definition without changing published overnight snapshots', async () => {
  const { a } = fixture
  const key = randomUUID()
  const original = await result(await define({}, key))
  expect((await define({}, key)).headers.get('Idempotent-Replay')).toBe('true')
  await result(await define({ name: 'Changed' }, key), 422)
  const { definitionId, branchId } = original
  const intent = { action: 'publish', branchId, definitionId, definitionVersion: 1, userIds: [a.employee, a.colleague],
    from: '2026-12-20', to: '2027-01-02', weekdays: [7, 2] }
  const { occurrences, previewRevision } = await plan(intent)
  expect(occurrences).toHaveLength(8)
  expect(occurrences[0]).toMatchObject({ workingDate: '2026-12-20', endDate: '2026-12-21', timeZone: 'Asia/Kuwait',
    graceMinutes: 0, startsAt: '2026-12-20T17:00:00.000Z', endsAt: '2026-12-20T23:00:00.000Z' })
  const write = { ...intent, previewRevision }
  const batchKey = randomUUID()
  const batch = await result(await confirm(write, batchKey))
  expect(batch.occurrenceIds).toHaveLength(8)
  expect((await confirm(write, batchKey)).headers.get('Idempotent-Replay')).toBe('true')
  const edit = { definitionId, expectedVersion: 1, endTime: '03:00' }
  expect(await result(await define({ definitionId, expectedVersion: 1 }))).toMatchObject({ version: 1 })
  expect(await result(await define(edit))).toMatchObject({ version: 2 })
  await result(await define(edit), 409)
  await result(await define({ ...edit, expectedVersion: 2, retired: true }))
  await result(await define({ ...edit, expectedVersion: 3 }), 409)
  await plan({ ...intent, definitionVersion: 3 }, 409)
  const data = await result(await roster(query({ ...range, branchId, userId: a.employee })))
  expect(data.occurrences).toHaveLength(4)
  login(a)
  const mine = await result(await personal(query(range)))
  expect(mine.occurrences.map((row: { workingDate: string }) => row.workingDate))
    .toEqual(['2026-12-20', '2026-12-22', '2026-12-27', '2026-12-29'])
  expect(mine.occurrences[0]).toMatchObject({ endTime: '02:00', graceMinutes: 0 })
  expect(JSON.stringify(mine)).not.toMatch(/publishedBy|userId|conflict|employee|updatedBy/)
  login(a, a.manager)
  const secondSubject = [...intent.userIds].sort()[1]
  await admin(async () => {
    const logs = await fixture.pg.query("select count(*)::int n from activity_logs where tenant_id=$1 and entity_id=$2",
      [a.tenantId, batch.occurrenceIds[0]])
    expect(logs.rows).toEqual([{ n: 1 }])
    await fixture.pg.query("update employee_profiles set employment_status='suspended' where tenant_id=$1 and user_id=$2",
      [a.tenantId, secondSubject])
  })
  try { await result(await confirm(write, batchKey), 403) }
  finally { await admin(() => fixture.pg.query("update employee_profiles set employment_status='active' where tenant_id=$1 and user_id=$2",
    [a.tenantId, secondSubject])) }
})

test('app_user replaces atomically, rolls back failed audit, cancels and recovers both receipts', async () => {
  const { a, pg } = fixture
  const fields = await shift()
  const date = '2027-01-04'
  const { occurrenceIds: [occurrenceId] } = await publish({ ...fields, date, userIds: [a.employee] })
  const changed = await shift({ startTime: '19:00' })
  const body = await ready({ action: 'replace', occurrenceId, date, ...changed })
  const key = randomUUID()
  await admin(() => failWrite(pg, 'activity_logs', 'INSERT'))
  try { await result(await confirm(body, key), 503) }
  finally { await admin(() => pg.exec('drop trigger fail_control on activity_logs')) }
  const { occurrenceIds } = await result(await confirm(body, key))
  expect(occurrenceIds).toEqual([occurrenceId, expect.any(String)])
  expect((await confirm(body, key)).headers.get('Idempotent-Replay')).toBe('true')
  await result(await confirm(body), 409)
  const cancel = await ready({ action: 'cancel', occurrenceId: occurrenceIds[1], branchId: a.branchId })
  const cancelKey = randomUUID()
  expect(await result(await confirm(cancel, cancelKey))).toMatchObject({ occurrenceIds: [occurrenceIds[1]] })
  expect((await confirm(cancel, cancelKey)).headers.get('Idempotent-Replay')).toBe('true')
  const rows = await result(await roster(query({ branchId: a.branchId, from: date, to: date })))
  expect(rows.occurrences).toEqual([])
})

test('app_user sees generic hidden conflicts, rejects a whole stale batch, allows touching', async () => {
  const { a } = fixture
  const date = '2027-01-10'
  const fields = await shift({ startTime: '01:30', endTime: '04:00' })
  const body = await ready({ ...fields, action: 'publish', userIds: [a.employee, a.colleague], date })
  login(a, a.activityManager)
  const other = await shift({ branchId: a.second, name: 'Hidden', endTime: '03:00' })
  await publish({ ...other, date: '2027-01-09', userIds: [a.colleague] })
  login(a, a.manager)
  expect(await result(await confirm(body), 409)).toEqual({ error: 'roster conflict', code: 'ROSTER_CONFLICT' })
  const same = await shift({ startTime: '08:00', endTime: '12:00' })
  expect((await plan({ action: 'publish', ...same, userIds: [a.colleague], date: '2027-01-09' }, 409)).code).toBe('ROSTER_CONFLICT')
  login(a, a.activityManager)
  const visible = await plan({ action: 'publish', ...same, userIds: [a.colleague], date: '2027-01-09' }, 409)
  expect(visible.conflicts).toMatchObject([{ branchId: a.second, workingDate: '2027-01-09' }])
  login(a, a.manager)
  expect((await result(await roster(query({ branchId: a.branchId, from: date, to: date })))).occurrences).toHaveLength(0)
  await publish({ ...await shift({ startTime: '02:00', endTime: '04:00' }), date, userIds: [a.colleague] })
})

test('restaurant app_user rechecks activity, grace and started work', async () => {
  const { a, pg } = fixture
  login(a, cafe.manager)
  const fields = await shift({ branchId: cafe.branchId })
  const intent = { ...fields, action: 'publish', userIds: [cafe.employee], date: '2026-12-13' }
  const first = await ready(intent)
  await admin(() => pg.query('update attendance_policies set version=version+1,grace_minutes=5 where tenant_id=$1', [a.tenantId]))
  try {
    expect((await result(await confirm(first), 409)).code).toBe('STALE_PREVIEW')
    const body = await ready(intent)
    const key = randomUUID()
    const { occurrenceIds: [occurrenceId] } = await result(await confirm(body, key))
    const disabled = gate(cafe.activityId)
    await result(await confirm(body, key), 404)
    await plan(intent, 404)
    disabled.mockRestore()
    const cancel = await ready({ action: 'cancel', occurrenceId, branchId: cafe.branchId })
    await fixture.setTime('2026-12-13T17:00:00Z')
    await result(await confirm(cancel), 409)
    login(a, cafe.employee)
    expect((await result(await personal(query(range)))).occurrences[0].graceMinutes).toBe(5)
  } finally {
    await admin(() => pg.query('update attendance_policies set version=version+1,grace_minutes=0 where tenant_id=$1', [a.tenantId]))
  }
})

test('app_user refuses missing grace, stale payroll and worked targets, including open work', async () => {
  const { a, b, pg } = fixture
  login(b, b.manager)
  const unconfigured = await shift({ branchId: b.branchId })
  await plan({ ...unconfigured, branchId: b.branchId, action: 'publish', date: '2027-01-04', userIds: [b.employee] }, 409)
  login(a, a.manager)
  const fields = await shift()
  const intent = { ...fields, action: 'publish', date: '2026-12-31', userIds: [a.employee] }
  const draft = await ready(intent)
  await admin(() => pg.query("update salary_slips set status='submitted' where tenant_id=$1 and user_id=$2", [a.tenantId, a.employee]))
  try { expect((await result(await confirm(draft), 409)).code).toBe('PERIOD_PROTECTED') }
  finally { await admin(() => pg.query("update salary_slips set status='draft' where tenant_id=$1 and user_id=$2", [a.tenantId, a.employee])) }
  const { occurrenceIds: [occurrenceId] } = await result(await confirm(draft))
  const change = await ready({ action: 'cancel', branchId: a.branchId, occurrenceId })
  await admin(() => interval(pg, a))
  await result(await confirm(change), 409)
})

test('app_user pages by date, instant and ID with current filters and branch scope', async () => {
  const { a } = fixture
  const fields = await shift()
  const dates = { from: '2027-03-01', to: '2027-04-30' }
  const receipt = await publish({ ...fields, ...dates, weekdays: [1, 2, 3, 4, 5, 6, 7], userIds: [a.companyUser] })
  expect(receipt.occurrenceIds).toHaveLength(61)
  const params = { ...dates, branchId: a.branchId }
  const first = await result(await roster(query(params)))
  expect(first.occurrences).toHaveLength(50)
  const second = await result(await roster(query({ ...params, cursor: first.nextCursor })))
  expect(second.nextCursor).toBeNull()
  expect([...first.occurrences, ...second.occurrences].map(row => row.id)).toEqual(receipt.occurrenceIds)
  await result(await roster(query({ ...params, userId: a.companyUser, cursor: first.nextCursor })), 400)
  login(a, a.companyUser)
  await result(await personal(query({ ...params, cursor: first.nextCursor })), 400)
  const mine = await result(await personal(query(dates)))
  gate(a.tenantId)
  await result(await personal(query({ ...dates, cursor: mine.nextCursor })), 403)
})

test('app_user resolves both repeated endpoints and catches overlap within the proposed batch', async () => {
  const { b, pg } = fixture
  login(b, b.manager)
  await admin(() => pg.query('insert into attendance_policies(tenant_id,updated_by,version,grace_minutes) values ($1,$2,1,0)',
    [b.tenantId, b.owner]))
  try {
    const fields = await shift({ branchId: b.branchId, startTime: '01:45', endTime: '01:30' })
    const from = '2027-11-06', to = '2027-11-07'
    const intent = { ...fields, action: 'publish', from, to, weekdays: [6, 7], userIds: [b.employee] }
    expect((await plan(intent)).choices).toEqual([
      { date: from, endpoint: 'end', offsets: [-240, -300] },
      { date: to, endpoint: 'start', offsets: [-240, -300] },
    ])
    const offsets = [{ date: from, endpoint: 'end', offsetMinutes: -300 }, { date: to, endpoint: 'start', offsetMinutes: -240 }]
    expect((await plan({ ...intent, offsets }, 409)).code).toBe('ROSTER_CONFLICT')
    offsets[1].offsetMinutes = -300
    const valid = await ready({ ...intent, offsets })
    await result(await confirm({ ...valid, offsets: [] }), 409)
    await result(await confirm({ ...valid, tenantId: b.tenantId }), 400)
    await result(await commit(request('POST', valid)), 400)
    expect((await result(await confirm(valid))).occurrenceIds).toHaveLength(2)
  } finally {
    await admin(() => pg.query('delete from attendance_policies where tenant_id=$1', [b.tenantId]))
  }
})

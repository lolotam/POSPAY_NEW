/** @jest-environment node */
import { fixture, login, request, result } from '@/lib/attendance/test-support/routes'
import { controls, gate, restaurant } from '@/lib/attendance/test-support/attendance-controls'
import { evidence, interval } from '@/lib/attendance/test-support/fixtures'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { readAttendanceFacts } from '@/lib/attendance/results'
import { GET as manager } from '../attendance/results/route'
import { GET as personal } from '../my/attendance/results/route'

let cafe: Awaited<ReturnType<typeof restaurant>>
let recordId: string
const range = { from: '2026-11-30', to: '2026-12-12' }
const query = (params = {}) => request('GET', undefined, undefined, '?' + new URLSearchParams({ ...range, ...params }))
const report = async (params = {}, status = 200) => result(await manager(query(params)), status)

beforeAll(async () => {
  const { a, b, pg } = fixture
  cafe = await restaurant(pg, a)
  await controls(pg, a)
  await controls(pg, b)
  await pg.query(`INSERT INTO attendance_past_corrections
    (tenant_id,user_id,branch_id,recorded_by,recorded_at,kind,reason,before_results,after_results,
      start_at,start_timezone,start_local_date,start_local_time,start_offset_minutes,
      end_at,end_timezone,end_local_date,end_local_time,end_offset_minutes)
    VALUES ($1,$2,$3,$4,'2026-09-02Z','visit','Hidden','[]','[]',
      '2026-09-01 09:00Z','UTC','2026-09-01','09:00',0,'2026-09-01 10:00Z','UTC','2026-09-01','10:00',0)`,
  [a.tenantId, a.otherBranch, a.second, a.owner])
  await pg.query(`INSERT INTO attendance_occurrences
    (tenant_id,published_by,published_at,branch_id,user_id,definition_id,definition_version,name,working_date,
      end_date,time_zone,start_time,end_time,start_offset_minutes,end_offset_minutes,starts_at,ends_at,grace_minutes,policy_version)
    SELECT tenant_id,updated_by,'2026-01-01Z',branch_id,$2,id,1,name,d::date,d::date,'UTC','09:00','17:00',0,0,
      d + interval '9 hours',d + interval '17 hours',5,1
    FROM attendance_shift_definitions CROSS JOIN generate_series('2026-08-01'::date,'2026-08-03'::date,'1 day') d
    WHERE tenant_id=$1`, [a.tenantId, a.colleague])
  await pg.query(`INSERT INTO attendance_past_corrections
    (tenant_id,user_id,branch_id,recorded_by,recorded_at,kind,reason,before_results,after_results,
      start_at,start_timezone,start_local_date,start_local_time,start_offset_minutes,
      end_at,end_timezone,end_local_date,end_local_time,end_offset_minutes)
    SELECT $1,$2,$3,$4,'2026-08-04Z','visit','Private','[]','[]',
      s AT TIME ZONE 'UTC','UTC',s::date,s::time,0,e AT TIME ZONE 'UTC','UTC',e::date,e::time,0
    FROM (VALUES ('2026-08-01 16:00'::timestamp,'2026-08-02 09:00:00.000001'::timestamp),
      ('2026-08-03 09:05:59.999999','2026-08-03 16:54:00.000001')) times(s,e)`,
  [a.tenantId, a.colleague, a.branchId, a.manager])
  recordId = await interval(pg, a, true)
  await evidence(pg, a, recordId, false)
  await evidence(pg, a, recordId, true)
  await pg.query(`INSERT INTO attendance_past_corrections
    (tenant_id,user_id,branch_id,recorded_by,recorded_at,kind,reason,before_results,after_results,attendance_id)
    VALUES ($1,$2,$3,$4,'2026-12-12 00:05Z','clock_out','Private','[]','[]',$5)`,
  [a.tenantId, a.employee, a.branchId, a.manager, recordId])
  for (const subject of [cafe, { ...a, employee: a.colleague }, { ...a, employee: a.revoked.id },
    { ...a, employee: a.otherBranch, branchId: a.second }]) {
    const c = { ...a, ...subject }
    await evidence(pg, c, await interval(pg, c), false, { area_version: 2 })
  }
  await pg.query(`INSERT INTO attendance_occurrences
    (tenant_id,published_by,published_at,branch_id,user_id,definition_id,definition_version,name,working_date,
      end_date,time_zone,start_time,end_time,start_offset_minutes,end_offset_minutes,starts_at,ends_at,
      grace_minutes,policy_version,cancelled_at,cancelled_by)
    SELECT tenant_id,updated_by,'2026-01-01Z',branch_id,$2,id,1,name,d::date,d::date,'UTC','09:00','17:00',0,0,
      d + interval '9 hours',d + interval '17 hours',5,1,
      CASE WHEN d='2026-09-01' THEN '2026-02-01Z'::timestamptz END,
      CASE WHEN d='2026-09-01' THEN updated_by END
    FROM attendance_shift_definitions CROSS JOIN generate_series('2026-09-01'::date,'2026-10-22'::date,'1 day') d
    WHERE tenant_id=$1`, [a.tenantId, a.employee])
})

beforeEach(async () => {
  await fixture.pg.exec('SET ROLE app_user')
  login(fixture.a, fixture.a.manager)
})
afterEach(() => { jest.restoreAllMocks() })

test('app_user expands both sides of the range and retains sub-millisecond evidence across the SQL boundary', async () => {
  const day = (date: string) => report({ from: date, to: date, userId: fixture.a.colleague })
  const first = await day('2026-08-01')
  const second = await day('2026-08-02')
  expect(first.rows).toHaveLength(2)
  expect(first.rows.flatMap((r: { visits: unknown[] }) => r.visits)).toHaveLength(1)
  expect(second.rows).toMatchObject([{ state: 'review', workedMinutes: null, visits: [] }])
  const together = await report({ from: '2026-08-01', to: '2026-08-02', userId: fixture.a.colleague })
  expect(together.rows).toEqual([...first.rows, ...second.rows])
  expect((await day('2026-08-03')).rows).toMatchObject([{ state: 'complete', workedUs: '28080000002',
    workedMinutes: 468, lateMinutes: 0, earlyMinutes: 0 }])
})

test('app_user manager and personal reads preserve exact sources, exclude secrets and deduplicate historical endpoints', async () => {
  const { a, b } = fixture
  const data = await report()
  expect(data.aggregateZone).toBe('Asia/Kuwait')
  expect(data.rows).toHaveLength(3)
  expect(data.rows[0]).toMatchObject({ userId: a.employee, workedUs: '18000000000', state: 'complete',
    workingDate: '2026-11-30', corrected: true, visits: [{ kind: 'visit', start: { check: 'manual' } }] })
  const own = data.rows.filter((r: { userId: string }) => r.userId === a.employee)
  expect(own[1]).toMatchObject({ state: 'without_shift', corrected: true, workedMinutes: 61, visits: [{
    id: recordId, kind: 'interval', start: { check: 'legacy' },
    end: { check: 'manual', correctionId: expect.any(String), occurredAt: expect.stringContaining('00:01:00'),
      recordedAt: expect.stringContaining('00:05:00') },
  }] })
  expect(JSON.stringify(data)).not.toMatch(/Private|Missed scan|reason|recordedBy|coordinates|latitude|longitude/)
  for (const hidden of [a.revoked.id, a.second, cafe.employee, b.employee, b.branchId]) expect(JSON.stringify(data)).not.toContain(hidden)
  login(a)
  const mine = await result(await personal(query()))
  expect(mine.rows.map((r: { revision: string }) => r.revision)).toEqual(own.map((r: { revision: string }) => r.revision))
  expect(JSON.stringify(mine)).not.toMatch(/userId|employeeProfileId|recordedBy|reason|Private|Missed scan/)
  for (const id of [a.owner, a.manager, a.colleague]) expect(JSON.stringify(mine)).not.toContain(id)
  expect((await result(await personal(query({ from: '2026-12-01', to: '2026-12-01' })))).rows).toEqual([])
  await report({}, 403)
})

test('app_user restaurant gate, checked evidence, disabled parent and caller scope', async () => {
  const { a } = fixture
  login(a, cafe.manager)
  const { rows } = await report()
  expect(rows).toMatchObject([{ branchId: cafe.branchId, userId: cafe.employee,
    visits: [{ start: { check: 'checked', areaVersion: 2 }, end: null }] }])
  const disabled = gate(cafe.activityId)
  expect((await report()).rows).toEqual([])
  expect(disabled).toHaveBeenCalledWith({ tenantId: a.tenantId, activityId: cafe.activityId })
  login(a, cafe.employee)
  await result(await personal(query({ branchId: cafe.branchId })), 404)
  disabled.mockRestore()
  gate(a.tenantId)
  await result(await personal(query()), 403)
})

test('app_user validates strict filters and binds pages to the current actor and range', async () => {
  const { a } = fixture
  for (const invalid of [{ from: '2026-02-29' }, { to: '2026-01-01' }, { userId: 'bad' }, { tenantId: a.tenantId },
    { from: '2020-01-01' }, { cursor: 'garbage' }]) await report(invalid, 400)
  await report({ branchId: a.second }, 404)
  const filter = { from: '2026-09-01', to: '2026-10-22', userId: a.employee }
  const page = await report(filter)
  const scoped = await report({ from: filter.from, to: filter.to })
  expect(scoped.rows).toEqual(page.rows)
  expect(scoped.employees).toEqual([{ id: a.employee, fullName: 'cashier' }])
  expect(page.rows).toHaveLength(50)
  expect(page.rows[0].workingDate).toBe('2026-09-02')
  const cursor = page.nextCursor
  expect((await report({ ...filter, cursor })).rows).toMatchObject([{ workingDate: '2026-10-22' }])
  await report({ ...filter, to: '2026-10-21', cursor }, 400)
  login(a, a.owner)
  await report({ ...filter, cursor }, 400)
  const company = await report({ from: filter.from, to: filter.to })
  expect(company.rows[0]).toMatchObject({ userId: a.otherBranch, branchId: a.second, workingDate: '2026-09-01' })
  login(a)
  await result(await personal(query({ userId: a.employee })), 400)
  await result(await personal(request('GET', undefined, undefined, '?from=2026-12-01&to=2026-12-01&to=2026-12-02')), 400)
})

test('app_user 013 reader uses supplied tenant transaction, verified scope, as-of and cancellation identities', async () => {
  const { a } = fixture
  const read = (actor = a.manager, userId = a.employee, asOf = fixture.now()) => {
    const session = a.session(actor)
    return withTenantTransaction(session, tx => readAttendanceFacts(tx, session, COMPANY_SCOPE,
      { from: '2026-09-01', to: range.to, userId, asOf }))
  }
  const facts = await read()
  expect(facts[0]).toMatchObject({ tenantId: a.tenantId, employeeProfileId: expect.any(String),
    branchId: a.branchId, userId: a.employee, state: 'cancelled', scheduledUs: '0', visits: [] })
  expect(facts.at(-1)?.revision).toBe((await report({ userId: a.employee })).rows.at(-1).revision)
  const earlier = await read(a.manager, a.employee, '2026-09-02T10:00:00Z')
  expect(earlier[1].state).toBe('in_progress')
  expect(earlier[1].revision).not.toBe(facts[1].revision)
  expect(await read(a.manager, a.otherBranch)).toEqual([])
  const session = a.session(a.owner)
  expect(await withTenantTransaction(session, tx => readAttendanceFacts(tx, session,
    { mode: 'scoped', branchIds: [a.second] }, { ...range, asOf: fixture.now(), userId: a.employee }))).toEqual([])
  await expect(read(a.manager, a.revoked.id)).rejects.toThrow()
  gate(cafe.activityId)
  expect(await read(a.owner, cafe.employee)).toEqual([])
})

/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
let f: LeaveFixture
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  f = await leaveFixture()
}, 120000)
afterAll(async () => { await f?.pg.close() })
import { readPayrollPeriod } from '@/lib/leave/period-facts'
import { transfer } from '@/lib/leave/test-support/routes'
import { login, protect, refused, request, opening, pending, intent } from '@/lib/leave/test-support/routes'
import { decide } from '@/lib/leave/test-support/decisions'
import { publishNight } from '@/lib/leave/test-support/shifts'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { readAttendanceFactsBatch, readAttendanceFacts } from '@/lib/attendance/results'
import { overtimeSource } from '@/lib/leave/overtime'
import { POST as preview } from '../attendance/past-corrections/preview/route'
import { POST as correct } from '../attendance/past-corrections/route'
import { GET as queue } from '../leave/overtime/route'
import { GET as personal } from '../my/leave/overtime/route'
import { POST } from '../leave/overtime/[occurrenceId]/decision/route'

const day = '2026-12-28'
async function source(userId: string) {
  const { a } = f
  const session = a.session(a.owner)
  return withTenantTransaction(session, async tx => {
    const [fact] = await readAttendanceFacts(tx, session, { mode: 'company' }, {
      branchId: a.branchId, userId, from: day, to: day, asOf: f.now(),
    })
    return overtimeSource(tx, fact)
  })
}
const send = (occurrenceId: string, body: object, key: string = randomUUID()) =>
  POST(request(body, key), { params: Promise.resolve({ occurrenceId }) })

async function retroactive(userId: string) {
  const { a } = f
  login(f, a.owner)
  const visit = { branchId: a.branchId, userId, kind: 'visit', reason: 'Late close',
    startAt: day + 'T20:00:00+03:00', endAt: '2026-12-29T02:20:00+03:00' }
  const plan = await preview(request(visit))
  expect(plan.status).toBe(200)
  expect((await correct(request({ ...visit, previewRevision: (await plan.json()).previewRevision }))).status).toBe(200)
  const info = await source(userId)
  expect(info).toMatchObject({ occurrenceId: null, proposedMinutes: null, state: 'without_shift' })
  const id = await publishNight(f, day, userId)
  const current = await source(userId)
  expect(current).toMatchObject({ occurrenceId: id, proposedMinutes: 20 })
  expect(current.sourceRevision).not.toBe(info.sourceRevision)
  await refused(await send(id, { action: 'approve', sourceRevision: info.sourceRevision }), 409, 'SOURCE_CHANGED')
  return { id, sourceRevision: current.sourceRevision }
}

test('retroactive shift enables decision, pending blocks independently, reversal appends one reasoned successor', async () => {
  const { a, pg } = f
  await f.setTime('2026-12-30T12:00:00Z')
  await pg.query('insert into attendance_policies(tenant_id,updated_by,version,grace_minutes,lookback_days) values ($1,$2,1,0,7)',
    [a.tenantId, a.owner])
  process.env.NEXTAUTH_SECRET = randomUUID()
  const { id, sourceRevision } = await retroactive(a.employee)
  const query = '?from=' + day + '&to=' + day
  const get = (extra = '') => queue(request(undefined, undefined, query + extra))
  const count = async () => {
    const spy = jest.spyOn(await f.pool.connect(), 'query')
    try {
      const result = await get()
      expect(result.status).toBe(200)
      const calls = spy.mock.calls.map(([q]) => typeof q === 'string' ? q : q.text)
      expect(calls.some(q => /begin isolation level repeatable read read only/i.test(q))).toBe(true)
      expect(calls.filter(q => q.includes('leave_dates') && q.includes('overtime_decisions'))).toHaveLength(1)
      return calls.length
    } finally { spy.mockRestore() }
  }
  const one = await count()
  const other = await retroactive(a.member.id)
  expect(await count()).toBe(one)
  const session = a.session(a.owner)
  await withTenantTransaction(session, async tx => {
    const input = { from: day, to: day, userId: a.employee, asOf: f.now() }
    const scope = { mode: 'company' } as const
    expect(await readAttendanceFactsBatch(tx, session, scope, input)).toEqual(await readAttendanceFacts(tx, session, scope, input))
  })
  const page = await (await get('&pageSize=1')).json()
  expect(page.total).toBe(2)
  const next = '&pageSize=1&cursor=' + page.nextCursor
  await refused(await get(next + 'x'), 400, 'INVALID_CURSOR')
  await refused(await get(next + '&state=pending'), 400, 'INVALID_CURSOR')
  await refused(await get('&pageSize=51'), 400, 'ATTENDANCE_PAGE_SIZE_LIMIT')
  await f.grantPerson(a.otherBranch)
  login(f, a.otherBranch)
  expect(await (await get()).json()).toMatchObject({ total: 0, rows: [] })
  await refused(await get('&branchId=' + a.branchId), 404)
  await refused(await get(next), 400, 'INVALID_CURSOR')
  login(f, a.owner)
  const secondPage = await (await get(next)).json()
  expect(secondPage.asOf).toBe(page.asOf)
  expect(secondPage.rows[0].id).not.toBe(page.rows[0].id)
  login(f)
  await refused(await get(), 403)
  await refused(await personal(request(undefined, undefined, query + '&userId=' + a.member.id)), 400)
  const own = await (await personal(request(undefined, undefined, query))).json()
  expect(own.rows).toMatchObject([{ sourceRevision, proposedMinutes: 20 }])
  expect(JSON.stringify(own)).not.toMatch(/Late close|decidedBy|employeeName/)
  const approve = { action: 'approve', sourceRevision }
  const leave = await pending(f, intent(f, await opening(f), day))
  login(f, a.owner)
  await refused(await get(next), 409, 'PERIOD_CHANGED')
  expect((await source(a.employee)).sourceRevision).toBe(sourceRevision)
  await refused(await send(id, approve), 409, 'SOURCE_CHANGED')
  expect((await decide(leave, 'reject')).status).toBe(200)
  await refused(await send(id, { action: 'partial', sourceRevision, minutes: 21, reason: 'Excess' }), 409)
  for (const minutes of [0, -1, 0.5]) {
    await refused(await send(id, { action: 'partial', sourceRevision, minutes, reason: 'Invalid' }), 400)
  }
  await refused(await send(id, { action: 'partial', sourceRevision, minutes: 12 }), 400)
  const run = await protect(f)
  await refused(await send(id, approve), 409, 'PERIOD_PROTECTED')
  await pg.query("update payroll_runs set status='cancelled' where id=$1", [run])
  const first = await (await send(id, approve)).json()
  expect(first).toMatchObject({ state: 'approved', approvedMinutes: 20 })
  await refused(await send(id, approve), 409, 'ALREADY_DECIDED')
  const undo = { action: 'reject', reason: 'Not required', sourceRevision, supersedesId: first.id }
  await refused(await send(id, undo), 400)
  await refused(await send(id, { ...undo, supersedesId: randomUUID(), replacementReason: 'Wrong tip' }), 409, 'ALREADY_DECIDED')
  await refused(await send(id, { ...undo, replacementReason: '   ' }), 400)
  const reversal = { ...undo, replacementReason: ' Incorrect approval ' }
  const key = randomUUID()
  const second = await (await send(id, reversal, key)).json()
  expect(second).toMatchObject({ state: 'rejected', approvedMinutes: 0 })
  expect((await send(id, reversal, key)).headers.get('Idempotent-Replay')).toBe('true')
  await refused(await send(id, reversal), 409, 'ALREADY_DECIDED')
  const redo = { ...approve, supersedesId: second.id }
  await refused(await send(id, redo), 400)
  await pg.query("update payroll_runs set status='processing' where id=$1", [run])
  await refused(await send(id, { ...redo, replacementReason: 'Check' }), 409, 'PERIOD_PROTECTED')
  await pg.query("update payroll_runs set status='completed' where id=$1", [run])
  await refused(await send(id, { ...redo, replacementReason: 'Check' }), 409, 'PERIOD_PROTECTED')
  expect(await (await send(other.id, { action: 'partial', reason: 'Verified', minutes: 12,
    sourceRevision: other.sourceRevision })).json()).toMatchObject({ state: 'partial', approvedMinutes: 12 })
  expect((await pg.query("select entity_id from activity_logs where entity_type='overtime_decision' and entity_id in ($1,$2)",
    [first.id, second.id])).rows).toEqual(expect.arrayContaining([{ entity_id: first.id }, { entity_id: second.id }]))
  const final = await (await get('&userId=' + a.employee)).json()
  expect(final.rows).toMatchObject([{ decisionId: second.id, approvedMinutes: 0, state: 'rejected', protected: true }])
  expect((await pg.query(`select id,approved_minutes,supersedes_id,replacement_reason from overtime_decisions
    where occurrence_id=$1 order by supersedes_id nulls first`, [id])).rows).toEqual([
    { id: first.id, approved_minutes: 20, supersedes_id: null, replacement_reason: null },
    { id: second.id, approved_minutes: 0, supersedes_id: first.id, replacement_reason: 'Incorrect approval' },
  ])
}, 30000)

test('released claims change the digest permanently and approved leave blocks overtime', async () => {
  const { a } = f
  await f.setTime('2026-12-30T12:00:00Z')
  await f.pg.query("update payroll_runs set status='cancelled' where tenant_id=$1", [a.tenantId])
  await f.pg.query('insert into attendance_policies(tenant_id,updated_by,version,grace_minutes,lookback_days) values ($1,$2,1,0,7) on conflict do nothing',
    [a.tenantId, a.owner])
  const { id, sourceRevision } = await retroactive(a.colleague)
  const leave = await pending(f, intent(f, await opening(f, a.colleague), day), a.colleague)
  login(f, a.owner)
  expect((await decide(leave)).status).toBe(200)
  const covered = await source(a.colleague)
  expect(covered.sourceRevision).not.toBe(sourceRevision)
  await refused(await send(id, { action: 'approve', sourceRevision: covered.sourceRevision }), 409, 'SOURCE_CHANGED')
  expect((await decide(leave, 'cancel')).status).toBe(200)
  const released = await source(a.colleague)
  expect(released.sourceRevision).not.toBe(covered.sourceRevision)
  expect(released.sourceRevision).not.toBe(sourceRevision)
  expect(released.proposedMinutes).toBe(20)
})

test('transferred overtime stays with the working branch for queue, decision, protection and payroll', async () => {
  const { a, pg } = f
  await f.setTime('2026-12-30T12:00:00Z')
  await pg.query('insert into attendance_policies(tenant_id,updated_by,version,grace_minutes,lookback_days) values ($1,$2,1,0,7) on conflict do nothing',
    [a.tenantId, a.owner])
  const userId = (await a.linked()).id
  const { id, sourceRevision } = await retroactive(userId)
  const origin = await a.person('manager', a.branchId)
  const destination = await a.person('manager', a.second)
  await f.grantPerson(origin)
  await f.grantPerson(destination)
  await transfer(f, userId, a.second)
  const query = '?from=' + day + '&to=' + day
  const list = (filter = '') => queue(request(undefined, undefined, query + filter))
  const approve = { action: 'approve', sourceRevision }
  login(f, destination)
  expect(await (await list()).json()).toMatchObject({ total: 0 })
  await refused(await send(id, approve), 404)
  login(f, origin)
  for (const filter of ['', '&userId=' + userId]) {
    const { rows } = await (await list(filter)).json()
    expect(rows).toContainEqual(expect.objectContaining({ occurrenceId: id, branchId: a.branchId, sourceRevision, canDecide: true }))
  }
  const session = a.session(a.owner)
  const live = await withTenantTransaction(session, tx => readAttendanceFactsBatch(tx, session, { mode: 'company' },
    { from: day, to: day, userId, asOf: f.now() }))
  expect(live).toEqual([])
  const result = await send(id, approve)
  expect(result.status).toBe(200)
  const decision = await result.json()
  const facts = await readPayrollPeriod(a.session(a.owner), { userId, from: day, to: day })
  expect(facts.rows).toMatchObject([{ occurrenceId: id, branchId: a.branchId, approvedMinutes: 20, decisionId: decision.id }])
  expect(facts.totals.approvedMinutes).toBe(20)
  await protect(f, 12, 2026, [userId])
  await refused(await send(id, { action: 'reject', reason: 'Error', sourceRevision, supersedesId: decision.id,
    replacementReason: 'Changed' }), 409, 'PERIOD_PROTECTED')
  await pg.query("update employee_profiles set employment_status='terminated' where user_id=$1", [userId])
  expect(await (await list('&userId=' + userId)).json()).toMatchObject({ total: 0 })
  await refused(await send(id, approve), 404)
  expect((await readPayrollPeriod(a.session(a.owner), { userId, from: day, to: day })).totals.approvedMinutes).toBe(20)
})

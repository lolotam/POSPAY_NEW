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
import { login, protect, refused, request, opening, pending, intent } from '@/lib/leave/test-support/routes'
import { decide } from '@/lib/leave/test-support/decisions'
import { publishNight } from '@/lib/leave/test-support/shifts'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { readAttendanceFacts } from '@/lib/attendance/results'
import { overtimeSource } from '@/lib/leave/overtime'
import { POST as preview } from '../attendance/past-corrections/preview/route'
import { POST as correct } from '../attendance/past-corrections/route'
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
  const { id, sourceRevision } = await retroactive(a.employee)
  const other = await retroactive(a.member.id)
  const approve = { action: 'approve', sourceRevision }
  const leave = await pending(f, intent(f, await opening(f), day))
  login(f, a.owner)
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
  expect((await pg.query(`select id,approved_minutes,supersedes_id,replacement_reason from overtime_decisions
    where occurrence_id=$1 order by supersedes_id nulls first`, [id])).rows).toEqual([
    { id: first.id, approved_minutes: 20, supersedes_id: null, replacement_reason: null },
    { id: second.id, approved_minutes: 0, supersedes_id: first.id, replacement_reason: 'Incorrect approval' },
  ])
}, 30000)
